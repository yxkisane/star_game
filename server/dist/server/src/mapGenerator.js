// 中间行节点类型池：不包含 'boss'，确保首领仅出现在每层最后一个节点
const TYPES = ['event', 'combat', 'shop'];
function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
export function generateMap(totalRows = 8, minPerRow = 2, maxPerRow = 4, quota, opts) {
    const nodes = [];
    const edges = [];
    const rows = [];
    const finalLayer = !!opts?.finalLayer;
    for (let r = 0; r < totalRows; r++) {
        // 首行与末行仅生成一个节点；如为最终层，则倒数第二行也仅生成一个节点（首领战收束到单点）
        const count = (r === 0 || r === totalRows - 1 || (finalLayer && r === totalRows - 2)) ? 1 : randInt(minPerRow, maxPerRow);
        const rowNodes = [];
        for (let c = 0; c < count; c++) {
            let type;
            if (r === 0)
                type = 'start';
            else if (finalLayer && r === totalRows - 1)
                type = 'end'; // 最终层最后一行唯一节点为终点
            else if (finalLayer && r === totalRows - 2)
                type = 'boss'; // 最终层倒数第二行为首领战
            else if (r === totalRows - 1)
                type = 'boss'; // 非最终层最后一行为首领战
            else
                type = 'event'; // 先占位，稍后按配额统一分配
            rowNodes.push({ id: `R${r}C${c}`, row: r, col: c, type });
        }
        rows.push(rowNodes);
    }
    // 根据配额为中间行分配类型（不含起点/终点/最终层的 boss 行）
    try {
        const middle = [];
        for (let r = 1; r < totalRows - 1; r++) {
            // 跳过最终层的倒数第二行（已固定为 boss）
            if (finalLayer && r === totalRows - 2)
                continue;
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
        // 应用到中间节点
        for (let i = 0; i < middle.length; i++)
            middle[i].type = assignments[i];
    }
    catch { }
    // connect consecutive rows: strictly forward (row r -> r+1)
    for (let r = 0; r < totalRows - 1; r++) {
        const cur = rows[r];
        const next = rows[r + 1];
        // 1) 基本覆盖：为当前行每个节点添加 1~2 条到下一行的边
        for (const n of cur) {
            const targets = Math.max(1, Math.min(2, next.length));
            const count = randInt(1, targets);
            for (let i = 0; i < count; i++) {
                const t = next[randInt(0, next.length - 1)];
                if (!edges.find(e => e.from === n.id && e.to === t.id)) {
                    edges.push({ from: n.id, to: t.id });
                }
            }
        }
        // 2) 保证下一行每个节点至少有一个入边（避免“孤岛”）
        for (const t of next) {
            const hasIn = edges.some(e => e.to === t.id);
            if (!hasIn) {
                const n = cur[randInt(0, cur.length - 1)];
                if (!edges.find(e => e.from === n.id && e.to === t.id)) {
                    edges.push({ from: n.id, to: t.id });
                }
            }
        }
    }
    for (const row of rows)
        nodes.push(...row);
    return { rows: totalRows, nodes, edges };
}
