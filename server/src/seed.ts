import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

type MemClass = { id: string; key: string; name: string; desc?: string | null; scriptId?: string | null };
type MemCharacter = {
  id: string;
  classId?: string;
  classKey?: string;
  name: string;
  intro?: string | null;
  avatarUrl?: string | null;
  cardUrl?: string | null;
  hp: number; attack: number; defense: number; speed: number;
  crit: number; critDamage: number; luck: number; wisdom: number; stamina: number;
  scriptId?: string | null;
};

async function main() {
  const prisma = new PrismaClient();
  const FORCED_SCRIPT_ID = process.env.SEED_SCRIPT_ID || null;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const dataPath = path.resolve(__dirname, '../data/mem-db.json');
  const json = fs.existsSync(dataPath)
    ? JSON.parse(fs.readFileSync(dataPath, 'utf-8')) as { classes?: MemClass[]; characters?: MemCharacter[] }
    : { classes: [], characters: [] };

  const classes = json.classes || [];
  const characters = json.characters || [];

  console.log(`导入职业：${classes.length}，角色：${characters.length}`);

  // 导入职业（按 key upsert）
  for (const c of classes) {
    await prisma.class.upsert({
      where: { key: c.key },
      update: { name: c.name, desc: c.desc ?? null, scriptId: (c.scriptId ?? FORCED_SCRIPT_ID ?? null) },
      create: { id: c.id, key: c.key, name: c.name, desc: c.desc ?? null, scriptId: (c.scriptId ?? FORCED_SCRIPT_ID ?? null) },
    });
    console.log(`职业: ${c.key} ✓`);
  }

  // 建立 key -> id 映射
  const allClasses = await prisma.class.findMany();
  const keyToId = new Map<string, string>((allClasses as Array<{id:string; key:string}>).map((c) => [c.key, c.id]));

  // 导入角色（按 id upsert；优先使用 classKey 解析 classId）
  for (const ch of characters) {
    let classId = undefined as string | undefined;
    if (ch.classKey && keyToId.has(ch.classKey)) classId = keyToId.get(ch.classKey)!;
    else if (ch.classId) classId = ch.classId; // 兜底：老数据里就是职业 id

    if (!classId) {
      console.warn(`跳过角色 ${ch.name}：未找到职业（classKey=${ch.classKey} classId=${ch.classId}）`);
      continue;
    }

    await prisma.character.upsert({
      where: { id: ch.id },
      update: {
        classId,
        name: ch.name,
        intro: ch.intro ?? null,
        avatarUrl: ch.avatarUrl ?? null,
        cardUrl: ch.cardUrl ?? null,
        scriptId: (ch.scriptId ?? FORCED_SCRIPT_ID ?? null),
        hp: ch.hp, attack: ch.attack, defense: ch.defense, speed: ch.speed,
        crit: ch.crit, critDamage: ch.critDamage, luck: ch.luck, wisdom: ch.wisdom, stamina: ch.stamina,
      },
      create: {
        id: ch.id,
        classId,
        name: ch.name,
        intro: ch.intro ?? null,
        avatarUrl: ch.avatarUrl ?? null,
        cardUrl: ch.cardUrl ?? null,
        scriptId: (ch.scriptId ?? FORCED_SCRIPT_ID ?? null),
        hp: ch.hp, attack: ch.attack, defense: ch.defense, speed: ch.speed,
        crit: ch.crit, critDamage: ch.critDamage, luck: ch.luck, wisdom: ch.wisdom, stamina: ch.stamina,
      },
    });
    console.log(`角色: ${ch.name} ✓`);
  }

  // 追加：初始化行动大类与示例事件（幂等）
  const catDefs = [
    { key: 'start', name: '起点', color: '#64748b', intro: '出发之地', imageUrl: null as string | null },
    { key: 'end', name: '终点', color: '#0ea5e9', intro: '旅途终点', imageUrl: null },
    { key: 'shop', name: '商店', color: '#f59e0b', intro: '以币换利', imageUrl: null },
    { key: 'event', name: '奇遇', color: '#10b981', intro: '随机正负效果', imageUrl: null },
    { key: 'combat', name: '战斗', color: '#ef4444', intro: '遭遇敌人', imageUrl: null },
  { key: 'boss', name: '首领', color: '#a855f7', intro: '首领压境', imageUrl: null },
  ];
  for (const c of catDefs) {
    await prisma.actionCategory.upsert({
      where: { key: c.key },
      update: { name: c.name, color: c.color, intro: c.intro, imageUrl: c.imageUrl },
      create: { key: c.key, name: c.name, color: c.color, intro: c.intro, imageUrl: c.imageUrl },
    });
  }

  // 获取 id 映射
  const acList = await prisma.actionCategory.findMany();
  const acByKey = new Map<string,string>((acList as Array<{ key: string; id: string }>).map((a) => [a.key, a.id]));

  // 示例事件：每类 1-2 个
  const evDefs: Array<{ categoryKey: string; name: string; intro?: string; effect: Record<string, unknown> }> = [
    // 奇遇（逐条定义）
    { categoryKey: 'event', name: '古老的神像', intro: '献祭换力量', effect: { attrs: { attack: 5, hp: -10 } } },
    { categoryKey: 'event', name: '迷雾微行', intro: '行动迟缓', effect: { actionPointsDelta: -1 } },
    { categoryKey: 'event', name: '石堆小愿', intro: '堆石许愿，略感踏实', effect: { attrs: { luck: 1 } } },
    // 商店（逐条定义，示例小清单）
    { categoryKey: 'shop', name: '黑市', intro: '星币换属性', effect: { shop: { items: [
      { id: 'moon-item-potion-1', type: 'Potion', name: '月光药剂·初露', price: 6, sellPrice: 5, chance: 1, min: 1, max: 2 },
      { id: 'moon-item-weapon-1', type: 'Weapon', name: '月影短刃·一', price: 28, sellPrice: 22, chance: 0.7, min: 1, max: 1 },
    ] } } },
    { categoryKey: 'shop', name: '河畔货摊', intro: '薄利多销', effect: { shop: { items: [
      { id: 'moon-item-potion-3', type: 'Potion', name: '月光药剂·微芒', price: 8, sellPrice: 6, chance: 1, min: 1, max: 2 },
      { id: 'moon-item-armor-1', type: 'Armor', name: '苇岸护片', price: 30, sellPrice: 24, chance: 0.8, min: 1, max: 1 },
    ] } } },
    // 战斗（逐条定义）
    { categoryKey: 'combat', name: '伏兵', intro: '遭遇埋伏', effect: { combat: { enemies: [ { monsterId: 'moon-mon-1', count: 2 } ] }, attrs: { hp: -3 } } },
    { categoryKey: 'boss', name: '首领挑战', intro: '慎重应战', effect: { combat: { enemies: [ { monsterId: 'moon-mon-15', count: 1 } ] }, elite: { bossBoostPercent: 20 } } },
  ];
  for (const e of evDefs) {
    const cid = acByKey.get(e.categoryKey);
    if (!cid) continue;
    // 以 (categoryId, name) 去重
    const exist = await prisma.actionEvent.findFirst({ where: { categoryId: cid, name: e.name } });
    if (exist) continue;
  await prisma.actionEvent.create({ data: { categoryId: cid, name: e.name, intro: e.intro ?? null, effect: JSON.stringify(e.effect || {}) } });
  }

  await prisma.$disconnect();
  console.log('导入完成');
}

main().catch(async (e) => { console.error(e); process.exit(1); });
