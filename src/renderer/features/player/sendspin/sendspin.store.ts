import { createWithEqualityFn } from 'zustand/traditional';

export type SendspinConnectionStatus = 'connected' | 'connecting' | 'disconnected' | 'error';

export interface SendspinPlayerStatus {
    error?: string;
    name: string;
    status: SendspinConnectionStatus;
}

interface SendspinStoreSlice {
    actions: {
        removePlayerStatus: (id: string) => void;
        setPlayerStatus: (id: string, status: SendspinPlayerStatus) => void;
    };
    players: Record<string, SendspinPlayerStatus>;
}

export const useSendspinStatusStore = createWithEqualityFn<SendspinStoreSlice>()((set) => ({
    actions: {
        removePlayerStatus: (id) => {
            set((state) => {
                const players = { ...state.players };
                delete players[id];
                return { players };
            });
        },
        setPlayerStatus: (id, status) => {
            set((state) => ({ players: { ...state.players, [id]: status } }));
        },
    },
    players: {},
}));

export const useSendspinPlayerStatuses = () => useSendspinStatusStore((state) => state.players);

export const sendspinStatusActions = () => useSendspinStatusStore.getState().actions;
