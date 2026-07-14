/**
 * Headless Sendspin player for testing Feishin's Sendspin source output.
 *
 * It listens for an inbound WebSocket connection (server-initiated mode: the
 * Sendspin server dials the player) and adopts the socket into sendspin-js's
 * SendspinCore, which runs the real protocol: client/hello, time sync,
 * client/state, stream handling and PCM decode.
 *
 * Usage:
 *   node player.mjs [--port 8928] [--name "Test Player"] [--advertise] [--ffplay]
 *
 * --advertise  publish _sendspin._tcp via mDNS so Feishin can discover it
 * --ffplay     pipe decoded audio to ffplay for audible verification
 *
 * Interactive stdin commands once connected:
 *   play | pause | stop | next | previous | volume <0-100> | mute | unmute
 *
 * The same commands can be appended as lines to a file passed via
 * --cmdfile <path> (useful when the harness runs detached from a TTY).
 */

import { SendspinCore } from '@sendspin/sendspin-js';
import { spawn } from 'node:child_process';
import process from 'node:process';
import readline from 'node:readline';
import { WebSocket, WebSocketServer } from 'ws';

// sendspin-js expects the browser WebSocket global.
globalThis.WebSocket = WebSocket;

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
    const index = args.indexOf(flag);
    return index !== -1 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};

const PORT = Number(getArg('--port', '8928'));
const NAME = getArg('--name', `Test Player ${PORT}`);
const PATH = '/sendspin';
const ADVERTISE = args.includes('--advertise');
const USE_FFPLAY = args.includes('--ffplay');

const log = (...parts) => console.log(new Date().toISOString().slice(11, 23), ...parts);

let ffplay = null;
if (USE_FFPLAY) {
    ffplay = spawn(
        'ffplay',
        [
            '-f',
            's16le',
            '-ar',
            '48000',
            '-ch_layout',
            'stereo',
            '-i',
            '-',
            '-nodisp',
            '-loglevel',
            'error',
        ],
        { stdio: ['pipe', 'ignore', 'inherit'] },
    );
    ffplay.on('error', (error) => {
        console.error('ffplay failed to start (is ffmpeg installed?):', error.message);
        ffplay = null;
    });
}

/** Interleave planar Float32 to s16le for ffplay. */
function toInterleavedS16(samples) {
    const frames = samples[0].length;
    const channels = samples.length;
    const out = Buffer.alloc(frames * channels * 2);
    for (let f = 0; f < frames; f += 1) {
        for (let c = 0; c < channels; c += 1) {
            const v = Math.max(-1, Math.min(1, samples[c][f]));
            out.writeInt16LE(Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), (f * channels + c) * 2);
        }
    }
    return out;
}

let core = null;

const wss = new WebSocketServer({ path: PATH, port: PORT });
log(`listening on ws://0.0.0.0:${PORT}${PATH} as "${NAME}"`);

