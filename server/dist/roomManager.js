import { randomUUID } from 'crypto';
import { generateMap } from './mapGenerator.js';
import { simulateBattle, simulateTeamBattle } from './combat.js';
import { getCharacterById, prisma } from './db.js';
export function createRoomManager(io) {
    const rooms = new Map();
    const codeIndex = new Map(); // code -> roomId
    const socketIndex = new Map(); // socket.id -> mapping
    const playerSocket = new Map(); // playerId -> current socket.id (if online)
    const EMPTY_ROOM_TTL_MS = 2 * 60 * 1000; // 2 minutes grace period for refresh
    const generateCode = () => Math.random().toString(36).slice(2, 8).toUpperCase();
    function createRoom() {
        const id = randomUUID();
        const code = generateCode();
        const room = {
            id,
            code,
            owner: '',
            players: {},
            createdAt: Date.now(),
            status: 'lobby',
            positions: {},
            settings: {
                initCoins: Number(process.env.INIT_COINS || 100),
                maxPlayers: 4,
                rows: 8,
                minPerRow: 2,
                maxPerRow: 4,
                scriptId: null,
                // 全图最小/最大配额（商店默认最多1，其余放宽）
                quotaMin: { event: 1, combat: 1, shop: 1 },
                quotaMax: { event: 999, combat: 999, shop: 1 },
            },
        };
        rooms.set(id, room);
        codeIndex.set(code, id);
        return room;
    }
    function joinByCode(code, socketId, name, clientId) {
        const rid = codeIndex.get(code.toUpperCase());
        const room = rid ? rooms.get(rid) : undefined;
        if (!room)
            throw new Error('房间已经解散');
        const playerId = clientId || randomUUID();
        const existed = !!room.players[playerId];
        if (!existed) {
            const currentCount = Object.keys(room.players).length;
            if (currentCount >= (room.settings?.maxPlayers ?? 99)) {
                throw new Error('房间已满');
            }
        }
        if (!existed) {
            room.players[playerId] = { id: playerId, name, ready: false, online: true };
            // assign owner to the first joined player if none yet
            if (!room.owner)
                room.owner = playerId;
            // if joining in game, place at start
            if (room.status === 'game' && room.map) {
                const start = room.map.nodes.find(n => n.type === 'start');
                if (start)
                    room.positions[playerId] = start.id;
            }
        }
        else {
            // rejoin: update name optionally and mark online; keep previous position
            room.players[playerId].name = name || room.players[playerId].name;
            room.players[playerId].online = true;
        }
        // track socket mappings
        socketIndex.set(socketId, { roomId: room.id, playerId });
        playerSocket.set(playerId, socketId);
        // clear empty flag if rejoining
        room.emptySince = undefined;
        emit(room.id);
        return { roomId: room.id, playerId };
    }
    function selectClass(roomId, socketId, cls) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const p = room.players[map.playerId];
        if (!p)
            throw new Error('Player not in room');
        p.cls = cls;
        // reset character when class changes
        p.charId = undefined;
        emit(roomId);
    }
    async function selectCharacter(roomId, socketId, charId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const p = room.players[map.playerId];
        if (!p)
            throw new Error('Player not in room');
        // validate char belongs to the selected class (if any)
        const ch = await getCharacterById(charId);
        if (!ch)
            throw new Error('Character not found');
        if (p.cls && ch.class.key !== p.cls)
            throw new Error('Character does not belong to the selected class');
        // 普通模式不允许选择剧本角色；剧本模式仅允许当前剧本或全局角色
        try {
            const sid = room.settings?.scriptId || null;
            const chSid = ch?.scriptId ?? null;
            if (!sid) {
                if (chSid)
                    throw new Error('该角色属于剧本，普通模式不可用');
            }
            else {
                if (chSid && chSid !== sid)
                    throw new Error('该角色不属于当前剧本');
            }
        }
        catch (e) {
            throw e instanceof Error ? e : new Error('角色不符合当前模式');
        }
        p.charId = charId;
        emit(roomId);
    }
    function setReady(roomId, socketId, ready) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const p = room.players[map.playerId];
        if (!p)
            throw new Error('Player not in room');
        if (ready && !p.cls)
            throw new Error('Select class before ready');
        if (ready && !p.charId)
            throw new Error('Select character before ready');
        p.ready = ready;
        emit(roomId);
    }
    function rename(roomId, socketId, newName) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const p = room.players[map.playerId];
        if (!p)
            throw new Error('Player not in room');
        const name = (newName || '').trim();
        if (!name)
            throw new Error('Invalid name');
        p.name = name;
        emit(roomId);
    }
    function onDisconnect(socketId) {
        const ref = socketIndex.get(socketId);
        if (!ref)
            return;
        const { roomId, playerId } = ref;
        socketIndex.delete(socketId);
        playerSocket.delete(playerId);
        const room = rooms.get(roomId);
        if (!room)
            return;
        const p = room.players[playerId];
        if (p)
            p.online = false;
        // if no one online, set emptySince for TTL cleanup
        const anyOnline = Object.values(room.players).some(pl => pl.online);
        if (!anyOnline)
            room.emptySince = Date.now();
        emit(roomId);
    }
    function leave(roomId, socketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        // clean socket mapping
        socketIndex.delete(socketId);
        playerSocket.delete(playerId);
        if (!room.players[playerId])
            throw new Error('Player not in room');
        delete room.players[playerId];
        delete room.positions[playerId];
        if (room.owner === playerId) {
            const first = Object.keys(room.players)[0];
            room.owner = first || '';
            if (!room.owner) {
                // explicit leave by last member: close immediately
                rooms.delete(roomId);
                codeIndex.delete(room.code);
                io.to(roomId).emit('room:closed', { roomId });
                return;
            }
        }
        emit(roomId);
    }
    function kick(roomId, bySocketId, targetId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Only owner can kick');
        if (room.owner !== byMap.playerId)
            throw new Error('Only owner can kick');
        if (targetId === room.owner)
            throw new Error('Cannot kick the owner');
        if (!room.players[targetId])
            throw new Error('Target not in room');
        delete room.players[targetId];
        delete room.positions[targetId];
        const targetSid = playerSocket.get(targetId);
        if (targetSid)
            io.to(targetSid).emit('room:kicked', { roomId });
        emit(roomId);
    }
    function disband(roomId, bySocketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Only owner can disband');
        if (room.owner !== byMap.playerId)
            throw new Error('Only owner can disband');
        rooms.delete(roomId);
        codeIndex.delete(room.code);
        io.to(roomId).emit('room:closed', { roomId });
    }
    function getRoomState(roomId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const nodeLabels = {};
        try {
            const m = room.runtime?.nodeEvents ?? {};
            for (const k of Object.keys(m))
                nodeLabels[k] = m[k]?.name || '';
        }
        catch { }
        let activePlayerId;
        try {
            const idx = room.runtime?.turnIndex ?? 0;
            activePlayerId = room.runtime?.order?.[idx] || undefined;
        }
        catch { }
        const stats = (() => {
            try {
                return room.runtime?.stats || {};
            }
            catch {
                return {};
            }
        })();
        return {
            id: room.id,
            code: room.code,
            owner: room.owner,
            players: Object.values(room.players),
            status: room.status,
            map: room.map,
            positions: room.positions,
            settings: room.settings,
            nodeLabels,
            turn: room.runtime?.turn || 1,
            layer: 1,
            totalLayers: 1,
            activePlayerId,
            stats,
            tradeLogs: room.runtime?.tradeLogs || [],
            equipped: room.runtime?.equipped || {},
            quests: room.runtime?.quests || [],
        };
    }
    function emit(roomId) {
        const state = getRoomState(roomId);
        io.to(roomId).emit('room:update', state);
    }
    function getPendingInteraction(room, playerId) {
        try {
            return room.runtime?.pendingInteractions?.[playerId];
        }
        catch {
            return undefined;
        }
    }
    function syncForPlayer(roomId, playerOrSocketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        // 允许传 playerId 或 socketId
        let playerId = playerOrSocketId;
        if (!room.players[playerId]) {
            // 尝试通过 socketId 反查
            const map = socketIndex.get(playerOrSocketId);
            if (!map || map.roomId !== roomId)
                throw new Error('Player not in room');
            playerId = map.playerId;
        }
        const p = room.players[playerId];
        if (!p)
            throw new Error('Player not in room');
        let interaction = getPendingInteraction(room, playerId) || null;
        // 若为商店交互，将最新 openShops 列表覆盖，避免旧快照导致幽灵商品
        try {
            if (interaction && interaction.kind === 'shop') {
                const open = room.runtime?.openShops?.[playerId];
                if (open && Array.isArray(open.items)) {
                    interaction = { ...interaction, payload: { ...interaction.payload, items: open.items } };
                }
            }
        }
        catch { }
        const ap = p.ap ?? 0;
        return { ap, interaction };
    }
    function startGame(roomId, bySocketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Only owner can start');
        if (room.owner !== byMap.playerId)
            throw new Error('Only owner can start');
        const players = Object.values(room.players);
        const onlinePlayers = players.filter(p => p.online);
        if (onlinePlayers.length === 0)
            throw new Error('No players online');
        if (!onlinePlayers.every(p => p.ready))
            throw new Error('All online players must be ready');
        room.status = 'game';
        // 初始化 runtime（先行，后续补充）
        room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, sessionId: undefined, order: [], turnIndex: 0, metrics: {}, startedAt: Date.now() };
        (async () => {
            // 1) 加载地图：优先剧本，其次生成
            try {
                const sid = room.settings?.scriptId || null;
                if (sid) {
                    const script = await prisma.script.findUnique({ where: { id: sid } });
                    if (script && script.map) {
                        let mapObj = null;
                        try {
                            mapObj = typeof script.map === 'string' ? JSON.parse(script.map) : (script.map || null);
                        }
                        catch {
                            mapObj = null;
                        }
                        if (mapObj && Array.isArray(mapObj.nodes) && Array.isArray(mapObj.edges)) {
                            const rowsVal = Math.max(1, Math.floor(Number(mapObj.rows || room.settings.rows || 8)));
                            const candidate = { rows: rowsVal, nodes: mapObj.nodes, edges: mapObj.edges };
                            // 验证是否包含起点/终点
                            const hasStart = Array.isArray(candidate.nodes) && candidate.nodes.some((n) => n?.type === 'start');
                            const hasEnd = Array.isArray(candidate.nodes) && candidate.nodes.some((n) => n?.type === 'end');
                            if (hasStart && hasEnd)
                                room.map = candidate;
                        }
                    }
                }
            }
            catch { }
            if (!room.map) {
                room.map = generateMap(room.settings.rows, room.settings.minPerRow, room.settings.maxPerRow, { min: room.settings.quotaMin, max: room.settings.quotaMax });
            }
            // 1.5) 若配置了剧本，加载其任务列表至 runtime
            try {
                const sid = room.settings?.scriptId || null;
                if (sid) {
                    const list = await prisma.quest.findMany({ where: { scriptId: sid }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
                    const qs = (list || []).map((q) => ({ id: q.id, type: String(q.type || 'MAIN'), name: q.name, intro: q.intro ?? null, conditions: typeof q.conditions === 'string' ? q.conditions : JSON.stringify(q.conditions || {}), completed: false }));
                    room.runtime.quests = qs;
                }
            }
            catch { }
            // 2) 放置玩家于起点并初始化临时状态
            const start = room.map.nodes.find(n => n.type === 'start');
            room.positions = {};
            if (start) {
                for (const p of players) {
                    room.positions[p.id] = start.id;
                    p.ap = 1; // 每回合1点
                    p.coins = room.settings?.initCoins ?? Number(process.env.INIT_COINS || 0);
                    p.skipTurns = 0;
                    p.extraTurns = 0;
                    p.items = [];
                }
            }
            for (const p of players) {
                const ch = p.charId ? await getCharacterById(p.charId) : null;
                if (ch) {
                    room.runtime.stats[p.id] = { hp: ch.hp, attack: ch.attack, defense: ch.defense, speed: ch.speed, crit: ch.crit, critDamage: ch.critDamage, luck: ch.luck, wisdom: ch.wisdom, stamina: ch.stamina };
                }
                else {
                    room.runtime.stats[p.id] = { hp: 0, attack: 0, defense: 0, speed: 0, crit: 0, critDamage: 0, luck: 0, wisdom: 0, stamina: 0 };
                }
                // 初始化统计
                room.runtime.metrics = room.runtime.metrics || {};
                room.runtime.metrics[p.id] = { kills: 0, coinsGained: 0, coinsSpent: 0 };
            }
            // 预分配节点事件（按剧本过滤）
            await preassignNodeEvents(room);
            // 初始化一次任务进度（例如 ALL_AT_END 会依赖起点是否已在终点）
            try {
                updateQuestProgress(room);
            }
            catch { }
            // 开局：为所有玩家在起点触发一次起点事件（用于展示“起点”标签与开场描述）
            try {
                const startNode = room.map?.nodes.find(n => n.type === 'start');
                if (startNode) {
                    for (const p of players) {
                        await applyNodeEvent(room, p.id, 'start', startNode.id);
                    }
                }
            }
            catch { }
            // 基于速度排序回合顺序（速度高者优先）；需在统计已填充后执行
            try {
                const entries = Object.keys(room.players).map(pid => ({ pid, spd: Number(room.runtime.stats[pid]?.speed || 0) }));
                entries.sort((a, b) => b.spd - a.spd || a.pid.localeCompare(b.pid));
                room.runtime.order = entries.map(e => e.pid);
                // 找到第一个未被跳过的玩家
                let idx = 0;
                for (let i = 0; i < room.runtime.order.length; i++) {
                    const p = room.players[room.runtime.order[i]];
                    if (!p || (p.skipTurns && p.skipTurns > 0))
                        continue;
                    idx = i;
                    break;
                }
                room.runtime.turnIndex = idx;
            }
            catch { }
            await saveSession(room);
            emit(roomId);
            // 广播当前回合玩家
            try {
                const activeId = room.runtime?.order?.[room.runtime?.turnIndex || 0];
                if (activeId)
                    io.to(roomId).emit('game:turn', { roomId, playerId: activeId, ap: room.players[activeId]?.ap ?? 0, turn: room.runtime?.turn || 1, layer: 1, skipTurnsRemaining: room.players[activeId]?.skipTurns || 0 });
            }
            catch { }
        })().catch(() => emit(roomId));
    }
    function performEndGame(roomId) {
        const room = rooms.get(roomId);
        if (!room)
            return;
        // 结算汇总并广播
        try {
            const metrics = (room.runtime?.metrics) || {};
            const players = Object.values(room.players).map(p => ({
                id: p.id,
                name: p.name,
                kills: Number(metrics[p.id]?.kills || 0),
                coinsGained: Number(metrics[p.id]?.coinsGained || 0),
                coinsSpent: Number(metrics[p.id]?.coinsSpent || 0),
                finalCoins: Number(p.coins || 0),
            }));
            const summary = {
                roomId,
                turn: room.runtime?.turn || 1,
                layers: 1,
                duration: Math.max(0, Date.now() - Number((room.runtime?.startedAt ?? Date.now()))),
                result: (room.runtime?.pendingEndReason || 'success'),
                players,
            };
            io.to(roomId).emit('game:summary', summary);
        }
        catch { }
        // 清理 pending 标记
        if (room.runtime) {
            room.runtime.pendingEnd = false;
            room.runtime.pendingEndAcks = {};
            room.runtime.pendingEndReason = undefined;
        }
        room.status = 'lobby';
        room.map = undefined;
        room.positions = {};
        // reset ready state so大家需要重新准备
        for (const p of Object.values(room.players))
            p.ready = false;
        emit(roomId);
    }
    function endGame(roomId, bySocketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Only owner can end game');
        if (room.owner !== byMap.playerId)
            throw new Error('Only owner can end game');
        performEndGame(roomId);
    }
    function moveTo(roomId, bySocketId, toNodeId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        if (room.status !== 'game' || !room.map)
            throw new Error('Game not started');
        const map = socketIndex.get(bySocketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        // 仅允许当前回合的玩家移动
        if (room.runtime && room.runtime.order && room.runtime.turnIndex !== undefined) {
            const activeId = room.runtime.order[room.runtime.turnIndex];
            if (activeId && activeId !== playerId)
                throw new Error('当前不是你的回合');
        }
        const currentId = room.positions[playerId];
        if (!currentId)
            throw new Error('Player position unknown');
        const p = room.players[playerId];
        if (p.skipTurns && p.skipTurns > 0)
            throw new Error('当前回合被跳过');
        if (typeof p.ap !== 'number' || p.ap <= 0)
            throw new Error('行动点不足');
        // 死亡禁止行动
        const hp = Number(room.runtime?.stats?.[playerId]?.hp || 0);
        if (hp <= 0)
            throw new Error('已战败，无法行动');
        // validate adjacency
        const ok = room.map.edges.some(e => (e.from === currentId && e.to === toNodeId) || (e.to === currentId && e.from === toNodeId));
        if (!ok)
            throw new Error('目标不可达');
        room.positions[playerId] = toNodeId;
        // 消耗 1 AP
        p.ap = Math.max(0, (p.ap ?? 0) - 1);
        try {
            io.to(roomId).emit('game:ap', { roomId, playerId, ap: p.ap });
        }
        catch { }
        // 事件结算：根据节点类型触发对应类别
        const node = room.map.nodes.find(n => n.id === toNodeId);
        if (node) {
            const normType = normalizeNodeType(room.map, node.id);
            // 前端占位广播（到达节点）
            io.to(roomId).emit('game:event', { roomId, playerId, nodeId: toNodeId, type: normType });
            // 服务端实际结算
            (async () => {
                await applyNodeEvent(room, playerId, normType, toNodeId);
                // 事件结算后：更新任务进度，并尝试按“主线任务全部完成”触发通关
                try {
                    updateQuestProgress(room);
                }
                catch { }
                try {
                    tryFinishIfQuestsDone(roomId);
                }
                catch { }
                await saveSession(room);
                emit(roomId);
            })().catch(() => { });
        }
        // 终点检测：所有玩家到达终点则直接结算
        tryFinishIfAllAtEnd(roomId);
    }
    function endStep(roomId, bySocketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(bySocketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        if (!room.runtime || !room.runtime.order || room.runtime.turnIndex === undefined)
            throw new Error('回合未初始化');
        const activeId = room.runtime.order[room.runtime.turnIndex];
        if (activeId !== playerId)
            throw new Error('当前不是你的回合');
        // 若房间处于待结算状态：记录确认并轮到下一位未确认玩家（死亡也可确认）
        if (room.runtime.pendingEnd) {
            room.runtime.pendingEndAcks = room.runtime.pendingEndAcks || {};
            room.runtime.pendingEndAcks[playerId] = true;
            const allIds = Object.keys(room.players);
            const allAcked = allIds.every(pid => room.runtime.pendingEndAcks[pid]);
            if (allAcked) {
                performEndGame(roomId);
                return;
            }
            // 选择下一位未确认者
            const order = room.runtime.order || allIds;
            const N = order.length;
            let idx = (room.runtime.turnIndex || 0);
            for (let step = 0; step < N; step++) {
                idx = (idx + 1) % N;
                const pid = order[idx];
                if (!room.runtime.pendingEndAcks[pid]) {
                    room.runtime.turnIndex = idx;
                    break;
                }
            }
            emit(roomId);
            const nextId = room.runtime.order?.[room.runtime.turnIndex || 0] || allIds.find(pid => !room.runtime.pendingEndAcks[pid]);
            if (nextId)
                io.to(room.id).emit('game:turn', { roomId, playerId: nextId, ap: 0, turn: room.runtime?.turn || 1, layer: 1 });
            return;
        }
        // 清除当前玩家未完成交互（若存在）
        try {
            if (room.runtime?.pendingInteractions)
                delete room.runtime.pendingInteractions[playerId];
        }
        catch { }
        // 切到下一个行动者：
        // 1) 优先选择“有 AP 的下一个玩家”；
        // 2) 若无，则选择“可轮但无 AP（含阵亡）的下一个玩家”，用于执行求救/结束；
        // 3) 若只剩自己或无人可选，则直接进入下一回合。
        const order = room.runtime.order;
        const N = order.length;
        const activeIdx = room.runtime.turnIndex;
        let idx1 = (activeIdx + 1) % N;
        let withAp = null;
        for (let step = 0; step < N; step++) {
            const i = (idx1 + step) % N;
            const pid = order[i];
            if (pid === order[activeIdx])
                continue;
            const p = room.players[pid];
            const can = !!p && !(p.skipTurns && p.skipTurns > 0) && (p.online !== false) && (typeof p.ap === 'number' ? p.ap > 0 : true);
            if (can) {
                withAp = i;
                break;
            }
        }
        if (withAp !== null) {
            room.runtime.turnIndex = withAp;
            emit(roomId);
            const nextId = order[withAp];
            io.to(room.id).emit('game:turn', { roomId, playerId: nextId, ap: room.players[nextId]?.ap ?? 0, turn: room.runtime?.turn || 1, layer: 1, skipTurnsRemaining: room.players[nextId]?.skipTurns || 0 });
            return;
        }
        // 找无 AP 的可轮（死亡/无AP）但不是自己
        let idx2 = null;
        for (let step = 0; step < N; step++) {
            const i = (idx1 + step) % N;
            const pid = order[i];
            if (pid === order[activeIdx])
                continue;
            const p = room.players[pid];
            const canTake = !!p && !(p.skipTurns && p.skipTurns > 0) && (p.online !== false);
            if (canTake) {
                idx2 = i;
                break;
            }
        }
        if (idx2 !== null) {
            // 若下一位可以轮但 ap<=0，则直接进入下一回合；否则切到该玩家
            const nextId = order[idx2];
            const nextAp = Number(room.players[nextId]?.ap || 0);
            if (nextAp <= 0) {
                nextTurn(roomId, bySocketId);
                return;
            }
            room.runtime.turnIndex = idx2;
            emit(roomId);
            io.to(room.id).emit('game:turn', { roomId, playerId: nextId, ap: room.players[nextId]?.ap ?? 0, turn: room.runtime?.turn || 1, layer: 1, skipTurnsRemaining: room.players[nextId]?.skipTurns || 0 });
            return;
        }
        // 除自己外无人可轮（单人或都被跳过/离线）-> 进入下一回合
        nextTurn(roomId, bySocketId);
        return;
    }
    // 下一回合：恢复每人1点AP，处理跳过回合衰减
    function nextTurn(roomId, bySocketId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Player not in room');
        for (const p of Object.values(room.players)) {
            if (p.skipTurns && p.skipTurns > 0) {
                p.skipTurns -= 1;
                continue; // 本回合仍跳过，不恢复 AP
            }
            const alive = Number(room.runtime?.stats?.[p.id]?.hp || 0) > 0;
            const bonus = Math.max(0, p.extraTurns || 0);
            p.ap = alive ? (1 + bonus) : 0; // 死亡不恢复行动点
            p.extraTurns = 0; // 清空本轮加成
            try {
                io.to(roomId).emit('game:ap', { roomId, playerId: p.id, ap: p.ap });
            }
            catch { }
        }
        if (room.runtime)
            room.runtime.turn = (room.runtime.turn || 1) + 1;
        emit(roomId);
        saveSession(room).catch(() => { });
        // 新回合开始：重置顺序并指向第一个可行动玩家
        if (room.runtime) {
            // 基于速度排序（降序）
            const entries = Object.keys(room.players).map(pid => ({ pid, spd: Number(room.runtime.stats[pid]?.speed || 0) }));
            entries.sort((a, b) => b.spd - a.spd || a.pid.localeCompare(b.pid));
            room.runtime.order = entries.map(e => e.pid);
            // 找到第一个未被跳过的玩家
            let idx = 0;
            const order = room.runtime.order;
            for (let i = 0; i < order.length; i++) {
                const pid = order[i];
                const p = room.players[pid];
                const alive = Number(room.runtime?.stats?.[pid]?.hp || 0) > 0;
                if (!p || !alive || (p.skipTurns && p.skipTurns > 0))
                    continue;
                idx = i;
                break;
            }
            room.runtime.turnIndex = idx;
            const activeId = order[idx] || order[0];
            if (activeId) {
                io.to(roomId).emit('game:turn', { roomId, playerId: activeId, ap: room.players[activeId]?.ap ?? 0, turn: room.runtime?.turn || 1, layer: 1, skipTurnsRemaining: room.players[activeId]?.skipTurns || 0 });
            }
            else {
                // 极端情况：order 为空，构造一个安全广播（不应发生）
                const anyId = Object.keys(room.players)[0];
                if (anyId)
                    io.to(roomId).emit('game:turn', { roomId, playerId: anyId, ap: room.players[anyId]?.ap ?? 0, turn: room.runtime?.turn || 1, layer: 1, skipTurnsRemaining: room.players[anyId]?.skipTurns || 0 });
            }
        }
    }
    // 所有人到达终点则直接结束游戏
    function tryFinishIfAllAtEnd(roomId) {
        const room = rooms.get(roomId);
        if (!room || room.status !== 'game' || !room.map)
            return;
        const lastRowNodes = room.map.nodes.filter(n => n.row === room.map.rows - 1);
        const end = lastRowNodes.find(n => n.type === 'end') || lastRowNodes[0];
        if (!end)
            return;
        const ids = Object.keys(room.players);
        if (!ids.length)
            return;
        const allAtEnd = ids.every(pid => room.positions[pid] === end.id);
        if (allAtEnd)
            performEndGame(roomId);
    }
    // 若存在主线任务：当其全部完成时直接通关
    function tryFinishIfQuestsDone(roomId) {
        const room = rooms.get(roomId);
        if (!room || room.status !== 'game')
            return;
        const quests = room.runtime?.quests || [];
        if (!quests.length)
            return;
        const mains = quests.filter(q => String(q.type || 'MAIN').toUpperCase() === 'MAIN');
        if (!mains.length)
            return;
        const allDone = mains.every(q => !!q.completed);
        if (allDone)
            performEndGame(roomId);
    }
    function updateQuestProgress(room) {
        try {
            const quests = room.runtime?.quests || [];
            if (!quests.length)
                return;
            // 记录之前完成状态，用于检测新完成的任务
            const prevCompleted = new Set();
            for (const q of quests) {
                if (q.completed)
                    prevCompleted.add(q.id);
            }
            // 团队聚合视图
            const playerIds = Object.keys(room.players);
            const lastRowNodes = room.map?.nodes.filter(n => n.row === (room.map?.rows || 1) - 1) || [];
            const end = lastRowNodes.find(n => n.type === 'end') || lastRowNodes[0];
            const allAtEnd = !!(end && playerIds.length && playerIds.every(pid => room.positions[pid] === end.id));
            const teamCoins = playerIds.reduce((sum, pid) => sum + Math.max(0, Number(room.players[pid]?.coins || 0)), 0);
            const teamKills = playerIds.reduce((sum, pid) => sum + Math.max(0, Number(room.runtime?.metrics?.[pid]?.kills || 0)), 0);
            const countItem = (itemId) => {
                let total = 0;
                for (const pid of playerIds) {
                    const bag = Array.isArray(room.players[pid]?.items) ? room.players[pid].items : [];
                    for (const it of bag) {
                        const id = String(it?.id || '');
                        if (id && (id === itemId))
                            total += Math.max(1, Math.floor(Number(it?.count || 1)));
                    }
                    // 计入已装备物品
                    try {
                        const eq = room.runtime?.equipped?.[pid];
                        const gearIds = [];
                        if (eq?.weapon?.id)
                            gearIds.push(String(eq.weapon.id));
                        const armorList = eq?.armors ? Object.values(eq.armors).filter(Boolean) : [];
                        for (const a of armorList)
                            if (a?.id)
                                gearIds.push(String(a.id));
                        // 兼容旧结构：单一 armor
                        if (eq?.armor?.id)
                            gearIds.push(String(eq.armor.id));
                        for (const gid of gearIds)
                            if (gid === itemId)
                                total += 1; // 装备按件计数
                    }
                    catch { }
                }
                return total;
            };
            const someoneAtNode = (nodeId) => playerIds.some(pid => room.positions[pid] === nodeId);
            const someoneAtType = (type) => {
                try {
                    const t = String(type || '').toLowerCase();
                    return playerIds.some(pid => {
                        const nid = room.positions[pid];
                        const node = room.map?.nodes.find(n => n.id === nid);
                        if (!node)
                            return false;
                        const nt = normalizeNodeType(room.map, node.id);
                        return String(nt).toLowerCase() === t;
                    });
                }
                catch {
                    return false;
                }
            };
            // 主线循序解锁：只评估第一个未完成的主线；支线不受限
            const mains = quests.filter(q => String(q.type || 'MAIN').toUpperCase() === 'MAIN');
            const firstMainIdxBefore = mains.findIndex(q => !q.completed);
            for (const q of quests) {
                // 已完成则不回退
                if (q.completed)
                    continue;
                const isMain = String(q.type || 'MAIN').toUpperCase() === 'MAIN';
                if (isMain) {
                    // 如果不是当前第一个未完成主线，跳过评估（保持未完成）
                    const idx = mains.findIndex(x => x.id === q.id);
                    if (firstMainIdxBefore !== -1 && idx !== firstMainIdxBefore)
                        continue;
                }
                const condText = q.conditions ?? null;
                let cond = {};
                try {
                    cond = condText ? JSON.parse(String(condText)) : {};
                }
                catch {
                    cond = {};
                }
                // 兼容 kind/type = ALL_AT_END（仅主线用于通关，但支线若设置也允许完成）
                const kind = String((cond?.kind ?? cond?.type) || '').toUpperCase();
                if (kind === 'ALL_AT_END') {
                    if (allAtEnd)
                        q.completed = true;
                    continue;
                }
                // 领取节点限制（acceptAt...）：若设置，必须有人在指定节点或节点类型
                const acceptOk = (() => {
                    try {
                        // acceptAt 节点ID数组
                        if (Array.isArray(cond.acceptAtNodes) && cond.acceptAtNodes.length) {
                            const ids = cond.acceptAtNodes.map((x) => String(x?.nodeId || x)).filter(Boolean);
                            if (ids.length && !ids.some((id) => someoneAtNode(id)))
                                return false;
                        }
                        // acceptAt 类型
                        if (cond.acceptAtType) {
                            if (!someoneAtType(String(cond.acceptAtType)))
                                return false;
                        }
                        // acceptAt 合并对象 { nodeId?, type? }
                        if (cond.acceptAt) {
                            const a = cond.acceptAt;
                            if (typeof a === 'string') {
                                if (!(someoneAtNode(a) || someoneAtType(a)))
                                    return false;
                            }
                            else if (a && typeof a === 'object') {
                                if (a.nodeId && !someoneAtNode(String(a.nodeId)))
                                    return false;
                                if (a.type && !someoneAtType(String(a.type)))
                                    return false;
                            }
                        }
                        return true;
                    }
                    catch {
                        return true;
                    }
                })();
                if (!acceptOk)
                    continue;
                // 组合条件（AND）：requireCoins / requireItems / requireKills / requireNode / requireReachNodes
                let ok = true;
                if (typeof cond.requireCoins === 'number') {
                    ok = ok && (teamCoins >= Math.max(0, Math.floor(Number(cond.requireCoins))));
                }
                if (Array.isArray(cond.requireItems) && cond.requireItems.length) {
                    for (const req of cond.requireItems) {
                        const iid = String(req?.itemId || req?.id || '');
                        const need = Math.max(1, Math.floor(Number(req?.count || 1)));
                        if (!iid) {
                            ok = false;
                            break;
                        }
                        if (countItem(iid) < need) {
                            ok = false;
                            break;
                        }
                    }
                }
                const killsNeed = (() => {
                    if (typeof cond.requireKills === 'number')
                        return Math.max(0, Math.floor(Number(cond.requireKills)));
                    if (typeof cond.requireKill === 'number')
                        return Math.max(0, Math.floor(Number(cond.requireKill)));
                    return 0;
                })();
                if (killsNeed > 0)
                    ok = ok && (teamKills >= killsNeed);
                if (cond.requireNode) {
                    const rn = cond.requireNode;
                    if (typeof rn === 'string') {
                        // 既支持 nodeId，也支持类型别名（如 'end'）
                        ok = ok && (someoneAtNode(rn) || someoneAtType(rn));
                    }
                    else if (typeof rn === 'object' && rn) {
                        if (rn.nodeId)
                            ok = ok && someoneAtNode(String(rn.nodeId));
                        if (rn.type)
                            ok = ok && someoneAtType(String(rn.type));
                    }
                }
                if (Array.isArray(cond.requireReachNodes) && cond.requireReachNodes.length) {
                    const ids = cond.requireReachNodes.map((x) => String(x?.nodeId || x)).filter(Boolean);
                    if (ids.length)
                        ok = ok && ids.some((id) => someoneAtNode(id));
                }
                if (ok)
                    q.completed = true;
            }
            room.runtime.quests = quests;
            // 任务解锁广播：首个未完成主线发生变化，则视为解锁下一条
            try {
                const mainsAfter = quests.filter(q => String(q.type || 'MAIN').toUpperCase() === 'MAIN');
                const firstMainIdxAfter = mainsAfter.findIndex(q => !q.completed);
                if (firstMainIdxAfter !== -1 && firstMainIdxAfter !== firstMainIdxBefore) {
                    const unlocked = mainsAfter[firstMainIdxAfter];
                    if (unlocked) {
                        const nowU = Date.now();
                        room.runtime.tradeLogs = Array.isArray(room.runtime.tradeLogs) ? room.runtime.tradeLogs : [];
                        room.runtime.tradeLogs.push({ id: `${nowU}-${unlocked.id}-unlock`, ts: nowU, type: 'quest', msg: `任务解锁：${unlocked.name || unlocked.id}` });
                        // 控制日志大小，立刻通知前端
                        if (room.runtime.tradeLogs.length > 500)
                            room.runtime.tradeLogs.splice(0, room.runtime.tradeLogs.length - 500);
                        emit(room.id);
                    }
                }
            }
            catch { }
            // 新完成的任务写入全局日志并通知客户端
            try {
                const now = Date.now();
                const newly = quests.filter(q => q.completed && !prevCompleted.has(q.id)).map(q => ({ id: q.id, name: q.name }));
                if (newly.length) {
                    room.runtime.tradeLogs = Array.isArray(room.runtime.tradeLogs) ? room.runtime.tradeLogs : [];
                    for (const it of newly) {
                        room.runtime.tradeLogs.push({ id: `${now}-${it.id}`, ts: now, type: 'quest', msg: `任务完成：${it.name || it.id}` });
                    }
                    // 控制日志大小
                    if (room.runtime.tradeLogs.length > 500)
                        room.runtime.tradeLogs.splice(0, room.runtime.tradeLogs.length - 500);
                    emit(room.id);
                }
            }
            catch { }
        }
        catch { }
    }
    // periodic cleanup for expired empty rooms
    setInterval(() => {
        const now = Date.now();
        for (const [id, room] of rooms) {
            if (room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL_MS) {
                rooms.delete(id);
                codeIndex.delete(room.code);
                prisma.gameSession.deleteMany({ where: { roomId: id } }).catch(() => { });
            }
        }
    }, Math.max(30000, Math.min(EMPTY_ROOM_TTL_MS / 2, 60000)));
    async function saveSession(room) {
        try {
            if (!room.runtime)
                return;
            const payload = JSON.stringify({ status: room.status, map: room.map, positions: room.positions, players: room.players, settings: room.settings, runtime: room.runtime });
            if (!room.runtime.sessionId) {
                const row = await prisma.gameSession.create({ data: { roomId: room.id, code: room.code, data: payload } });
                room.runtime.sessionId = row.id;
            }
            else {
                await prisma.gameSession.update({ where: { id: room.runtime.sessionId }, data: { data: payload } });
            }
        }
        catch { }
    }
    // 稳定序列化（用于 effect 签名，避免键顺序影响堆叠）
    function stableStringify(obj) {
        const seen = new WeakSet();
        const sorter = (v) => {
            if (v === null || typeof v !== 'object')
                return v;
            if (seen.has(v))
                return undefined; // skip cycles
            seen.add(v);
            if (Array.isArray(v))
                return v.map(sorter);
            const out = {};
            for (const k of Object.keys(v).sort())
                out[k] = sorter(v[k]);
            return out;
        };
        try {
            return JSON.stringify(sorter(obj));
        }
        catch {
            try {
                return JSON.stringify(obj);
            }
            catch {
                return '';
            }
        }
    }
    // 物品签名用于堆叠（基于 id/name + effect 内容）
    function itemSignature(it) {
        // 使用 id/name + slot(若有) + 稳定 effect 序列化，避免武器/防具丢失槽位后被错误合并
        return JSON.stringify({ id: it?.id || it?.name || 'item', slot: it?.slot || null, effect: stableStringify(it?.effect || {}) });
    }
    // 商店库存签名（包含价格信息，避免不同价格的同物品被错误合并）
    function shopItemSignature(it) {
        return JSON.stringify({ id: it?.id || it?.name || 'item', slot: it?.slot || null, effect: it?.effect || {}, price: Math.max(0, Number(it?.price || 0)), sellPrice: it?.sellPrice ?? null });
    }
    // 合并商店库存：相同签名的物品按数量堆叠
    function aggregateShopStock(list) {
        const map = new Map();
        for (const it of (list || [])) {
            const sig = shopItemSignature(it);
            const prev = map.get(sig);
            if (prev) {
                prev.count = Math.max(0, Number(prev.count || 0)) + Math.max(1, Math.floor(Number(it.count || 1)));
            }
            else {
                map.set(sig, { ...it, count: Math.max(1, Math.floor(Number(it.count || 1))) });
            }
        }
        return Array.from(map.values());
    }
    function appendTradeLog(room, entry) {
        if (!room.runtime) {
            room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
        }
        const arr = Array.isArray(room.runtime.tradeLogs) ? room.runtime.tradeLogs : [];
        arr.push(entry);
        while (arr.length > 50)
            arr.shift();
        room.runtime.tradeLogs = arr;
        room.runtime.recentTrades = room.runtime.recentTrades || {};
        room.runtime.recentTrades[entry.id] = entry;
    }
    function appendGlobalMsg(room, msg, extra) {
        const entry = { id: randomUUID(), ts: Date.now(), msg, ...(extra || {}) };
        appendTradeLog(room, entry);
        io.to(room.id).emit('game:tradeLog', entry);
    }
    async function applyNodeEvent(room, playerId, nodeType, nodeId) {
        try {
            const cat = await prisma.actionCategory.findUnique({ where: { key: nodeType } });
            if (!cat)
                return false;
            let ev = null;
            let effect = {};
            let condText = null;
            let refreshProb = 0;
            const pre = nodeId && room.runtime?.nodeEvents?.[nodeId];
            if (pre && pre.categoryKey === cat.key) {
                const pe = pre;
                ev = { id: pe.eventId, name: pe.name, intro: pe.intro ?? null, imageUrl: pe.imageUrl ?? null };
                effect = pe.effect || {};
                condText = pe.conditions ?? null;
                refreshProb = Math.max(0, Math.floor(Number(pe.refreshProbability || 0)));
            }
            else {
                const sid = room.settings?.scriptId || null;
                // 普通模式（无剧本）：仅使用全局事件；剧本模式优先剧本、否则兜底全局
                let list = await prisma.actionEvent.findMany({ where: { categoryId: cat.id, enabled: true, ...(sid ? { scriptId: sid } : { scriptId: null }) } });
                if (!list.length && sid)
                    list = await prisma.actionEvent.findMany({ where: { categoryId: cat.id, enabled: true, scriptId: null } });
                if (!list.length)
                    return false;
                const picked = list[Math.floor(Math.random() * list.length)];
                ev = { id: picked.id, name: picked.name, intro: picked.intro, imageUrl: picked.imageUrl ?? null };
                effect = safeParseJSON(picked.effect, {});
                condText = picked.conditions ?? null;
                refreshProb = Math.max(0, Math.floor(Number(picked.refreshProbability || 0)));
            }
            // 条件检查（requireCoins / requireItems）
            const cond = parseEventConditions(condText);
            if (!checkEventConditions(room, playerId, cond)) {
                try {
                    const name = room.players[playerId]?.name || playerId;
                    appendGlobalMsg(room, `${name} 尝试触发事件：${(ev?.name) || '事件'}，但未满足条件`);
                }
                catch { }
                io.to(room.id).emit('game:info', { type: 'eventBlocked', playerId, reason: '条件未满足', event: { id: ev?.id, name: ev?.name } });
                return false;
            }
            // 分类处理
            switch (cat.key) {
                case 'event': {
                    const res = await applyEffect(room, playerId, effect);
                    try {
                        const name = room.players[playerId]?.name || playerId;
                        appendGlobalMsg(room, `${name} 触发事件：${(ev?.name) || '事件'}`);
                    }
                    catch { }
                    io.to(room.id).emit('game:action', {
                        playerId,
                        category: { key: cat.key, name: cat.name, imageUrl: cat.imageUrl ?? null },
                        event: { id: ev.id, name: ev.name, intro: ev.intro, imageUrl: ev.imageUrl ?? null },
                        effect,
                        grantedItems: Array.isArray(res?.grantedItems) ? res.grantedItems : [],
                    });
                    // 记录交互
                    if (!room.runtime)
                        room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
                    room.runtime.pendingInteractions = room.runtime.pendingInteractions || {};
                    room.runtime.pendingInteractions[playerId] = { kind: 'action', payload: { category: { key: cat.key, name: cat.name, imageUrl: cat?.imageUrl ?? null }, event: { id: ev.id, name: ev.name, intro: ev.intro, imageUrl: ev?.imageUrl ?? null }, effect, grantedItems: Array.isArray(res?.grantedItems) ? res.grantedItems : [] } };
                    break;
                }
                case 'shop': {
                    const effObj = effect;
                    const conf = Array.isArray(effObj?.shop?.items) ? effObj.shop.items : (Array.isArray(effObj?.items) ? effObj.items : []);
                    // 基于概率/数量生成实际上架清单
                    const stock = [];
                    for (const it of (conf || [])) {
                        const prob = Math.max(0, Math.min(1, Number(it?.chance ?? 1)));
                        if (Math.random() > prob)
                            continue;
                        const mn = Math.max(1, Math.floor(Number(it?.min ?? 1)));
                        const mx = Math.max(mn, Math.floor(Number(it?.max ?? mn)));
                        const count = Math.floor(Math.random() * (mx - mn + 1)) + mn;
                        for (let i = 0; i < count; i++) {
                            // 若物品库存在该 id，则以库里的 basePrice 为统一价格；不存在则跳过
                            let bp = 0;
                            let meta = null;
                            try {
                                const sid = room.settings?.scriptId || null;
                                // 普通模式仅全局；剧本模式先剧本后全局
                                // @ts-ignore prisma.item exists
                                meta = sid ? await prisma.item.findFirst({ where: { id: it.id, scriptId: sid } }) : await prisma.item.findFirst({ where: { id: it.id, scriptId: null } });
                                if (!meta && sid)
                                    meta = await prisma.item.findFirst({ where: { id: it.id, scriptId: null } });
                                if (!meta)
                                    continue; // 已删除的物品，跳过
                                bp = Math.max(0, Number((meta?.basePrice) || 0));
                            }
                            catch {
                                continue;
                            }
                            const price = bp; // 购买价 = 物品库基础价
                            const sellP = it?.sellPrice !== undefined ? Math.max(0, Number(it?.sellPrice || 0)) : undefined; // 商店可配置的仅为回收价
                            const stk = { id: it?.id, name: it?.name || '道具', imageUrl: it?.imageUrl || null, slot: it?.slot || undefined, effect: it?.effect || {}, price, sellPrice: sellP, rarity: it?.rarity || 'common', count: 1 };
                            normalizeItemSlot(stk, it?.type || meta?.type);
                            stock.push(stk);
                        }
                    }
                    // 合并重复商品为堆叠库存
                    const aggregated = aggregateShopStock(stock);
                    if (!room.runtime)
                        room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
                    room.runtime.openShops = room.runtime.openShops || {};
                    room.runtime.openShops[playerId] = { ts: Date.now(), eventId: ev.id, items: aggregated };
                    io.to(room.id).emit('game:shop', {
                        playerId,
                        eventId: ev.id,
                        items: aggregated,
                    });
                    try {
                        const name = room.players[playerId]?.name || playerId;
                        appendGlobalMsg(room, `${name} 遇到商店`);
                    }
                    catch { }
                    if (!room.runtime)
                        room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
                    room.runtime.pendingInteractions = room.runtime.pendingInteractions || {};
                    // 保存等待中的商店交互（补充 playerId 便于客户端刷新恢复区分自己的商店）
                    room.runtime.pendingInteractions[playerId] = { kind: 'shop', payload: { playerId, eventId: ev.id, items: aggregated } };
                    break;
                }
                case 'combat': {
                    await runCombatEncounter(room, playerId, effect, { elite: false });
                    break;
                }
                case 'start':
                case 'end':
                default: {
                    // 默认按 event 处理或忽略
                    const res = await applyEffect(room, playerId, effect);
                    try {
                        const name = room.players[playerId]?.name || playerId;
                        appendGlobalMsg(room, `${name} 触发：${cat.name || '行动'}`);
                    }
                    catch { }
                    io.to(room.id).emit('game:action', {
                        playerId,
                        category: { key: cat.key, name: cat.name, imageUrl: cat.imageUrl ?? null },
                        event: { id: ev.id, name: ev.name, intro: ev.intro, imageUrl: ev.imageUrl ?? null },
                        effect,
                        grantedItems: Array.isArray(res?.grantedItems) ? res.grantedItems : [],
                    });
                    if (!room.runtime)
                        room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
                    room.runtime.pendingInteractions = room.runtime.pendingInteractions || {};
                    room.runtime.pendingInteractions[playerId] = { kind: 'action', payload: { category: { key: cat.key, name: cat.name, imageUrl: cat?.imageUrl ?? null }, event: { id: ev.id, name: ev.name, intro: ev.intro, imageUrl: ev?.imageUrl ?? null }, effect, grantedItems: Array.isArray(res?.grantedItems) ? res.grantedItems : [] } };
                }
            }
            // 执行后按刷新概率决定是否替换该节点的预分配事件
            try {
                if (nodeId)
                    await maybeRefreshNodeEvent(room, nodeId, cat.key, refreshProb);
            }
            catch { }
            return true;
        }
        catch {
            return false;
        }
    }
    async function preassignNodeEvents(room) {
        if (!room.map)
            return;
        const nodeEvents = {};
        // 收集需要的类别（包含 start，这样可为起点预分配事件与标签）
        const keys = new Set();
        for (const n of room.map.nodes) {
            const k = normalizeNodeType(room.map, n.id);
            if (k)
                keys.add(k);
        }
        const sid = room.settings?.scriptId || null;
        let cats = await prisma.actionCategory.findMany({ where: { key: { in: Array.from(keys) }, ...(sid ? { scriptId: sid } : { scriptId: null }) } });
        if (!cats.length && sid)
            cats = await prisma.actionCategory.findMany({ where: { key: { in: Array.from(keys) }, scriptId: null } });
        const catByKey = new Map();
        for (const c of cats)
            catByKey.set(c.key, c);
        const catIds = cats.map((c) => c.id);
        let events = (catIds.length ? await prisma.actionEvent.findMany({ where: { categoryId: { in: catIds }, enabled: true, ...(sid ? { scriptId: sid } : { scriptId: null }) } }) : []);
        if (!events.length && sid && catIds.length)
            events = await prisma.actionEvent.findMany({ where: { categoryId: { in: catIds }, enabled: true, scriptId: null } });
        const eventsByCatId = new Map();
        for (const e of events) {
            const arr = eventsByCatId.get(e.categoryId) || [];
            arr.push(e);
            eventsByCatId.set(e.categoryId, arr);
        }
        // 怪物池：普通/精英
        let normals = [];
        try {
            const sid = room.settings?.scriptId || null;
            let list = sid ? await prisma.monster.findMany({ where: { scriptId: sid }, select: { id: true, category: true } }) : await prisma.monster.findMany({ where: { scriptId: null }, select: { id: true, category: true } });
            if ((!list || !list.length) && sid)
                list = await prisma.monster.findMany({ where: { scriptId: null }, select: { id: true, category: true } });
            normals = list.filter(m => (String(m.category || 'normal') === 'normal') || (String(m.category || '') === 'elite'));
        }
        catch { }
        const smallCount = 2; // 固定基础小怪数量
        for (const n of room.map.nodes) {
            const k = normalizeNodeType(room.map, n.id);
            if (!k)
                continue;
            const cat = catByKey.get(k);
            if (!cat)
                continue;
            let pool = eventsByCatId.get(cat.id) || [];
            // 当某些类别（如 start/end）没有配置任何事件时，使用内置占位事件，便于显示与触发
            if (!pool.length && (k === 'start' || k === 'end')) {
                const placeholder = { id: `${k}-default`, name: k === 'start' ? '起点' : '终点', intro: k === 'start' ? '出发之地' : '旅途终点', effect: JSON.stringify({}) };
                pool = [placeholder];
            }
            if (!pool.length)
                continue;
            const picked = pool[Math.floor(Math.random() * pool.length)];
            let effect = safeParseJSON(picked.effect, {});
            if (k === 'combat') {
                // 普通战斗：优先使用后台已配置的敌人；为空时才按层数补全随机小怪
                const configured = effect?.combat?.enemies;
                const hasConfigured = Array.isArray(configured) && configured.length > 0;
                if (!hasConfigured) {
                    const picks = [];
                    for (let i = 0; i < smallCount; i++) {
                        if (normals.length === 0)
                            break;
                        const m = normals[Math.floor(Math.random() * normals.length)];
                        picks.push(String(m.id));
                    }
                    const counts = {};
                    for (const id of picks)
                        counts[id] = (counts[id] || 0) + 1;
                    const enemies = Object.entries(counts).map(([monsterId, count]) => ({ monsterId, count }));
                    effect = { ...(effect || {}), combat: { ...effect?.combat, enemies } };
                }
            }
            nodeEvents[n.id] = { categoryKey: k, eventId: picked.id, name: picked.name, intro: picked.intro ?? null, imageUrl: picked.imageUrl ?? null, effect, conditions: picked.conditions ?? null, refreshProbability: Math.max(0, Math.floor(Number(picked.refreshProbability ?? 0))) };
        }
        room.runtime = room.runtime || { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
        room.runtime.nodeEvents = nodeEvents;
    }
    async function applyEffect(room, playerId, effect) {
        const p = room.players[playerId];
        if (!p)
            return;
        const stats = room.runtime?.stats?.[playerId];
        if (effect?.attrs && stats) {
            const entries = Object.entries(effect.attrs);
            for (const [k, v] of entries) {
                const key = k;
                const delt = Math.floor(Number(v) || 0);
                const cur = Number(stats[key]);
                stats[key] = Math.max(0, cur + delt);
            }
        }
        if (typeof effect?.coinsDelta === 'number') {
            const delta = Number(effect.coinsDelta);
            p.coins = Math.max(0, (p.coins || 0) + delta);
            try {
                const m = room.runtime?.metrics?.[playerId];
                if (m) {
                    if (delta > 0)
                        m.coinsGained = Math.max(0, Number(m.coinsGained || 0)) + delta;
                    else
                        m.coinsSpent = Math.max(0, Number(m.coinsSpent || 0)) + Math.abs(delta);
                }
            }
            catch { }
        }
        if (typeof effect?.actionPointsDelta === 'number')
            p.ap = Math.max(0, (p.ap || 0) + Number(effect.actionPointsDelta));
        if (typeof effect?.skipTurns === 'number')
            p.skipTurns = Math.max(0, (p.skipTurns || 0) + Number(effect.skipTurns));
        if (typeof effect?.extraTurns === 'number')
            p.extraTurns = Math.max(0, (p.extraTurns || 0) + Number(effect.extraTurns));
        // 发放物品（事件奖励）
        const granted = [];
        try {
            const arr = Array.isArray(effect?.items) ? effect.items : [];
            if (arr.length) {
                p.items = Array.isArray(p.items) ? p.items : [];
                // 预取一次物品库，补齐估值与规范字段
                const libIds = Array.from(new Set(arr.map(x => x.id).filter(Boolean)));
                const libNames = Array.from(new Set(arr.map(x => x.name).filter(Boolean)));
                let lib;
                try {
                    const sid = room.settings?.scriptId || null;
                    const baseWhere = { OR: [{ id: { in: libIds } }, { name: { in: libNames } }] };
                    const where = sid ? { AND: [baseWhere, { OR: [{ scriptId: sid }, { scriptId: null }] }] } : { AND: [baseWhere, { scriptId: null }] };
                    lib = await prisma.item.findMany({ where });
                }
                catch {
                    lib = [];
                }
                for (const raw of arr) {
                    const prob = Math.max(0, Math.min(1, Number(raw.chance ?? 1)));
                    if (Math.random() > prob)
                        continue;
                    const addCnt = Math.max(1, Math.floor(Number(raw?.count || 1)));
                    let meta = raw?.id ? lib.find(l => String(l.id) === String(raw.id)) : undefined;
                    if (!meta && raw?.name)
                        meta = lib.find(l => String(l.name) === String(raw.name));
                    // 规范化一个 stack：优先使用物品库 effect/image/basePrice，保持 id/name/effect 一致
                    const normEffect = meta ? safeParseJSON(meta.effect, raw?.effect || {}) : (raw?.effect || {});
                    const basePrice = Math.max(0, Number(meta?.basePrice || raw?.price || 0));
                    const stack = {
                        id: String(raw?.id || meta?.id || raw?.name || 'item'),
                        name: String(raw?.name || meta?.name || '道具'),
                        imageUrl: (raw?.imageUrl ?? meta?.imageUrl ?? null),
                        effect: normEffect,
                        price: basePrice,
                        sellPrice: raw?.sellPrice !== undefined ? Math.max(0, Number(raw.sellPrice || 0)) : undefined,
                        rarity: raw?.rarity || 'common',
                        count: addCnt,
                    };
                    normalizeItemSlot(stack, raw?.type || meta?.type);
                    const sig = itemSignature(stack);
                    const found = p.items.find((x) => itemSignature(x) === sig);
                    if (found) {
                        found.count = Math.max(0, Number(found.count || 0)) + addCnt;
                        // 合并时抬升估值
                        if (Math.max(0, Number(found.price || 0)) < Math.max(0, Number(stack.price || 0)))
                            found.price = Math.max(0, Number(stack.price || 0));
                        if (Math.max(0, Number(found.sellPrice || 0)) < Math.max(0, Number(stack.sellPrice || 0)))
                            found.sellPrice = Math.max(0, Number(stack.sellPrice || 0));
                    }
                    else {
                        p.items.push(stack);
                    }
                    granted.push({ id: stack.id || stack.name || 'item', name: stack.name || '道具', count: addCnt, imageUrl: stack.imageUrl || null });
                }
                io.to(room.id).emit('game:inventory', { playerId, coins: p.coins, items: p.items });
                // 物品或金币变动后，刷新任务进度
                try {
                    updateQuestProgress(room);
                }
                catch { }
                try {
                    tryFinishIfQuestsDone(room.id);
                }
                catch { }
            }
        }
        catch { }
        // 属性变动后，基于速度实时重排回合顺序（当前操作者不变）
        try {
            if (room.runtime && Array.isArray(room.runtime.order) && room.runtime.order.length) {
                const currentActive = room.runtime.order[room.runtime.turnIndex || 0];
                const entries = Object.keys(room.players).map(pid => ({ pid, spd: Number(room.runtime.stats[pid]?.speed || 0) }));
                entries.sort((a, b) => b.spd - a.spd || a.pid.localeCompare(b.pid));
                const newOrder = entries.map(e => e.pid);
                room.runtime.order = newOrder;
                const idx = Math.max(0, newOrder.indexOf(currentActive));
                room.runtime.turnIndex = idx >= 0 ? idx : 0;
            }
        }
        catch { }
        // 触发任务进度刷新（物品/金币/属性变更后）
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
        return { grantedItems: granted };
    }
    function safeParseJSON(s, fallback) { try {
        return (typeof s === 'string' ? JSON.parse(s) : (s ?? fallback));
    }
    catch {
        return fallback;
    } }
    function normalizeItemSlot(item, typeLike) {
        try {
            const t = String(typeLike || item?.type || '').toLowerCase();
            if (t === 'weapon')
                item.slot = 'weapon';
            else if (t.startsWith('armor')) {
                // t 可能是 'armor' 或 'armor:sub'
                item.slot = t === 'armor' ? 'armor:body' : t;
            }
            else if (t === 'potion' || t === 'consumable') {
                const s = item.slot;
                if (s === 'weapon' || (typeof s === 'string' && s.startsWith('armor:')))
                    delete item.slot;
            }
        }
        catch { }
    }
    function normalizeNodeType(map, nodeId) {
        const node = map.nodes.find(n => n.id === nodeId);
        if (!node)
            return 'event';
        // 开放地图：直接使用生成器给定的节点类型
        return node.type || 'event';
    }
    function parseEventConditions(s) {
        if (!s)
            return {};
        try {
            const o = JSON.parse(String(s));
            return (o && typeof o === 'object') ? o : {};
        }
        catch {
            return {};
        }
    }
    function checkEventConditions(room, playerId, cond) {
        try {
            const p = room.players[playerId];
            if (!p)
                return false;
            const coinsNeed = Math.max(0, Math.floor(Number(cond.requireCoins || 0)));
            if ((p.coins || 0) < coinsNeed)
                return false;
            if (Array.isArray(cond.requireItems) && cond.requireItems.length) {
                // 统计玩家背包每种 id/name 的总数（按签名聚合不适合条件，条件按 itemId 优先匹配，其次按 name）
                const bag = Array.isArray(p.items) ? p.items : [];
                const countMap = new Map();
                for (const it of bag) {
                    const key = String(it.id || it.name || 'item');
                    countMap.set(key, (countMap.get(key) || 0) + Math.max(0, Math.floor(Number(it.count || 0))));
                }
                for (const need of cond.requireItems) {
                    const key = String(need.itemId || need.id || need.name || 'item');
                    const needCnt = Math.max(1, Math.floor(Number(need.count || 1)));
                    if ((countMap.get(key) || 0) < needCnt)
                        return false;
                }
            }
            return true;
        }
        catch {
            return true;
        }
    }
    async function maybeRefreshNodeEvent(room, nodeId, categoryKey, refreshProb) {
        try {
            const rp = Math.max(0, Math.min(100, Math.floor(Number(refreshProb || 0))));
            if (rp <= 0)
                return;
            if (Math.random() * 100 > rp)
                return; // 未命中刷新
            const cat = await prisma.actionCategory.findUnique({ where: { key: categoryKey } });
            if (!cat)
                return;
            const sid = room.settings?.scriptId || null;
            let list = await prisma.actionEvent.findMany({ where: { categoryId: cat.id, enabled: true, ...(sid ? { scriptId: sid } : { scriptId: null }) } });
            if (!list.length && sid)
                list = await prisma.actionEvent.findMany({ where: { categoryId: cat.id, enabled: true, scriptId: null } });
            if (!list.length)
                return;
            const picked = list[Math.floor(Math.random() * list.length)];
            // 解析 effect
            let effect = safeParseJSON(picked.effect, {});
            // combat 类别：与 preassign 一致的默认小怪补全
            if (categoryKey === 'combat') {
                let normals = [];
                try {
                    const sid = room.settings?.scriptId || null;
                    const ms = sid ? await prisma.monster.findMany({ where: { scriptId: sid }, select: { id: true, category: true } }) : await prisma.monster.findMany({ where: { scriptId: null }, select: { id: true, category: true } });
                    normals = ms.filter(m => (String(m.category || 'normal') === 'normal') || (String(m.category || '') === 'elite'));
                }
                catch { }
                const configured = effect?.combat?.enemies;
                const hasConfigured = Array.isArray(configured) && configured.length > 0;
                if (!hasConfigured) {
                    const smallCount = 2;
                    const picks = [];
                    for (let i = 0; i < smallCount; i++) {
                        if (normals.length === 0)
                            break;
                        const m = normals[Math.floor(Math.random() * normals.length)];
                        picks.push(String(m.id));
                    }
                    const counts = {};
                    for (const id of picks)
                        counts[id] = (counts[id] || 0) + 1;
                    const enemies = Object.entries(counts).map(([monsterId, count]) => ({ monsterId, count }));
                    effect = { ...(effect || {}), combat: { ...effect?.combat, enemies } };
                }
            }
            // 写回 runtime.nodeEvents
            if (!room.runtime)
                room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
            room.runtime.nodeEvents = room.runtime.nodeEvents || {};
            room.runtime.nodeEvents[nodeId] = {
                categoryKey,
                eventId: picked.id,
                name: picked.name,
                intro: picked.intro ?? null,
                imageUrl: picked.imageUrl ?? null,
                effect,
                conditions: picked.conditions ?? null,
                refreshProbability: Math.max(0, Math.floor(Number(picked.refreshProbability ?? 0))),
            };
            // 通知前端该节点标签可能变化
            io.to(room.id).emit('room:nodeLabel', { nodeId, name: picked.name });
        }
        catch { }
    }
    async function runCombatEncounter(room, playerId, effect, opts = {}) {
        const runtime = room.runtime;
        if (!runtime)
            return;
        const pStats = runtime.stats[playerId];
        if (!pStats)
            return;
        const playerStats = { hp: pStats.hp, attack: pStats.attack, defense: pStats.defense, speed: pStats.speed, crit: pStats.crit, critDamage: pStats.critDamage };
        const player = { id: playerId, name: room.players[playerId]?.name || 'Player', stats: playerStats };
        // 解析敌人列表
        const enemyConf = opts.elite ? (effect?.elite || effect?.combat || {}) : (effect?.combat || {});
        const enemiesIn = Array.isArray(enemyConf?.enemies) ? enemyConf.enemies : [];
        const ids = Array.from(new Set([
            ...enemiesIn.map(e => e.monsterId).filter(Boolean),
            ...(opts.elite && enemyConf?.bossId ? [String(enemyConf.bossId)] : []),
        ]));
        if (!ids.length)
            return;
        let monsters = [];
        try {
            const sid = room.settings?.scriptId || null;
            monsters = sid ? await prisma.monster.findMany({ where: { id: { in: ids }, scriptId: sid }, select: { id: true, name: true, hp: true, attack: true, defense: true, speed: true, crit: true, critDamage: true, avatarUrl: true } })
                : await prisma.monster.findMany({ where: { id: { in: ids }, scriptId: null }, select: { id: true, name: true, hp: true, attack: true, defense: true, speed: true, crit: true, critDamage: true, avatarUrl: true } });
            if ((!monsters || !monsters.length) && sid) {
                monsters = await prisma.monster.findMany({ where: { id: { in: ids }, scriptId: null }, select: { id: true, name: true, hp: true, attack: true, defense: true, speed: true, crit: true, critDamage: true, avatarUrl: true } });
            }
        }
        catch {
            monsters = [];
        }
        // 层数成长倍率
        // 开放地图：无层数成长，固定倍率 1
        const layerScale = 1;
        // 组装战斗单位
        const enemies = [];
        for (const e of enemiesIn) {
            const m = monsters.find(mm => mm.id === e.monsterId);
            if (!m)
                continue;
            const cnt = Math.max(1, Math.floor(Number(e.count) || 1));
            for (let i = 0; i < cnt; i++) {
                const stats = {
                    hp: Math.floor(m.hp * layerScale),
                    attack: Math.floor(m.attack * layerScale),
                    defense: Math.floor(m.defense * layerScale),
                    speed: Math.floor(m.speed * layerScale),
                    crit: Math.floor(m.crit * layerScale),
                    critDamage: Math.floor(m.critDamage * layerScale),
                };
                enemies.push({ id: `${m.id}#${i + 1}`, name: m.name, stats });
            }
        }
        // 精英加成
        if (opts.elite && enemyConf?.bossId) {
            const boss = monsters.find(mm => mm.id === enemyConf.bossId);
            if (boss) {
                const boost = Math.max(0, Number(enemyConf.bossBoostPercent) || 0) / 100;
                const eliteScale = (1 + boost) * layerScale;
                const stats = {
                    hp: Math.floor(boss.hp * eliteScale),
                    attack: Math.floor(boss.attack * eliteScale),
                    defense: Math.floor(boss.defense * eliteScale),
                    speed: Math.floor(boss.speed * eliteScale),
                    crit: Math.floor(boss.crit * eliteScale),
                    critDamage: Math.floor(boss.critDamage * eliteScale),
                };
                enemies.push({ id: `${boss.id}#B`, name: boss.name, stats });
            }
        }
        if (!enemies.length)
            return;
        // 顺序战斗，统计击杀与日志
        const current = { ...player, stats: { ...player.stats } };
        // 生成唯一 combatId，用于防止重复消费
        const combatId = `${room.id}:${room.runtime.turn}:${playerId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
        const allLogs = [];
        const enemyHpLeftList = enemies.map(e => e.stats.hp);
        let defeated = 0;
        let roundOffset = 0; // 用于将每场小战斗的回合号拼成全局回合号，避免反复出现 R1 误读
        for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];
            // 若该敌人之前被标记 hpLeft=0（理论上不会，因为线性处理），则跳过
            if (enemyHpLeftList[i] === 0)
                continue;
            const res = simulateBattle(current, e, { seed: `${room.id}:${room.runtime.turn}:${playerId}:${defeated}` });
            // 若同名怪物存在多个，用 #序号区分，避免日志看起来像在打同一个“尸体”
            const enemyDisplay = enemies.length > 1 ? `${e.name}#${i + 1}` : e.name;
            // 回放时可能出现缺失 defenderHpAfter，做一次本地推导补全
            const hpRuntime = {};
            hpRuntime[current.id] = current.stats.hp; // 玩家当前HP（进入本场前）
            hpRuntime[e.id] = e.stats.hp; // 敌人当前HP（进入本场）
            const mapped = res.log.map((en) => {
                let after = en.defenderHpAfter;
                if (after === undefined || after === null || Number.isNaN(after)) {
                    const prev = hpRuntime[en.defenderId];
                    if (typeof prev === 'number') {
                        const nextHp = Math.max(0, prev - Math.max(0, en.damage || 0));
                        after = nextHp;
                    }
                }
                // 更新 runtime hp
                if (after !== undefined && after !== null && Number.isFinite(after)) {
                    hpRuntime[en.defenderId] = after;
                }
                const attackerName = en.attackerId === current.id ? current.name : enemyDisplay;
                const defenderName = en.defenderId === current.id ? current.name : enemyDisplay;
                const entry = {
                    round: roundOffset + Number(en.round || 0),
                    attackerId: en.attackerId,
                    defenderId: en.defenderId,
                    damage: en.damage,
                    isCrit: en.isCrit,
                    attackerName,
                    defenderName,
                    defenderHpAfter: after,
                };
                // 附加中文可读文本：R{round} 攻击者→目标：造成 X (暴击!) （剩余HP after）
                try {
                    const dmg = Math.max(0, Number(en.damage || 0));
                    const critTxt = en.isCrit ? '暴击!' : '';
                    const hpTxt = after !== undefined && after !== null ? `（剩余HP ${after}）` : '';
                    entry.text = `R${entry.round} ${attackerName}→${defenderName}：造成 ${dmg}${critTxt ? critTxt : ' '} ${hpTxt}`.replace(/\s+/g, ' ').trim();
                }
                catch { }
                return entry;
            });
            allLogs.push(...mapped);
            roundOffset += Math.max(0, Number(res.rounds || mapped.length) || 0);
            if (res.winnerId !== current.id) {
                // 玩家死亡，敌人胜利，其剩余 hpLeft 即 res.hpLeft
                enemyHpLeftList[i] = res.hpLeft;
                current.stats.hp = 0;
                break;
            }
            else {
                // 玩家胜利，该敌人被击杀
                enemyHpLeftList[i] = 0;
                defeated += 1;
                current.stats.hp = res.hpLeft; // carry forward (玩家剩余)
            }
        }
        const win = defeated === enemies.length;
        // 应用结果：更新玩家HP
        pStats.hp = Math.max(0, Math.floor(Number(current.stats.hp) || 0));
        // 更新击杀统计
        try {
            const m = room.runtime?.metrics?.[playerId];
            if (m)
                m.kills = Math.max(0, Number(m.kills || 0)) + defeated;
        }
        catch { }
        // 奖励星币（可选）
        // 支持范围随机奖励（优先使用 min/max），否则退化到固定 rewardCoins
        const minR = Math.max(0, Math.floor(Number(enemyConf?.rewardCoinsMin ?? 0)));
        const maxR = Math.max(minR, Math.floor(Number(enemyConf?.rewardCoinsMax ?? 0)));
        const fixed = Math.max(0, Math.floor(Number(enemyConf?.rewardCoins ?? effect?.rewardCoins ?? 0)));
        const reward = (maxR > 0) ? (Math.floor(Math.random() * (maxR - minR + 1)) + minR) : fixed;
        if (win && reward > 0) {
            const p = room.players[playerId];
            if (p) {
                p.coins = Math.max(0, (p.coins || 0) + reward);
                try {
                    const m = room.runtime?.metrics?.[playerId];
                    if (m)
                        m.coinsGained = Math.max(0, Number(m.coinsGained || 0)) + reward;
                }
                catch { }
            }
        }
        // 掉落（基于怪物表）并汇总
        let dropsGranted = [];
        if (win) {
            try {
                const bagOwner = room.players[playerId];
                if (bagOwner) {
                    const allIds = Array.from(new Set(enemiesIn.map(e => e.monsterId).filter(Boolean)));
                    const mons = await prisma.monster.findMany({ where: { id: { in: allIds } } });
                    const drops = [];
                    for (const mon of mons) {
                        if (!mon?.loot)
                            continue;
                        let arr = [];
                        try {
                            arr = JSON.parse(String(mon.loot));
                        }
                        catch {
                            arr = [];
                        }
                        for (const d of (arr || [])) {
                            if (d && d.itemId)
                                drops.push(d);
                        }
                    }
                    if (drops.length) {
                        // 取物品详情以便填充 name/effect/imageUrl
                        const itemIds = Array.from(new Set(drops.map(d => d.itemId)));
                        // @ts-ignore prisma.item 将在生成客户端后可用
                        const items = await prisma.item.findMany({ where: { id: { in: itemIds } } });
                        bagOwner.items = Array.isArray(bagOwner.items) ? bagOwner.items : [];
                        for (const d of drops) {
                            const chance = Math.max(0, Math.min(1, Number(d.chance ?? 1)));
                            if (Math.random() > chance)
                                continue;
                            const count = (() => { const mn = Math.max(1, Math.floor(Number(d.min ?? 1))); const mx = Math.max(mn, Math.floor(Number(d.max ?? mn))); return Math.floor(Math.random() * (mx - mn + 1)) + mn; })();
                            const meta = items.find(it => it.id === d.itemId);
                            if (!meta)
                                continue; // 物品已删除，跳过
                            const eff = safeParseJSON(meta.effect, {});
                            const idVal = String(meta?.id || d.itemId);
                            const nameVal = meta?.name || '掉落物';
                            const basePrice = Math.max(0, Number(meta?.basePrice || 0));
                            // 掉落价按基础价显示，出售时若 sellPrice 未设定，可在出售逻辑按 50% 动态计算
                            const stack = { id: idVal, name: nameVal, imageUrl: meta?.imageUrl || null, effect: eff, price: basePrice, sellPrice: undefined, rarity: 'common', count };
                            const sig = itemSignature(stack);
                            const found = bagOwner.items.find((x) => itemSignature(x) === sig);
                            if (found) {
                                found.count = Math.max(0, Number(found.count || 0)) + count;
                                // 掉落合并也抬升估值
                                if (Math.max(0, Number(found.price || 0)) < Math.max(0, Number(stack.price || 0)))
                                    found.price = Math.max(0, Number(stack.price || 0));
                                if (Math.max(0, Number(found.sellPrice || 0)) < Math.max(0, Number(stack.sellPrice || 0)))
                                    found.sellPrice = Math.max(0, Number(stack.sellPrice || 0));
                            }
                            else {
                                bagOwner.items.push(stack);
                            }
                            // 记录掉落（按 id+name 聚合展示）
                            const key = JSON.stringify({ id: idVal, name: nameVal });
                            const exist = dropsGranted.find(x => JSON.stringify({ id: x.id, name: x.name }) === key);
                            if (exist)
                                exist.count += count;
                            else
                                dropsGranted.push({ id: idVal, name: nameVal, count, imageUrl: stack.imageUrl || null });
                        }
                        io.to(room.id).emit('game:inventory', { playerId, coins: bagOwner.coins, items: bagOwner.items });
                    }
                }
            }
            catch { }
        }
        // 广播战斗结果（包含掉落与奖励信息）；elite 字段沿用用于标识是否为首领战
        // 构造多敌人视图（顺序战）：根据 defeated 计算每个敌人剩余生命
        try {
            const initialPlayerMaxHp = playerStats.hp; // 初始 HP
            const enemiesPayload = enemies.map((e, idx) => {
                const baseId = String(e.id).split('#')[0];
                const mon = monsters.find(m => m.id === baseId);
                const maxHp = e.stats.hp;
                const hpLeftEnemy = Math.max(0, Math.min(maxHp, enemyHpLeftList[idx] ?? maxHp));
                return {
                    id: e.id,
                    name: e.name,
                    hp: maxHp,
                    maxHp,
                    hpLeft: hpLeftEnemy,
                    speed: e.stats.speed,
                    avatarUrl: mon?.avatarUrl || null,
                    elite: !!opts.elite,
                    boss: !!opts.elite,
                };
            });
            io.to(room.id).emit('game:combat', {
                playerId,
                win,
                hpLeft: pStats.hp,
                log: allLogs,
                combatId,
                elite: !!opts.elite,
                boss: !!opts.elite,
                coinsRewarded: win ? reward : 0,
                drops: dropsGranted,
                playerMaxHp: initialPlayerMaxHp,
                playerSpeed: playerStats.speed,
                enemies: enemiesPayload,
            });
            try {
                if (process.env.NODE_ENV !== 'production') {
                    const missing = enemiesPayload.filter(e => !e.avatarUrl).map(e => e.id);
                    if (missing.length)
                        console.log('[combat][debug] missing enemy avatarUrl ids:', missing);
                }
            }
            catch { }
        }
        catch {
            io.to(room.id).emit('game:combat', { playerId, win, hpLeft: pStats.hp, log: allLogs, combatId, elite: !!opts.elite, boss: !!opts.elite, coinsRewarded: win ? reward : 0, drops: dropsGranted });
        }
        try {
            if (!room.runtime)
                room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
            room.runtime.pendingInteractions = room.runtime.pendingInteractions || {};
            try {
                room.runtime.pendingInteractions[playerId] = { kind: 'combat', payload: {
                        playerId,
                        win,
                        hpLeft: pStats.hp,
                        log: allLogs,
                        combatId,
                        elite: !!opts.elite,
                        boss: !!opts.elite,
                        coinsRewarded: win ? reward : 0,
                        drops: dropsGranted,
                        playerMaxHp: playerStats.hp,
                        playerSpeed: playerStats.speed,
                        enemies: enemies.map((e, idx) => {
                            const baseId = String(e.id).split('#')[0];
                            const mon = monsters.find(m => m.id === baseId);
                            const maxHp = e.stats.hp;
                            // 使用之前计算的 enemyHpLeftList；若该敌人已被击败则 0；未战斗的保持满血
                            const hpLeft = enemyHpLeftList[idx] !== undefined ? enemyHpLeftList[idx] : maxHp;
                            return {
                                id: e.id,
                                name: e.name,
                                hp: maxHp,
                                maxHp,
                                hpLeft: Math.max(0, Math.min(maxHp, hpLeft)),
                                speed: e.stats.speed,
                                avatarUrl: mon?.avatarUrl || null,
                                elite: !!opts.elite,
                                boss: !!opts.elite,
                            };
                        }),
                    } };
            }
            catch { }
        }
        catch { }
        // 全局日志
        try {
            const name = room.players[playerId]?.name || playerId;
            if (win) {
                const gainStr = (reward > 0 ? `，获得星币${reward}` : '') + ((dropsGranted || []).length ? `，掉落：${dropsGranted.map(d => `${d.name}x${d.count}`).join('、')}` : '');
                appendGlobalMsg(room, `${name} 战斗胜利${gainStr}`);
                // 普通战斗胜利后：更新任务进度并尝试通关
                try {
                    updateQuestProgress(room);
                }
                catch { }
                try {
                    tryFinishIfQuestsDone(room.id);
                }
                catch { }
                try {
                    tryFinishIfAllAtEnd(room.id);
                }
                catch { }
            }
            else {
                appendGlobalMsg(room, `${name} 战斗失败，HP 归零`);
            }
        }
        catch { }
        // 检查是否全员战败 -> 待结算（失败）
        try {
            if (!win) {
                const allDead = Object.keys(room.players).length > 0 && Object.keys(room.players).every(pid => Number(room.runtime?.stats?.[pid]?.hp || 0) <= 0);
                if (allDead) {
                    room.runtime = room.runtime || { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
                    room.runtime.pendingEnd = true;
                    room.runtime.pendingEndReason = 'failure';
                    room.runtime.pendingEndAcks = {};
                    io.to(room.id).emit('game:info', { type: 'pendingEnd' });
                }
            }
        }
        catch { }
    }
    // 团队首领战：所有到该 boss 节点且存活的玩家作为 allies，共同对战精英敌群（含boss）
    async function runBossTeamEncounter(room, nodeId, effect, triggerPlayerId) {
        const runtime = room.runtime;
        if (!runtime)
            return;
        // 参战盟友：位置在 nodeId 且 hp>0
        const allyIds = Object.keys(room.players).filter(pid => room.positions[pid] === nodeId && Number(runtime.stats?.[pid]?.hp || 0) > 0);
        if (allyIds.length === 0)
            return;
        const allies = allyIds.map(pid => {
            const s = runtime.stats[pid];
            return { id: pid, name: room.players[pid]?.name || 'Player', stats: { hp: s.hp, attack: s.attack, defense: s.defense, speed: s.speed, crit: s.crit, critDamage: s.critDamage } };
        });
        // 敌人配置沿用 elite 分支（包含 bossId 与小怪）
        const enemyConf = effect?.elite || effect?.combat || {};
        const enemiesIn = Array.isArray(enemyConf?.enemies) ? enemyConf.enemies : [];
        const ids = Array.from(new Set([
            ...enemiesIn.map(e => e.monsterId).filter(Boolean),
            ...(enemyConf?.bossId ? [String(enemyConf.bossId)] : []),
        ]));
        if (!ids.length)
            return;
        let monsters = [];
        try {
            const sid = room.settings?.scriptId || null;
            monsters = sid ? await prisma.monster.findMany({ where: { id: { in: ids }, scriptId: sid }, select: { id: true, name: true, hp: true, attack: true, defense: true, speed: true, crit: true, critDamage: true, avatarUrl: true } })
                : await prisma.monster.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, hp: true, attack: true, defense: true, speed: true, crit: true, critDamage: true, avatarUrl: true } });
            if ((!monsters || !monsters.length) && sid) {
                monsters = await prisma.monster.findMany({ where: { id: { in: ids }, scriptId: null }, select: { id: true, name: true, hp: true, attack: true, defense: true, speed: true, crit: true, critDamage: true, avatarUrl: true } });
            }
        }
        catch {
            monsters = [];
        }
        const layerScale = 1;
        const enemies = [];
        for (const e of enemiesIn) {
            const m = monsters.find(mm => mm.id === e.monsterId);
            if (!m)
                continue;
            const cnt = Math.max(1, Math.floor(Number(e.count) || 1));
            for (let i = 0; i < cnt; i++) {
                const stats = { hp: Math.floor(m.hp * layerScale), attack: Math.floor(m.attack * layerScale), defense: Math.floor(m.defense * layerScale), speed: Math.floor(m.speed * layerScale), crit: Math.floor(m.crit * layerScale), critDamage: Math.floor(m.critDamage * layerScale) };
                enemies.push({ id: `${m.id}#${i + 1}`, name: m.name, stats });
            }
        }
        if (enemyConf?.bossId) {
            const boss = monsters.find(mm => mm.id === enemyConf.bossId);
            if (boss) {
                const boost = Math.max(0, Number(enemyConf.bossBoostPercent) || 0) / 100;
                const eliteScale = (1 + boost) * layerScale;
                const stats = { hp: Math.floor(boss.hp * eliteScale), attack: Math.floor(boss.attack * eliteScale), defense: Math.floor(boss.defense * eliteScale), speed: Math.floor(boss.speed * eliteScale), crit: Math.floor(boss.crit * eliteScale), critDamage: Math.floor(boss.critDamage * eliteScale) };
                enemies.push({ id: `${boss.id}#B`, name: boss.name, stats });
            }
        }
        if (!enemies.length)
            return;
        // 预先快照敌人初始 HP 作为 maxHp（因为 simulateTeamBattle 返回的 enemiesAfter 中只剩余当前 HP）
        const enemyInitialSnapshot = enemies.map(e => ({ id: e.id, name: e.name, maxHp: e.stats.hp }));
        const res = simulateTeamBattle(allies, enemies, { seed: `${room.id}:${room.runtime.turn}:BOSS` });
        const combatId = `${room.id}:${room.runtime.turn}:BOSS:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
        // 更新各盟友 HP
        for (const al of (res.alliesAfter || [])) {
            const s = runtime.stats[al.id];
            if (!s)
                continue;
            s.hp = Math.max(0, Math.floor(Number(al.stats.hp) || 0));
        }
        // 奖励：对存活盟友逐人发放（与单挑逻辑一致）
        const minR = Math.max(0, Math.floor(Number(enemyConf?.rewardCoinsMin ?? 0)));
        const maxR = Math.max(minR, Math.floor(Number(enemyConf?.rewardCoinsMax ?? 0)));
        const fixed = Math.max(0, Math.floor(Number(enemyConf?.rewardCoins ?? effect?.rewardCoins ?? 0)));
        const reward = (maxR > 0) ? (Math.floor(Math.random() * (maxR - minR + 1)) + minR) : fixed;
        if (res.win && reward > 0) {
            for (const pid of allyIds) {
                const p = room.players[pid];
                if (!p)
                    continue;
                p.coins = Math.max(0, (p.coins || 0) + reward);
                try {
                    const m = room.runtime?.metrics?.[pid];
                    if (m)
                        m.coinsGained = Math.max(0, Number(m.coinsGained || 0)) + reward;
                }
                catch { }
            }
        }
        // 聚合日志（BattleLogEntry 兼容客户端渲染）
        // 团队战回放：补全 defenderHpAfter
        const teamHpRuntime = {};
        allies.forEach(a => teamHpRuntime[a.id] = a.stats.hp);
        enemies.forEach(e => teamHpRuntime[e.id] = e.stats.hp);
        let mapped = (res.log || []).map((en) => {
            let after = en.defenderHpAfter;
            if (after === undefined || after === null || Number.isNaN(after)) {
                const prev = teamHpRuntime[en.defenderId];
                if (typeof prev === 'number')
                    after = Math.max(0, prev - Math.max(0, en.damage || 0));
            }
            if (typeof after === 'number' && Number.isFinite(after))
                teamHpRuntime[en.defenderId] = after;
            return {
                round: en.round,
                attackerId: en.attackerId,
                defenderId: en.defenderId,
                damage: en.damage,
                isCrit: en.isCrit,
                attackerName: allies.find(a => a.id === en.attackerId)?.name || enemies.find(e => e.id === en.attackerId)?.name || '单位',
                defenderName: allies.find(a => a.id === en.defenderId)?.name || enemies.find(e => e.id === en.defenderId)?.name || '单位',
                defenderHpAfter: after,
            };
        });
        // 日志过滤：仅保留攻击/防御双方均在本次战斗实体集合内的条目
        const validIds = new Set([...allies.map(a => a.id), ...enemies.map(e => e.id)]);
        mapped = mapped.filter(e => validIds.has(e.attackerId) && validIds.has(e.defenderId));
        // 死亡截断：同一 defender HP 首次降为 0 后，移除其后续再次被作为 defender 的日志（理论上不应再出现，防御性处理）
        const dead = new Set();
        mapped = mapped.filter(en => {
            if (dead.has(en.defenderId))
                return false;
            if (Number(en.defenderHpAfter) === 0)
                dead.add(en.defenderId);
            return true;
        });
        // 团队首领战：构造 enemiesPayload 使用 res.enemiesAfter
        try {
            const playerMaxHpVal = allies.find(a => a.id === triggerPlayerId)?.stats.hp || runtime.stats[triggerPlayerId]?.hp || 0;
            const playerSpeedVal = allies.find(a => a.id === triggerPlayerId)?.stats.speed || runtime.stats[triggerPlayerId]?.speed || 0;
            const enemiesPayload = enemyInitialSnapshot.map(init => {
                const after = (res.enemiesAfter || []).find((e) => e.id === init.id);
                const baseId = String(init.id).split('#')[0];
                const mon = monsters.find(m => m.id === baseId);
                const finalHp = after?.stats?.hp ?? 0;
                return {
                    id: init.id,
                    name: init.name,
                    hp: finalHp, // 当前剩余 HP
                    hpLeft: finalHp, // 与 hp 同步
                    maxHp: init.maxHp, // 初始最大 HP
                    speed: after?.stats?.speed ?? enemies.find(e => e.id === init.id)?.stats.speed,
                    avatarUrl: mon?.avatarUrl || null,
                    elite: true,
                    boss: true,
                };
            });
            if (process.env.NODE_ENV !== 'production') {
                try {
                    console.log('[teamCombat] emit', {
                        allies: allies.map(a => ({ id: a.id, hpInit: a.stats.hp, hpAfter: (res.alliesAfter || []).find(x => x.id === a.id)?.stats.hp })),
                        enemiesInit: enemyInitialSnapshot,
                        enemiesAfter: (res.enemiesAfter || []).map((e) => ({ id: e.id, hp: e.stats?.hp })),
                        logOrig: res.log?.length || 0,
                        logFiltered: mapped.length,
                    });
                }
                catch { }
            }
            io.to(room.id).emit('game:combat', {
                playerId: triggerPlayerId,
                win: !!res.win,
                hpLeft: runtime.stats[triggerPlayerId]?.hp ?? 0,
                log: mapped,
                combatId,
                elite: true,
                boss: true,
                coinsRewarded: res.win ? reward : 0,
                drops: [],
                playerMaxHp: playerMaxHpVal,
                playerSpeed: playerSpeedVal,
                enemies: enemiesPayload,
            });
        }
        catch {
            io.to(room.id).emit('game:combat', { playerId: triggerPlayerId, win: !!res.win, hpLeft: runtime.stats[triggerPlayerId]?.hp ?? 0, log: mapped, combatId, elite: true, boss: true, coinsRewarded: res.win ? reward : 0, drops: [] });
        }
        try {
            if (!room.runtime)
                room.runtime = { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
            room.runtime.pendingInteractions = room.runtime.pendingInteractions || {};
            try {
                const playerMaxHpVal2 = allies.find(a => a.id === triggerPlayerId)?.stats.hp || runtime.stats[triggerPlayerId]?.hp || 0;
                const playerSpeedVal2 = allies.find(a => a.id === triggerPlayerId)?.stats.speed || runtime.stats[triggerPlayerId]?.speed || 0;
                room.runtime.pendingInteractions[triggerPlayerId] = { kind: 'combat', payload: {
                        playerId: triggerPlayerId,
                        win: !!res.win,
                        hpLeft: runtime.stats[triggerPlayerId]?.hp ?? 0,
                        log: mapped,
                        combatId,
                        elite: true,
                        boss: true,
                        coinsRewarded: res.win ? reward : 0,
                        drops: [],
                        playerMaxHp: playerMaxHpVal2,
                        playerSpeed: playerSpeedVal2,
                        enemies: enemyInitialSnapshot.map(init => {
                            const after = (res.enemiesAfter || []).find((e) => e.id === init.id);
                            const baseId = String(init.id).split('#')[0];
                            const mon = monsters.find(m => m.id === baseId);
                            const finalHp = after?.stats?.hp ?? 0;
                            return {
                                id: init.id,
                                name: init.name,
                                hp: finalHp,
                                hpLeft: finalHp,
                                maxHp: init.maxHp,
                                speed: after?.stats?.speed ?? enemies.find(e => e.id === init.id)?.stats.speed,
                                avatarUrl: mon?.avatarUrl || null,
                                elite: true,
                                boss: true,
                            };
                        }),
                    } };
            }
            catch { }
        }
        catch { }
        try {
            appendGlobalMsg(room, res.win ? `全队击败首领` : `首领战失败`);
        }
        catch { }
        // 胜利后：
        if (res.win) {
            // 开放世界：胜利后尝试是否所有人均已在终点
            try {
                updateQuestProgress(room);
            }
            catch { }
            try {
                tryFinishIfQuestsDone(room.id);
            }
            catch { }
            try {
                tryFinishIfAllAtEnd(room.id);
            }
            catch { }
        }
        // 若团灭，则进入失败待结算
        if (!res.win) {
            try {
                const allDead = Object.keys(room.players).length > 0 && Object.keys(room.players).every(pid => Number(room.runtime?.stats?.[pid]?.hp || 0) <= 0);
                if (allDead) {
                    room.runtime = room.runtime || { turn: 1, layer: 1, totalLayers: 1, stats: {}, order: [], turnIndex: 0 };
                    room.runtime.pendingEnd = true;
                    room.runtime.pendingEndReason = 'failure';
                    room.runtime.pendingEndAcks = {};
                    io.to(room.id).emit('game:info', { type: 'pendingEnd' });
                }
            }
            catch { }
        }
    }
    function shopBuy(roomId, socketId, itemIndex) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        const runtime = room.runtime;
        const open = runtime?.openShops?.[playerId];
        if (!open)
            throw new Error('当前不在商店');
        const items = Array.isArray(open.items) ? open.items : [];
        const idx = Math.floor(Number(itemIndex));
        if (idx < 0 || idx >= items.length)
            throw new Error('无效的商品');
        const item = items[idx];
        // 使用后端配置的 type 字段决定装备槽位，避免通过属性误判
        try {
            const t = String(item?.type || '').toLowerCase();
            if (t === 'weapon')
                item.slot = 'weapon';
            else if (t.startsWith('armor'))
                item.slot = (t === 'armor' ? 'armor:body' : t);
            else if (t === 'potion' || t === 'consumable') {
                const s = item.slot;
                if (s === 'weapon' || (typeof s === 'string' && s.startsWith('armor:')))
                    delete item.slot;
            }
        }
        catch { }
        const price = Math.max(0, Math.floor(Number(item?.price) || 0));
        const p = room.players[playerId];
        if (!p)
            throw new Error('Player not found');
        if ((p.coins || 0) < price)
            throw new Error('星币不足');
        p.coins = Math.max(0, (p.coins || 0) - price);
        try {
            const m = room.runtime?.metrics?.[playerId];
            if (m)
                m.coinsSpent = Math.max(0, Number(m.coinsSpent || 0)) + price;
        }
        catch { }
        // 购买不再立即生效，物品进入背包，后续再使用
        // 放入背包（堆叠）
        p.items = Array.isArray(p.items) ? p.items : [];
        const sig = itemSignature(item);
        const found = p.items.find((it) => itemSignature(it) === sig);
        if (found) {
            // 如果旧堆栈缺少 slot 而新物品有，补齐（老版本遗留修复）
            if (!found.slot && item?.slot)
                found.slot = item.slot;
            found.count = Math.max(0, Number(found.count || 0)) + 1;
            const sell = item?.sellPrice !== undefined ? Math.max(0, Number(item.sellPrice || 0)) : Math.floor(price * 0.8);
            // 合并时抬升估值
            if (price > Math.max(0, Number(found.price || 0)))
                found.price = price;
            if (sell > Math.max(0, Number(found.sellPrice || 0)))
                found.sellPrice = sell;
        }
        else {
            p.items.push({ id: item?.id, name: item?.name || '道具', imageUrl: item?.imageUrl || null, slot: item?.slot || undefined, effect: item?.effect || {}, price, sellPrice: item?.sellPrice !== undefined ? Math.max(0, Number(item.sellPrice || 0)) : Math.floor(price * 0.8), rarity: item?.rarity || 'common', count: 1 });
        }
        // 商店库存减一；若为 0 则移除该条目
        try {
            const left = Math.max(0, Math.floor(Number(item?.count || 1)) - 1);
            if (left <= 0) {
                open.items = items.filter((_it, i) => i !== idx);
            }
            else {
                item.count = left;
                open.items = items;
            }
        }
        catch { }
        // 同步挂起交互中的商店快照，防止刷新出现已购买商品的旧影像
        try {
            if (room.runtime?.pendingInteractions?.[playerId]?.kind === 'shop') {
                room.runtime.pendingInteractions[playerId].payload.items = Array.isArray(open.items) ? open.items : [];
            }
        }
        catch { }
        io.to(room.id).emit('game:shopResult', { playerId, itemIndex: idx, coins: p.coins, itemsLeft: Array.isArray(open.items) ? open.items : [] });
        try {
            const name = room.players[playerId]?.name || playerId;
            appendGlobalMsg(room, `${name} 购买：${item?.name || '物品'} x1（花费${price}星币）`, { type: 'item', from: playerId, amount: price, item });
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
    }
    function askHelp(roomId, socketId, toPlayerId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        if (!room.runtime || !room.runtime.order || room.runtime.turnIndex === undefined)
            throw new Error('回合未初始化');
        const activeId = room.runtime.order[room.runtime.turnIndex];
        if (activeId !== playerId)
            throw new Error('当前不是你的回合');
        const hp = Number(room.runtime?.stats?.[playerId]?.hp || 0);
        if (hp > 0)
            throw new Error('仅阵亡时可请求救援');
        const fromName = room.players[playerId]?.name || playerId;
        const toName = toPlayerId ? (room.players[toPlayerId]?.name || toPlayerId) : undefined;
        appendGlobalMsg(room, `${fromName} 请求救援${toName ? `（@${toName}）` : ''}`);
        io.to(room.id).emit('game:info', { type: 'help', playerId, toPlayerId });
    }
    function sellItem(roomId, socketId, itemIndex, countIn) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        // 需要当前在商店节点
        if (!room.map)
            throw new Error('Game not started');
        const nodeId = room.positions[playerId];
        const nodeType = nodeId ? normalizeNodeType(room.map, nodeId) : '';
        if (nodeType !== 'shop')
            throw new Error('仅能在商店出售');
        const p = room.players[playerId];
        if (!p)
            throw new Error('Player not found');
        const bag = Array.isArray(p.items) ? p.items : [];
        const idx = Math.floor(Number(itemIndex));
        if (idx < 0 || idx >= bag.length)
            throw new Error('无效物品');
        const it = bag[idx];
        const unit = Math.max(0, Math.floor(Number(it?.price) || 0));
        const resaleUnit = Math.max(0, Math.floor(Number(it?.sellPrice ?? Math.floor(unit * 0.5))));
        const owned = Math.max(1, Math.floor(Number(it?.count || 1)));
        const cnt = Math.max(1, Math.floor(Number(countIn || 1)));
        const sellCnt = Math.min(cnt, owned);
        // 卖出：返还金币，按数量
        p.coins = Math.max(0, (p.coins || 0) + resaleUnit * sellCnt);
        try {
            const m = room.runtime?.metrics?.[playerId];
            if (m)
                m.coinsGained = Math.max(0, Number(m.coinsGained || 0)) + resaleUnit * sellCnt;
        }
        catch { }
        if (owned - sellCnt <= 0)
            p.items = bag.filter((_v, i) => i !== idx);
        else
            it.count = owned - sellCnt;
        io.to(room.id).emit('game:inventory', { playerId, coins: p.coins, items: p.items });
        try {
            const name = room.players[playerId]?.name || playerId;
            appendGlobalMsg(room, `${name} 出售：${it?.name || '物品'} x${sellCnt}（获得${resaleUnit * sellCnt}星币）`, { type: 'item', from: playerId, amount: resaleUnit * sellCnt, item: { ...(it || {}), count: sellCnt } });
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
    }
    function sellItems(roomId, socketId, entries) {
        for (const ent of (entries || [])) {
            try {
                sellItem(roomId, socketId, Number(ent.index), Number(ent.count || 1));
            }
            catch { }
        }
    }
    function transferItem(roomId, socketId, toPlayerId, itemIndex, countIn) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const fromId = map.playerId;
        const fromPos = room.positions[fromId];
        const toPos = room.positions[toPlayerId];
        if (!fromPos || !toPos || fromPos !== toPos)
            throw new Error('需要与对方在同一节点');
        const from = room.players[fromId];
        const to = room.players[toPlayerId];
        if (!from || !to)
            throw new Error('玩家不存在');
        const bag = Array.isArray(from.items) ? from.items : [];
        const idx = Math.floor(Number(itemIndex));
        if (idx < 0 || idx >= bag.length)
            throw new Error('无效物品');
        const it = bag[idx];
        const owned = Math.max(1, Math.floor(Number(it?.count || 1)));
        const moveCnt = Math.max(1, Math.min(owned, Math.floor(Number(countIn || 1))));
        // 扣减来源数量
        if (owned - moveCnt <= 0)
            from.items = bag.filter((_v, i) => i !== idx);
        else
            it.count = owned - moveCnt;
        // 目标堆叠
        to.items = Array.isArray(to.items) ? to.items : [];
        const sig = itemSignature(it);
        const found = to.items.find((x) => itemSignature(x) === sig);
        if (found)
            found.count = Math.max(0, Number(found.count || 0)) + moveCnt;
        else
            to.items.push({ ...it, count: moveCnt });
        const entry = { id: randomUUID(), ts: Date.now(), type: 'item', from: fromId, to: toPlayerId, item: { ...(it || {}), count: moveCnt } };
        appendTradeLog(room, entry);
        io.to(room.id).emit('game:trade', { from: fromId, to: toPlayerId, itemIndex: idx, item: it, coins: { [fromId]: from.coins || 0, [toPlayerId]: to.coins || 0 } });
        io.to(room.id).emit('game:tradeLog', entry);
        try {
            const fromName = room.players[fromId]?.name || fromId;
            const toName = room.players[toPlayerId]?.name || toPlayerId;
            appendGlobalMsg(room, `${fromName} → ${toName} 赠送 ${it?.name || '物品'} x${moveCnt}`, { type: 'item', from: fromId, to: toPlayerId, item: { ...(it || {}), count: moveCnt } });
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
    }
    function transferItems(roomId, socketId, toPlayerId, entries) {
        for (const ent of (entries || [])) {
            try {
                transferItem(roomId, socketId, toPlayerId, Number(ent.index), Number(ent.count || 1));
            }
            catch { }
        }
    }
    function transferCoins(roomId, socketId, toPlayerId, amount) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const fromId = map.playerId;
        const fromPos = room.positions[fromId];
        const toPos = room.positions[toPlayerId];
        if (!fromPos || !toPos || fromPos !== toPos)
            throw new Error('需要与对方在同一节点');
        const from = room.players[fromId];
        const to = room.players[toPlayerId];
        if (!from || !to)
            throw new Error('玩家不存在');
        const amt = Math.max(0, Math.floor(Number(amount) || 0));
        const MAX_TRANSFER = 1000;
        if (amt > MAX_TRANSFER)
            throw new Error(`单次转账上限为 ${MAX_TRANSFER}`);
        if ((from.coins || 0) < amt)
            throw new Error('余额不足');
        from.coins = Math.max(0, (from.coins || 0) - amt);
        to.coins = Math.max(0, (to.coins || 0) + amt);
        const entry = { id: randomUUID(), ts: Date.now(), type: 'coins', from: fromId, to: toPlayerId, amount: amt };
        appendTradeLog(room, entry);
        io.to(room.id).emit('game:trade', { from: fromId, to: toPlayerId, coinsTransfer: amt, coins: { [fromId]: from.coins || 0, [toPlayerId]: to.coins || 0 } });
        io.to(room.id).emit('game:tradeLog', entry);
        try {
            const fromName = room.players[fromId]?.name || fromId;
            const toName = room.players[toPlayerId]?.name || toPlayerId;
            appendGlobalMsg(room, `${fromName} → ${toName} 转账 ${amt} 星币`, { type: 'coins', from: fromId, to: toPlayerId, amount: amt });
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
    }
    // 撤销交易功能已移除（原 undoTrade 函数）。若需恢复，可从版本控制历史中找回。
    function useItem(roomId, socketId, itemIndex, toPlayerId) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        // 仅允许当前回合的玩家使用
        if (!room.runtime || !room.runtime.order || room.runtime.turnIndex === undefined)
            throw new Error('回合未初始化');
        const activeId = room.runtime.order[room.runtime.turnIndex];
        if (activeId !== playerId)
            throw new Error('当前不是你的回合');
        const p = room.players[playerId];
        if (!p)
            throw new Error('Player not found');
        // 死亡不可使用（可由他人对其使用）
        const aliveSelf = Number(room.runtime?.stats?.[playerId]?.hp || 0) > 0;
        const bag = Array.isArray(p.items) ? p.items : [];
        const idx = Math.floor(Number(itemIndex));
        if (idx < 0 || idx >= bag.length)
            throw new Error('无效物品');
        const it = bag[idx];
        // 若为装备类物品，禁止直接 use（基于 slot 或 type 明确判断，不再用属性推断）
        try {
            const t = String(it?.type || '').toLowerCase();
            if (!it.slot && (t === 'weapon' || t.startsWith('armor')))
                it.slot = t === 'armor' ? 'armor:body' : t; // 补齐缺失 slot
            const s = String(it?.slot || '');
            if (s === 'weapon' || s.startsWith('armor:'))
                throw new Error('该物品为装备，请使用“装备”按钮而不是直接使用');
        }
        catch { }
        const eff = it?.effect || {};
        const targetId = String(toPlayerId || playerId);
        // 去除同节点限制：允许跨节点对队友使用
        // 若对自己使用，且已战败则禁止
        if (targetId === playerId && !aliveSelf)
            throw new Error('已战败，无法行动');
        const beforeHp = Number(room.runtime?.stats?.[targetId]?.hp || 0);
        // 记录增量，便于前端聚合展示
        const attrsDelta = { ...(eff?.attrs || {}) };
        const coinsDelta = Number(eff?.coinsDelta || 0) || 0;
        applyEffect(room, targetId, eff);
        // 消耗1份；若为非堆叠则移除
        const owned = Math.max(1, Math.floor(Number(it?.count || 1)));
        if (owned - 1 <= 0)
            p.items = bag.filter((_v, i) => i !== idx);
        else
            it.count = owned - 1;
        io.to(room.id).emit('game:inventory', { playerId, coins: p.coins, items: p.items });
        // 可选：广播行动描述
        io.to(room.id).emit('game:action', {
            playerId,
            category: { key: 'item', name: '使用物品', imageUrl: it?.imageUrl || null },
            event: { id: it?.id || '', name: it?.name || '物品', intro: null, imageUrl: it?.imageUrl || null },
            effect: eff,
        });
        // 物品使用只作为附加行动，不阻塞地图显示，不记录为 pendingInteraction
        try {
            const name = room.players[playerId]?.name || playerId;
            const targetName = room.players[targetId]?.name || targetId;
            appendGlobalMsg(room, `${name} 使用：${it?.name || '物品'}${targetId !== playerId ? `（目标：${targetName}）` : ''}`);
            const afterHp = Number(room.runtime?.stats?.[targetId]?.hp || 0);
            if (beforeHp <= 0 && afterHp > 0)
                appendGlobalMsg(room, `${targetName} 被复活`);
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
        return { attrsDelta, coinsDelta };
    }
    function equipItem(roomId, socketId, itemIndex) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        if (!room.runtime || !room.runtime.order || room.runtime.turnIndex === undefined)
            throw new Error('回合未初始化');
        const activeId = room.runtime.order[room.runtime.turnIndex];
        if (activeId !== playerId)
            throw new Error('当前不是你的回合');
        const p = room.players[playerId];
        if (!p)
            throw new Error('Player not found');
        const bag = Array.isArray(p.items) ? p.items : [];
        const idx = Math.floor(Number(itemIndex));
        if (idx < 0 || idx >= bag.length)
            throw new Error('无效物品');
        const it = bag[idx];
        // 根据 type 设定 slot；不再通过属性推断，避免药水被误识别
        if (!it?.slot) {
            try {
                const t = String(it?.type || '').toLowerCase();
                if (t === 'weapon')
                    it.slot = 'weapon';
                else if (t.startsWith('armor'))
                    it.slot = (t === 'armor' ? 'armor:body' : t);
            }
            catch { }
        }
        let slot = it?.slot ? String(it.slot) : '';
        if (slot === 'armor')
            slot = 'armor:body'; // 兼容旧数据
        if (!slot || (slot !== 'weapon' && !slot.startsWith('armor:')))
            throw new Error('该物品不可装备');
        // init runtime containers
        room.runtime.equipped = room.runtime.equipped || {};
        room.runtime.equipBonuses = room.runtime.equipBonuses || {};
        const curEq = room.runtime.equipped[playerId] || {};
        curEq.armors = curEq.armors || {};
        const curBonus = room.runtime.equipBonuses[playerId] || {};
        const stats = room.runtime.stats[playerId];
        if (!stats)
            throw new Error('Stats missing');
        // 先移除当前槽位的加成
        const removeAttrs = (gear) => {
            try {
                if (!gear)
                    return;
                const eff = (gear.effect || {});
                const attrs = eff?.attrs;
                if (!attrs)
                    return;
                for (const [k, v] of Object.entries(attrs)) {
                    const key = k;
                    const delt = -Math.floor(Number(v) || 0);
                    stats[key] = Math.max(0, Number(stats[key] || 0) + delt);
                    // 记录总计加成
                    curBonus[key] = Math.max(0, Number(curBonus[key] || 0) + delt);
                }
            }
            catch { }
        };
        const applyAttrs = (gear) => {
            try {
                if (!gear)
                    return;
                const eff = (gear.effect || {});
                const attrs = eff?.attrs;
                if (!attrs)
                    return;
                for (const [k, v] of Object.entries(attrs)) {
                    const key = k;
                    const delt = Math.floor(Number(v) || 0);
                    stats[key] = Math.max(0, Number(stats[key] || 0) + delt);
                    curBonus[key] = Math.max(0, Number(curBonus[key] || 0)) + delt;
                }
            }
            catch { }
        };
        // 取下旧装备（同槽位）
        let unequipped = null;
        if (slot === 'weapon' && curEq.weapon) {
            unequipped = { ...curEq.weapon, count: 1 };
            removeAttrs(curEq.weapon);
            curEq.weapon = null;
        }
        if (slot.startsWith('armor:')) {
            const prev = curEq.armors[slot] || curEq.armor || null; // 兼容旧 armor 单槽
            if (prev) {
                unequipped = { ...prev, count: 1 };
                removeAttrs(prev);
                curEq.armors[slot] = null;
                curEq.armor = null;
            }
        }
        // 穿上新装备（从背包扣减1）
        const owned = Math.max(1, Math.floor(Number(it?.count || 1)));
        if (owned - 1 <= 0)
            p.items = bag.filter((_v, i) => i !== idx);
        else
            it.count = owned - 1;
        const toEquip = { ...it, count: 1 };
        if (slot === 'weapon')
            curEq.weapon = { ...toEquip };
        else if (slot.startsWith('armor:'))
            curEq.armors[slot] = { ...toEquip };
        applyAttrs(toEquip);
        room.runtime.equipped[playerId] = curEq;
        room.runtime.equipBonuses[playerId] = curBonus;
        // 旧装备放回包
        if (unequipped) {
            p.items = Array.isArray(p.items) ? p.items : [];
            const sig = itemSignature(unequipped);
            const found = p.items.find((x) => itemSignature(x) === sig);
            if (found)
                found.count = Math.max(0, Number(found.count || 0)) + 1;
            else
                p.items.push({ ...unequipped, count: 1 });
        }
        io.to(room.id).emit('game:inventory', { playerId, coins: p.coins, items: p.items });
        try {
            const name = room.players[playerId]?.name || playerId;
            const label = slot === 'weapon' ? '武器' : (slot === 'armor:body' ? '胸甲' : slot === 'armor:head' ? '头部' : slot.startsWith('armor:ring') ? '戒指' : slot === 'armor:amulet' ? '项链' : '防具');
            appendGlobalMsg(room, `${name} 装备：${it?.name || '装备'}（${label}）`);
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
    }
    function unequipItem(roomId, socketId, slotIn) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const map = socketIndex.get(socketId);
        if (!map || map.roomId !== roomId)
            throw new Error('Player not in room');
        const playerId = map.playerId;
        if (!room.runtime || !room.runtime.order || room.runtime.turnIndex === undefined)
            throw new Error('回合未初始化');
        const activeId = room.runtime.order[room.runtime.turnIndex];
        if (activeId !== playerId)
            throw new Error('当前不是你的回合');
        const p = room.players[playerId];
        if (!p)
            throw new Error('Player not found');
        let slot = (slotIn || '').toString();
        if (slot === 'armor')
            slot = 'armor:body';
        if (slot !== 'weapon' && !slot.startsWith('armor:'))
            throw new Error('无效槽位');
        room.runtime.equipped = room.runtime.equipped || {};
        room.runtime.equipBonuses = room.runtime.equipBonuses || {};
        const curEq = room.runtime.equipped[playerId] || {};
        curEq.armors = curEq.armors || {};
        const curBonus = room.runtime.equipBonuses[playerId] || {};
        const stats = room.runtime.stats[playerId];
        if (!stats)
            throw new Error('Stats missing');
        const gear = slot === 'weapon' ? curEq.weapon : (curEq.armors[slot] || curEq.armor || null);
        if (!gear)
            throw new Error('该槽位没有装备');
        // 移除属性
        try {
            const eff = (gear.effect || {});
            const attrs = eff?.attrs;
            if (attrs) {
                for (const [k, v] of Object.entries(attrs)) {
                    const key = k;
                    const delt = -Math.floor(Number(v) || 0);
                    stats[key] = Math.max(0, Number(stats[key] || 0) + delt);
                    curBonus[key] = Math.max(0, Number(curBonus[key] || 0) + delt);
                }
            }
        }
        catch { }
        // 清除槽位
        if (slot === 'weapon')
            curEq.weapon = null;
        else {
            curEq.armors[slot] = null;
            curEq.armor = null;
        }
        room.runtime.equipped[playerId] = curEq;
        room.runtime.equipBonuses[playerId] = curBonus;
        // 装备返还背包
        p.items = Array.isArray(p.items) ? p.items : [];
        const sig = itemSignature(gear);
        const found = p.items.find((x) => itemSignature(x) === sig);
        if (found)
            found.count = Math.max(0, Number(found.count || 0)) + 1;
        else
            p.items.push({ ...gear, count: 1 });
        io.to(room.id).emit('game:inventory', { playerId, coins: p.coins, items: p.items });
        try {
            const name = room.players[playerId]?.name || playerId;
            const label = slot === 'weapon' ? '武器' : (slot === 'armor:body' ? '胸甲' : slot === 'armor:head' ? '头部' : slot.startsWith('armor:ring') ? '戒指' : slot === 'armor:amulet' ? '项链' : '防具');
            appendGlobalMsg(room, `${name} 卸下：${gear?.name || '装备'}（${label}）`);
        }
        catch { }
        emit(roomId);
        saveSession(room).catch(() => { });
        try {
            updateQuestProgress(room);
        }
        catch { }
        try {
            tryFinishIfQuestsDone(room.id);
        }
        catch { }
    }
    function setInitCoins(roomId, bySocketId, value) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Player not in room');
        if (room.owner !== byMap.playerId)
            throw new Error('Only owner can set');
        if (room.status !== 'lobby')
            throw new Error('只能在游戏开始前设置');
        const v = Math.max(0, Math.floor(Number(value) || 0));
        room.settings.initCoins = v;
        emit(roomId);
    }
    function setSettings(roomId, bySocketId, patch) {
        const room = rooms.get(roomId);
        if (!room)
            throw new Error('房间已经解散');
        const byMap = socketIndex.get(bySocketId);
        if (!byMap || byMap.roomId !== roomId)
            throw new Error('Player not in room');
        if (room.owner !== byMap.playerId)
            throw new Error('Only owner can set');
        if (room.status !== 'lobby')
            throw new Error('只能在游戏开始前设置');
        const clamp = {
            maxPlayers: (v) => Math.max(1, Math.min(8, Math.floor(Number(v) || 1))),
            rows: (v) => Math.max(5, Math.min(20, Math.floor(Number(v) || 8))),
            minPerRow: (v) => Math.max(1, Math.min(5, Math.floor(Number(v) || 2))),
            maxPerRow: (v) => Math.max(1, Math.min(6, Math.floor(Number(v) || 4))),
            initCoins: (v) => Math.max(0, Math.floor(Number(v) || 0)),
        };
        // 应用并确保 min<=max
        // 兼容旧字段入参映射
        const legacyRows = patch.rowsPerLayer ?? patch.rows;
        if (legacyRows !== undefined)
            room.settings.rows = clamp.rows(legacyRows);
        if (patch.maxPlayers !== undefined)
            room.settings.maxPlayers = clamp.maxPlayers(patch.maxPlayers);
        if (patch.minPerRow !== undefined)
            room.settings.minPerRow = clamp.minPerRow(patch.minPerRow);
        if (patch.maxPerRow !== undefined)
            room.settings.maxPerRow = clamp.maxPerRow(patch.maxPerRow);
        if (room.settings.maxPerRow < room.settings.minPerRow)
            room.settings.maxPerRow = room.settings.minPerRow;
        if (patch.initCoins !== undefined)
            room.settings.initCoins = clamp.initCoins(patch.initCoins);
        if (patch.scriptId !== undefined)
            room.settings.scriptId = patch.scriptId ?? null;
        // 全图最小/最大配额（事件/战斗/商店）——兼容 perLayerMin/Max -> quotaMin/Max
        const hasQuota = !!patch.quotaMin || !!patch.quotaMax || !!patch.perLayerMin || !!patch.perLayerMax;
        if (hasQuota) {
            const curMin = room.settings.quotaMin || { event: 1, combat: 1, shop: 1 };
            const curMax = room.settings.quotaMax || { event: 999, combat: 999, shop: 1 };
            const nextMin = { ...curMin };
            const nextMax = { ...curMax };
            const keys = ['event', 'combat', 'shop'];
            for (const k of keys) {
                const minSrc = (patch.quotaMin && patch.quotaMin[k] !== undefined) ? patch.quotaMin : patch.perLayerMin;
                const maxSrc = (patch.quotaMax && patch.quotaMax[k] !== undefined) ? patch.quotaMax : patch.perLayerMax;
                if (minSrc && minSrc[k] !== undefined)
                    nextMin[k] = Math.max(0, Math.floor(Number(minSrc[k]) || 0));
                if (maxSrc && maxSrc[k] !== undefined)
                    nextMax[k] = Math.max(0, Math.floor(Number(maxSrc[k]) || 0));
            }
            for (const k of keys)
                if (nextMax[k] < nextMin[k])
                    nextMax[k] = nextMin[k];
            room.settings.quotaMin = nextMin;
            room.settings.quotaMax = nextMax;
        }
        emit(roomId);
    }
    return { createRoom, joinByCode, selectClass, selectCharacter, setReady, onDisconnect, getRoomState, startGame, endGame, moveTo, endStep, nextTurn, leave, kick, disband, rename, setInitCoins, setSettings, shopBuy, sellItem, sellItems, transferItem, transferItems, transferCoins, useItem, equipItem, unequipItem, askHelp, syncForPlayer };
}
