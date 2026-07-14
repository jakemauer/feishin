import {
    buildServerState,
    SendspinPlaybackSnapshot,
} from '/@/renderer/features/player/sendspin/metadata';
import { PcmEncoder } from '/@/renderer/features/player/sendspin/pcm-encoder';
import { SendspinGroup } from '/@/renderer/features/player/sendspin/sendspin-group';
import { SendspinStreamer } from '/@/renderer/features/player/sendspin/streamer';
import { ControllerCommandPayload } from '/@/renderer/features/player/sendspin/types';
import { SendspinPlayerConfig } from '/@/renderer/store/settings.store';
import { QueueSong } from '/@/shared/types/domain-types';

export const SENDSPIN_SAMPLE_RATE = 48_000;
const CHANNELS = 2;
/** 20ms chunks at 48kHz. */
const FRAMES_PER_CHUNK = 960;

/**
 * Facade that owns the Sendspin source pipeline (sessions, stream pacing,
 * metadata). Framework-free; the SendspinPlayer wrapper component binds it to
 * the player store and the Web Audio capture node.
 */
export class SendspinOutput {
    private captureNode: AudioWorkletNode | null = null;

    private controllerCommandHandler: ((command: ControllerCommandPayload) => void) | null = null;

    private readonly group = new SendspinGroup();

    private readonly streamer = new SendspinStreamer(
        this.group,
        new PcmEncoder(SENDSPIN_SAMPLE_RATE, CHANNELS),
        SENDSPIN_SAMPLE_RATE,
        CHANNELS,
        FRAMES_PER_CHUNK,
    );

    constructor() {
        this.group.onCommand = (command) => {
            this.controllerCommandHandler?.(command);
        };
    }

    attachCapture(node: AudioWorkletNode): void {
        this.detachCapture();
        this.captureNode = node;
        node.port.onmessage = (event: MessageEvent<Float32Array[]>) => {
            this.streamer.onQuanta(event.data);
        };
    }

    configure(players: SendspinPlayerConfig[], leadTimeMs: number): void {
        this.group.configure(players, leadTimeMs);
    }

    detachCapture(): void {
        if (this.captureNode) {
            this.captureNode.port.onmessage = null;
            this.captureNode = null;
        }
    }

    dispose(): void {
        this.streamer.end();
        this.detachCapture();
        this.group.dispose();
    }

    handlePause(): void {
        this.streamer.pause();
        this.group.sendGroupUpdate('stopped');
    }

    handlePlay(): void {
        if (this.streamer.isStreaming) {
            this.streamer.resume();
        } else {
            this.streamer.start();
        }

        this.group.sendGroupUpdate('playing');
    }

    /** Seek or manual track skip: flush buffered audio, restart the timeline. */
    handleSeek(): void {
        if (this.streamer.isStreaming && this.streamer.isPlaying) {
            this.streamer.clearAndReanchor();
        }
    }

    handleStop(): void {
        this.streamer.end();
        this.group.sendGroupUpdate('stopped');
    }

    setControllerCommandHandler(
        handler: ((command: ControllerCommandPayload) => void) | null,
    ): void {
        this.controllerCommandHandler = handler;
    }

    setMute(muted: boolean): void {
        this.group.setMuteAll(muted);
    }

    setVolume(volume: number): void {
        this.group.setVolumeAll(volume);
    }

    updateMetadata(song: null | QueueSong, snapshot: SendspinPlaybackSnapshot): void {
        this.group.sendServerState(buildServerState(song, snapshot));
    }
}

let instance: null | SendspinOutput = null;

export function disposeSendspinOutput(): void {
    instance?.dispose();
    instance = null;
}

export function getSendspinOutput(): SendspinOutput {
    if (!instance) {
        instance = new SendspinOutput();
    }

    return instance;
}
