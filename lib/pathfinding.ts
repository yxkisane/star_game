export type PFNode = { id: string };
export type PFEdge = { from: string; to: string };
export type PFMap = { nodes: PFNode[]; edges: PFEdge[] };

function heuristic(a: string, b: string): number {
  // 无坐标信息，使用简单字符串距离作为启发式（仍保证非负与可用）
  if (a === b) return 0;
  // 使用长度差的绝对值，弱启发，保持可接受
  return Math.abs(a.length - b.length);
}

export function aStar(map: PFMap, start: string, goal: string): string[] | null {
  if (start === goal) return [start];
  const open = new Set<string>([start]);
  const cameFrom = new Map<string, string>();
  const g = new Map<string, number>();
  const f = new Map<string, number>();
  g.set(start, 0);
  f.set(start, heuristic(start, goal));

  const neighbors = (id: string) => {
    const list: string[] = [];
    for (const e of map.edges) {
      if (e.from === id) list.push(e.to);
      else if (e.to === id) list.push(e.from);
    }
    // 去重，避免多条同向边导致重复
    return Array.from(new Set(list));
  };

  while (open.size) {
    let current: string | null = null;
    let best = Infinity;
    for (const id of open) {
      const fi = f.get(id) ?? Infinity;
      if (fi < best) { best = fi; current = id; }
    }
    if (!current) break;
    if (current === goal) {
      const path: string[] = [current];
      while (cameFrom.has(current)) {
        current = cameFrom.get(current)!;
        path.unshift(current);
      }
      return path;
    }
    open.delete(current);
    for (const nb of neighbors(current)) {
      const tentative = (g.get(current) ?? Infinity) + 1;
      if (tentative < (g.get(nb) ?? Infinity)) {
        cameFrom.set(nb, current);
        g.set(nb, tentative);
        f.set(nb, tentative + heuristic(nb, goal));
        if (!open.has(nb)) open.add(nb);
      }
    }
  }
  return null;
}
