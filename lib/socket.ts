import { io, Socket } from 'socket.io-client';
import { getWsUrl } from './env';

let socket: Socket | null = null;
let clientId: string | null = null;

function ensureClientId() {
  if (typeof window === 'undefined') return null;
  if (clientId) return clientId;
  try {
    const saved = localStorage.getItem('client.id');
    if (saved) {
      clientId = saved;
    } else {
      // generate a v4-like id (no external dep)
      const rnd = crypto?.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      clientId = rnd;
      localStorage.setItem('client.id', clientId);
    }
  } catch {
    // fallback ephemeral
    clientId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
  return clientId;
}

export function getSocket() {
  if (!socket) {
    const url = getWsUrl();
    socket = io(url, { transports: ['websocket'] });
  }
  return socket;
}

export function getClientId() {
  return ensureClientId();
}
