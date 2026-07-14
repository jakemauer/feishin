import {
    SendspinSession,
    SendspinSessionStatus,
} from '/@/renderer/features/player/sendspin/sendspin-session';
import { sendspinStatusActions } from '/@/renderer/features/player/sendspin/sendspin.store';
import {
    ControllerCommandPayload,
    WireGroupUpdate,
    WireServerMessage,
    WireServerState,
    WireStreamStart,
} from '/@/renderer/features/player/sendspin/types';
import { SendspinPlayerConfig } from '/@/renderer/store/settings.store';

const GROUP_NAME = 'Feishin';

function persistentId(storageKey: string): string {
    try {
        const existing = localStorage.getItem(storageKey);
        if (existing) {
            return existing;
        }

        const generated = crypto.randomUUID();
        localStorage.setItem(storageKey, generated);
        return generated;
    } catch {
        return crypto.randomUUID();
    }
}

/**
 * Coordinates all connected Sendspin player sessions: fan-out of control and
 * audio messages, catch-up for players that (re)connect mid-stream, and
 * group-wide volume/mute.
 */
export class SendspinGroup {
    onCommand: ((command: ControllerCommandPayload) => void) | null = null;

    get activeSessionCount(): number {
        let count = 0;
        for (const session of this.sessions.values()) {
            if (session.isActive) {
                count += 1;
            }
        }
        return count;
    }

    get currentLeadTimeMs(): number {
        return this.leadTimeMs;
    }

    private readonly groupId = persistentId('sendspin_group_id');

    private lastGroupUpdate: null | WireGroupUpdate = null;

    private lastServerState: null | WireServerState = null;

    private lastStreamStart: null | WireStreamStart = null;

    private leadTimeMs = 1000;

    private readonly serverId = persistentId('sendspin_server_id');

    private sessions = new Map<string, SendspinSession>();

    broadcastBinary(frame: Uint8Array): void {
        for (const session of this.sessions.values()) {
            session.sendBinary(frame);
        }
    }

    broadcastJson(message: WireServerMessage): void {
        for (const session of this.sessions.values()) {
            session.sendJson(message);
        }
    }

    /**
     * Reconcile the set of sessions with the enabled players from settings.
     * Existing sessions for unchanged players are left untouched.
     */
    configure(players: SendspinPlayerConfig[], leadTimeMs: number): void {
        this.leadTimeMs = leadTimeMs;

        const wanted = new Map(players.filter((p) => p.enabled).map((p) => [p.id, p]));

        for (const [id, session] of this.sessions) {
            const target = wanted.get(id);
            const changed =
                target &&
                (target.host !== session.config.host ||
                    target.port !== session.config.port ||
                    target.path !== session.config.path);

            if (!target || changed) {
                session.dispose();
                this.sessions.delete(id);
                sendspinStatusActions().removePlayerStatus(id);
            }
        }

        for (const [id, player] of wanted) {
            if (this.sessions.has(id)) {
                continue;
            }

            const session = new SendspinSession(
                {
                    host: player.host,
                    id: player.id,
                    leadTimeMs,
                    name: player.name,
                    path: player.path,
                    port: player.port,
                    serverId: this.serverId,
                    serverName: GROUP_NAME,
                },
                {
                    getCatchUpMessages: () => this.getCatchUpMessages(),
                    onActive: (s) => {
                        // Catch-up messages (sent by the session right after
                        // this callback) include the current stream/start, so
                        // the session may receive audio from now on.
                        if (this.lastStreamStart) {
                            s.streamReady = true;
                        }
                    },
                    onClientStateChange: () => {},
                    onCommand: (_s, command) => {
                        this.onCommand?.(command);
                    },
                    onStatusChange: (s, status) => this.publishStatus(s, status),
                },
            );

            this.sessions.set(id, session);
            session.connect();
        }
    }

    dispose(): void {
        for (const [id, session] of this.sessions) {
            session.dispose();
            sendspinStatusActions().removePlayerStatus(id);
        }
        this.sessions.clear();
        this.lastStreamStart = null;
        this.lastGroupUpdate = null;
        this.lastServerState = null;
    }

    sendGroupUpdate(playbackState: 'playing' | 'stopped'): void {
        const message: WireGroupUpdate = {
            payload: {
                group_id: this.groupId,
                group_name: GROUP_NAME,
                playback_state: playbackState,
            },
            type: 'group/update',
        };

        this.lastGroupUpdate = message;
        this.broadcastJson(message);
    }

    sendServerState(message: WireServerState): void {
        this.lastServerState = message;
        this.broadcastJson(message);
    }

    sendStreamClear(): void {
        this.broadcastJson({ payload: {}, type: 'stream/clear' });
    }

    sendStreamEnd(): void {
        this.lastStreamStart = null;
        for (const session of this.sessions.values()) {
            session.streamReady = false;
        }
        this.broadcastJson({ payload: {}, type: 'stream/end' });
    }

    sendStreamStart(message: WireStreamStart): void {
        this.lastStreamStart = message;
        this.broadcastJson(message);
        for (const session of this.sessions.values()) {
            if (session.isActive) {
                session.streamReady = true;
            }
        }
    }

    setMuteAll(muted: boolean): void {
        this.broadcastJson({
            payload: { player: { command: 'mute', mute: muted } },
            type: 'server/command',
        });
    }

    setVolumeAll(volume: number): void {
        this.broadcastJson({
            payload: { player: { command: 'volume', volume } },
            type: 'server/command',
        });
    }

    private getCatchUpMessages(): WireServerMessage[] {
        const messages: WireServerMessage[] = [];

        if (this.lastGroupUpdate) {
            messages.push(this.lastGroupUpdate);
        }
        if (this.lastServerState) {
            messages.push(this.lastServerState);
        }
        if (this.lastStreamStart) {
            messages.push(this.lastStreamStart);
        }

        return messages;
    }

    private publishStatus(session: SendspinSession, status: SendspinSessionStatus): void {
        sendspinStatusActions().setPlayerStatus(session.config.id, {
            name: session.config.name,
            status,
        });
    }
}
