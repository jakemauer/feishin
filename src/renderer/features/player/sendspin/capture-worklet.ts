export const CAPTURE_WORKLET_NAME = 'feishin-sendspin-capture';

/**
 * The processor copies each 128-frame render quantum to the main thread and
 * outputs silence, so it can terminate the DSP chain in place of
 * context.destination without producing local audio. It is defined as a
 * source string served from a Blob URL, which keeps the worklet working under
 * both electron-vite and the plain web build without any asset config.
 */
const CAPTURE_WORKLET_SOURCE = `
class FeishinSendspinCaptureProcessor extends AudioWorkletProcessor {
    process(inputs) {
        const input = inputs[0];

        if (input && input.length > 0 && input[0].length > 0) {
            const channels = input.map((channel) => {
                const copy = new Float32Array(channel.length);
                copy.set(channel);
                return copy;
            });

            this.port.postMessage(channels, channels.map((channel) => channel.buffer));
        }

        // Outputs are intentionally left silent.
        return true;
    }
}

registerProcessor('${CAPTURE_WORKLET_NAME}', FeishinSendspinCaptureProcessor);
`;

let workletUrl: null | string = null;

/**
 * Load the capture worklet into the given context and return a stereo capture
 * node. Wire it as: dspChain -> captureNode -> context.destination (the node
 * outputs silence; connecting it to the destination just keeps it pulled).
 */
export async function createCaptureNode(context: AudioContext): Promise<AudioWorkletNode> {
    await context.audioWorklet.addModule(getCaptureWorkletUrl());

    return new AudioWorkletNode(context, CAPTURE_WORKLET_NAME, {
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
    });
}

function getCaptureWorkletUrl(): string {
    if (!workletUrl) {
        workletUrl = URL.createObjectURL(
            new Blob([CAPTURE_WORKLET_SOURCE], { type: 'application/javascript' }),
        );
    }

    return workletUrl;
}
