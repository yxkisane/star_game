// 战斗算法（前端可复用）
// 基于：生命(hp)、攻击(attack)、防御(defense)、速度(speed)、暴击(crit)、爆伤(critDamage)
// 约定：
// - crit 取 0~100，对应 0%~100% 暴击率
// - critDamage 取 0~300，对应 1.0x~4.0x 伤害倍率中的加成部分（最终倍率 = 1 + critDamage/100）
// - 速度决定先手；速度相同则用随机或种子随机打破平局

export type Stats = {
  hp: number;
  attack: number;
  defense: number;
  speed: number;
  crit: number;        // 0~100
  critDamage: number;  // 建议 0~300
};

export type Combatant = {
  id: string;
  name?: string;
  stats: Stats;
};

export type BattleLogEntry = {
  round: number;
  attackerId: string;
  defenderId: string;
  damage: number;
  isCrit: boolean;
  attackerName?: string;
  defenderName?: string;
  defenderHpAfter: number;
};

export type BattleResult = {
  winnerId: string;
  loserId: string;
  rounds: number;
  log: BattleLogEntry[];
  hpLeft: number; // 胜者剩余生命
};

export type BattleOptions = {
  seed?: number | string;    // 指定即使用可复现的伪随机
  variance?: number;         // 伤害浮动幅度，默认 0.05（±5%）
  maxRounds?: number;        // 回合上限，默认 200 防御卡死
};

// 朴素的种子随机：mulberry32
function makeRng(seed: number) {
  let t = seed >>> 0;
  return function rng() {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(s: number | string): number {
  if (typeof s === 'number') return s;
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

// 伤害模型：
// - 防御减免：mitigation = DEF / (DEF + 100)
// - 基础伤害：raw = ATK * (1 - mitigation)
// - 暴击：raw *= (1 + critDamage/100)（若暴击）
// - 漂移：raw *= (1 + r)，r ∈ [-variance, +variance]
// - 最终：至少 1 点，向下取整
export function calcDamage(att: Stats, def: Stats, rng: () => number, variance = 0.05): { damage: number; isCrit: boolean } {
  const mitigation = def.defense / (def.defense + 100);
  let raw = att.attack * (1 - mitigation);

  // 暴击
  const critChance = clamp(att.crit, 0, 100) / 100;
  const roll = rng();
  const isCrit = roll < critChance;
  if (isCrit) {
    const critMul = 1 + clamp(att.critDamage, 0, 300) / 100; // 最高 4x
    raw *= critMul;
  }

  // 浮动
  const v = clamp(variance ?? 0.05, 0, 0.5);
  const jitter = 1 + (rng() * 2 - 1) * v; // [1-v, 1+v]
  raw *= jitter;

  const damage = Math.max(1, Math.floor(raw));
  return { damage, isCrit };
}

export function decideInitiative(a: Combatant, b: Combatant, rng: () => number): { first: Combatant; second: Combatant } {
  if (a.stats.speed > b.stats.speed) return { first: a, second: b };
  if (b.stats.speed > a.stats.speed) return { first: b, second: a };
  // 速度相同：随机打破（可复现）
  return rng() < 0.5 ? { first: a, second: b } : { first: b, second: a };
}

export function simulateBattle(aIn: Combatant, bIn: Combatant, opts: BattleOptions = {}): BattleResult {
  const seed = hashSeed(opts.seed ?? Date.now());
  const rng = makeRng(seed);
  const variance = opts.variance ?? 0.05;
  const maxRounds = opts.maxRounds ?? 200;

  // 不修改入参
  const a = { ...aIn, stats: { ...aIn.stats } };
  const b = { ...bIn, stats: { ...bIn.stats } };
  let { first, second } = decideInitiative(a, b, rng);

  const log: BattleLogEntry[] = [];
  let rounds = 0;
  while (first.stats.hp > 0 && second.stats.hp > 0 && rounds < maxRounds) {
    rounds++;
    // first 攻击 second
    const { damage, isCrit } = calcDamage(first.stats, second.stats, rng, variance);
    second.stats.hp = Math.max(0, second.stats.hp - damage);
    log.push({
      round: rounds,
      attackerId: first.id,
      defenderId: second.id,
      damage,
      isCrit,
      attackerName: first.name,
      defenderName: second.name,
      defenderHpAfter: second.stats.hp,
    });
    if (second.stats.hp <= 0) break;

    // 交换先后手
    const tmp = first; first = second; second = tmp;
  }

  const winner = first.stats.hp > 0 ? first : second;
  const loser = winner === first ? second : first;
  return { winnerId: winner.id, loserId: loser.id, rounds, log, hpLeft: winner.stats.hp };
}

// 使用示例：
// const a: Combatant = { id: 'A', name: '战士', stats: { hp: 80, attack: 50, defense: 30, speed: 20, crit: 20, critDamage: 50 } };
// const b: Combatant = { id: 'B', name: '刺客', stats: { hp: 60, attack: 45, defense: 20, speed: 35, crit: 35, critDamage: 80 } };
// const result = simulateBattle(a, b, { seed: 'room-123', variance: 0.05 });
// console.log(result);
