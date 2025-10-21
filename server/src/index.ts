import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import http from 'http';
import cors from 'cors';
import { Server as IOServer } from 'socket.io';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import type { Request, Response } from 'express';
import { typeDefs, resolvers } from './schema.js';
import { createRoomManager } from './roomManager.js';
import type { ApiAck, RoomSettings } from './shared/types.js';

const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;

async function main() {
  const app = express();
  // CORS: configurable via CORS_ORIGINS (comma-separated) or '*' for all; default allow localhost:3000
  const rawCors = process.env.CORS_ORIGINS;
  const corsOrigin: any = (() => {
    if (!rawCors) return ['http://localhost:3000'];
    const v = rawCors.trim();
    if (v === '*') return true;
    return v.split(',').map(s => s.trim()).filter(Boolean);
  })();
  app.use(cors({ origin: corsOrigin, credentials: true }));
  app.use(express.json({ limit: '15mb' }));
  // static hosting for uploads (stable path + backward compatibility)
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  // Primary uploads dir: env override -> cwd/uploads -> repo-root/uploads
  const primaryUploads = (() => {
    const envDir = process.env.UPLOADS_DIR;
    if (envDir && envDir.trim()) return path.resolve(envDir);
    // Prefer project root uploads (process.cwd points to app root in most setups)
    return path.resolve(process.cwd(), 'uploads');
  })();
  const legacyCandidates = [
    // Old compiled layout when start script pointed to dist/server/src/index.js
    path.resolve(__dirname, '..', 'uploads'),          // <repo>/server/uploads
    path.resolve(__dirname, 'uploads'),                // <repo>/server/dist/uploads (unlikely but safe)
    path.resolve(__dirname, 'server', 'uploads'),      // <repo>/server/dist/server/uploads
    path.resolve(process.cwd(), 'server', 'uploads'),  // <repo>/server/uploads from cwd
  ];
  // Ensure primary exists
  if (!fs.existsSync(primaryUploads)) fs.mkdirSync(primaryUploads, { recursive: true });
  // Mount static for primary first
  app.use('/uploads', express.static(primaryUploads));
  // Mount legacy locations for already-saved files (best-effort)
  for (const p of legacyCandidates) {
    const abs = path.resolve(p);
    if (abs === primaryUploads) continue;
    if (fs.existsSync(abs)) {
      app.use('/uploads', express.static(abs));
    }
  }
  const httpServer = http.createServer(app);

  // Socket.io
  const io = new IOServer(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
      methods: ['GET', 'POST']
    }
  });

  const rooms = createRoomManager(io);

  io.on('connection', (socket) => {
    socket.on('room:create', (payload: { ownerName?: string; clientId?: string } | undefined, cb: (res: ApiAck) => void) => {
      try {
  const ownerName = payload?.ownerName || 'Player';
  const room = rooms.createRoom();
  // creator joins immediately
  const info = rooms.joinByCode(room.code, socket.id, ownerName, payload?.clientId);
  socket.join(room.id);
  // ensure the creator receives the latest state
  io.to(room.id).emit('room:update', rooms.getRoomState(room.id));
        cb?.({ ok: true, roomId: room.id, code: room.code, playerId: info.playerId, state: rooms.getRoomState(room.id) });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('room:join', ({ code, name, clientId }: { code: string; name?: string; clientId?: string }, cb: (res: ApiAck) => void) => {
      try {
        const info = rooms.joinByCode(code, socket.id, name || 'Player', clientId);
        socket.join(info.roomId);
  // ensure the joiner receives the latest state
  io.to(info.roomId).emit('room:update', rooms.getRoomState(info.roomId));
        cb?.({ ok: true, roomId: info.roomId, playerId: info.playerId, state: rooms.getRoomState(info.roomId) });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('room:selectClass', ({ roomId, cls }: { roomId: string; cls: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.selectClass(roomId, socket.id, cls);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:selectCharacter', async ({ roomId, charId }: { roomId: string; charId: string }, cb: (res: ApiAck) => void) => {
      try {
        await (rooms as unknown as { selectCharacter: (roomId: string, socketId: string, charId: string) => Promise<void> }).selectCharacter(roomId, socket.id, charId);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('room:rename', ({ roomId, name }: { roomId: string; name: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.rename(roomId, socket.id, name);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('room:ready', ({ roomId, ready }: { roomId: string; ready: boolean }, cb: (res: ApiAck) => void) => {
      try {
        rooms.setReady(roomId, socket.id, !!ready);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('room:start', ({ roomId }: { roomId: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.startGame(roomId, socket.id);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:setSettings', ({ roomId, patch }: { roomId: string; patch: Partial<RoomSettings> }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { setSettings: (roomId: string, socketId: string, patch: Partial<RoomSettings>) => void }).setSettings(roomId, socket.id, patch || {});
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:setInitCoins', ({ roomId, value }: { roomId: string; value: number }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { setInitCoins: (roomId: string, socketId: string, value: number) => void }).setInitCoins(roomId, socket.id, Number(value));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:end', ({ roomId }: { roomId: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.endGame(roomId, socket.id);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('game:move', ({ roomId, to }: { roomId: string; to: string }, cb: (res: ApiAck) => void) => {
      try {
    rooms.moveTo(roomId, socket.id, to);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:nextTurn', ({ roomId }: { roomId: string }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { nextTurn: (roomId: string, socketId: string) => void }).nextTurn(roomId, socket.id);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:shopBuy', ({ roomId, itemIndex }: { roomId: string; itemIndex: number }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { shopBuy: (roomId: string, socketId: string, idx: number) => void }).shopBuy(roomId, socket.id, Number(itemIndex));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('game:sellItem', ({ roomId, itemIndex, count }: { roomId: string; itemIndex: number; count?: number }, cb: (res: ApiAck) => void) => {
      try {
    (rooms as unknown as { sellItem: (roomId: string, socketId: string, idx: number, count: number) => void }).sellItem(roomId, socket.id, Number(itemIndex), Number(count || 1));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:sellItems', ({ roomId, entries }: { roomId: string; entries: Array<{ index: number; count?: number }> }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { sellItems: (roomId: string, socketId: string, entries: Array<{ index: number; count?: number }>) => void }).sellItems(roomId, socket.id, Array.isArray(entries) ? entries : []);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

  socket.on('game:transferItem', ({ roomId, toPlayerId, itemIndex, count }: { roomId: string; toPlayerId: string; itemIndex: number; count?: number }, cb: (res: ApiAck) => void) => {
      try {
    (rooms as unknown as { transferItem: (roomId: string, socketId: string, toPlayerId: string, idx: number, count: number) => void }).transferItem(roomId, socket.id, toPlayerId, Number(itemIndex), Number(count || 1));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:transferItems', ({ roomId, toPlayerId, entries }: { roomId: string; toPlayerId: string; entries: Array<{ index: number; count?: number }> }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { transferItems: (roomId: string, socketId: string, toPlayerId: string, entries: Array<{ index: number; count?: number }>) => void }).transferItems(roomId, socket.id, toPlayerId, Array.isArray(entries) ? entries : []);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:transferCoins', ({ roomId, toPlayerId, amount }: { roomId: string; toPlayerId: string; amount: number }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { transferCoins: (roomId: string, socketId: string, toPlayerId: string, amount: number) => void }).transferCoins(roomId, socket.id, toPlayerId, Number(amount));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    // 撤销交易功能已移除: 保留注释以便未来必要时恢复

    socket.on('game:useItem', ({ roomId, itemIndex, toPlayerId }: { roomId: string; itemIndex: number; toPlayerId?: string }, cb: (res: ApiAck & { delta?: { attrsDelta?: Record<string, number>; coinsDelta?: number }; coinsDelta?: number }) => void) => {
      try {
        const ret = (rooms as unknown as { useItem: (roomId: string, socketId: string, idx: number, toPlayerId?: string) => { attrsDelta?: Record<string, number>; coinsDelta?: number } | void }).useItem(roomId, socket.id, Number(itemIndex), toPlayerId) as { attrsDelta?: Record<string, number>; coinsDelta?: number } | void;
        const delta = ret ? { attrsDelta: ret.attrsDelta || undefined, coinsDelta: ret.coinsDelta || 0 } : undefined;
        cb?.({ ok: true, delta, coinsDelta: delta?.coinsDelta });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:equipItem', ({ roomId, itemIndex }: { roomId: string; itemIndex: number }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { equipItem: (roomId: string, socketId: string, idx: number) => void }).equipItem(roomId, socket.id, Number(itemIndex));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:unequipItem', ({ roomId, slot }: { roomId: string; slot: string }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { unequipItem: (roomId: string, socketId: string, slot: string) => void }).unequipItem(roomId, socket.id, String(slot));
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:endStep', ({ roomId }: { roomId: string }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { endStep: (roomId: string, socketId: string) => void }).endStep(roomId, socket.id);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('game:askHelp', ({ roomId, toPlayerId }: { roomId: string; toPlayerId?: string }, cb: (res: ApiAck) => void) => {
      try {
        (rooms as unknown as { askHelp: (roomId: string, socketId: string, toPlayerId?: string) => void }).askHelp(roomId, socket.id, toPlayerId);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    // 客户端刷新后用于同步当前 AP 与挂起交互（如果有）
    socket.on('game:sync', ({ roomId }: { roomId: string }, cb: (res: ApiAck & { ap?: number; interaction?: any }) => void) => {
      try {
        const ret = (rooms as unknown as { syncForPlayer: (roomId: string, playerOrSocketId: string) => { ap: number; interaction: any } }).syncForPlayer(roomId, socket.id);
        cb?.({ ok: true, ap: ret.ap, interaction: ret.interaction });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:leave', ({ roomId }: { roomId: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.leave(roomId, socket.id);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:kick', ({ roomId, targetId }: { roomId: string; targetId: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.kick(roomId, socket.id, targetId);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('room:disband', ({ roomId }: { roomId: string }, cb: (res: ApiAck) => void) => {
      try {
        rooms.disband(roomId, socket.id);
        cb?.({ ok: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        cb?.({ ok: false, error: msg });
      }
    });

    socket.on('disconnect', () => {
      rooms.onDisconnect(socket.id);
    });
  });

  // GraphQL
  const apollo = new ApolloServer({ typeDefs, resolvers });
  await apollo.start();
  app.use('/graphql', express.json(), expressMiddleware(apollo));

  // Simple base64 image upload endpoint (avatar/card crops)
  app.post('/upload-base64', async (req: Request<Record<string, never>, Record<string, never>, { dataUrl?: string; type?: string }>, res: Response) => {
    try {
      const { dataUrl, type } = req.body || {};
      if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        return res.status(400).json({ ok: false, error: '无效的图片数据' });
      }
      const m = /^data:(image\/(png|jpeg|jpg|webp));base64,(.+)$/i.exec(dataUrl);
      if (!m) return res.status(400).json({ ok: false, error: '仅支持 PNG/JPEG/WebP' });
  // const mime = m[1]; // parsed mime if needed in future
      const ext = m[2].toLowerCase() === 'jpg' ? 'jpg' : m[2].toLowerCase();
      const base64 = m[3];
      const buf = Buffer.from(base64, 'base64');
      const sub = type && typeof type === 'string' ? type.replace(/[^a-z0-9-_]/gi, '') : 'image';
  const dir = path.join(primaryUploads, sub);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const filePath = path.join(dir, filename);
      fs.writeFileSync(filePath, buf);
      const origin = `${req.protocol}://${req.get('host')}`;
      const url = `${origin}/uploads/${sub}/${filename}`;
      return res.json({ ok: true, url });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : '上传失败';
      return res.status(500).json({ ok: false, error: msg });
    }
  });

  app.get('/health', (_req: Request, res: Response) => res.json({ ok: true }));

  httpServer.listen(PORT, () => {
    // Show actual address; avoid hardcoding localhost
    const addr = httpServer.address();
    if (typeof addr === 'object' && addr) {
      const host = addr.address === '::' ? '0.0.0.0' : addr.address;
      console.log(`Server listening on ${host}:${addr.port}`);
    } else {
      console.log(`Server listening on port ${PORT}`);
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
