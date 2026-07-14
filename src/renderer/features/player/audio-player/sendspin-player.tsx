import { useEffect, useMemo } from 'react';

import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { WebPlayer } from '/@/renderer/features/player/audio-player/web-player';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { disposeSendspinOutput, getSendspinOutput } from '/@/renderer/features/player/sendspin';
import { SendspinPlaybackSnapshot } from '/@/renderer/features/player/sendspin/metadata';
import { usePlayerStoreBase, useTimestampStoreBase } from '/@/renderer/store';
import { useSendspinSettings } from '/@/renderer/store/settings.store';
import { useDebouncedCallback } from '/@/shared/hooks/use-debounced-callback';
import { PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

/**
 * Sendspin output backend. Renders the regular WebPlayer in capture mode (all
 * decode/gapless/crossfade logic reused; its DSP chain terminates in the
 * capture worklet instead of the speakers) and binds the player store to the
 * SendspinOutput pipeline that streams to the configured players.
 */
export function SendspinPlayer() {
    const output = useMemo(() => getSendspinOutput(), []);
    const player = usePlayer();
    const sendspin = useSendspinSettings();
    const { webAudio } = useWebAudio();

    // Reconcile sessions with the configured players.
    useEffect(() => {
        output.configure(sendspin.players, sendspin.leadTimeMs);
    }, [output, sendspin]);

    // Feed captured PCM into the streamer.
    useEffect(() => {
        if (webAudio?.capture) {
            output.attachCapture(webAudio.capture);
            return () => output.detachCapture();
        }

        return undefined;
    }, [output, webAudio]);

    // Commands sent back by the players (pause button on a speaker, etc).
    useEffect(() => {
        output.setControllerCommandHandler((command) => {
            switch (command.command) {
                case 'mute': {
                    const muted = usePlayerStoreBase.getState().player.muted;
                    if (command.mute !== undefined && command.mute !== muted) {
                        player.mediaToggleMute();
                    }
                    break;
                }
                case 'next':
                    player.mediaNext();
                    break;
                case 'pause':
                    player.mediaPause();
                    break;
                case 'play':
                    player.mediaPlay();
                    break;
                case 'previous':
                    player.mediaPrevious();
                    break;
                case 'repeat_all':
                    player.setRepeat(PlayerRepeat.ALL);
                    break;
                case 'repeat_off':
                    player.setRepeat(PlayerRepeat.NONE);
                    break;
                case 'repeat_one':
                    player.setRepeat(PlayerRepeat.ONE);
                    break;
                case 'shuffle':
                    player.setShuffle(PlayerShuffle.TRACK);
                    break;
                case 'stop':
                    player.mediaStop();
                    break;
                case 'unshuffle':
                    player.setShuffle(PlayerShuffle.NONE);
                    break;
                case 'volume':
                    if (command.volume !== undefined) {
                        player.setVolume(Math.max(0, Math.min(100, command.volume)));
                    }
                    break;
            }
        });

        return () => {
            output.setControllerCommandHandler(null);
        };
    }, [output, player]);

    // Push initial metadata — and if the backend (re)mounts while the player
    // store already says PLAYING, start the stream immediately instead of
    // waiting for the next status change.
    useEffect(() => {
        const currentSong = usePlayerStoreBase.getState().getCurrentSong();
        output.updateMetadata(currentSong ?? null, buildSnapshot());

        if (usePlayerStoreBase.getState().player.status === PlayerStatus.PLAYING) {
            output.handlePlay();
        }

        return () => {
            disposeSendspinOutput();
        };
    }, [output]);

    const sendMetadata = () => {
        const currentSong = usePlayerStoreBase.getState().getCurrentSong();
        output.updateMetadata(currentSong ?? null, buildSnapshot());
    };

    const debouncedSetVolume = useDebouncedCallback((volume: number) => {
        output.setVolume(volume);
        sendMetadata();
    }, 300);

    usePlayerEvents(
        {
            onCurrentSongChange: (properties) => {
                output.updateMetadata(properties.song ?? null, buildSnapshot());
            },
            // Manual skips flush the (up to LEAD ms of) buffered audio so the
            // change is immediate; gapless auto-advance keeps the stream
            // continuous and never fires these events.
            onMediaNext: () => {
                output.handleSeek();
            },
            onMediaPrev: () => {
                output.handleSeek();
            },
            onPlayerMute: (properties) => {
                output.setMute(properties.muted);
                sendMetadata();
            },
            onPlayerRepeat: () => {
                sendMetadata();
            },
            onPlayerSeekToTimestamp: (properties) => {
                output.handleSeek();
                // The timestamp store lags the seek; anchor progress to the
                // seek target instead of the stale polled position.
                const currentSong = usePlayerStoreBase.getState().getCurrentSong();
                output.updateMetadata(currentSong ?? null, {
                    ...buildSnapshot(),
                    positionMs: properties.timestamp * 1000,
                });
            },
            onPlayerShuffle: () => {
                sendMetadata();
            },
            onPlayerSpeed: () => {
                sendMetadata();
            },
            onPlayerStatus: (properties) => {
                if (properties.status === PlayerStatus.PLAYING) {
                    output.handlePlay();
                } else if (properties.status === PlayerStatus.PAUSED) {
                    output.handlePause();
                } else {
                    output.handleStop();
                }

                sendMetadata();
            },
            onPlayerVolume: (properties) => {
                debouncedSetVolume(properties.volume);
            },
            onQueueCleared: () => {
                output.handleStop();
            },
        },
        [output],
    );

    return <WebPlayer captureMode />;
}

function buildSnapshot(): SendspinPlaybackSnapshot {
    const { muted, repeat, shuffle, speed, status, volume } = usePlayerStoreBase.getState().player;
    const timestamp = useTimestampStoreBase.getState().timestamp;

    return {
        muted,
        playing: status === PlayerStatus.PLAYING,
        positionMs: timestamp * 1000,
        repeat,
        shuffle,
        speed,
        volume,
    };
}
