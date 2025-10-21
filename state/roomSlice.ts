import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { PlayerSummary, Stats, RoomSettings, MapData, ItemStack } from '@/lib/types';

type UIRoomState = {
  id?: string;
  code?: string;
  owner?: string;
  players: PlayerSummary[];
  status: 'idle' | 'in_lobby' | 'in_game';
  settings?: RoomSettings;
  map?: MapData;
  positions?: Record<string, string>;
  nodeLabels?: Record<string, string>;
  turn?: number;
  activePlayerId?: string;
  stats?: Record<string, Stats>;
  tradeLogs?: Array<{ id: string; ts: number; type?: 'coins'|'item'|string; from?: string; to?: string; amount?: number; item?: ItemStack; msg?: string }>;
  equipped?: Record<string, { weapon?: ItemStack | null; armors?: Record<string, ItemStack | null> }>;
  quests?: Array<{ id: string; type?: string; name?: string; intro?: string | null; conditions?: string | null; completed?: boolean }>;
};

const initialState: UIRoomState = { players: [], status: 'idle' };

const roomSlice = createSlice({
  name: 'room',
  initialState,
  reducers: {
  setRoom: (state, action: PayloadAction<Partial<UIRoomState>>) => ({
      ...state,
      ...action.payload,
      status: (action.payload.status ?? state.status) || 'in_lobby',
    }),
  updatePlayers: (state, action: PayloadAction<PlayerSummary[]>) => ({
      ...state,
      players: action.payload,
    }),
    setPositions: (state, action: PayloadAction<Record<string, string> | undefined>) => ({
      ...state,
      positions: action.payload,
    }),
    setNodeLabels: (state, action: PayloadAction<Record<string, string> | undefined>) => ({
      ...state,
      nodeLabels: action.payload || {},
    }),
  setStatus: (state, action: PayloadAction<UIRoomState['status']>) => ({
      ...state,
      status: action.payload,
    }),
    resetRoom() {
      return initialState;
    },
  },
});

export const { setRoom, updatePlayers, setPositions, setNodeLabels, setStatus, resetRoom } = roomSlice.actions;
export default roomSlice.reducer;
