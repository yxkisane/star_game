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

export function calcDamage(att: Stats, def: Stats, rng: () => number, variance = 0.05): { damage: number; isCrit: boolean } {
  const mitigation = def.defense / (def.defense + 100);
  let raw = att.attack * (1 - mitigation);
  const critChance = clamp(att.crit, 0, 100) / 100;
  const isCrit = rng() < critChance;
  if (isCrit) raw *= 1 + clamp(att.critDamage, 0, 300) / 100;
  const v = clamp(variance ?? 0.05, 0, 0.5);
  raw *= 1 + (rng() * 2 - 1) * v;
  const damage = Math.max(1, Math.floor(raw));
  return { damage, isCrit };
}

export function decideInitiative(a: Combatant, b: Combatant, rng: () => number): { first: Combatant; second: Combatant } {
  if (a.stats.speed > b.stats.speed) return { first: a, second: b };
  if (b.stats.speed > a.stats.speed) return { first: b, second: a };
  return rng() < 0.5 ? { first: a, second: b } : { first: b, second: a };
}

export function simulateBattle(aIn: Combatant, bIn: Combatant, opts: BattleOptions = {}): BattleResult {
  const seed = hashSeed(opts.seed ?? Date.now());
  const rng = makeRng(seed);
  const variance = opts.variance ?? 0.05;
  const maxRounds = opts.maxRounds ?? 200;
  const a = { ...aIn, stats: { ...aIn.stats } };
  const b = { ...bIn, stats: { ...bIn.stats } };
  let { first, second } = decideInitiative(a, b, rng);
  const log: BattleLogEntry[] = [];
  let rounds = 0;
  while (first.stats.hp > 0 && second.stats.hp > 0 && rounds < maxRounds) {
    rounds++;
    const { damage, isCrit } = calcDamage(first.stats, second.stats, rng, variance);
    second.stats.hp = Math.max(0, second.stats.hp - damage);
    log.push({ round: rounds, attackerId: first.id, defenderId: second.id, damage, isCrit, attackerName: first.name, defenderName: second.name, defenderHpAfter: second.stats.hp });
    if (second.stats.hp <= 0) break;
    const tmp = first; first = second; second = tmp;
  }
  const winner = first.stats.hp > 0 ? first : second;
  const loser = winner === first ? second : first;
  return { winnerId: winner.id, loserId: loser.id, rounds, log, hpLeft: winner.stats.hp };
}

export function simulateSequenceBattle(player: Combatant, enemies: Combatant[], opts: BattleOptions = {}) {
  // current 会在循环中被赋新值，因此必须使用 let
  // eslint-disable-next-line prefer-const
  let current = { ...player, stats: { ...player.stats } };
  const allLogs: BattleLogEntry[] = [];
  for (const e of enemies) {
    const res = simulateBattle(current, e, opts);
    allLogs.push(...res.log);
    if (res.winnerId !== current.id) {
      // player dead
      return { win: false, hpLeft: 0, log: allLogs };
    }
    // carry hp forward
    current.stats.hp = res.hpLeft;
  }
  return { win: true, hpLeft: current.stats.hp, log: allLogs };
}

// 团队战：我方 allies vs 敌方 enemies，按速度抢先手，直至一方全灭或达到回合上限
export function simulateTeamBattle(alliesIn: Combatant[], enemiesIn: Combatant[], opts: BattleOptions = {}) {
  const seed = hashSeed(opts.seed ?? Date.now());
  const rng = makeRng(seed);
  const variance = opts.variance ?? 0.05;
  const maxRounds = opts.maxRounds ?? 500;
  const allies = alliesIn.map(a => ({ ...a, stats: { ...a.stats } }));
  const enemies = enemiesIn.map(e => ({ ...e, stats: { ...e.stats } }));
  const log: BattleLogEntry[] = [];
  let round = 0;
  const alive = (arr: Combatant[]) => arr.filter(x => x.stats.hp > 0);
  while (alive(allies).length > 0 && alive(enemies).length > 0 && round < maxRounds) {
    round++;
    // 按当前速度从大到小排序所有存活单位，速度相同随机决定顺序
    const order: Combatant[] = [...alive(allies), ...alive(enemies)].sort((a,b)=>{
      if (b.stats.speed !== a.stats.speed) return b.stats.speed - a.stats.speed;
      return rng() < 0.5 ? -1 : 1;
    });
    for (const actor of order) {
      const actorIsAlly = allies.some(x => x.id === actor.id);
      const foes = actorIsAlly ? alive(enemies) : alive(allies);
      if (actor.stats.hp <= 0 || foes.length === 0) continue;
      const target = foes[Math.floor(rng() * foes.length)];
      const { damage, isCrit } = calcDamage(actor.stats, target.stats, rng, variance);
      target.stats.hp = Math.max(0, target.stats.hp - damage);
      log.push({ round, attackerId: actor.id, defenderId: target.id, damage, isCrit, attackerName: actor.name, defenderName: target.name, defenderHpAfter: target.stats.hp });
      if (alive(allies).length === 0 || alive(enemies).length === 0) break;
    }
  }
  const win = alive(allies).length > 0 && alive(enemies).length === 0;
  return { win, log, alliesAfter: allies, enemiesAfter: enemies };
}
