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

  type Query {
    classes: [Class!]!
  characters(classKey: String): [Character!]!
  charactersByIds(ids: [ID!]!): [Character!]!
    actionCategories: [ActionCategory!]!
    actionEvents(categoryKey: String, includeDisabled: Boolean): [ActionEvent!]!
  monsters: [Monster!]!
  items: [Item!]!
  }
  input AddClassInput { key: String!, name: String!, desc: String }
  input UpdateClassInput { key: String!, name: String, desc: String }
  input AddCharacterInput {
    classKey: String!
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    hp: Int!, attack: Int!, defense: Int!, speed: Int!, crit: Int!, critDamage: Int!, luck: Int!, wisdom: Int!, stamina: Int!
  }
  input UpdateCharacterInput {
    classKey: String!
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    hp: Int!, attack: Int!, defense: Int!, speed: Int!, crit: Int!, critDamage: Int!, luck: Int!, wisdom: Int!, stamina: Int!
  }
  input AddItemInput { name: String!, type: String!, imageUrl: String, effect: String!, basePrice: Int }
  input UpdateItemInput { id: ID!, name: String, type: String, imageUrl: String, effect: String, basePrice: Int }
  input AddMonsterInput {
    name: String!
    intro: String
    avatarUrl: String
    cardUrl: String
    category: String
    hp: Int!, attack: Int!, defense: Int!, speed: Int!, crit: Int!, critDamage: Int!, luck: Int!, wisdom: Int!, stamina: Int!
  }
  input UpdateMonsterInput {
    name: String
    intro: String
    avatarUrl: String
    cardUrl: String
    category: String
    hp: Int, attack: Int, defense: Int, speed: Int, crit: Int, critDamage: Int, luck: Int, wisdom: Int, stamina: Int, loot: String
  }
  type Mutation {
    addClass(input: AddClassInput!): Class!
    updateClass(input: UpdateClassInput!): Class!
    deleteClass(key: String!): Boolean!
    addCharacter(input: AddCharacterInput!): Character!
    updateCharacter(id: ID!, input: UpdateCharacterInput!): Character!
    deleteCharacter(id: ID!): Boolean!
  addActionCategory(key: String!, name: String!, color: String, intro: String, imageUrl: String): ActionCategory!
  updateActionCategory(id: ID!, name: String, color: String, intro: String, imageUrl: String): ActionCategory!
  deleteActionCategory(id: ID!): Boolean!

  addActionEvent(categoryKey: String!, name: String!, intro: String, imageUrl: String, effect: String!): ActionEvent!
  updateActionEvent(id: ID!, name: String, intro: String, imageUrl: String, effect: String, enabled: Boolean): ActionEvent!
  deleteActionEvent(id: ID!): Boolean!

  addMonster(input: AddMonsterInput!): Monster!
  updateMonster(id: ID!, input: UpdateMonsterInput!): Monster!
  deleteMonster(id: ID!): Boolean!

  addItem(input: AddItemInput!): Item!
  updateItem(input: UpdateItemInput!): Item!
  deleteItem(id: ID!): Boolean!
  }
