import { ipcRenderer } from 'electron';

import { DiscoveredSendspinPlayer } from '../shared/types/types';

export type SendspinDiscoveryEvent = {
    event: 'down' | 'up';
    player: DiscoveredSendspinPlayer;
};

/**
 * Start a live mDNS browse for Sendspin players. Returns a stop function;
 * the main-process browser shuts down when the port closes.
 */
const discover = (onEvent: (event: SendspinDiscoveryEvent) => void): (() => void) => {
    const { port1: local, port2: remote } = new MessageChannel();

    ipcRenderer.postMessage('sendspin-discover', {}, [remote]);

    local.onmessage = (ev) => {
        onEvent(ev.data);
    };

    return () => {
        local.close();
    };
};

export const sendspin = {
    discover,
};

export type Sendspin = typeof sendspin;
