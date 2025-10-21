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
import { typeDefs, resolvers } from './schema.js';
import { createRoomManager } from './roomManager.js';
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
async function main() {
    const app = express();
    // CORS: configurable via CORS_ORIGINS (comma-separated) or '*' for all; default allow localhost:3000
    const rawCors = process.env.CORS_ORIGINS;
    const corsOrigin = (() => {
        if (!rawCors)
            return ['http://localhost:3000'];
        const v = rawCors.trim();
        if (v === '*')
            return true;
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
        if (envDir && envDir.trim())
            return path.resolve(envDir);
        // Prefer project root uploads (process.cwd points to app root in most setups)
        return path.resolve(process.cwd(), 'uploads');
    })();
    const legacyCandidates = [
        // Old compiled layout when start script pointed to dist/server/src/index.js
        path.resolve(__dirname, '..', 'uploads'), // <repo>/server/uploads
        path.resolve(__dirname, 'uploads'), // <repo>/server/dist/uploads (unlikely but safe)
        path.resolve(__dirname, 'server', 'uploads'), // <repo>/server/dist/server/uploads
        path.resolve(process.cwd(), 'server', 'uploads'), // <repo>/server/uploads from cwd
    ];
    // Ensure primary exists
    if (!fs.existsSync(primaryUploads))
        fs.mkdirSync(primaryUploads, { recursive: true });
    // Mount static for primary first
    app.use('/uploads', express.static(primaryUploads));
    // Mount legacy locations for already-saved files (best-effort)
    for (const p of legacyCandidates) {
        const abs = path.resolve(p);
        if (abs === primaryUploads)
            continue;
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
        socket.on('room:create', (payload, cb) => {
            try {
                const ownerName = payload?.ownerName || 'Player';
                const room = rooms.createRoom();
                // creator joins immediately
                const info = rooms.joinByCode(room.code, socket.id, ownerName, payload?.clientId);
                socket.join(room.id);
                // ensure the creator receives the latest state
                io.to(room.id).emit('room:update', rooms.getRoomState(room.id));
                cb?.({ ok: true, roomId: room.id, code: room.code, playerId: info.playerId, state: rooms.getRoomState(room.id) });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:join', ({ code, name, clientId }, cb) => {
            try {
                const info = rooms.joinByCode(code, socket.id, name || 'Player', clientId);
                socket.join(info.roomId);
                // ensure the joiner receives the latest state
                io.to(info.roomId).emit('room:update', rooms.getRoomState(info.roomId));
                cb?.({ ok: true, roomId: info.roomId, playerId: info.playerId, state: rooms.getRoomState(info.roomId) });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:selectClass', ({ roomId, cls }, cb) => {
            try {
                rooms.selectClass(roomId, socket.id, cls);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:selectCharacter', async ({ roomId, charId }, cb) => {
            try {
                await rooms.selectCharacter(roomId, socket.id, charId);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:rename', ({ roomId, name }, cb) => {
            try {
                rooms.rename(roomId, socket.id, name);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:ready', ({ roomId, ready }, cb) => {
            try {
                rooms.setReady(roomId, socket.id, !!ready);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:start', ({ roomId }, cb) => {
            try {
                rooms.startGame(roomId, socket.id);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:setSettings', ({ roomId, patch }, cb) => {
            try {
                rooms.setSettings(roomId, socket.id, patch || {});
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:setInitCoins', ({ roomId, value }, cb) => {
            try {
                rooms.setInitCoins(roomId, socket.id, Number(value));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:end', ({ roomId }, cb) => {
            try {
                rooms.endGame(roomId, socket.id);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:move', ({ roomId, to }, cb) => {
            try {
                rooms.moveTo(roomId, socket.id, to);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:nextTurn', ({ roomId }, cb) => {
            try {
                rooms.nextTurn(roomId, socket.id);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:shopBuy', ({ roomId, itemIndex }, cb) => {
            try {
                rooms.shopBuy(roomId, socket.id, Number(itemIndex));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:sellItem', ({ roomId, itemIndex, count }, cb) => {
            try {
                rooms.sellItem(roomId, socket.id, Number(itemIndex), Number(count || 1));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:sellItems', ({ roomId, entries }, cb) => {
            try {
                rooms.sellItems(roomId, socket.id, Array.isArray(entries) ? entries : []);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:transferItem', ({ roomId, toPlayerId, itemIndex, count }, cb) => {
            try {
                rooms.transferItem(roomId, socket.id, toPlayerId, Number(itemIndex), Number(count || 1));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:transferItems', ({ roomId, toPlayerId, entries }, cb) => {
            try {
                rooms.transferItems(roomId, socket.id, toPlayerId, Array.isArray(entries) ? entries : []);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:transferCoins', ({ roomId, toPlayerId, amount }, cb) => {
            try {
                rooms.transferCoins(roomId, socket.id, toPlayerId, Number(amount));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        // 撤销交易功能已移除: 保留注释以便未来必要时恢复
        socket.on('game:useItem', ({ roomId, itemIndex, toPlayerId }, cb) => {
            try {
                const ret = rooms.useItem(roomId, socket.id, Number(itemIndex), toPlayerId);
                const delta = ret ? { attrsDelta: ret.attrsDelta || undefined, coinsDelta: ret.coinsDelta || 0 } : undefined;
                cb?.({ ok: true, delta, coinsDelta: delta?.coinsDelta });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:equipItem', ({ roomId, itemIndex }, cb) => {
            try {
                rooms.equipItem(roomId, socket.id, Number(itemIndex));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:unequipItem', ({ roomId, slot }, cb) => {
            try {
                rooms.unequipItem(roomId, socket.id, String(slot));
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:endStep', ({ roomId }, cb) => {
            try {
                rooms.endStep(roomId, socket.id);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('game:askHelp', ({ roomId, toPlayerId }, cb) => {
            try {
                rooms.askHelp(roomId, socket.id, toPlayerId);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        // 客户端刷新后用于同步当前 AP 与挂起交互（如果有）
        socket.on('game:sync', ({ roomId }, cb) => {
            try {
                const ret = rooms.syncForPlayer(roomId, socket.id);
                cb?.({ ok: true, ap: ret.ap, interaction: ret.interaction });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:leave', ({ roomId }, cb) => {
            try {
                rooms.leave(roomId, socket.id);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:kick', ({ roomId, targetId }, cb) => {
            try {
                rooms.kick(roomId, socket.id, targetId);
                cb?.({ ok: true });
            }
            catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                cb?.({ ok: false, error: msg });
            }
        });
        socket.on('room:disband', ({ roomId }, cb) => {
            try {
                rooms.disband(roomId, socket.id);
                cb?.({ ok: true });
            }
            catch (e) {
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
    app.post('/upload-base64', async (req, res) => {
        try {
            const { dataUrl, type } = req.body || {};
            if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
                return res.status(400).json({ ok: false, error: '无效的图片数据' });
            }
            const m = /^data:(image\/(png|jpeg|jpg|webp));base64,(.+)$/i.exec(dataUrl);
            if (!m)
                return res.status(400).json({ ok: false, error: '仅支持 PNG/JPEG/WebP' });
            // const mime = m[1]; // parsed mime if needed in future
            const ext = m[2].toLowerCase() === 'jpg' ? 'jpg' : m[2].toLowerCase();
            const base64 = m[3];
            const buf = Buffer.from(base64, 'base64');
            const sub = type && typeof type === 'string' ? type.replace(/[^a-z0-9-_]/gi, '') : 'image';
            const dir = path.join(primaryUploads, sub);
            if (!fs.existsSync(dir))
                fs.mkdirSync(dir, { recursive: true });
            const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
            const filePath = path.join(dir, filename);
            fs.writeFileSync(filePath, buf);
            const origin = `${req.protocol}://${req.get('host')}`;
            const url = `${origin}/uploads/${sub}/${filename}`;
            return res.json({ ok: true, url });
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : '上传失败';
            return res.status(500).json({ ok: false, error: msg });
        }
    });
    app.get('/health', (_req, res) => res.json({ ok: true }));
    httpServer.listen(PORT, () => {
        // Show actual address; avoid hardcoding localhost
        const addr = httpServer.address();
        if (typeof addr === 'object' && addr) {
            const host = addr.address === '::' ? '0.0.0.0' : addr.address;
            console.log(`Server listening on ${host}:${addr.port}`);
        }
        else {
            console.log(`Server listening on port ${PORT}`);
        }
    });
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
