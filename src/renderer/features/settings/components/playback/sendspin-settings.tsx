import isElectron from 'is-electron';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useSendspinPlayerStatuses } from '/@/renderer/features/player/sendspin/sendspin.store';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    SendspinPlayerConfig,
    useSendspinSettings,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { DiscoveredSendspinPlayer } from '/@/shared/types/types';

const sendspinApi = isElectron() ? window.api.sendspin : null;

function playerId(host: string, port: number, path: string): string {
    return `${host}:${port}${path.startsWith('/') ? path : `/${path}`}`;
}

const STATUS_COLORS: Record<string, string> = {
    connected: 'green',
    connecting: 'yellow',
    disconnected: 'gray',
    error: 'red',
};

export const SendspinSettings = memo(() => {
    const { t } = useTranslation();
    const sendspin = useSendspinSettings();
    const { setSettings } = useSettingsStoreActions();
    const statuses = useSendspinPlayerStatuses();

    const [discovered, setDiscovered] = useState<DiscoveredSendspinPlayer[]>([]);
    const [manualHost, setManualHost] = useState('');
    const [manualPort, setManualPort] = useState<number | string>(8928);

    useEffect(() => {
        if (!sendspinApi) {
            return undefined;
        }

        const stop = sendspinApi.discover((event) => {
            setDiscovered((current) => {
                const id = playerId(event.player.host, event.player.port, event.player.path);
                const without = current.filter((p) => playerId(p.host, p.port, p.path) !== id);

                return event.event === 'up' ? [...without, event.player] : without;
            });
        });

        return stop;
    }, []);

    const updatePlayers = (players: SendspinPlayerConfig[]) => {
        setSettings({ playback: { sendspin: { players } } });
    };

    const addPlayer = (player: Omit<SendspinPlayerConfig, 'enabled' | 'id'>) => {
        const id = playerId(player.host, player.port, player.path);
        if (sendspin.players.some((p) => p.id === id)) {
            return;
        }

        updatePlayers([...sendspin.players, { ...player, enabled: true, id }]);
    };

    const knownIds = new Set(sendspin.players.map((p) => p.id));
    const discoveredNew = discovered.filter((p) => !knownIds.has(playerId(p.host, p.port, p.path)));

    const playersControl = (
        <Stack gap="sm">
            {sendspin.players.length === 0 && (
                <Text isMuted size="sm">
                    {t('setting.sendspinNoPlayers')}
                </Text>
            )}
            {sendspin.players.map((player) => {
                const status = statuses[player.id];

                return (
                    <Group gap="sm" justify="space-between" key={player.id} wrap="nowrap">
                        <Group gap="sm" wrap="nowrap">
                            <Switch
                                checked={player.enabled}
                                onChange={(e) => {
                                    const enabled = e.currentTarget.checked;
                                    updatePlayers(
                                        sendspin.players.map((p) =>
                                            p.id === player.id ? { ...p, enabled } : p,
                                        ),
                                    );
                                }}
                            />
                            <Stack gap={0}>
                                <Text size="sm">{player.name}</Text>
                                <Text isMuted size="xs">
                                    {player.id}
                                </Text>
                            </Stack>
                        </Group>
                        <Group gap="sm" wrap="nowrap">
                            {player.enabled && (
                                <Badge color={STATUS_COLORS[status?.status ?? 'disconnected']}>
                                    {t(
                                        `setting.sendspinStatus_${status?.status ?? 'disconnected'}`,
                                    )}
                                </Badge>
                            )}
                            <Button
                                onClick={() =>
                                    updatePlayers(
                                        sendspin.players.filter((p) => p.id !== player.id),
                                    )
                                }
                                size="compact-sm"
                                variant="default"
                            >
                                {t('common.remove')}
                            </Button>
                        </Group>
                    </Group>
                );
            })}
        </Stack>
    );

    const discoveredControl = (
        <Stack gap="sm">
            {discoveredNew.length === 0 && (
                <Text isMuted size="sm">
                    {t('setting.sendspinNoDiscovered')}
                </Text>
            )}
            {discoveredNew.map((player) => (
                <Group
                    gap="sm"
                    justify="space-between"
                    key={playerId(player.host, player.port, player.path)}
                    wrap="nowrap"
                >
                    <Stack gap={0}>
                        <Text size="sm">{player.name}</Text>
                        <Text isMuted size="xs">
                            {player.host}:{player.port}
                        </Text>
                    </Stack>
                    <Button
                        onClick={() =>
                            addPlayer({
                                host: player.host,
                                name: player.name,
                                path: player.path,
                                port: player.port,
                                source: 'discovered',
                            })
                        }
                        size="compact-sm"
                        variant="default"
                    >
                        {t('common.add')}
                    </Button>
                </Group>
            ))}
        </Stack>
    );

    const manualControl = (
        <Group gap="sm" wrap="nowrap">
            <TextInput
                onChange={(e) => setManualHost(e.currentTarget.value)}
                placeholder={t('setting.sendspinManualHost')}
                value={manualHost}
            />
            <NumberInput
                max={65535}
                min={1}
                onChange={(value) => setManualPort(value)}
                value={manualPort}
            />
            <Button
                disabled={!manualHost || !manualPort}
                onClick={() => {
                    addPlayer({
                        host: manualHost.trim(),
                        name: manualHost.trim(),
                        path: '/sendspin',
                        port: Number(manualPort),
                        source: 'manual',
                    });
                    setManualHost('');
                }}
                size="compact-md"
                variant="default"
            >
                {t('common.add')}
            </Button>
        </Group>
    );

    const options: SettingOption[] = [
        {
            control: playersControl,
            description: t('setting.sendspinPlayers', { context: 'description' }),
            title: t('setting.sendspinPlayers'),
        },
        {
            control: discoveredControl,
            description: t('setting.sendspinDiscovered', { context: 'description' }),
            isHidden: !isElectron(),
            title: t('setting.sendspinDiscovered'),
        },
        {
            control: manualControl,
            description: t('setting.sendspinManual', { context: 'description' }),
            title: t('setting.sendspinManual'),
        },
        {
            control: (
                <NumberInput
                    max={5000}
                    min={100}
                    onBlur={(e) => {
                        const leadTimeMs = Number(e.currentTarget.value);
                        if (Number.isFinite(leadTimeMs) && leadTimeMs > 0) {
                            setSettings({ playback: { sendspin: { leadTimeMs } } });
                        }
                    }}
                    step={50}
                    value={sendspin.leadTimeMs}
                />
            ),
            description: t('setting.sendspinLeadTime', { context: 'description' }),
            title: t('setting.sendspinLeadTime'),
        },
    ];

    return <SettingsSection options={options} title={t('page.setting.sendspin')} />;
});
