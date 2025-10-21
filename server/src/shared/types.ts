export type Stats = {
  hp: number;
  attack: number;
  defense: number;
  speed: number;
  crit: number;
  critDamage: number;
  luck: number;
  wisdom: number;
  stamina: number;
};

export type PlayerSummary = {
  id: string;
  name: string;
  cls?: string;
  ready?: boolean;
  online?: boolean;
  charId?: string;
  coins?: number;
  items?: Array<ItemStack>;
};

export type ItemStack = {
  id?: string;
  name?: string;
  imageUrl?: string | null;
  effect?: Record<string, unknown> | null;
  // optional categorization for equipment/consumable
  // type 可为 'weapon' | 'consumable' | 'armor' | 'armor:head' | 'armor:body' | 'armor:ring' 等
  type?: string;
  // 槽位：'weapon' 或以 'armor:' 开头的子槽（如 'armor:body'、'armor:ring'）
  slot?: 'weapon' | `armor:${string}` | string;
  price?: number;
  sellPrice?: number;
  rarity?: 'common' | 'rare' | 'epic' | 'legendary' | string;
  count?: number;
};

export type MapNode = { id: string; type: string; row: number; col: number };
export type MapEdge = { from: string; to: string };
export type MapData = { rows: number; nodes: MapNode[]; edges: MapEdge[] };

export type RoomSettings = {
  initCoins: number;
  maxPlayers: number;
  // 开放地图：总行数（无层数概念）
  rows: number;
  // 每行节点数量范围
  minPerRow: number;
  maxPerRow: number;
  // 剧本作用域（可选）：若设置，则运行时地图/事件/怪物等将按该 scriptId 过滤
  scriptId?: string | null;
  // 全图（不含起点/终点）各行动类型的最小/最大出现数量（可选）
  quotaMin?: Partial<Record<'event'|'combat'|'shop', number>>;
  quotaMax?: Partial<Record<'event'|'combat'|'shop', number>>;
};

export type RoomState = {
  id: string;
  code: string;
  owner: string;
  players: PlayerSummary[];
  status: string;
  map?: MapData;
  positions: Record<string, string>;
  settings: RoomSettings;
  nodeLabels: Record<string, string>;
  turn: number;
  layer?: number;
  totalLayers?: number;
  activePlayerId?: string;
  stats: Record<string, Stats>;
  // global logs (kept name tradeLogs for backward compatibility)
  tradeLogs?: Array<{ id: string; ts: number; type?: 'coins'|'item'|string; from?: string; to?: string; amount?: number; item?: ItemStack; msg?: string }>;
  // 已装备物品：武器单槽 + 多个防具子槽
  equipped?: Record<string, { weapon?: ItemStack | null; armors?: Record<string, ItemStack | null> }>;
};

export type CombatLogEntry = {
  round: number;
  attackerId: string;
  defenderId: string;
  damage: number;
  isCrit?: boolean;
  attackerName?: string;
  defenderName?: string;
  defenderHpAfter?: number;
};

export type CombatPayload = {
  playerId: string;
  win: boolean;
  hpLeft: number;
  log: CombatLogEntry[];
  // 唯一战斗ID（用于前端去重与恢复）
  combatId?: string;
  elite?: boolean; // deprecated: use boss
  boss?: boolean;
  enemyHpLeft?: number;
  // 扩展：掉落星币与奖励品（来自服务端广播）
  coinsRewarded?: number;
  drops?: Array<{ id: string; name: string; count: number; imageUrl?: string | null }>;
  // ---- 新增字段：多敌人 & 基础属性 (向后兼容，可选) ----
  // 玩家最大生命与速度（便于前端显示进度条/行动轴）
  playerMaxHp?: number;
  playerSpeed?: number;
  // 敌人列表；若缺省则退化为旧模型（使用 enemyHpLeft 等单一字段）
  enemies?: CombatEnemy[];
};

// 多敌人战斗中单个敌人的公开数据
export type CombatEnemy = {
  id: string;            // 敌人唯一 ID（或生成的临时 ID）
  name: string;          // 名称
  hp: number;            // 开始时 / 或当前生命（如果需要初始值可再加 initialHp）
  hpLeft: number;        // 当前剩余生命
  maxHp: number;         // 最大生命
  speed?: number;        // 行动速度
  avatarUrl?: string | null; // 头像资源
  elite?: boolean;       // 是否精英
  boss?: boolean;        // 是否 Boss
};

// Playable character definition used in lobby/room selection and tooltips
export type Character = Stats & {
  id: string;
  name: string;
  avatarUrl?: string | null;
  cardUrl?: string | null;
};

// Generic ACK shape for socket emits and GraphQL-lite responses
export type ApiAck<T = unknown> = {
  ok?: boolean;
  error?: string;
  // Optional payload
  data?: T;
  // Allow extra fields to exist without forcing any
  [k: string]: unknown;
};
