import Bonjour from 'bonjour-service';
import { ipcMain } from 'electron';

import { DiscoveredSendspinPlayer } from '/@/shared/types/types';

export type SendspinDiscoveryEvent = {
    event: 'down' | 'up';
    player: DiscoveredSendspinPlayer;
};

type MdnsService = {
    addresses?: string[];
    host: string;
    name: string;
    port: number;
    txt?: Record<string, string>;
};

function toPlayer(service: MdnsService): DiscoveredSendspinPlayer {
    const txt = (service.txt ?? {}) as Record<string, string>;

    return {
        addresses: service.addresses ?? [],
        host: service.host,
        name: txt.name || service.name,
        path: txt.path || '/sendspin',
        port: service.port,
    };
}

// Long-lived mDNS browse for Sendspin players (_sendspin._tcp). The renderer
// opens a MessagePort per discovery session; the browser runs until the port
// closes (i.e. the settings UI unmounts).
ipcMain.on('sendspin-discover', (ev) => {
    if (ev.ports.length === 0) {
        throw new Error('Expected a port to stream sendspin discovery results');
    }

    const port = ev.ports[0];
    const bonjour = new Bonjour();
    const browser = bonjour.find({ protocol: 'tcp', type: 'sendspin' });

    browser.on('up', (service: MdnsService) => {
        const message: SendspinDiscoveryEvent = { event: 'up', player: toPlayer(service) };
        port.postMessage(message);
    });

    browser.on('down', (service: MdnsService) => {
        const message: SendspinDiscoveryEvent = { event: 'down', player: toPlayer(service) };
        port.postMessage(message);
    });

    port.on('close', () => {
        browser.stop();
        bonjour.destroy();
    });

    port.start();
});
