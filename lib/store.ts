import { configureStore } from '@reduxjs/toolkit';
import { useDispatch, useSelector, TypedUseSelectorHook } from 'react-redux';
import roomReducer from '@/state/roomSlice';
import playerReducer from '@/state/playerSlice';
import gameReducer from '@/state/gameSlice';

export const store = configureStore({
  reducer: {
    room: roomReducer,
    player: playerReducer,
  game: gameReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export const useAppDispatch = () => useDispatch<AppDispatch>();
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;