wss.on('connection', async (socket, request) => {
    log(`server connected from ${request.socket.remoteAddress}`);

    if (core) {
        log('replacing previous connection');
        try {
            core.disconnect('another_server');
        } catch {
            /* ignore */
        }
    }

    // Continuity/pacing stats
    let chunkCount = 0;
    let byteCount = 0;
    let lastEndUs = null;
    let discontinuities = 0;
    let statsTimer = null;

    core = new SendspinCore({
        clientName: NAME,
        codecs: ['pcm'],
        onStateChange: (state) => {
            const meta = state.serverState?.metadata;
            if (meta) {
                log(
                    `metadata: ${meta.title ?? '?'} — ${meta.artist ?? '?'} ` +
                        `[${meta.progress ? Math.round(meta.progress.track_progress / 1000) : '?'}s/` +
                        `${meta.progress ? Math.round(meta.progress.track_duration / 1000) : '?'}s ` +
                        `speed=${meta.progress?.playback_speed ?? '?'}] ` +
                        `repeat=${meta.repeat ?? '?'} shuffle=${meta.shuffle ?? '?'}`,
                );
            }
            if (state.groupState) {
                log(
                    `group: ${state.groupState.group_name ?? '?'} ` +
                        `playback_state=${state.groupState.playback_state ?? '?'}`,
                );
            }
            log(
                `local state: playing=${state.isPlaying} volume=${state.volume} muted=${state.muted}`,
            );
        },
        playerId: `test-player-${PORT}`,
        storage: null,
        webSocket: socket,
    });

    core.onStreamStart = (format) => {
        log(`stream/start: ${JSON.stringify(format)}`);
        lastEndUs = null;

        statsTimer = setInterval(() => {
            if (chunkCount === 0) return;
            const sync = core.timeSyncInfo;
            log(
                `stats: ${chunkCount} chunks (${(byteCount / 1024).toFixed(0)} KiB) in 5s, ` +
                    `${discontinuities} discontinuities, ` +
                    `sync: synced=${sync.synced} offset=${Math.round(sync.offset)}µs err=${Math.round(sync.error)}µs`,
            );
            chunkCount = 0;
            byteCount = 0;
        }, 5000);
    };

    core.onStreamClear = () => {
        log('stream/clear');
        lastEndUs = null;
        ffplay?.stdin?.write(Buffer.alloc(0));
    };

    core.onStreamEnd = () => {
        log('stream/end');
        lastEndUs = null;
        if (statsTimer) {
            clearInterval(statsTimer);
            statsTimer = null;
        }
    };

    core.onAudioData = (chunk) => {
        chunkCount += 1;
        byteCount += chunk.samples[0].length * chunk.samples.length * 2;

        if (chunkCount === 1) {
            const leadUs = chunk.serverTimeUs - core.getCurrentServerTimeUs();
            log(
                `first chunk: serverTimeUs=${chunk.serverTimeUs} ` +
                    `lead=${(leadUs / 1000).toFixed(0)}ms rate=${chunk.sampleRate} ` +
                    `frames=${chunk.samples[0].length}`,
            );
        }

        if (lastEndUs !== null) {
            const deltaUs = chunk.serverTimeUs - lastEndUs;
            if (Math.abs(deltaUs) > 1000) {
                discontinuities += 1;
                log(
                    `discontinuity: expected ${lastEndUs}, got ${chunk.serverTimeUs} (Δ${deltaUs}µs)`,
                );
            }
        }
        lastEndUs =
            chunk.serverTimeUs +
            Math.round((chunk.samples[0].length * 1_000_000) / chunk.sampleRate);

        if (ffplay?.stdin?.writable) {
            ffplay.stdin.write(toInterleavedS16(chunk.samples));
        }
    };

    try {
        await core.connect();
        log('handshake complete (client/hello sent, server/hello received)');
    } catch (error) {
        log('connect failed:', error.message);
    }

    socket.on('close', () => {
        log('server disconnected');
        if (statsTimer) {
            clearInterval(statsTimer);
            statsTimer = null;
        }
    });
});

if (ADVERTISE) {
    const { default: Bonjour } = await import('bonjour-service');
    const bonjour = new Bonjour();
    bonjour.publish({
        name: NAME,
        port: PORT,
        txt: { name: NAME, path: PATH },
        type: 'sendspin',
    });
    log(`advertising _sendspin._tcp on port ${PORT}`);
}

function runCommand(line) {
    if (!core?.isConnected) {
        log('not connected');
        return;
    }

    const [cmd, arg] = line.trim().split(/\s+/);
    try {
        switch (cmd) {
            case 'mute':
                core.sendCommand('mute', { mute: true });
                break;
            case 'next':
            case 'pause':
            case 'play':
            case 'previous':
            case 'stop':
                core.sendCommand(cmd, undefined);
                break;
            case 'unmute':
                core.sendCommand('mute', { mute: false });
                break;
            case 'volume':
                core.sendCommand('volume', { volume: Number(arg) });
                break;
            default:
                log('commands: play pause stop next previous volume <n> mute unmute');
        }
        log(`sent command: ${line.trim()}`);
    } catch (error) {
        log('command failed:', error.message);
    }
}

// Interactive controller commands via stdin
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', runCommand);

// ...and via appended lines in --cmdfile
const cmdFile = getArg('--cmdfile', null);
if (cmdFile) {
    const { readFileSync, writeFileSync } = await import('node:fs');
    writeFileSync(cmdFile, '');
    let offset = 0;
    setInterval(() => {
        try {
            const content = readFileSync(cmdFile, 'utf8');
            if (content.length > offset) {
                const fresh = content.slice(offset);
                offset = content.length;
                for (const line of fresh.split('\n')) {
                    if (line.trim()) runCommand(line);
                }
            }
        } catch {
            /* ignore */
        }
    }, 300);
    log(`watching command file: ${cmdFile}`);
}
