// 节点类型池（开放地图不再包含 boss 节点）
const TYPES = ['event', 'combat', 'shop'];
function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
export function generateMap(totalRows = 8, minPerRow = 2, maxPerRow = 4, quota) {
    const nodes = [];
    const edges = [];
    const rows = [];
    for (let r = 0; r < totalRows; r++) {
        // 开放地图：每行随机 2..N 个节点（首尾行不再强制单点）
        const count = randInt(minPerRow, maxPerRow);
        const rowNodes = [];
        for (let c = 0; c < count; c++) {
            // 先用占位类型，稍后统一按配额分配；start/end 之后再覆盖
            const type = 'event';
            rowNodes.push({ id: `R${r}C${c}`, row: r, col: c, type });
        }
        rows.push(rowNodes);
    }
    // 按配额为全图分配事件/战斗/商店类型（start/end 除外）
    try {
        const middle = [];
        for (let r = 0; r < totalRows; r++) {
            middle.push(...rows[r]);
        }
        const total = middle.length;
        const types = ['event', 'combat', 'shop'];
        const minMap = { event: 0, combat: 0, shop: 0 };
        const maxMap = { event: Number.MAX_SAFE_INTEGER, combat: Number.MAX_SAFE_INTEGER, shop: Number.MAX_SAFE_INTEGER };
        for (const t of types) {
            const vmin = Math.max(0, Math.floor(Number(quota?.min?.[t] ?? 0)));
            const vmaxRaw = quota?.max?.[t];
            const vmax = vmaxRaw === undefined || vmaxRaw === null ? Number.MAX_SAFE_INTEGER : Math.max(0, Math.floor(Number(vmaxRaw)));
            minMap[t] = vmin;
            maxMap[t] = vmax;
        }
        // 纠正不可能的约束
        let minSum = types.reduce((s, t) => s + (minMap[t] || 0), 0);
        if (minSum > total) {
            // 依序削减到总量
            let over = minSum - total;
            for (const t of types) {
                if (over <= 0)
                    break;
                const dec = Math.min(over, minMap[t]);
                minMap[t] -= dec;
                over -= dec;
            }
            minSum = types.reduce((s, t) => s + (minMap[t] || 0), 0);
        }
        // 若各类型最大上限之和仍小于总量，则放宽：忽略上限
        const maxSum = types.reduce((s, t) => s + (maxMap[t] === Number.MAX_SAFE_INTEGER ? total : maxMap[t]), 0);
        const enforceMax = maxSum >= total;
        const assignments = [];
        for (const t of types)
            for (let i = 0; i < minMap[t]; i++)
                assignments.push(t);
        let remain = total - assignments.length;
        const curCount = { event: minMap.event, combat: minMap.combat, shop: minMap.shop };
        while (remain > 0) {
            // 在未超过上限的类型中随机选择
            const candidates = types.filter(t => !enforceMax || curCount[t] < (maxMap[t] === Number.MAX_SAFE_INTEGER ? total : maxMap[t]));
            const pickFrom = candidates.length > 0 ? candidates : types; // 若所有都达到上限，则忽略上限
            const t = pickFrom[randInt(0, pickFrom.length - 1)];
            assignments.push(t);
            curCount[t] = (curCount[t] || 0) + 1;
            remain--;
        }
        // 打乱分配
        for (let i = assignments.length - 1; i > 0; i--) {
            const j = randInt(0, i);
            const tmp = assignments[i];
            assignments[i] = assignments[j];
            assignments[j] = tmp;
        }
        // 应用到候选节点
        for (let i = 0; i < middle.length; i++)
            middle[i].type = assignments[i];
    }
    catch { }
    // 选取唯一起点与终点：优先在第一行/最后一行挑一个
    try {
        const startRow = rows[0] || [];
        const endRow = rows[rows.length - 1] || [];
        const startNode = startRow.length ? startRow[randInt(0, startRow.length - 1)] : rows[0][0];
        const endNode = endRow.length ? endRow[randInt(0, endRow.length - 1)] : rows[rows.length - 1][0];
        if (startNode)
            startNode.type = 'start';
        if (endNode)
            endNode.type = 'end';
    }
    catch { }
    // 连接规则：
    // - 同行相邻列相互连边（双向），形成回环/走廊
    // - 相邻两行之间随机连若干边（双向），保证可达
    // - 附加少量跨两行的捷径连边，增强开放性
    for (let r = 0; r < totalRows; r++) {
        const row = rows[r];
        // 同行相邻
        for (let c = 0; c < row.length - 1; c++) {
            const a = row[c], b = row[c + 1];
            const key1 = { from: a.id, to: b.id }, key2 = { from: b.id, to: a.id };
            if (!edges.find(e => e.from === key1.from && e.to === key1.to))
                edges.push(key1);
            if (!edges.find(e => e.from === key2.from && e.to === key2.to))
                edges.push(key2);
        }
        // 与下一行联通
        if (r < totalRows - 1) {
            const next = rows[r + 1];
            for (const n of row) {
                const targets = Math.max(1, Math.min(2, next.length));
                const count = randInt(1, targets);
                for (let i = 0; i < count; i++) {
                    const t = next[randInt(0, next.length - 1)];
                    if (!edges.find(e => e.from === n.id && e.to === t.id))
                        edges.push({ from: n.id, to: t.id });
                    if (!edges.find(e => e.from === t.id && e.to === n.id))
                        edges.push({ from: t.id, to: n.id });
                }
            }
            // 确保下一行每个节点至少有一个入边
            for (const t of next) {
                const hasIn = edges.some(e => e.to === t.id && rows[r].some(nn => nn.id === e.from));
                if (!hasIn) {
                    const n = row[randInt(0, row.length - 1)];
                    if (!edges.find(e => e.from === n.id && e.to === t.id))
                        edges.push({ from: n.id, to: t.id });
                    if (!edges.find(e => e.from === t.id && e.to === n.id))
                        edges.push({ from: t.id, to: n.id });
                }
            }
        }
    }
    // 跨两行添加更多捷径（提升连通性）
    for (let r = 0; r < totalRows - 2; r++) {
        const cur = rows[r];
        const to = rows[r + 2];
        // 略微提高密度：基于行节点数之和，平均每 3~4 个节点添加一条桥
        const base = (cur.length + to.length);
        const bridges = Math.max(0, Math.floor(base / 3));
        for (let i = 0; i < bridges; i++) {
            const a = cur[randInt(0, cur.length - 1)];
            const b = to[randInt(0, to.length - 1)];
            if (!edges.find(e => e.from === a.id && e.to === b.id))
                edges.push({ from: a.id, to: b.id });
            if (!edges.find(e => e.from === b.id && e.to === a.id))
                edges.push({ from: b.id, to: a.id });
        }
    }
    // 增加“箱庭式”长距离连接：在上半区与下半区随机挑选节点建立双向远距边
    try {
        const startRow = rows[0] || [];
        const endRow = rows[rows.length - 1] || [];
        const startId = startRow.find(n => n.type === 'start')?.id;
        const endId = endRow.find(n => n.type === 'end')?.id;
        const topLimit = Math.max(1, Math.floor(totalRows / 2));
        const bottomStart = Math.max(topLimit, Math.floor((totalRows * 2) / 3));
        // 依据总行数决定长链数量：每 ~3 行放 1 对
        const longLinks = Math.max(1, Math.floor(totalRows / 3));
        for (let i = 0; i < longLinks; i++) {
            const r1 = randInt(0, Math.max(0, topLimit - 1));
            const r2 = randInt(Math.min(bottomStart, totalRows - 1), totalRows - 1);
            const rowA = rows[r1] || [];
            const rowB = rows[r2] || [];
            if (!rowA.length || !rowB.length)
                continue;
            let a = rowA[randInt(0, rowA.length - 1)];
            let b = rowB[randInt(0, rowB.length - 1)];
            // 避免直接连接起点与终点，尽量选择普通节点
            const tries = 5;
            for (let t = 0; t < tries && (a.id === startId || a.id === endId); t++)
                a = rowA[randInt(0, rowA.length - 1)];
            for (let t = 0; t < tries && (b.id === startId || b.id === endId); t++)
                b = rowB[randInt(0, rowB.length - 1)];
            if (a.id === b.id)
                continue;
            if (!edges.find(e => e.from === a.id && e.to === b.id))
                edges.push({ from: a.id, to: b.id });
            if (!edges.find(e => e.from === b.id && e.to === a.id))
                edges.push({ from: b.id, to: a.id });
        }
    }
    catch { }
    for (const row of rows)
        nodes.push(...row);
    return { rows: totalRows, nodes, edges };
}
