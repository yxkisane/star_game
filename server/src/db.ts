import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const prisma = new PrismaClient();

// Fallback to in-memory storage when DATABASE_URL is not provided
const hasDB = !!process.env.DATABASE_URL;
type ClassRow = { id: string; key: string; name: string; desc?: string | null; createdAt: Date; updatedAt: Date };
type CharacterRow = {
  id: string;
  classId: string;
  classKey: string;
  name: string;
  intro?: string | null;
  avatarUrl?: string | null;
  cardUrl?: string | null;
  // 可选归属剧本（为空表示全局）；用于无数据库模式下也能进行作用域过滤
  scriptId?: string | null;
  hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number;
  createdAt: Date; updatedAt: Date;
};

const seedClasses: ClassRow[] = [
  { id: 'seed-sword', key: 'sword', name: '剑士', desc: '平衡近战输出', createdAt: new Date(), updatedAt: new Date() },
  { id: 'seed-scout', key: 'scout', name: '侦查', desc: '先手与情报', createdAt: new Date(), updatedAt: new Date() },
  { id: 'seed-sniper', key: 'sniper', name: '狙击', desc: '远程高爆发', createdAt: new Date(), updatedAt: new Date() },
  { id: 'seed-warlock', key: 'warlock', name: '术士', desc: '法术与控制', createdAt: new Date(), updatedAt: new Date() },
  { id: 'seed-tank', key: 'tank', name: '坦克', desc: '承伤与嘲讽', createdAt: new Date(), updatedAt: new Date() },
  { id: 'seed-support', key: 'support', name: '辅助', desc: '增益与治疗', createdAt: new Date(), updatedAt: new Date() },
  { id: 'seed-special', key: 'special', name: '特殊', desc: '机制型职业', createdAt: new Date(), updatedAt: new Date() },
];

const mem = {
  classes: hasDB ? [] as ClassRow[] : [...seedClasses],
  characters: [] as CharacterRow[],
};

