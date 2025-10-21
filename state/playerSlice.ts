import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type PlayerState = {
  id?: string;
  name?: string;
  cls?: string;
  ready?: boolean;
};

const initialState: PlayerState = {};

const playerSlice = createSlice({
  name: 'player',
  initialState,
  reducers: {
    setPlayer: (state, action: PayloadAction<Partial<PlayerState>>) => {
      return { ...state, ...action.payload };
    },
    resetPlayer() {
      return initialState;
    },
  },
});

export const { setPlayer, resetPlayer } = playerSlice.actions;
export default playerSlice.reducer;
