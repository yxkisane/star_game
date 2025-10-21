export const typeDefs = `#graphql
  type Class {
    key: String!
    name: String!
    desc: String
  }

  type Character {
    id: ID!
    classKey: String!
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    hp: Int!
    attack: Int!
    defense: Int!
    speed: Int!
    crit: Int!
    critDamage: Int!
    luck: Int!
    wisdom: Int!
    stamina: Int!
  }

  type ActionCategory {
    id: ID!
    key: String!
    name: String!
    color: String
    intro: String
  imageUrl: String
  }

  type ActionEvent {
    id: ID!
    categoryId: ID!
    name: String!
    intro: String
  imageUrl: String
    effect: String! # store as JSON string
    conditions: String
    refreshProbability: Int!
    enabled: Boolean!
  }

  type Monster {
    id: ID!
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
  category: String!
    hp: Int!
    attack: Int!
    defense: Int!
    speed: Int!
    crit: Int!
    critDamage: Int!
    luck: Int!
    wisdom: Int!
    stamina: Int!
    loot: String
  }

  type Item {
    id: ID!
    name: String!
    type: String!
    imageUrl: String
  effect: String! # JSON string
  basePrice: Int!
  }

  # Script/Quest for scenario system
  type Script {
    id: ID!
    key: String!
    name: String!
    map: String!
  }

  type Quest {
    id: ID!
    scriptId: String!
    type: String!
    name: String!
    intro: String
    conditions: String!
    rewards: String
    order: Int!
  }

  type Query {
    classes(scriptId: String, globalOnly: Boolean): [Class!]!
  characters(classKey: String, scriptId: String, globalOnly: Boolean): [Character!]!
  charactersByIds(ids: [ID!]!): [Character!]!
    actionCategories(scriptId: String, globalOnly: Boolean): [ActionCategory!]!
    actionEvents(categoryKey: String, includeDisabled: Boolean, scriptId: String, globalOnly: Boolean): [ActionEvent!]!
  monsters(scriptId: String, globalOnly: Boolean): [Monster!]!
  items(scriptId: String, globalOnly: Boolean): [Item!]!
  scripts: [Script!]!
  script(id: ID, key: String): Script
  quests(scriptId: String!): [Quest!]!
  }
  input AddClassInput { key: String!, name: String!, desc: String, scriptId: String }
  input UpdateClassInput { key: String!, name: String, desc: String }
  input AddCharacterInput {
    classKey: String!
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    hp: Int!, attack: Int!, defense: Int!, speed: Int!, crit: Int!, critDamage: Int!, luck: Int!, wisdom: Int!, stamina: Int!
    scriptId: String
  }
  input UpdateCharacterInput {
    classKey: String!
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    hp: Int!, attack: Int!, defense: Int!, speed: Int!, crit: Int!, critDamage: Int!, luck: Int!, wisdom: Int!, stamina: Int!
    scriptId: String
  }
  input AddItemInput { name: String!, type: String!, imageUrl: String, effect: String!, basePrice: Int, scriptId: String }
  input UpdateItemInput { id: ID!, name: String, type: String, imageUrl: String, effect: String, basePrice: Int }
  input AddMonsterInput {
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    category: String
    hp: Int!, attack: Int!, defense: Int!, speed: Int!, crit: Int!, critDamage: Int!, luck: Int!, wisdom: Int!, stamina: Int!
    scriptId: String
  }
  input UpdateMonsterInput {
    name: String
    intro: String
    avatarUrl: String
    cardUrl: String
    category: String
    hp: Int, attack: Int, defense: Int, speed: Int, crit: Int, critDamage: Int, luck: Int, wisdom: Int, stamina: Int, loot: String
  }
  input AddScriptInput { key: String!, name: String!, map: String! }
  input UpdateScriptInput { id: ID!, name: String, map: String }
  input AddQuestInput { scriptId: String!, type: String!, name: String!, intro: String, conditions: String!, rewards: String, order: Int }
  input UpdateQuestInput { id: ID!, type: String, name: String, intro: String, conditions: String, rewards: String, order: Int }
  type Mutation {
    addClass(input: AddClassInput!): Class!
    updateClass(input: UpdateClassInput!): Class!
    deleteClass(key: String!): Boolean!
    addCharacter(input: AddCharacterInput!): Character!
    updateCharacter(id: ID!, input: UpdateCharacterInput!): Character!
    deleteCharacter(id: ID!): Boolean!
  addActionCategory(key: String!, name: String!, color: String, intro: String, imageUrl: String, scriptId: String): ActionCategory!
  updateActionCategory(id: ID!, name: String, color: String, intro: String, imageUrl: String): ActionCategory!
  deleteActionCategory(id: ID!): Boolean!

  addActionEvent(categoryKey: String!, name: String!, intro: String, imageUrl: String, effect: String!, conditions: String, refreshProbability: Int, scriptId: String): ActionEvent!
  updateActionEvent(id: ID!, name: String, intro: String, imageUrl: String, effect: String, conditions: String, refreshProbability: Int, enabled: Boolean): ActionEvent!
  deleteActionEvent(id: ID!): Boolean!

  addMonster(input: AddMonsterInput!): Monster!
  updateMonster(id: ID!, input: UpdateMonsterInput!): Monster!
  deleteMonster(id: ID!): Boolean!

  addItem(input: AddItemInput!): Item!
  updateItem(input: UpdateItemInput!): Item!
  deleteItem(id: ID!): Boolean!

  # Script/Quest CRUD
  addScript(input: AddScriptInput!): Script!
  updateScript(input: UpdateScriptInput!): Script!
  deleteScript(id: ID!): Boolean!

  addQuest(input: AddQuestInput!): Quest!
  updateQuest(input: UpdateQuestInput!): Quest!
  deleteQuest(id: ID!): Boolean!

  # Quick create script by name only
  addScriptQuick(name: String!): Script!
  }
`;