// Simple JSON-file persistence for no-DB mode
let dataFile = '';
if (!hasDB) {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const dataDir = path.resolve(__dirname, '..', 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  dataFile = path.join(dataDir, 'mem-db.json');
  try {
    if (fs.existsSync(dataFile)) {
      const raw = fs.readFileSync(dataFile, 'utf8');
      type StoredClass = Omit<ClassRow, 'createdAt' | 'updatedAt'> & { createdAt: string; updatedAt: string };
  type StoredCharacter = Omit<CharacterRow, 'createdAt' | 'updatedAt'> & { createdAt: string; updatedAt: string };
      const parsed = JSON.parse(raw) as { classes?: StoredClass[]; characters?: StoredCharacter[] };
      if (Array.isArray(parsed?.classes)) {
        mem.classes = parsed.classes.map((c) => ({ ...c, createdAt: new Date(c.createdAt), updatedAt: new Date(c.updatedAt) }));
      }
      if (Array.isArray(parsed?.characters)) {
        mem.characters = parsed.characters.map((c) => ({ ...c, createdAt: new Date(c.createdAt), updatedAt: new Date(c.updatedAt) }));
      }
    }
  } catch {}
}

function saveMem() {
  if (hasDB || !dataFile) return;
  try {
    const payload = {
      classes: mem.classes,
      characters: mem.characters,
    };
    fs.writeFileSync(dataFile, JSON.stringify(payload, null, 2), 'utf8');
  } catch {}
}

function newId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function getClasses() {
  if (hasDB) {
    try {
      return await prisma.class.findMany({ orderBy: { name: 'asc' } });
    } catch {
      // If DB fails at runtime, fallback to seed in-memory list
  return mem.classes.sort((a, b) => a.name.localeCompare(b.name));
    }
  }
  return mem.classes.sort((a, b) => a.name.localeCompare(b.name));
}

export async function addClass(input: { key: string; name: string; desc?: string | null }) {
  if (hasDB) {
    try {
      return await prisma.class.create({ data: { key: input.key, name: input.name, desc: input.desc ?? null } });
    } catch (e) {
      throw e;
    }
  }
  const exists = mem.classes.find(c => c.key === input.key);
  if (exists) throw new Error('职业 key 已存在');
  const now = new Date();
  const row: ClassRow = { id: newId('cls'), key: input.key, name: input.name, desc: input.desc ?? null, createdAt: now, updatedAt: now };
  mem.classes.push(row);
  saveMem();
  return row;
}

export async function updateClass(input: { key: string; name?: string; desc?: string | null }) {
  if (hasDB) {
    try {
      return await prisma.class.update({ where: { key: input.key }, data: { name: input.name ?? undefined, desc: input.desc ?? undefined } });
    } catch (e) { throw e; }
  }
  const row = mem.classes.find(c => c.key === input.key);
  if (!row) throw new Error('职业不存在');
  if (input.name !== undefined) row.name = input.name;
  if (input.desc !== undefined) row.desc = input.desc ?? null;
  row.updatedAt = new Date();
  saveMem();
  return row;
}

export async function deleteClass(key: string) {
  if (hasDB) {
    const cls = await prisma.class.findUnique({ where: { key } });
    if (!cls) return true;
    await prisma.character.deleteMany({ where: { classId: cls.id } });
    await prisma.class.delete({ where: { id: cls.id } });
    return true;
  }
  const cls = mem.classes.find(c => c.key === key);
  if (!cls) return true;
  mem.characters = mem.characters.filter(ch => ch.classId !== cls.id);
  mem.classes = mem.classes.filter(c => c.key !== key);
  saveMem();
  return true;
}

export async function listCharactersByClassKey(classKey?: string) {
  if (hasDB) {
    try {
      if (classKey) {
        return await prisma.character.findMany({
          where: { class: { key: classKey } },
          include: { class: true },
          orderBy: { name: 'asc' },
        });
      }
      return await prisma.character.findMany({ include: { class: true }, orderBy: { name: 'asc' } });
    } catch {
  return [] as CharacterRow[];
    }
  }
  const rows = mem.characters
    .filter(ch => !classKey || ch.classKey === classKey)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(ch => ({ ...ch, class: mem.classes.find(c => c.id === ch.classId) }));
  return rows as unknown as CharacterRow[];
}

export async function addCharacter(input: {
  classKey: string;
  name: string;
  intro?: string | null;
  avatarUrl?: string | null;
  cardUrl?: string | null;
  hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number;
  scriptId?: string | null;
}) {
  const sum = input.hp + input.attack + input.defense + input.speed + input.crit + input.critDamage + input.luck + input.wisdom + input.stamina;
  if (sum !== 650) {
    throw new Error(`属性点总和必须为 650（当前: ${sum}）`);
  }
  // 每项属性不超过 100 的校验
  const attrs: Record<string, number> = {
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
  const overLimit = Object.entries(attrs).filter(([, v]) => v > 100).map(([k]) => k);
  if (overLimit.length) {
    throw new Error(`每项属性最大值为 100，超限字段：${overLimit.join(', ')}`);
  }
  // 头像与立绘必须为已上传的服务器URL（禁止 data:）
  const isValidUrl = (u?: string | null) => !!u && !u.startsWith('data:') && (/^https?:\/\//i.test(u) || u.startsWith('/uploads/'));
  if (!isValidUrl(input.avatarUrl || undefined)) {
    throw new Error('请先上传头像到服务器，头像链接必须为有效 URL');
  }
  if (!isValidUrl(input.cardUrl || undefined)) {
    throw new Error('请先上传立绘到服务器，立绘链接必须为有效 URL');
  }
  if (hasDB) {
    try {
      const cls = await prisma.class.findUnique({ where: { key: input.classKey } });
      if (!cls) throw new Error('职业不存在');
      return await prisma.character.create({
        data: ({
          classId: cls.id,
          name: input.name,
          intro: input.intro ?? null,
          avatarUrl: input.avatarUrl ?? null,
          cardUrl: input.cardUrl ?? null,
          scriptId: input.scriptId ?? null,
          hp: input.hp,
          attack: input.attack,
          defense: input.defense,
          speed: input.speed,
          crit: input.crit,
          critDamage: input.critDamage,
          luck: input.luck,
          wisdom: input.wisdom,
          stamina: input.stamina,
        } as any),
      });
    } catch (e) {
      throw e;
    }
  }
  const cls = mem.classes.find(c => c.key === input.classKey);
  if (!cls) throw new Error('职业不存在');
  const now = new Date();
  const row: CharacterRow = {
    id: newId('ch'),
    classId: cls.id,
    classKey: input.classKey,
    name: input.name,
    intro: input.intro ?? null,
    avatarUrl: input.avatarUrl ?? null,
    cardUrl: input.cardUrl ?? null,
    scriptId: input.scriptId ?? null,
    hp: input.hp,
    attack: input.attack,
    defense: input.defense,
    speed: input.speed,
    crit: input.crit,
    critDamage: input.critDamage,
    luck: input.luck,
    wisdom: input.wisdom,
    stamina: input.stamina,
    createdAt: now,
    updatedAt: now,
  };
  mem.characters.push(row);
  saveMem();
  return row;
}

export async function updateCharacter(id: string, input: {
  classKey: string;
  name: string;
  intro?: string | null;
  avatarUrl?: string | null;
  cardUrl?: string | null;
  hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number;
  scriptId?: string | null;
}) {
  const sum = input.hp + input.attack + input.defense + input.speed + input.crit + input.critDamage + input.luck + input.wisdom + input.stamina;
  if (sum !== 650) throw new Error(`属性点总和必须为 650（当前: ${sum}）`);
  const attrs: Record<string, number> = { hp: input.hp, attack: input.attack, defense: input.defense, speed: input.speed, crit: input.crit, critDamage: input.critDamage, luck: input.luck, wisdom: input.wisdom, stamina: input.stamina };
  const overLimit = Object.entries(attrs).filter(([, v]) => v > 100).map(([k]) => k);
  if (overLimit.length) throw new Error(`每项属性最大值为 100，超限字段：${overLimit.join(', ')}`);
  const isValidUrl = (u?: string | null) => !!u && !String(u).startsWith('data:') && (/^https?:\/\//i.test(String(u)) || String(u).startsWith('/uploads/'));
  if (!isValidUrl(input.avatarUrl || undefined)) throw new Error('请先上传头像到服务器，头像链接必须为有效 URL');
  if (!isValidUrl(input.cardUrl || undefined)) throw new Error('请先上传立绘到服务器，立绘链接必须为有效 URL');
  if (hasDB) {
    const cls = await prisma.class.findUnique({ where: { key: input.classKey } });
    if (!cls) throw new Error('职业不存在');
    return await prisma.character.update({
      where: { id },
      data: ({
        classId: cls.id,
        name: input.name,
        intro: input.intro ?? null,
        avatarUrl: input.avatarUrl ?? null,
        cardUrl: input.cardUrl ?? null,
        scriptId: input.scriptId ?? null,
        hp: input.hp, attack: input.attack, defense: input.defense, speed: input.speed,
        crit: input.crit, critDamage: input.critDamage, luck: input.luck, wisdom: input.wisdom, stamina: input.stamina,
      } as any),
    });
  }
  const cls = mem.classes.find(c => c.key === input.classKey);
  if (!cls) throw new Error('职业不存在');
  const row = mem.characters.find(c => c.id === id);
  if (!row) throw new Error('角色不存在');
  row.classId = cls.id;
  row.classKey = input.classKey;
  row.name = input.name;
  row.intro = input.intro ?? null;
  row.avatarUrl = input.avatarUrl ?? null;
  row.cardUrl = input.cardUrl ?? null;
  row.scriptId = input.scriptId ?? null;
  row.hp = input.hp; row.attack = input.attack; row.defense = input.defense; row.speed = input.speed;
  row.crit = input.crit; row.critDamage = input.critDamage; row.luck = input.luck; row.wisdom = input.wisdom; row.stamina = input.stamina;
  row.updatedAt = new Date();
  saveMem();
  return row;
}

export async function deleteCharacter(id: string) {
  if (hasDB) { await prisma.character.delete({ where: { id } }); return true; }
  const before = mem.characters.length;
  mem.characters = mem.characters.filter(c => c.id !== id);
  if (before !== mem.characters.length) saveMem();
  return true;
}

export async function getCharacterById(id: string) {
  if (hasDB) return prisma.character.findUnique({ where: { id }, include: { class: true } });
  const ch = mem.characters.find(c => c.id === id);
  if (!ch) return null;
  return { ...ch, class: mem.classes.find(c => c.id === ch.classId) } as unknown as CharacterRow & { class: ClassRow };
}

export async function listCharactersByIds(ids: string[]) {
  if (!ids.length) return [] as CharacterRow[];
  if (hasDB) return prisma.character.findMany({ where: { id: { in: ids } }, include: { class: true } });
  return mem.characters
    .filter(c => ids.includes(c.id))
    .map(ch => ({ ...ch, class: mem.classes.find(c => c.id === ch.classId) })) as unknown as Array<CharacterRow & { class: ClassRow }>;
}

// 直接导出 prisma 以供 schema 中使用 action/monster CRUD
export { hasDB };
