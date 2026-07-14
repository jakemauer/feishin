import type { SupportedFormat } from '@sendspin/sendspin-js';

import { masterClockUs } from '/@/renderer/features/player/sendspin/clock';
import {
    ControllerCommandPayload,
    WireClientMessage,
    WireClientState,
    WireServerMessage,
} from '/@/renderer/features/player/sendspin/types';
import { LogCategory, logFn } from '/@/renderer/utils/logger';

const HELLO_TIMEOUT_MS = 10_000;
const RECONNECT_BASE_DELAY_MS = 1_000;
const RECONNECT_MAX_DELAY_MS = 15_000;

const SERVER_ROLES = ['player@v1', 'controller@v1', 'metadata@v1'];

export interface SendspinClientInfo {
    bufferCapacity: null | number;
    clientId: null | string;
    minBufferMs: null | number;
    muted: boolean | null;
    name: null | string;
    requiredLeadTimeMs: null | number;
    staticDelayMs: null | number;
    supportedFormats: SupportedFormat[];
    volume: null | number;
}

export interface SendspinSessionCallbacks {
    /** Server messages replayed to a session right after its handshake completes. */
    getCatchUpMessages: () => WireServerMessage[];
    onActive: (session: SendspinSession) => void;
    onClientStateChange: (session: SendspinSession) => void;
    onCommand: (session: SendspinSession, command: ControllerCommandPayload) => void;
    onStatusChange: (session: SendspinSession, status: SendspinSessionStatus) => void;
}

export interface SendspinSessionConfig {
    host: string;
    id: string;
    leadTimeMs: number;
    name: string;
    path: string;
    port: number;
    serverId: string;
    serverName: string;
}

export type SendspinSessionStatus = 'connected' | 'connecting' | 'disconnected' | 'error';

/**
 * One outbound connection to a Sendspin player (server-initiated mode).
 * Implements the source side of the protocol handshake and time sync:
 * the player still speaks first with client/hello, we answer with
 * server/hello and then reply to every client/time immediately.
 */
export class SendspinSession {
    readonly client: SendspinClientInfo = {
        bufferCapacity: null,
        clientId: null,
        minBufferMs: null,
        muted: null,
        name: null,
        requiredLeadTimeMs: null,
        staticDelayMs: null,
        supportedFormats: [],
        volume: null,
    };

    readonly config: SendspinSessionConfig;

    /** Set by the group once the current stream/start has been sent to this session. */
    streamReady = false;

    get currentStatus(): SendspinSessionStatus {
        return this.status;
    }

    get isActive(): boolean {
        return this.status === 'connected';
    }

    private readonly callbacks: SendspinSessionCallbacks;

    private disposed = false;

    private helloTimeout: null | ReturnType<typeof setTimeout> = null;

    private reconnectAttempts = 0;

    private reconnectTimeout: null | ReturnType<typeof setTimeout> = null;

    private status: SendspinSessionStatus = 'disconnected';

    private suppressReconnect = false;

    private ws: null | WebSocket = null;

    constructor(config: SendspinSessionConfig, callbacks: SendspinSessionCallbacks) {
        this.config = config;
        this.callbacks = callbacks;
    }

    connect(): void {
        if (this.disposed || this.ws) {
            return;
        }

        this.setStatus('connecting');

        const path = this.config.path.startsWith('/') ? this.config.path : `/${this.config.path}`;
        const url = `ws://${this.config.host}:${this.config.port}${path}`;

        let ws: WebSocket;
        try {
            ws = new WebSocket(url);
        } catch (error) {
            logFn.warn(`Sendspin: failed to open socket to ${url}`, {
                category: LogCategory.PLAYER,
                meta: { error },
            });
            this.setStatus('error');
            this.scheduleReconnect();
            return;
        }

        ws.binaryType = 'arraybuffer';
        this.ws = ws;

        // The player must speak first; if no client/hello arrives the target
        // is likely not a Sendspin player, so give up and retry later.
        this.helloTimeout = setTimeout(() => {
            logFn.warn(`Sendspin: no client/hello from ${url} within ${HELLO_TIMEOUT_MS}ms`, {
                category: LogCategory.PLAYER,
            });
            ws.close();
        }, HELLO_TIMEOUT_MS);

        ws.onmessage = (event) => {
            if (typeof event.data === 'string') {
                this.handleTextMessage(event.data);
            }
        };

        ws.onerror = () => {
            if (this.status !== 'connected') {
                this.setStatus('error');
            }
        };

        ws.onclose = () => {
            this.clearHelloTimeout();
            this.ws = null;
            this.streamReady = false;

            if (this.status !== 'error') {
                this.setStatus('disconnected');
            }

            if (!this.disposed && !this.suppressReconnect) {
                this.scheduleReconnect();
            }
        };
    }

