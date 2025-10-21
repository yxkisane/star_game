import { createSlice, PayloadAction } from '@reduxjs/toolkit';

type MapNode = { id: string; row: number; col: number; type: string };
type MapEdge = { from: string; to: string };
type MapData = { rows: number; nodes: MapNode[]; edges: MapEdge[] };

type GameState = {
  map?: MapData;
};

const initialState: GameState = {};

const gameSlice = createSlice({
  name: 'game',
  initialState,
  reducers: {
    setMap: (state, action: PayloadAction<MapData | undefined>) => ({ ...state, map: action.payload }),
    resetGame: () => initialState,
  },
});

export const { setMap, resetGame } = gameSlice.actions;
export default gameSlice.reducer;
