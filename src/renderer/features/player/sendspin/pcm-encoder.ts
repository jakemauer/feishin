import { WireStreamStart } from '/@/renderer/features/player/sendspin/types';

/**
 * Encodes planar Float32 PCM into one Sendspin codec frame per chunk.
 * Seam for adding an Opus encoder (WebCodecs AudioEncoder) later.
 */
export interface ChunkEncoder {
    encode(channels: Float32Array[], frames: number): Uint8Array;
    streamStartPayload(): WireStreamStart['payload']['player'];
}

export class PcmEncoder implements ChunkEncoder {
    constructor(
        private readonly sampleRate: number,
        private readonly channels: number,
    ) {}

    /** Interleaved little-endian signed 16-bit PCM. */
    encode(channels: Float32Array[], frames: number): Uint8Array {
        const out = new Uint8Array(frames * this.channels * 2);
        const view = new DataView(out.buffer);

        for (let frame = 0; frame < frames; frame += 1) {
            for (let channel = 0; channel < this.channels; channel += 1) {
                // Mono input is duplicated across missing channels.
                const source = channels[Math.min(channel, channels.length - 1)];
                const sample = Math.max(-1, Math.min(1, source?.[frame] ?? 0));
                const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
                view.setInt16((frame * this.channels + channel) * 2, int16, true);
            }
        }

        return out;
    }

    streamStartPayload(): WireStreamStart['payload']['player'] {
        return {
            bit_depth: 16,
            channels: this.channels,
            codec: 'pcm',
            sample_rate: this.sampleRate,
        };
    }
}