`;
import { getClasses, addClass, updateClass, deleteClass, listCharactersByClassKey, addCharacter, updateCharacter, deleteCharacter, listCharactersByIds } from './db.js';
import { prisma } from './db.js';
export const resolvers = {
    Query: {
        classes: async () => (await getClasses()).map((c) => ({ key: c.key, name: c.name, desc: c.desc ?? null })),
        characters: async (_, args) => {
            const list = await listCharactersByClassKey(args.classKey);
            return list.map((ch) => ({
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
        charactersByIds: async (_, args) => {
            const list = await listCharactersByIds(args.ids || []);
            return list.map((ch) => ({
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
        actionCategories: async () => {
            const list = await prisma.actionCategory.findMany({ orderBy: { name: 'asc' } });
            return list.map((r) => ({ id: r.id, key: r.key, name: r.name, color: r.color ?? null, intro: r.intro ?? null, imageUrl: r.imageUrl ?? null }));
        },
        actionEvents: async (_, args) => {
            const where = {};
            if (args.categoryKey) {
                const cat = await prisma.actionCategory.findUnique({ where: { key: args.categoryKey } });
                if (!cat)
                    return [];
                where.categoryId = cat.id;
            }
            if (!args.includeDisabled)
                where.enabled = true;
            const list = await prisma.actionEvent.findMany({ where, orderBy: { name: 'asc' } });
            return list.map((r) => ({
                id: r.id,
                categoryId: r.categoryId,
                name: r.name,
                intro: r.intro ?? null,
                imageUrl: r.imageUrl ?? null,
                effect: typeof r.effect === 'string' ? r.effect : JSON.stringify(r.effect ?? {}),
                enabled: !!r.enabled,
            }));
        },
        monsters: async () => {
            const list = await prisma.monster.findMany({ orderBy: { name: 'asc' } });
            return list.map((m) => ({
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
        items: async () => {
            // @ts-ignore prisma.item will exist after prisma generate
            const list = await prisma.item.findMany({ orderBy: { name: 'asc' } });
            return list.map((it) => ({ id: it.id, name: it.name, type: it.type, imageUrl: it.imageUrl ?? null, effect: it.effect, basePrice: Math.max(0, Number(it.basePrice || 0)) }));
        },
    },
    Mutation: {
        addClass: async (_, { input }) => {
            const created = await addClass(input);
            return { key: created.key, name: created.name, desc: created.desc };
        },
        updateClass: async (_, { input }) => {
            const row = await updateClass(input);
            return { key: row.key, name: row.name, desc: row.desc };
        },
        deleteClass: async (_, { key }) => {
            await deleteClass(key);
            return true;
        },
        addCharacter: async (_, { input }) => {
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
        updateCharacter: async (_, { id, input }) => {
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
        deleteCharacter: async (_, { id }) => {
            await deleteCharacter(id);
            return true;
        },
        // 行动大类 CRUD
        addActionCategory: async (_, args) => {
            const row = await prisma.actionCategory.create({ data: { key: args.key, name: args.name, color: args.color ?? null, intro: args.intro ?? null, imageUrl: args.imageUrl ?? null } });
            return { id: row.id, key: row.key, name: row.name, color: row.color, intro: row.intro, imageUrl: row.imageUrl };
        },
        updateActionCategory: async (_, args) => {
            const row = await prisma.actionCategory.update({ where: { id: args.id }, data: { name: args.name ?? undefined, color: args.color ?? undefined, intro: args.intro ?? undefined, imageUrl: args.imageUrl ?? undefined } });
            return { id: row.id, key: row.key, name: row.name, color: row.color, intro: row.intro, imageUrl: row.imageUrl };
        },
        deleteActionCategory: async (_, args) => {
            await prisma.actionEvent.deleteMany({ where: { categoryId: args.id } });
            await prisma.actionCategory.delete({ where: { id: args.id } });
            return true;
        },
        // 行动事件 CRUD
        addActionEvent: async (_, args) => {
            let cat = await prisma.actionCategory.findUnique({ where: { key: args.categoryKey } });
            if (!cat) {
                // 固定大类的自愈创建
                const FIXED = {
                    start: { name: '起点', color: '#64748b', intro: '出发之地' },
                    end: { name: '终点', color: '#0ea5e9', intro: '旅途终点' },
                    shop: { name: '商店', color: '#f59e0b', intro: '以币换利' },
                    event: { name: '奇遇', color: '#10b981', intro: '随机正负效果' },
                    combat: { name: '战斗', color: '#ef4444', intro: '遭遇敌人' },
                    boss: { name: '首领', color: '#a855f7', intro: '首领压境' },
                };
                const def = FIXED[args.categoryKey];
                if (!def)
                    throw new Error('行动类型不存在');
                cat = await prisma.actionCategory.create({ data: { key: args.categoryKey, name: def.name, color: def.color ?? null, intro: def.intro ?? null, imageUrl: null } });
            }
            // 统一以字符串存储 effect（Prisma 模型期望 String）
            let effectText = args.effect || '{}';
            try {
                JSON.parse(effectText);
            }
            catch {
                effectText = '{}';
            }
            const row = await prisma.actionEvent.create({ data: { categoryId: cat.id, name: args.name, intro: args.intro ?? null, imageUrl: args.imageUrl ?? null, effect: effectText } });
            return { id: row.id, categoryId: row.categoryId, name: row.name, intro: row.intro, imageUrl: row.imageUrl ?? null, effect: effectText, enabled: row.enabled };
        },
        updateActionEvent: async (_, args) => {
            const data = {};
            if (args.name !== undefined)
                data.name = args.name;
            if (args.intro !== undefined)
                data.intro = args.intro;
            if (args.imageUrl !== undefined)
                data.imageUrl = args.imageUrl ?? null;
            if (args.effect !== undefined) {
                let effectText = args.effect || '{}';
                try {
                    JSON.parse(effectText);
                }
                catch {
                    effectText = '{}';
                }
                data.effect = effectText;
            }
            if (args.enabled !== undefined)
                data.enabled = !!args.enabled;
            const row = await prisma.actionEvent.update({ where: { id: args.id }, data });
            return { id: row.id, categoryId: row.categoryId, name: row.name, intro: row.intro, imageUrl: row.imageUrl ?? null, effect: typeof row.effect === 'string' ? row.effect : JSON.stringify(row.effect ?? {}), enabled: row.enabled };
        },
        deleteActionEvent: async (_, args) => {
            await prisma.actionEvent.delete({ where: { id: args.id } });
            return true;
        },
        // 怪物 CRUD（不做 650/100 约束）
        addMonster: async (_, { input }) => {
            const cat = (input.category || 'normal').toLowerCase();
            const category = ['normal', 'elite', 'boss'].includes(cat) ? cat : 'normal';
            const data = {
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
            };
            const row = await prisma.monster.create({ data });
            return { ...row, category: category };
        },
        updateMonster: async (_, args) => {
            const input = args.input || {};
            const data = {};
            if (input.name !== undefined)
                data.name = input.name;
            if (input.intro !== undefined)
                data.intro = input.intro;
            if (input.avatarUrl !== undefined)
                data.avatarUrl = input.avatarUrl;
            if (input.cardUrl !== undefined)
                data.cardUrl = input.cardUrl;
            if (input.category !== undefined) {
                const cat = String(input.category || '').toLowerCase();
                if (['normal', 'elite', 'boss'].includes(cat))
                    data.category = cat;
            }
            const keys = ['hp', 'attack', 'defense', 'speed', 'crit', 'critDamage', 'luck', 'wisdom', 'stamina'];
            for (const k of keys)
                if (input[k] !== undefined)
                    data[k] = input[k];
            if (input.loot !== undefined)
                data.loot = input.loot;
            const row = await prisma.monster.update({ where: { id: args.id }, data });
            return { ...row, category: String((data.category ?? row.category) || 'normal') };
        },
        deleteMonster: async (_, args) => {
            await prisma.monster.delete({ where: { id: args.id } });
            return true;
        },
        // Item CRUD
        addItem: async (_, { input }) => {
            let eff = input.effect || '{}';
            try {
                JSON.parse(eff);
            }
            catch {
                eff = '{}';
            }
            // @ts-ignore prisma.item will exist after prisma generate
            const row = await prisma.item.create({ data: { name: input.name, type: input.type, imageUrl: input.imageUrl ?? null, effect: eff, basePrice: Math.max(0, Math.floor(Number(input.basePrice || 0))) } });
            return { id: row.id, name: row.name, type: row.type, imageUrl: row.imageUrl ?? null, effect: row.effect, basePrice: Math.max(0, Number(row.basePrice || 0)) };
        },
        updateItem: async (_, { input }) => {
            const data = {};
            if (input.name !== undefined)
                data.name = input.name;
            if (input.type !== undefined)
                data.type = input.type;
            if (input.imageUrl !== undefined)
                data.imageUrl = input.imageUrl;
            if (input.effect !== undefined) {
                let eff = input.effect || '{}';
                try {
                    JSON.parse(eff);
                }
                catch {
                    eff = '{}';
                }
                data.effect = eff;
            }
            if (input.basePrice !== undefined)
                data.basePrice = Math.max(0, Math.floor(Number(input.basePrice || 0)));
            // @ts-ignore prisma.item will exist after prisma generate
            const row = await prisma.item.update({ where: { id: input.id }, data });
            return { id: row.id, name: row.name, type: row.type, imageUrl: row.imageUrl ?? null, effect: row.effect, basePrice: Math.max(0, Number(row.basePrice || 0)) };
        },
        deleteItem: async (_, { id }) => {
            // @ts-ignore prisma.item will exist after prisma generate
            await prisma.item.delete({ where: { id } });
            // 级联清理：
            try {
                // 1) 清理 ActionEvent.effect 中的 shop.items 与 items
                const events = await prisma.actionEvent.findMany();
                for (const ev of events) {
                    let changed = false;
                    let obj = {};
                    try {
                        obj = typeof ev.effect === 'string' ? JSON.parse(ev.effect) : (ev.effect || {});
                    }
                    catch {
                        obj = {};
                    }
                    // shop.items: [{ id, ... }]
                    if (obj && obj.shop && Array.isArray(obj.shop.items)) {
                        const before = obj.shop.items.length;
                        obj.shop.items = obj.shop.items.filter((it) => (it?.id && it.id !== id));
                        if (obj.shop.items.length !== before)
                            changed = true;
                    }
                    // items: [{ itemId, ... }]
                    if (obj && Array.isArray(obj.items)) {
                        const before = obj.items.length;
                        obj.items = obj.items.filter((it) => (it?.itemId && it.itemId !== id));
                        if (obj.items.length !== before)
                            changed = true;
                    }
                    if (changed) {
                        const effectText = JSON.stringify(obj);
                        await prisma.actionEvent.update({ where: { id: ev.id }, data: { effect: effectText } });
                    }
                }
            }
            catch { }
            try {
                // 2) 清理 Monster.loot JSON
                const monsters = await prisma.monster.findMany();
                for (const m of monsters) {
                    if (!m.loot)
                        continue;
                    let arr;
                    try {
                        arr = JSON.parse(m.loot) || [];
                    }
                    catch {
                        arr = [];
                    }
                    const before = arr.length;
                    const next = arr.filter((r) => r?.itemId && r.itemId !== id);
                    if (next.length !== before) {
                        // @ts-ignore: relax type to allow updating loot JSON string
                        await prisma.monster.update({ where: { id: m.id }, data: { loot: JSON.stringify(next) } });
                    }
                }
            }
            catch { }
            return true;
        },
    },
};
