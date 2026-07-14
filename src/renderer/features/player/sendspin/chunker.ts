/**
 * Accumulates arbitrary-sized planar quanta (128 frames from the capture
 * worklet) into fixed-size chunks for encoding.
 */
export class Chunker {
    private buffers: Float32Array[];

    private filled = 0;

    constructor(
        private readonly channels: number,
        private readonly framesPerChunk: number,
        private readonly onChunk: (channels: Float32Array[], frames: number) => void,
    ) {
        this.buffers = this.allocate();
    }

    push(quantum: Float32Array[]): void {
        const frames = quantum[0]?.length ?? 0;
        let offset = 0;

        while (offset < frames) {
            const take = Math.min(frames - offset, this.framesPerChunk - this.filled);

            for (let channel = 0; channel < this.channels; channel += 1) {
                const source = quantum[Math.min(channel, quantum.length - 1)];
                this.buffers[channel].set(source.subarray(offset, offset + take), this.filled);
            }

            this.filled += take;
            offset += take;

            if (this.filled === this.framesPerChunk) {
                this.onChunk(this.buffers, this.framesPerChunk);
                this.buffers = this.allocate();
                this.filled = 0;
            }
        }
    }

    /** Drop any partially-filled chunk (seek/pause). */
    reset(): void {
        this.filled = 0;
    }

    private allocate(): Float32Array[] {
        return Array.from({ length: this.channels }, () => new Float32Array(this.framesPerChunk));
    }
}
