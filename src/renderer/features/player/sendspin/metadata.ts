import { masterClockUs } from '/@/renderer/features/player/sendspin/clock';
import { WireServerState } from '/@/renderer/features/player/sendspin/types';
import { QueueSong } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle } from '/@/shared/types/types';

export const CONTROLLER_SUPPORTED_COMMANDS = [
    'play',
    'pause',
    'stop',
    'next',
    'previous',
    'volume',
    'mute',
    'repeat_off',
    'repeat_one',
    'repeat_all',
    'shuffle',
    'unshuffle',
];

export interface SendspinPlaybackSnapshot {
    muted: boolean;
    playing: boolean;
    /** Current track position in milliseconds. */
    positionMs: number;
    repeat: PlayerRepeat;
    shuffle: PlayerShuffle;
    speed: number;
    volume: number;
}

const REPEAT_MAP: Record<PlayerRepeat, 'all' | 'off' | 'one'> = {
    [PlayerRepeat.ALL]: 'all',
    [PlayerRepeat.NONE]: 'off',
    [PlayerRepeat.ONE]: 'one',
};

/**
 * Build a full server/state message from the current song and transport
 * state. `metadata.timestamp` anchors `progress` to the master clock so
 * players can extrapolate the live position.
 */
export function buildServerState(
    song: null | QueueSong,
    snapshot: SendspinPlaybackSnapshot,
): WireServerState {
    return {
        payload: {
            controller: {
                muted: snapshot.muted,
                supported_commands: CONTROLLER_SUPPORTED_COMMANDS,
                volume: snapshot.volume,
            },
            metadata: {
                album: song?.album ?? null,
                artist: song ? song.artistName || song.albumArtistName || null : null,
                artwork_url: song?.imageUrl ?? null,
                progress: song
                    ? {
                          playback_speed: snapshot.playing ? Math.round(snapshot.speed * 1000) : 0,
                          track_duration: song.duration ?? 0,
                          track_progress: Math.max(0, Math.round(snapshot.positionMs)),
                      }
                    : null,
                repeat: REPEAT_MAP[snapshot.repeat],
                shuffle: snapshot.shuffle !== PlayerShuffle.NONE,
                timestamp: masterClockUs(),
                title: song?.name ?? null,
                track_number: song?.trackNumber ?? null,
                year: song?.releaseYear ?? null,
            },
        },
        type: 'server/state',
    };
}