    dispose(): void {
        this.disposed = true;
        this.clearHelloTimeout();

        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }

        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }

        this.streamReady = false;
        this.setStatus('disconnected');
    }

    sendBinary(frame: Uint8Array): void {
        if (this.isActive && this.streamReady && this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(frame);
        }
    }

    sendJson(message: WireServerMessage): void {
        if (this.isActive && this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(message));
        }
    }

    private clearHelloTimeout(): void {
        if (this.helloTimeout) {
            clearTimeout(this.helloTimeout);
            this.helloTimeout = null;
        }
    }

    private handleClientState(message: WireClientState): void {
        const player = message.payload.player;
        if (!player) {
            return;
        }

        // First client/state is a full snapshot, later ones are deltas.
        if (player.volume !== undefined) this.client.volume = player.volume;
        if (player.muted !== undefined) this.client.muted = player.muted;
        if (player.static_delay_ms !== undefined) {
            this.client.staticDelayMs = player.static_delay_ms;
        }
        if (player.required_lead_time_ms !== undefined) {
            this.client.requiredLeadTimeMs = player.required_lead_time_ms;
        }
        if (player.min_buffer_ms !== undefined) {
            this.client.minBufferMs = player.min_buffer_ms;
        }

        const requiredMs = (this.client.requiredLeadTimeMs ?? 0) + (this.client.minBufferMs ?? 0);
        if (requiredMs > this.config.leadTimeMs) {
            logFn.warn(
                `Sendspin: player "${this.config.name}" needs ${requiredMs}ms lead time but the configured lead time is ${this.config.leadTimeMs}ms; playback may stutter`,
                { category: LogCategory.PLAYER },
            );
        }

        this.callbacks.onClientStateChange(this);
    }

    private handleTextMessage(data: string): void {
        let message: WireClientMessage;
        try {
            message = JSON.parse(data) as WireClientMessage;
        } catch {
            logFn.warn('Sendspin: ignoring malformed message from player', {
                category: LogCategory.PLAYER,
                meta: { data: data.slice(0, 200) },
            });
            return;
        }

        switch (message.type) {
            case 'client/command': {
                this.callbacks.onCommand(this, message.payload.controller);
                break;
            }
            case 'client/goodbye': {
                // Player is leaving deliberately; only reconnect when it
                // expects to come back.
                const reason = message.payload.reason;
                this.suppressReconnect = reason === 'another_server' || reason === 'user_request';
                logFn.info(`Sendspin: player "${this.config.name}" said goodbye (${reason})`, {
                    category: LogCategory.PLAYER,
                });
                break;
            }
            case 'client/hello': {
                this.clearHelloTimeout();

                const payload = message.payload;
                this.client.clientId = payload.client_id;
                this.client.name = payload.name;

                const playerSupport = payload['player@v1_support'];
                this.client.supportedFormats = playerSupport?.supported_formats ?? [];
                this.client.bufferCapacity = playerSupport?.buffer_capacity ?? null;

                const activeRoles = payload.supported_roles.filter((role) =>
                    SERVER_ROLES.includes(role),
                );

                this.sendRaw({
                    payload: {
                        active_roles: activeRoles,
                        connection_reason: 'playback',
                        name: this.config.serverName,
                        server_id: this.config.serverId,
                        version: 1,
                    },
                    type: 'server/hello',
                });

                this.reconnectAttempts = 0;
                this.suppressReconnect = false;
                this.setStatus('connected');
                this.callbacks.onActive(this);

                for (const catchUp of this.callbacks.getCatchUpMessages()) {
                    this.sendJson(catchUp);
                }
                break;
            }
            case 'client/state': {
                this.handleClientState(message);
                break;
            }
            case 'client/time': {
                // Reply synchronously: T2 (receive) and T3 (transmit) are
                // stamped back-to-back from the master clock.
                const serverReceived = masterClockUs();
                this.sendRaw({
                    payload: {
                        client_transmitted: message.payload.client_transmitted,
                        server_received: serverReceived,
                        server_transmitted: masterClockUs(),
                    },
                    type: 'server/time',
                });
                break;
            }
        }
    }

    private scheduleReconnect(): void {
        if (this.reconnectTimeout || this.disposed) {
            return;
        }

        const delay = Math.min(
            RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempts,
            RECONNECT_MAX_DELAY_MS,
        );
        this.reconnectAttempts += 1;

        this.reconnectTimeout = setTimeout(() => {
            this.reconnectTimeout = null;
            this.connect();
        }, delay);
    }

    /** Send regardless of handshake state (used for server/hello and server/time). */
    private sendRaw(message: WireServerMessage): void {
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(message));
        }
    }

    private setStatus(status: SendspinSessionStatus): void {
        if (this.status === status) {
            return;
        }

        this.status = status;
        this.callbacks.onStatusChange(this, status);
    }
}