import { getClasses, addClass, updateClass, deleteClass, listCharactersByClassKey, addCharacter, updateCharacter, deleteCharacter, listCharactersByIds } from './db.js';
import { prisma } from './db.js';

export const resolvers = {
  Query: {
  classes: async (_: unknown, args: { scriptId?: string; globalOnly?: boolean }) => {
      // 由于 getClasses 未支持 scriptId，这里直接走 prisma，当 DB 不可用时退回 mem（getClasses）
      try {
        const where: any = {};
        if (args?.globalOnly) where.scriptId = null; // 显式全局
        else if (args?.scriptId) where.scriptId = args.scriptId; // 指定剧本
        else where.scriptId = null; // 默认：普通模式仅返回全局
        const list = await prisma.class.findMany({ where, orderBy: { name: 'asc' } });
        return list.map((c: any) => ({ key: c.key, name: c.name, desc: c.desc ?? null }));
      } catch {
        return (await getClasses()).map((c: { key: string; name: string; desc?: string | null }) => ({ key: c.key, name: c.name, desc: c.desc ?? null }));
      }
    },
    characters: async (_: unknown, args: { classKey?: string; scriptId?: string; globalOnly?: boolean }) => {
      // 原有封装只支持 classKey；这里优先走 prisma 支持 scriptId 过滤，失败时退回封装
      try {
  const where: any = {};
  if (args?.classKey) where.class = { key: args.classKey };
  if (args?.globalOnly) where.scriptId = null;
  else if (args?.scriptId) where.scriptId = args.scriptId;
  else where.scriptId = null;
        const list = await prisma.character.findMany({ where, include: { class: true }, orderBy: { name: 'asc' } });
        type CharacterListRow = { id: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number; class?: { key: string } };
        return (list as unknown as CharacterListRow[]).map((ch) => ({
          id: ch.id,
          classKey: ch.class?.key || '',
          name: ch.name,
          intro: ch.intro,
          avatarUrl: ch.avatarUrl,
          cardUrl: ch.cardUrl,
          hp: ch.hp,
          attack: ch.attack,
          defense: ch.defense,
          speed: ch.speed,
          crit: ch.crit,
          critDamage: ch.critDamage,
          luck: ch.luck,
          wisdom: ch.wisdom,
          stamina: ch.stamina,
        }));
      } catch {
        // Fallback: in-memory store. Respect globalOnly/scriptId filters as best-effort.
        const list = await listCharactersByClassKey(args.classKey);
      type CharacterListRow = { id: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number; class?: { key: string } };
        const filtered = (list as unknown as (CharacterListRow & { scriptId?: string | null })[]).filter((ch) => {
          if (args?.globalOnly) return !ch.scriptId; // only global
          if (args?.scriptId) return ch.scriptId === args.scriptId; // specific script
          return !ch.scriptId; // default to global in normal mode
        });
        return filtered.map((ch) => ({
        id: ch.id,
        classKey: ch.class?.key || '',
        name: ch.name,
        intro: ch.intro,
        avatarUrl: ch.avatarUrl,
        cardUrl: ch.cardUrl,
        hp: ch.hp,
        attack: ch.attack,
        defense: ch.defense,
        speed: ch.speed,
        crit: ch.crit,
        critDamage: ch.critDamage,
        luck: ch.luck,
        wisdom: ch.wisdom,
        stamina: ch.stamina,
        }));
      }
    },
    charactersByIds: async (_: unknown, args: { ids: string[] }) => {
      const list = await listCharactersByIds(args.ids || []);
      type CharacterListRow = { id: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number; class?: { key: string } };
      return (list as unknown as CharacterListRow[]).map((ch) => ({
        id: ch.id,
        classKey: ch.class?.key || '',
        name: ch.name,
        intro: ch.intro,
        avatarUrl: ch.avatarUrl,
        cardUrl: ch.cardUrl,
        hp: ch.hp,
        attack: ch.attack,
        defense: ch.defense,
        speed: ch.speed,
        crit: ch.crit,
        critDamage: ch.critDamage,
        luck: ch.luck,
        wisdom: ch.wisdom,
        stamina: ch.stamina,
      }));
    },
    actionCategories: async (_: unknown, args: { scriptId?: string; globalOnly?: boolean }) => {
      const where: any = {};
      if (args?.globalOnly) where.scriptId = null;
      else if (args?.scriptId) where.scriptId = args.scriptId;
      else where.scriptId = null;
      const list = await prisma.actionCategory.findMany({ where, orderBy: { name: 'asc' } });
      return list.map((r: { id: string; key: string; name: string; color?: string | null; intro?: string | null; imageUrl?: string | null }) => ({ id: r.id, key: r.key, name: r.name, color: r.color ?? null, intro: r.intro ?? null, imageUrl: r.imageUrl ?? null }));
    },
  actionEvents: async (_: unknown, args: { categoryKey?: string; includeDisabled?: boolean; scriptId?: string; globalOnly?: boolean }) => {
      const where: { categoryId?: string; enabled?: boolean; scriptId?: string | null } = {} as any;
      if (args.categoryKey) {
        const cat = await prisma.actionCategory.findUnique({ where: { key: args.categoryKey } });
        if (!cat) return [];
        where.categoryId = cat.id;
      }
      if (!args.includeDisabled) where.enabled = true;
      if (args?.globalOnly) (where as any).scriptId = null;
      else if (args.scriptId) (where as any).scriptId = args.scriptId;
      else (where as any).scriptId = null;
      const list = await prisma.actionEvent.findMany({ where: where as any, orderBy: { name: 'asc' } });
      return list.map((r: { id: string; categoryId: string; name: string; intro?: string | null; imageUrl?: string | null; effect: unknown; enabled: boolean } & { conditions?: string | null; refreshProbability?: number }) => ({
        id: r.id,
        categoryId: r.categoryId,
        name: r.name,
        intro: r.intro ?? null,
        imageUrl: (r as unknown as { imageUrl?: string | null }).imageUrl ?? null,
        effect: typeof r.effect === 'string' ? r.effect : JSON.stringify(r.effect ?? {}),
        conditions: (r as any).conditions ?? null,
        refreshProbability: Math.max(0, Math.floor(Number((r as any).refreshProbability ?? 0))),
        enabled: !!r.enabled,
      }));
    },
    monsters: async (_: unknown, args: { scriptId?: string; globalOnly?: boolean }) => {
      const where: any = {};
      if (args?.globalOnly) where.scriptId = null;
      else if (args?.scriptId) where.scriptId = args.scriptId;
      else where.scriptId = null;
      const list = await prisma.monster.findMany({ where, orderBy: { name: 'asc' } });
      return list.map((m: any) => ({
        id: m.id,
        name: m.name,
        intro: m.intro ?? null,
        avatarUrl: m.avatarUrl ?? null,
        cardUrl: m.cardUrl ?? null,
        category: String(m.category || 'normal'),
        hp: m.hp,
        attack: m.attack,
        defense: m.defense,
        speed: m.speed,
        crit: m.crit,
        critDamage: m.critDamage,
        luck: m.luck,
        wisdom: m.wisdom,
        stamina: m.stamina,
        loot: m.loot ?? null,
      }));
    },
    items: async (_: unknown, args: { scriptId?: string; globalOnly?: boolean }) => {
      // @ts-ignore prisma.item will exist after prisma generate
      const where: any = {};
      if (args?.globalOnly) where.scriptId = null;
      else if (args?.scriptId) where.scriptId = args.scriptId;
      else where.scriptId = null;
      const list = await (prisma as any).item.findMany({ where, orderBy: { name: 'asc' } });
      return list.map((it: { id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number }) => ({ id: it.id, name: it.name, type: it.type, imageUrl: it.imageUrl ?? null, effect: it.effect, basePrice: Math.max(0, Number(it.basePrice || 0)) }));
    },
    scripts: async () => {
      const list = await (prisma as any).script.findMany({ orderBy: { name: 'asc' } });
      return list.map((s: any) => ({ id: s.id, key: s.key, name: s.name, map: typeof s.map === 'string' ? s.map : JSON.stringify(s.map || {}) }));
    },
    script: async (_: unknown, args: { id?: string; key?: string }) => {
      const where: any = args.id ? { id: args.id } : (args.key ? { key: args.key } : null);
      if (!where) return null;
      const s = await (prisma as any).script.findUnique({ where });
      if (!s) return null;
      return { id: s.id, key: s.key, name: s.name, map: typeof s.map === 'string' ? s.map : JSON.stringify(s.map || {}) };
    },
    quests: async (_: unknown, args: { scriptId: string }) => {
      const list = await (prisma as any).quest.findMany({ where: { scriptId: args.scriptId }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
      return list.map((q: any) => ({ id: q.id, scriptId: q.scriptId, type: String(q.type || 'MAIN'), name: q.name, intro: q.intro ?? null, conditions: typeof q.conditions === 'string' ? q.conditions : JSON.stringify(q.conditions || {}), rewards: q.rewards ?? null, order: Number(q.order || 0) }));
    },
  },
  Mutation: {
    addClass: async (_: unknown, { input }: { input: { key: string; name: string; desc?: string; scriptId?: string | null } }) => {
      // 直走 prisma 以支持 scriptId
      try {
        const row = await prisma.class.create({ data: { key: input.key, name: input.name, desc: input.desc ?? null, scriptId: input.scriptId ?? null } as any });
        return { key: row.key, name: row.name, desc: row.desc ?? null };
      } catch (e) {
        const created = await addClass({ key: input.key, name: input.name, desc: input.desc });
        return { key: created.key, name: created.name, desc: created.desc };
      }
    },
    updateClass: async (_: unknown, { input }: { input: { key: string; name?: string; desc?: string } }) => {
      const row = await updateClass(input);
      return { key: row.key, name: row.name, desc: row.desc };
    },
    deleteClass: async (_: unknown, { key }: { key: string }) => {
      await deleteClass(key);
      return true;
    },
    addCharacter: async (_: unknown, { input }: { input: { classKey: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number; scriptId?: string | null } }) => {
      const created = await addCharacter(input);
      return {
        id: created.id,
        classKey: input.classKey,
        name: created.name,
        intro: created.intro,
        avatarUrl: created.avatarUrl,
        cardUrl: created.cardUrl,
        hp: created.hp,
        attack: created.attack,
        defense: created.defense,
        speed: created.speed,
        crit: created.crit,
        critDamage: created.critDamage,
        luck: created.luck,
        wisdom: created.wisdom,
        stamina: created.stamina,
      };
    },
    updateCharacter: async (_: unknown, { id, input }: { id: string; input: { classKey: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number; scriptId?: string | null } }) => {
      const updated = await updateCharacter(id, input);
      return {
        id: updated.id,
        classKey: input.classKey,
        name: updated.name,
        intro: updated.intro,
        avatarUrl: updated.avatarUrl,
        cardUrl: updated.cardUrl,
        hp: updated.hp,
        attack: updated.attack,
        defense: updated.defense,
        speed: updated.speed,
        crit: updated.crit,
        critDamage: updated.critDamage,
        luck: updated.luck,
        wisdom: updated.wisdom,
        stamina: updated.stamina,
      };
    },
    deleteCharacter: async (_: unknown, { id }: { id: string }) => {
      await deleteCharacter(id);
      return true;
    },

    // 行动大类 CRUD
    addActionCategory: async (_: unknown, args: { key: string; name: string; color?: string; intro?: string; imageUrl?: string; scriptId?: string }) => {
      const row = await prisma.actionCategory.create({ data: { key: args.key, name: args.name, color: args.color ?? null, intro: args.intro ?? null, imageUrl: args.imageUrl ?? null, scriptId: args.scriptId ?? null } as any });
      return { id: row.id, key: row.key, name: row.name, color: row.color, intro: row.intro, imageUrl: row.imageUrl };
    },
    updateActionCategory: async (_: unknown, args: { id: string; name?: string; color?: string; intro?: string; imageUrl?: string }) => {
      const row = await prisma.actionCategory.update({ where: { id: args.id }, data: { name: args.name ?? undefined, color: args.color ?? undefined, intro: args.intro ?? undefined, imageUrl: args.imageUrl ?? undefined } });
      return { id: row.id, key: row.key, name: row.name, color: row.color, intro: row.intro, imageUrl: row.imageUrl };
    },
    deleteActionCategory: async (_: unknown, args: { id: string }) => {
      await prisma.actionEvent.deleteMany({ where: { categoryId: args.id } });
      await prisma.actionCategory.delete({ where: { id: args.id } });
      return true;
    },

    // 行动事件 CRUD
  addActionEvent: async (_: unknown, args: { categoryKey: string; name: string; intro?: string; imageUrl?: string; effect: string; conditions?: string | null; refreshProbability?: number | null; scriptId?: string }) => {
      let cat = await prisma.actionCategory.findUnique({ where: { key: args.categoryKey } });
      if (!cat) {
        // 固定大类的自愈创建
        const FIXED: Record<string, { name: string; color?: string; intro?: string | null }> = {
          start: { name: '起点', color: '#64748b', intro: '出发之地' },
          end: { name: '终点', color: '#0ea5e9', intro: '旅途终点' },
          shop: { name: '商店', color: '#f59e0b', intro: '以币换利' },
          event: { name: '奇遇', color: '#10b981', intro: '随机正负效果' },
          combat: { name: '战斗', color: '#ef4444', intro: '遭遇敌人' },
          boss: { name: '首领', color: '#a855f7', intro: '首领压境' },
        };
        const def = FIXED[args.categoryKey];
        if (!def) throw new Error('行动类型不存在');
        cat = await prisma.actionCategory.create({ data: { key: args.categoryKey, name: def.name, color: def.color ?? null, intro: def.intro ?? null, imageUrl: null } });
      }
      // 统一以字符串存储 effect（Prisma 模型期望 String）
      let effectText = args.effect || '{}';
      try { JSON.parse(effectText); } catch { effectText = '{}'; }
      let condText: string | null | undefined = args.conditions;
      if (condText !== undefined && condText !== null) { try { JSON.parse(condText || '{}'); } catch { condText = '{}'; } }
      const rp = Math.max(0, Math.min(100, Math.floor(Number(args.refreshProbability ?? 0))));
      const row = await (prisma as any).actionEvent.create({ data: { categoryId: cat.id, name: args.name, intro: args.intro ?? null, imageUrl: args.imageUrl ?? null, effect: effectText, conditions: condText ?? null, refreshProbability: rp, scriptId: args.scriptId ?? null } });
      return { id: row.id, categoryId: row.categoryId, name: row.name, intro: row.intro, imageUrl: (row as any).imageUrl ?? null, effect: effectText, conditions: condText ?? null, refreshProbability: rp, enabled: row.enabled };
    },
    updateActionEvent: async (_: unknown, args: { id: string; name?: string; intro?: string; imageUrl?: string; effect?: string; conditions?: string | null; refreshProbability?: number | null; enabled?: boolean }) => {
      const data: { name?: string; intro?: string | null; imageUrl?: string | null; effect?: string; conditions?: string | null; refreshProbability?: number; enabled?: boolean } = {};
      if (args.name !== undefined) data.name = args.name;
      if (args.intro !== undefined) data.intro = args.intro;
      if (args.imageUrl !== undefined) data.imageUrl = args.imageUrl ?? null;
      if (args.effect !== undefined) {
        let effectText = args.effect || '{}';
        try { JSON.parse(effectText); } catch { effectText = '{}'; }
        data.effect = effectText;
      }
      if (args.conditions !== undefined) {
        let condText = args.conditions;
        if (condText !== null) { try { JSON.parse(condText || '{}'); } catch { condText = '{}'; } }
        data.conditions = condText as any;
      }
      if (args.refreshProbability !== undefined && args.refreshProbability !== null) data.refreshProbability = Math.max(0, Math.min(100, Math.floor(Number(args.refreshProbability || 0))));
      if (args.enabled !== undefined) data.enabled = !!args.enabled;
      const row = await (prisma as any).actionEvent.update({ where: { id: args.id }, data });
      return { id: row.id, categoryId: row.categoryId, name: row.name, intro: row.intro, imageUrl: (row as any).imageUrl ?? null, effect: typeof row.effect === 'string' ? row.effect : JSON.stringify(row.effect ?? {}), conditions: (row as any).conditions ?? null, refreshProbability: Math.max(0, Math.floor(Number((row as any).refreshProbability ?? 0))), enabled: row.enabled };
    },
    deleteActionEvent: async (_: unknown, args: { id: string }) => {
      await prisma.actionEvent.delete({ where: { id: args.id } });
      return true;
    },

  // 怪物 CRUD（不做 650/100 约束）
    addMonster: async (_: unknown, { input }: { input: { name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; category?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number; scriptId?: string | null } }) => {
      const cat = (input.category || 'normal').toLowerCase();
      const category = ['normal', 'elite', 'boss'].includes(cat) ? cat : 'normal';
      const data: any = {
        name: input.name,
        intro: input.intro ?? null,
        avatarUrl: input.avatarUrl ?? null,
        cardUrl: input.cardUrl ?? null,
        category,
        hp: input.hp,
        attack: input.attack,
        defense: input.defense,
        speed: input.speed,
        crit: input.crit,
        critDamage: input.critDamage,
        luck: input.luck,
        wisdom: input.wisdom,
        stamina: input.stamina,
        scriptId: input.scriptId ?? null,
      };
      const row = await prisma.monster.create({ data: data as any });
      return { ...row, category: category };
    },
    updateMonster: async (_: unknown, args: { id: string; input: { name?: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; category?: string | null; hp?: number; attack?: number; defense?: number; speed?: number; crit?: number; critDamage?: number; luck?: number; wisdom?: number; stamina?: number; loot?: string | null } }) => {
      const input = args.input || ({} as any);
      const data: any = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.intro !== undefined) data.intro = input.intro;
      if (input.avatarUrl !== undefined) data.avatarUrl = input.avatarUrl;
      if (input.cardUrl !== undefined) data.cardUrl = input.cardUrl;
      if (input.category !== undefined) {
        const cat = String(input.category || '').toLowerCase();
        if (['normal', 'elite', 'boss'].includes(cat)) data.category = cat;
      }
      const keys: Array<keyof typeof input> = ['hp','attack','defense','speed','crit','critDamage','luck','wisdom','stamina'];
      for (const k of keys) if (input[k] !== undefined) (data as any)[k] = input[k];
      if (input.loot !== undefined) data.loot = input.loot;
      const row = await prisma.monster.update({ where: { id: args.id }, data });
      return { ...row, category: String((data.category ?? (row as any).category) || 'normal') };
    },
    deleteMonster: async (_: unknown, args: { id: string }) => {
      await prisma.monster.delete({ where: { id: args.id } });
      return true;
    },

    // Item CRUD
    addItem: async (_: unknown, { input }: { input: { name: string; type: string; imageUrl?: string | null; effect: string; basePrice?: number; scriptId?: string | null } }) => {
      let eff = input.effect || '{}';
      try { JSON.parse(eff); } catch { eff = '{}'; }
      // @ts-ignore prisma.item will exist after prisma generate
      const row = await (prisma as any).item.create({ data: { name: input.name, type: input.type, imageUrl: input.imageUrl ?? null, effect: eff, basePrice: Math.max(0, Math.floor(Number(input.basePrice || 0))), scriptId: input.scriptId ?? null } });
      return { id: row.id, name: row.name, type: row.type, imageUrl: row.imageUrl ?? null, effect: row.effect, basePrice: Math.max(0, Number(row.basePrice || 0)) };
    },
    updateItem: async (_: unknown, { input }: { input: { id: string; name?: string; type?: string; imageUrl?: string | null; effect?: string; basePrice?: number } }) => {
      const data: { name?: string; type?: string; imageUrl?: string | null; effect?: string; basePrice?: number } = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.type !== undefined) data.type = input.type;
      if (input.imageUrl !== undefined) data.imageUrl = input.imageUrl;
      if (input.effect !== undefined) {
        let eff = input.effect || '{}';
        try { JSON.parse(eff); } catch { eff = '{}'; }
        data.effect = eff;
      }
      if (input.basePrice !== undefined) data.basePrice = Math.max(0, Math.floor(Number(input.basePrice || 0)));
      // @ts-ignore prisma.item will exist after prisma generate
      const row = await (prisma as any).item.update({ where: { id: input.id }, data });
      return { id: row.id, name: row.name, type: row.type, imageUrl: row.imageUrl ?? null, effect: row.effect, basePrice: Math.max(0, Number(row.basePrice || 0)) };
    },
    deleteItem: async (_: unknown, { id }: { id: string }) => {
      // @ts-ignore prisma.item will exist after prisma generate
      await (prisma as any).item.delete({ where: { id } });
      // 级联清理：
      try {
        // 1) 清理 ActionEvent.effect 中的 shop.items 与 items
        const events = await prisma.actionEvent.findMany();
        for (const ev of events as Array<{ id: string; effect: unknown }>) {
          let changed = false;
          let obj: any = {};
          try { obj = typeof ev.effect === 'string' ? JSON.parse(ev.effect) : (ev.effect || {}); } catch { obj = {}; }
          // shop.items: [{ id, ... }]
          if (obj && obj.shop && Array.isArray(obj.shop.items)) {
            const before = obj.shop.items.length;
            obj.shop.items = obj.shop.items.filter((it: any) => (it?.id && it.id !== id));
            if (obj.shop.items.length !== before) changed = true;
          }
          // items: [{ itemId, ... }]
          if (obj && Array.isArray(obj.items)) {
            const before = obj.items.length;
            obj.items = obj.items.filter((it: any) => (it?.itemId && it.itemId !== id));
            if (obj.items.length !== before) changed = true;
          }
          if (changed) {
            const effectText = JSON.stringify(obj);
            await prisma.actionEvent.update({ where: { id: ev.id }, data: { effect: effectText } });
          }
        }
      } catch {}
      try {
        // 2) 清理 Monster.loot JSON
        const monsters = await prisma.monster.findMany();
        for (const m of monsters as Array<{ id: string; loot?: string | null }>) {
          if (!m.loot) continue;
          let arr: Array<{ itemId: string; chance?: number; min?: number; max?: number }>; 
          try { arr = JSON.parse(m.loot) || []; } catch { arr = []; }
          const before = arr.length;
          const next = arr.filter((r) => r?.itemId && r.itemId !== id);
          if (next.length !== before) {
            // @ts-ignore: relax type to allow updating loot JSON string
            await prisma.monster.update({ where: { id: m.id }, data: { loot: JSON.stringify(next) } as any });
          }
        }
      } catch {}
      return true;
    },
    // Script CRUD
    addScript: async (_: unknown, { input }: { input: { key: string; name: string; map: string } }) => {
      let mapText = input.map || '{}';
      try { JSON.parse(mapText); } catch { mapText = '{}'; }
      const row = await (prisma as any).script.create({ data: { key: input.key, name: input.name, map: mapText } });
      return { id: row.id, key: row.key, name: row.name, map: mapText };
    },
    updateScript: async (_: unknown, { input }: { input: { id: string; name?: string; map?: string } }) => {
      const data: any = {};
      if (input.name !== undefined) data.name = input.name;
      if (input.map !== undefined) {
        let mapText = input.map || '{}';
        try { JSON.parse(mapText); } catch { mapText = '{}'; }
        data.map = mapText;
      }
      const row = await (prisma as any).script.update({ where: { id: input.id }, data });
      return { id: row.id, key: row.key, name: row.name, map: typeof row.map === 'string' ? row.map : JSON.stringify(row.map || {}) };
    },
    deleteScript: async (_: unknown, { id }: { id: string }) => {
      // cascading deletes (best-effort)
      await (prisma as any).quest.deleteMany({ where: { scriptId: id } }).catch(() => {});
      await (prisma as any).actionEvent.deleteMany({ where: { scriptId: id } }).catch(() => {});
      await (prisma as any).actionCategory.deleteMany({ where: { scriptId: id } }).catch(() => {});
      await (prisma as any).monster.deleteMany({ where: { scriptId: id } }).catch(() => {});
      await (prisma as any).item.deleteMany({ where: { scriptId: id } }).catch(() => {});
      await (prisma as any).character.updateMany({ where: { scriptId: id }, data: { scriptId: null } }).catch(() => {});
      await (prisma as any).class.updateMany({ where: { scriptId: id }, data: { scriptId: null } }).catch(() => {});
      await (prisma as any).script.delete({ where: { id } });
      return true;
    },
    // Quest CRUD
    addQuest: async (_: unknown, { input }: { input: { scriptId: string; type: string; name: string; intro?: string | null; conditions: string; rewards?: string | null; order?: number | null } }) => {
      let condText = input.conditions || '{}';
      try { JSON.parse(condText); } catch { condText = '{}'; }
      let rewardText = input.rewards ?? null;
      if (rewardText !== null && rewardText !== undefined) {
        try { JSON.parse(rewardText || '{}'); } catch { rewardText = '{}'; }
      }
      const typ = String(input.type || 'MAIN');
      const row = await (prisma as any).quest.create({ data: { scriptId: input.scriptId, type: typ, name: input.name, intro: input.intro ?? null, conditions: condText, rewards: rewardText, order: Math.max(0, Math.floor(Number(input.order || 0))) } });
      return { id: row.id, scriptId: row.scriptId, type: typ, name: row.name, intro: row.intro ?? null, conditions: condText, rewards: rewardText, order: Number(row.order || 0) };
    },
    updateQuest: async (_: unknown, { input }: { input: { id: string; type?: string; name?: string; intro?: string | null; conditions?: string | null; rewards?: string | null; order?: number | null } }) => {
      const data: any = {};
      if (input.type !== undefined) data.type = String(input.type || 'MAIN');
      if (input.name !== undefined) data.name = input.name;
      if (input.intro !== undefined) data.intro = input.intro;
      if (input.conditions !== undefined) {
        let condText = input.conditions || '{}';
        try { JSON.parse(condText); } catch { condText = '{}'; }
        data.conditions = condText;
      }
      if (input.rewards !== undefined) {
        let rewardText = input.rewards;
        if (rewardText !== null) { try { JSON.parse(rewardText || '{}'); } catch { rewardText = '{}'; } }
        data.rewards = rewardText;
      }
      if (input.order !== undefined && input.order !== null) data.order = Math.max(0, Math.floor(Number(input.order || 0)));
      const row = await (prisma as any).quest.update({ where: { id: input.id }, data });
      return { id: row.id, scriptId: row.scriptId, type: String(row.type || 'MAIN'), name: row.name, intro: row.intro ?? null, conditions: typeof row.conditions === 'string' ? row.conditions : JSON.stringify(row.conditions || {}), rewards: row.rewards ?? null, order: Number(row.order || 0) };
    },
    deleteQuest: async (_: unknown, { id }: { id: string }) => {
      await (prisma as any).quest.delete({ where: { id } });
      return true;
    },
    // Quick create script by name only
    addScriptQuick: async (_: unknown, { name }: { name: string }) => {
      const rand = Math.random().toString(36).slice(2, 8);
      const key = `script_${rand}`;
      const mapText = JSON.stringify({ nodes: [], edges: [] });
      const row = await (prisma as any).script.create({ data: { key, name, map: mapText } });
      return { id: row.id, key: row.key, name: row.name, map: mapText };
    },
  },
};
