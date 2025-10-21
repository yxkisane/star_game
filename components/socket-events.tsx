"use client";
import { useEffect, useRef } from 'react';
import { getSocket, getClientId } from '@/lib/socket';
import { useAppDispatch } from '@/lib/store';
import { setPlayer } from '@/state/playerSlice';
import { setRoom, updatePlayers, setPositions, setNodeLabels, resetRoom } from '@/state/roomSlice';
import { setMap } from '@/state/gameSlice';
import { useRouter } from 'next/navigation';
import type { PlayerSummary, Stats, MapData, ItemStack, RoomSettings } from '@/lib/types';

type RoomUpdatePayload = {
  id: string;
  code: string;
  owner: string;
  status: 'lobby' | 'game' | string;
  turn?: number;
  activePlayerId?: string;
  stats?: Record<string, Stats>;
  tradeLogs?: Array<{ id: string; ts: number; type: 'coins'|'item'; from: string; to: string; amount?: number; item?: ItemStack }>;
  equipped?: Record<string, { weapon?: ItemStack | null; armors?: Record<string, ItemStack | null> }>;
  players?: PlayerSummary[];
  positions?: Record<string, string>;
  map?: MapData | null;
  nodeLabels?: Record<string, string>;
  settings?: RoomSettings | null;
  quests?: Array<{ id: string; type?: string; name?: string; intro?: string | null; conditions?: string | null; completed?: boolean }>;
};

export default function SocketEvents() {
  const dispatch = useAppDispatch();
  const triedAutoJoin = useRef(false);
  const router = useRouter();

  useEffect(() => {
  const socket = getSocket();
  const sAny = socket as unknown as { __listenersAttached?: boolean };
  if (sAny.__listenersAttached) return;
  sAny.__listenersAttached = true;

    socket.on('connect', () => {
      const cid = getClientId();
      dispatch(setPlayer({ id: cid || socket.id }));
      // Auto rejoin by saved invite code
      if (!triedAutoJoin.current) {
        triedAutoJoin.current = true;
        try {
          const code = typeof window !== 'undefined' ? localStorage.getItem('room.code') : null;
          const name = (typeof window !== 'undefined' ? localStorage.getItem('nickname') : null) || 'Player';
          if (code) {
            socket.emit('room:join', { code, name, clientId: getClientId() || undefined }, (res: { ok?: boolean; roomId?: string; error?: string }) => {
              if (res && res.ok) {
                // minimal store sync; full sync will come via room:update
                dispatch(setRoom({ id: res.roomId }));
              } else if (res && res.error) {
                // invalid code, clear persistence and reset state
                try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
                dispatch(resetRoom());
              }
            });
          }
        } catch {}
      }
    });
    socket.on('room:update', (state: RoomUpdatePayload) => {
      // 持久化房间信息，确保刷新后可自动重连
      try {
        if (state?.id) localStorage.setItem('room.id', state.id);
        if (state?.code) localStorage.setItem('room.code', state.code);
      } catch {}
  dispatch(setRoom({ id: state.id, code: state.code, owner: state.owner, status: state.status === 'game' ? 'in_game' : 'in_lobby', turn: state.turn, activePlayerId: state.activePlayerId, stats: state.stats, tradeLogs: state.tradeLogs, equipped: state.equipped, settings: state.settings || undefined, quests: state.quests || [] }));
      dispatch(updatePlayers(state.players || []));
      dispatch(setPositions(state.positions));
      // 无论是否存在都设置，以便在结束游戏时清空 map
      dispatch(setMap(state.map || undefined));
      dispatch(setNodeLabels(state.nodeLabels || {}));
      if (state.status === 'game') {
        const to = (state.settings && (state.settings as RoomSettings).scriptId) ? '/game/script' : '/game';
        router.push(to);
      }
    });
    socket.on('room:kicked', () => {
      try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
      dispatch(resetRoom());
    });
    socket.on('room:closed', () => {
      try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
      dispatch(resetRoom());
    });

    return () => {
      socket.off('connect');
      socket.off('room:update');
      socket.off('room:kicked');
    socket.off('room:closed');
    sAny.__listenersAttached = false;
    };
  }, [dispatch, router]);

  return null;
}
