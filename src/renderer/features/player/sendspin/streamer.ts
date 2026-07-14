import { Chunker } from '/@/renderer/features/player/sendspin/chunker';
import { masterClockUs } from '/@/renderer/features/player/sendspin/clock';
import { ChunkEncoder } from '/@/renderer/features/player/sendspin/pcm-encoder';
import { SendspinGroup } from '/@/renderer/features/player/sendspin/sendspin-group';

/** Binary frame header: [type byte 0x04][int64 BE server time µs]. */
const BINARY_HEADER_BYTES = 9;
const PLAYER_AUDIO_MESSAGE_TYPE = 4;

/**
 * Turns the real-time capture feed into paced, timestamped Sendspin audio
 * frames. Chunk N is stamped anchor + N * chunkDuration, so timestamps derive
 * from the sample position rather than wall-clock arrival, and the anchor
 * places playback LEAD ms in the future relative to capture.
 */
export class SendspinStreamer {
    get isPlaying(): boolean {
        return this.playing;
    }

    get isStreaming(): boolean {
        return this.streaming;
    }

    private anchorUs = 0;

    private readonly chunker: Chunker;

    private playing = false;

    private samplesSent = 0;

    private streaming = false;

    constructor(
        private readonly group: SendspinGroup,
        private readonly encoder: ChunkEncoder,
        private readonly sampleRate: number,
        channels: number,
        framesPerChunk: number,
    ) {
        this.chunker = new Chunker(channels, framesPerChunk, (chunk, frames) =>
            this.sendChunk(chunk, frames),
        );
    }

    /** Flush players' buffered audio and restart the timeline (seek). */
    clearAndReanchor(): void {
        this.chunker.reset();
        this.group.sendStreamClear();
        this.reanchor();
    }

    end(): void {
        if (!this.streaming) {
            return;
        }

        this.streaming = false;
        this.playing = false;
        this.chunker.reset();
        this.group.sendStreamEnd();
    }

    onQuanta(channels: Float32Array[]): void {
        if (!this.streaming || !this.playing) {
            return;
        }

        this.chunker.push(channels);
    }

    pause(): void {
        if (!this.playing) {
            return;
        }

        this.playing = false;
        this.chunker.reset();
        // Drop the (up to LEAD ms of) already-delivered future audio so the
        // pause takes effect immediately on players.
        this.group.sendStreamClear();
    }

    resume(): void {
        if (!this.streaming || this.playing) {
            return;
        }

        this.playing = true;
        this.reanchor();
    }

    start(): void {
        this.streaming = true;
        this.playing = true;
        this.chunker.reset();
        this.reanchor();
        this.group.sendStreamStart({
            payload: { player: this.encoder.streamStartPayload() },
            type: 'stream/start',
        });
    }

    private reanchor(): void {
        this.anchorUs = masterClockUs() + this.group.currentLeadTimeMs * 1000;
        this.samplesSent = 0;
    }

    private sendChunk(channels: Float32Array[], frames: number): void {
        const timestampUs =
            this.anchorUs + Math.round((this.samplesSent * 1_000_000) / this.sampleRate);
        this.samplesSent += frames;

        const payload = this.encoder.encode(channels, frames);
        const frame = new Uint8Array(BINARY_HEADER_BYTES + payload.byteLength);
        const view = new DataView(frame.buffer);

        view.setUint8(0, PLAYER_AUDIO_MESSAGE_TYPE);
        view.setBigInt64(1, BigInt(timestampUs), false);
        frame.set(payload, BINARY_HEADER_BYTES);

        this.group.broadcastBinary(frame);
    }
}
