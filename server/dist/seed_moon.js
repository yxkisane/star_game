import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { generateMap } from './mapGenerator.js';
// 月之旅：完整剧本重建
// - 4 职业（脚本专属）、4 名 12 岁主角
// - 30 条主线 + 10 条支线
// - 50 件物品（含消耗/武器/防具/其他）
// - 15 种怪物（普通/精英/首领）
// - 30 条行动事件（事件/战斗/商店/起点/终点）
// - > 50 节点的大地图，写入 Script.map
const prisma = new PrismaClient();
const SCRIPT_KEY = 'moon_journey';
const SCRIPT_NAME = '月之旅';
async function ensureCategories() {
    // 这些是全局唯一 key，若不存在则创建为全局（scriptId=null）
    const defs = [
        { key: 'start', name: '起点', color: '#64748b', intro: '出发之地', imageUrl: null },
        { key: 'end', name: '终点', color: '#0ea5e9', intro: '旅途终点', imageUrl: null },
        { key: 'shop', name: '商店', color: '#f59e0b', intro: '以币换利', imageUrl: null },
        { key: 'event', name: '奇遇', color: '#10b981', intro: '随机正负效果', imageUrl: null },
        { key: 'combat', name: '战斗', color: '#ef4444', intro: '遭遇敌人', imageUrl: null },
        { key: 'boss', name: '首领', color: '#a855f7', intro: '强敌', imageUrl: null },
    ];
    for (const d of defs) {
        await prisma.actionCategory.upsert({
            where: { key: d.key },
            update: { name: d.name, color: d.color, intro: d.intro, imageUrl: d.imageUrl },
            create: { key: d.key, name: d.name, color: d.color, intro: d.intro, imageUrl: d.imageUrl },
        });
    }
    const list = await prisma.actionCategory.findMany();
    const map = new Map(list.map((x) => [x.key, x]));
    return map;
}
function pick(arr, n) {
    const a = [...arr];
    const out = [];
    while (a.length && out.length < n) {
        const i = Math.floor(Math.random() * a.length);
        out.push(a.splice(i, 1)[0]);
    }
    return out;
}
async function main() {
    // 1) 先清空原有同剧本数据
    const existed = await prisma.script.findUnique({ where: { key: SCRIPT_KEY } });
    if (existed) {
        const sid = existed.id;
        await prisma.quest.deleteMany({ where: { scriptId: sid } });
        await prisma.actionEvent.deleteMany({ where: { scriptId: sid } });
        await prisma.monster.deleteMany({ where: { scriptId: sid } });
        await prisma.item.deleteMany({ where: { scriptId: sid } });
        await prisma.character.deleteMany({ where: { scriptId: sid } });
        await prisma.class.deleteMany({ where: { scriptId: sid } });
    }
    // 2) 创建或更新剧本 + 地图（>50 节点）
    let rows = 12;
    let minPerRow = 4;
    let maxPerRow = 6;
    let map = generateMap(rows, minPerRow, maxPerRow, { min: { event: 6, combat: 6, shop: 1 }, max: { event: 999, combat: 999, shop: 3 } });
    // 防守：若生成结果不足 51 节点，扩大规模重试
    if (map.nodes.length < 51) {
        rows = 14;
        minPerRow = 4;
        maxPerRow = 7;
        map = generateMap(rows, minPerRow, maxPerRow, { min: { event: 8, combat: 8, shop: 2 }, max: { event: 999, combat: 999, shop: 4 } });
    }
    const mapStr = JSON.stringify({ rows: map.rows, nodes: map.nodes, edges: map.edges });
    const script = await prisma.script.upsert({
        where: { key: SCRIPT_KEY },
        update: { name: SCRIPT_NAME, map: mapStr },
        create: { key: SCRIPT_KEY, name: SCRIPT_NAME, map: mapStr },
    });
    const scriptId = script.id;
    // 从生成的地图中挑选若干关键节点，供任务条件引用（避免硬编码不可达的 id）
    const startNodeId = map.nodes.find(n => n.type === 'start')?.id || map.nodes[0]?.id;
    const endNodeId = map.nodes.find(n => n.type === 'end')?.id || map.nodes[map.nodes.length - 1]?.id;
    const firstShopId = map.nodes.find(n => n.type === 'shop')?.id || startNodeId;
    const firstCombatId = map.nodes.find(n => n.type === 'combat')?.id || startNodeId;
    const firstEventId = map.nodes.find(n => n.type === 'event')?.id || startNodeId;
    // 取 3 个不同的普通节点作为“任意其一可达”集合
    const reachPool = map.nodes.filter(n => n.type !== 'start' && n.type !== 'end');
    const reachIds = pick(reachPool.map(n => n.id), 3);
    // 3) 确保行动类别（全局）存在，取 id
    const catMap = await ensureCategories();
    const catEvent = catMap.get('event');
    const catCombat = catMap.get('combat');
    const catShop = catMap.get('shop');
    const catStart = catMap.get('start');
    const catEnd = catMap.get('end');
    // 4) 创建 4 职业（脚本专属）
    const classDefs = [
        { key: 'moon_sword', name: '月刃少年', desc: '12岁持刃的先锋，勇气是最锋利的刀。' },
        { key: 'moon_bow', name: '月弓少年', desc: '12岁挽弓的观星者，目光比星光更远。' },
        { key: 'moon_mage', name: '月咒少年', desc: '12岁咏咒的灵感者，言语可化风与火。' },
        { key: 'moon_guard', name: '月盾少年', desc: '12岁执盾的守望者，信念胜于钢铁。' },
    ];
    for (const c of classDefs) {
        await prisma.class.upsert({
            where: { key: c.key },
            update: { name: c.name, desc: c.desc, scriptId },
            create: { key: c.key, name: c.name, desc: c.desc, scriptId },
        });
    }
    const classes = await prisma.class.findMany({ where: { key: { in: classDefs.map(c => c.key) } } });
    const classByKey = new Map(classes.map(c => [c.key, c]));
    // 5) 创建 4 名 12 岁主角
    // 合理分配 650 属性总合（仅用于平衡；服务端运行不强制，但游戏体验更稳定）
    const charDefs = [
        { classKey: 'moon_sword', name: '洛岚', intro: '12岁。出刀如风，笑容也如风。', hp: 85, attack: 95, defense: 70, speed: 80, crit: 70, critDamage: 80, luck: 60, wisdom: 45, stamina: 65 },
        { classKey: 'moon_bow', name: '星玥', intro: '12岁。挽弓望月，千里外也能看见伙伴。', hp: 75, attack: 85, defense: 65, speed: 95, crit: 85, critDamage: 90, luck: 65, wisdom: 45, stamina: 45 },
        { classKey: 'moon_mage', name: '言时', intro: '12岁。低声呢喃，火焰与溪流便应声而来。', hp: 70, attack: 75, defense: 60, speed: 80, crit: 70, critDamage: 80, luck: 60, wisdom: 90, stamina: 65 },
        { classKey: 'moon_guard', name: '久青', intro: '12岁。背着更大的盾，也不怕最黑的夜。', hp: 95, attack: 70, defense: 95, speed: 60, crit: 50, critDamage: 60, luck: 55, wisdom: 70, stamina: 95 },
    ];
    for (const ch of charDefs) {
        const cls = classByKey.get(ch.classKey);
        if (!cls)
            continue;
        await prisma.character.create({
            data: {
                classId: cls.id,
                name: ch.name,
                intro: ch.intro,
                avatarUrl: null,
                cardUrl: null,
                scriptId,
                hp: ch.hp, attack: ch.attack, defense: ch.defense, speed: ch.speed,
                crit: ch.crit, critDamage: ch.critDamage, luck: ch.luck, wisdom: ch.wisdom, stamina: ch.stamina,
            },
        });
    }
    const items = [
        // Consumables 20
        { id: 'moon-item-potion-1', name: '月光药剂·初露', type: 'consumable', effect: { attrs: { hp: 6 } }, basePrice: 6 },
        { id: 'moon-item-potion-2', name: '月光药剂·浅晖', type: 'consumable', effect: { attrs: { hp: 8 } }, basePrice: 7 },
        { id: 'moon-item-potion-3', name: '月光药剂·微芒', type: 'consumable', effect: { attrs: { hp: 10 } }, basePrice: 8 },
        { id: 'moon-item-potion-4', name: '月光药剂·霁', type: 'consumable', effect: { attrs: { hp: 12 } }, basePrice: 9 },
        { id: 'moon-item-potion-5', name: '月光药剂·皎', type: 'consumable', effect: { attrs: { hp: 14 } }, basePrice: 10 },
        { id: 'moon-item-potion-6', name: '月光药剂·素', type: 'consumable', effect: { attrs: { hp: 16 } }, basePrice: 12 },
        { id: 'moon-item-potion-7', name: '月光药剂·静', type: 'consumable', effect: { attrs: { hp: 18 } }, basePrice: 13 },
        { id: 'moon-item-potion-8', name: '月光药剂·清', type: 'consumable', effect: { attrs: { hp: 20 } }, basePrice: 14 },
        { id: 'moon-item-potion-9', name: '月光药剂·临风', type: 'consumable', effect: { attrs: { hp: 22 } }, basePrice: 15 },
        { id: 'moon-item-potion-10', name: '月光药剂·流萤', type: 'consumable', effect: { attrs: { hp: 24 } }, basePrice: 16 },
        { id: 'moon-item-potion-11', name: '月光药剂·凝霜', type: 'consumable', effect: { attrs: { hp: 26 } }, basePrice: 17 },
        { id: 'moon-item-potion-12', name: '月光药剂·轻岚', type: 'consumable', effect: { attrs: { hp: 28 } }, basePrice: 18 },
        { id: 'moon-item-potion-13', name: '月光药剂·鹭羽', type: 'consumable', effect: { attrs: { hp: 30 } }, basePrice: 19 },
        { id: 'moon-item-potion-14', name: '月光药剂·望潮', type: 'consumable', effect: { attrs: { hp: 32 } }, basePrice: 20 },
        { id: 'moon-item-potion-15', name: '月光药剂·栈桥', type: 'consumable', effect: { attrs: { hp: 34 } }, basePrice: 21 },
        { id: 'moon-item-potion-16', name: '月光药剂·望台', type: 'consumable', effect: { attrs: { hp: 36 } }, basePrice: 22 },
        { id: 'moon-item-potion-17', name: '月光药剂·碎星', type: 'consumable', effect: { attrs: { hp: 38 } }, basePrice: 24 },
        { id: 'moon-item-potion-18', name: '月光药剂·月砂', type: 'consumable', effect: { attrs: { hp: 40 } }, basePrice: 26 },
        { id: 'moon-item-potion-19', name: '月光药剂·潮门', type: 'consumable', effect: { attrs: { hp: 42 } }, basePrice: 28 },
        { id: 'moon-item-potion-20', name: '月光药剂·终章', type: 'consumable', effect: { attrs: { hp: 45 } }, basePrice: 30 },
        // Weapons 15
        { id: 'moon-item-weapon-1', name: '月影短刃·一', type: 'weapon', effect: { attrs: { attack: 6 } }, basePrice: 28 },
        { id: 'moon-item-weapon-2', name: '月影短刃·二', type: 'weapon', effect: { attrs: { attack: 8 } }, basePrice: 32 },
        { id: 'moon-item-weapon-3', name: '月弓·初调', type: 'weapon', effect: { attrs: { attack: 9, speed: 1 } }, basePrice: 36 },
        { id: 'moon-item-weapon-4', name: '月弓·再调', type: 'weapon', effect: { attrs: { attack: 11, speed: 1 } }, basePrice: 40 },
        { id: 'moon-item-weapon-5', name: '咒杖·朔', type: 'weapon', effect: { attrs: { attack: 10, wisdom: 2 } }, basePrice: 42 },
        { id: 'moon-item-weapon-6', name: '咒杖·望', type: 'weapon', effect: { attrs: { attack: 12, wisdom: 2 } }, basePrice: 46 },
        { id: 'moon-item-weapon-7', name: '月刃·清辉', type: 'weapon', effect: { attrs: { attack: 14 } }, basePrice: 50 },
        { id: 'moon-item-weapon-8', name: '月刃·朗照', type: 'weapon', effect: { attrs: { attack: 16 } }, basePrice: 56 },
        { id: 'moon-item-weapon-9', name: '长弓·星玥', type: 'weapon', effect: { attrs: { attack: 18, speed: 1 } }, basePrice: 60 },
        { id: 'moon-item-weapon-10', name: '盾钩·久青', type: 'weapon', effect: { attrs: { attack: 10, defense: 6 } }, basePrice: 62 },
        { id: 'moon-item-weapon-11', name: '月砺战刃', type: 'weapon', effect: { attrs: { attack: 20 } }, basePrice: 68 },
        { id: 'moon-item-weapon-12', name: '月华长杖', type: 'weapon', effect: { attrs: { attack: 18, wisdom: 3 } }, basePrice: 70 },
        { id: 'moon-item-weapon-13', name: '月耀弓', type: 'weapon', effect: { attrs: { attack: 21, speed: 2 } }, basePrice: 75 },
        { id: 'moon-item-weapon-14', name: '玄殁克星', type: 'weapon', effect: { attrs: { attack: 24 } }, basePrice: 86 },
        { id: 'moon-item-weapon-15', name: '终章之刃', type: 'weapon', effect: { attrs: { attack: 26 } }, basePrice: 95 },
        // Armors 10
        { id: 'moon-item-armor-1', name: '苇岸护片', type: 'armor', effect: { attrs: { defense: 6, stamina: 2 } }, basePrice: 30 },
        { id: 'moon-item-armor-2', name: '月织软甲', type: 'armor', effect: { attrs: { defense: 8, stamina: 2 } }, basePrice: 34 },
        { id: 'moon-item-armor-3', name: '银羽胸甲', type: 'armor', effect: { attrs: { defense: 10, stamina: 2 } }, basePrice: 38 },
        { id: 'moon-item-armor-4', name: '潮门战甲', type: 'armor', effect: { attrs: { defense: 12, stamina: 3 } }, basePrice: 44 },
        { id: 'moon-item-armor-5', name: '月塔护心', type: 'armor', effect: { attrs: { defense: 14, stamina: 3 } }, basePrice: 50 },
        { id: 'moon-item-armor-6', name: '星砂甲', type: 'armor', effect: { attrs: { defense: 16, stamina: 3 } }, basePrice: 54 },
        { id: 'moon-item-armor-7', name: '影枭披肩', type: 'armor', effect: { attrs: { defense: 18, stamina: 3 } }, basePrice: 58 },
        { id: 'moon-item-armor-8', name: '碎月护甲', type: 'armor', effect: { attrs: { defense: 20, stamina: 4 } }, basePrice: 64 },
        { id: 'moon-item-armor-9', name: '骑士旧甲', type: 'armor', effect: { attrs: { defense: 22, stamina: 4 } }, basePrice: 70 },
        { id: 'moon-item-armor-10', name: '终章壁垒', type: 'armor', effect: { attrs: { defense: 24, stamina: 5 } }, basePrice: 78 },
        // Accessories as armors
        { id: 'moon-item-other-1', name: '碎星吊坠', type: 'armor:amulet', effect: { attrs: { luck: 3, crit: 1 } }, basePrice: 24 },
        { id: 'moon-item-other-2', name: '月砂戒', type: 'armor:ring', effect: { attrs: { luck: 4 } }, basePrice: 28 },
        { id: 'moon-item-other-3', name: '留声石', type: 'armor:amulet', effect: { attrs: { wisdom: 2 } }, basePrice: 26 },
        { id: 'moon-item-other-4', name: '彗影徽章', type: 'armor:amulet', effect: { attrs: { crit: 2, luck: 2 } }, basePrice: 32 },
        { id: 'moon-item-other-5', name: '“勿忘”碑拓', type: 'armor:amulet', effect: { attrs: { stamina: 2, luck: 1 } }, basePrice: 20 },
    ];
    const createdItems = [];
    for (const it of items) {
        const row = await prisma.item.create({ data: { id: it.id, name: it.name, type: it.type, imageUrl: it.imageUrl ?? null, effect: JSON.stringify(it.effect || {}), basePrice: it.basePrice, scriptId } });
        createdItems.push(row);
    }
    const monsters = [
        { id: 'moon-mon-1', name: '月兔斥候', hp: 60, attack: 14, defense: 10, speed: 14, crit: 6, critDamage: 52, luck: 7, wisdom: 10, stamina: 34, category: 'normal' },
        { id: 'moon-mon-2', name: '幽萤小鬼', hp: 58, attack: 13, defense: 9, speed: 16, crit: 7, critDamage: 51, luck: 8, wisdom: 11, stamina: 32, category: 'normal' },
        { id: 'moon-mon-3', name: '夜鸮', hp: 62, attack: 15, defense: 10, speed: 18, crit: 8, critDamage: 52, luck: 8, wisdom: 12, stamina: 33, category: 'normal' },
        { id: 'moon-mon-4', name: '迷雾伞兵', hp: 66, attack: 16, defense: 11, speed: 14, crit: 7, critDamage: 53, luck: 7, wisdom: 12, stamina: 36, category: 'normal' },
        { id: 'moon-mon-5', name: '月辉狼', hp: 70, attack: 18, defense: 12, speed: 16, crit: 9, critDamage: 54, luck: 8, wisdom: 12, stamina: 38, category: 'normal' },
        { id: 'moon-mon-6', name: '碎星蜥', hp: 72, attack: 19, defense: 12, speed: 14, crit: 8, critDamage: 55, luck: 9, wisdom: 13, stamina: 40, category: 'normal' },
        { id: 'moon-mon-7', name: '银甲虻', hp: 68, attack: 17, defense: 13, speed: 16, crit: 9, critDamage: 55, luck: 8, wisdom: 12, stamina: 37, category: 'normal' },
        { id: 'moon-mon-8', name: '暗苔怪', hp: 74, attack: 18, defense: 14, speed: 12, crit: 8, critDamage: 56, luck: 8, wisdom: 13, stamina: 42, category: 'normal' },
        { id: 'moon-mon-9', name: '余烬狐', hp: 72, attack: 20, defense: 12, speed: 18, crit: 10, critDamage: 56, luck: 9, wisdom: 13, stamina: 39, category: 'normal' },
        { id: 'moon-mon-10', name: '空庭蛇', hp: 76, attack: 21, defense: 13, speed: 17, crit: 10, critDamage: 57, luck: 9, wisdom: 14, stamina: 41, category: 'normal' },
        { id: 'moon-mon-11', name: '澄海客', hp: 80, attack: 22, defense: 14, speed: 16, crit: 11, critDamage: 58, luck: 10, wisdom: 14, stamina: 44, category: 'elite' },
        { id: 'moon-mon-12', name: '影枭', hp: 84, attack: 24, defense: 15, speed: 19, crit: 12, critDamage: 59, luck: 10, wisdom: 15, stamina: 46, category: 'elite' },
        { id: 'moon-mon-13', name: '碎月使徒', hp: 86, attack: 25, defense: 16, speed: 17, crit: 12, critDamage: 60, luck: 11, wisdom: 16, stamina: 48, category: 'elite' },
        { id: 'moon-mon-14', name: '月牙骑士', hp: 92, attack: 26, defense: 18, speed: 16, crit: 11, critDamage: 60, luck: 11, wisdom: 16, stamina: 52, category: 'elite' },
        { id: 'moon-mon-15', name: '魔王·玄殁', hp: 120, attack: 32, defense: 22, speed: 18, crit: 14, critDamage: 65, luck: 12, wisdom: 18, stamina: 60, category: 'boss' },
    ];
    const createdMons = [];
    for (const m of monsters) {
        const row = await prisma.monster.create({ data: { id: m.id, name: m.name, intro: null, imageUrl: null, avatarUrl: null, cardUrl: null, hp: m.hp, attack: m.attack, defense: m.defense, speed: m.speed, crit: m.crit, critDamage: m.critDamage, luck: m.luck, wisdom: m.wisdom, stamina: m.stamina, category: m.category, loot: null, scriptId } });
        createdMons.push({ id: row.id, name: row.name, category: row.category });
    }
    // 8) 30 条行动事件（逐条手写）
    // 8.1 奇遇（12）
    const eventDefs = [
        { name: '古井回声', intro: '井里回以古语，赠你一缕勇气。', effect: { attrs: { attack: 3, hp: 4 } }, refreshProbability: 20 },
        { name: '风至栈桥', intro: '强风几乎把你吹回起点。', effect: { attrs: { hp: -6 }, actionPointsDelta: -1 }, refreshProbability: 20 },
        { name: '碑下新芽', intro: '“勿忘”碑边长出了新芽。', effect: { attrs: { stamina: 3 } }, refreshProbability: 20 },
        { name: '银羽坠落', intro: '一枚银羽落在掌心。', effect: { attrs: { speed: 2 } }, refreshProbability: 20 },
        { name: '渔灯祈愿', intro: '替渔灯挡风，得到一点回礼。', effect: { coinsDelta: 6 }, refreshProbability: 20 },
        { name: '影枭试探', intro: '它掠过你的头顶，只带走一些自信。', effect: { attrs: { crit: -1, hp: -4 } }, refreshProbability: 20 },
        { name: '碎星微光', intro: '微光黏在指尖，像会呼吸。', effect: { attrs: { luck: 2 } }, refreshProbability: 20 },
        { name: '潮汐踏歌', intro: '踩着潮汐的节拍，步伐更轻。', effect: { attrs: { speed: 2, stamina: 1 } }, refreshProbability: 20 },
        { name: '野地午睡', intro: '太香的草地让人睡过了点。', effect: { actionPointsDelta: -1 }, refreshProbability: 20 },
        { name: '回廊回响', intro: '新的回响教你更会倾听。', effect: { attrs: { wisdom: 2 } }, refreshProbability: 20 },
        { name: '箭羽梳理', intro: '给箭羽梳理，手更稳了。', effect: { attrs: { crit: 1, attack: 1 } }, refreshProbability: 20 },
        { name: '火与溪实验', intro: '火与溪也会听少年的话。', effect: { attrs: { attack: 2, wisdom: 1 } }, refreshProbability: 20 },
    ];
    // 8.2 商店（8）
    const shopDefs = [
        { name: '月港摊位', intro: '最初的摊位，总是公道。', items: [
                { id: 'moon-item-potion-1', chance: 1, min: 1, max: 2, sellPrice: 3 },
                { id: 'moon-item-weapon-1', chance: 0.8, min: 1, max: 1, sellPrice: 12 },
                { id: 'moon-item-armor-1', chance: 0.8, min: 1, max: 1, sellPrice: 12 },
                { id: 'moon-item-other-1', chance: 0.6, min: 1, max: 1, sellPrice: 8 },
            ] },
        { name: '林道货郎', intro: '草药与粗布包着的小东西。', items: [
                { id: 'moon-item-potion-3', chance: 1, min: 1, max: 2, sellPrice: 6 },
                { id: 'moon-item-weapon-2', chance: 0.7, min: 1, max: 1, sellPrice: 14 },
                { id: 'moon-item-other-2', chance: 0.6, min: 1, max: 1, sellPrice: 10 },
            ] },
        { name: '渡溪舟匠', intro: '舟匠也卖护片。', items: [
                { id: 'moon-item-armor-2', chance: 0.9, min: 1, max: 1, sellPrice: 16 },
                { id: 'moon-item-potion-5', chance: 1, min: 1, max: 2, sellPrice: 8 },
            ] },
        { name: '望台补给', intro: '风很大，价格也更高。', items: [
                { id: 'moon-item-potion-8', chance: 1, min: 1, max: 2, sellPrice: 10 },
                { id: 'moon-item-weapon-4', chance: 0.6, min: 1, max: 1, sellPrice: 18 },
                { id: 'moon-item-armor-3', chance: 0.7, min: 1, max: 1, sellPrice: 18 },
            ] },
        { name: '回廊行商', intro: '货是好货，嘴更甜。', items: [
                { id: 'moon-item-other-3', chance: 0.7, min: 1, max: 1, sellPrice: 14 },
                { id: 'moon-item-potion-10', chance: 1, min: 1, max: 2, sellPrice: 12 },
                { id: 'moon-item-weapon-6', chance: 0.5, min: 1, max: 1, sellPrice: 22 },
            ] },
        { name: '月牙关外', intro: '行脚商人的临时摊位。', items: [
                { id: 'moon-item-potion-12', chance: 1, min: 1, max: 2, sellPrice: 14 },
                { id: 'moon-item-armor-4', chance: 0.7, min: 1, max: 1, sellPrice: 22 },
                { id: 'moon-item-weapon-7', chance: 0.6, min: 1, max: 1, sellPrice: 24 },
            ] },
        { name: '彗影广场商队', intro: '广场上的车驼连成线。', items: [
                { id: 'moon-item-weapon-9', chance: 0.6, min: 1, max: 1, sellPrice: 30 },
                { id: 'moon-item-armor-6', chance: 0.7, min: 1, max: 1, sellPrice: 26 },
                { id: 'moon-item-potion-14', chance: 1, min: 1, max: 2, sellPrice: 15 },
            ] },
        { name: '塔前集市', intro: '离终点最近的讨价还价。', items: [
                { id: 'moon-item-weapon-12', chance: 0.5, min: 1, max: 1, sellPrice: 34 },
                { id: 'moon-item-armor-8', chance: 0.6, min: 1, max: 1, sellPrice: 30 },
                { id: 'moon-item-potion-16', chance: 1, min: 1, max: 2, sellPrice: 18 },
                { id: 'moon-item-other-4', chance: 0.6, min: 1, max: 1, sellPrice: 18 },
            ] },
    ];
    // 8.3 战斗（8）
    const combatDefs = [
        { name: '林道伏兵', intro: '树影下有人影。', enemies: [{ monsterId: 'moon-mon-1', count: 2 }], refreshProbability: 25 },
        { name: '月辉狼群', intro: '狼嚎接续。', enemies: [{ monsterId: 'moon-mon-5', count: 2 }], refreshProbability: 25 },
        { name: '银甲虻蜂拥', intro: '嗡鸣令人烦躁。', enemies: [{ monsterId: 'moon-mon-7', count: 3 }], refreshProbability: 25 },
        { name: '暗苔堵路', intro: '苔会动。', enemies: [{ monsterId: 'moon-mon-8', count: 2 }], refreshProbability: 25 },
        { name: '影枭俯冲', intro: '它从高空切来。', enemies: [{ monsterId: 'moon-mon-12', count: 1 }], refreshProbability: 20 },
        { name: '碎月使徒', intro: '他们在低声祷告。', enemies: [{ monsterId: 'moon-mon-13', count: 2 }], refreshProbability: 20 },
        { name: '月牙骑士的试问', intro: '旧誓仍在。', enemies: [{ monsterId: 'moon-mon-14', count: 1 }], refreshProbability: 15 },
        { name: '玄殁的爪牙', intro: '通向终章的一战。', enemies: [{ monsterId: 'moon-mon-15', count: 1 }], refreshProbability: 10 },
    ];
    // 8.4 起点/终点（各 1）
    const startEv = { name: '出发的誓言', intro: '小队在月色下立下约定', effect: { attrs: { luck: 2 } }, refreshProbability: 0 };
    const endEv = { name: '终点之门', intro: '推门前是最后的静默', effect: { attrs: { wisdom: 2 } }, refreshProbability: 0 };
    // 写入 ActionEvent（脚本专属）
    // 奇遇
    for (const e of eventDefs) {
        await prisma.actionEvent.create({ data: { categoryId: catEvent.id, name: e.name, intro: e.intro ?? null, imageUrl: null, effect: JSON.stringify(e.effect || {}), conditions: e.conditions ? JSON.stringify(e.conditions) : null, refreshProbability: e.refreshProbability ?? 0, enabled: true, scriptId } });
    }
    // 商店
    // 工具：将物品库类型映射为编辑器所需的可读类型
    const toItemType = (raw) => (raw === 'consumable' ? 'Potion' : raw === 'weapon' ? 'Weapon' : 'Armor');
    for (const s of shopDefs) {
        const enriched = s.items.map(x => {
            const meta = createdItems.find(m => m.id === x.id);
            const price = Math.max(0, Number(meta?.basePrice ?? 0));
            let effObj = {};
            try {
                effObj = meta ? JSON.parse(meta.effect || '{}') : {};
            }
            catch {
                effObj = {};
            }
            return {
                id: x.id,
                type: toItemType(meta?.type),
                name: meta?.name ?? x.id,
                price,
                sellPrice: x.sellPrice ?? Math.floor(price * 0.8),
                imageUrl: meta?.imageUrl ?? undefined,
                effect: effObj,
                chance: x.chance ?? 1,
                min: x.min ?? 1,
                max: x.max ?? Math.max(1, x.min ?? 1),
            };
        });
        const eff = { shop: { items: enriched } };
        await prisma.actionEvent.create({ data: { categoryId: catShop.id, name: s.name, intro: s.intro ?? null, imageUrl: null, effect: JSON.stringify(eff), refreshProbability: 15, enabled: true, scriptId } });
    }
    // 战斗
    for (const c of combatDefs) {
        const eff = { combat: { enemies: c.enemies } };
        await prisma.actionEvent.create({ data: { categoryId: catCombat.id, name: c.name, intro: c.intro ?? null, imageUrl: null, effect: JSON.stringify(eff), refreshProbability: c.refreshProbability ?? 15, enabled: true, scriptId } });
    }
    // 起点/终点
    await prisma.actionEvent.create({ data: { categoryId: catStart.id, name: startEv.name, intro: startEv.intro, imageUrl: null, effect: JSON.stringify(startEv.effect), refreshProbability: startEv.refreshProbability, enabled: true, scriptId } });
    await prisma.actionEvent.create({ data: { categoryId: catEnd.id, name: endEv.name, intro: endEv.intro, imageUrl: null, effect: JSON.stringify(endEv.effect), refreshProbability: endEv.refreshProbability, enabled: true, scriptId } });
    // 9) 任务：30 主线 + 10 支线（逐条手写）
    // 增加覆盖：coins/items/kills/reachNodes/requireNode/ALL_AT_END/acceptAtNodes/acceptAtType
    const mainQuests = [
        // 加入 acceptAtType: 只能在起点领取
        { name: '主线 01：月港出发', intro: '在月港补给并整装，彼此立下不退的约定。', conditions: { requireCoins: 10, acceptAtType: 'start' } },
        { name: '主线 02：初光试炼', intro: '月刃少年拔刀试锋，于微光中确认手感。', conditions: { requireItems: [{ itemId: 'moon-item-potion-1', count: 1 }] } },
        // 覆盖 requireReachNodes（任意一个）
        { name: '主线 03：林道迷雾', intro: '穿行湿冷的林道，寻找离雾边最近的一束月光。', conditions: { requireReachNodes: reachIds.map(id => ({ nodeId: id })) } },
        { name: '主线 04：渡溪之歌', intro: '星玥在浅溪边试弓，水面给出清脆的回响。', conditions: { requireItems: [{ itemId: 'moon-item-weapon-1', count: 1 }] } },
        // coins + acceptAtNodes（例如必须在第一个商店领取）
        { name: '主线 05：古井问路', intro: '言时低语古井，黑暗里回声替他们指了方向。', conditions: { requireCoins: 15, acceptAtNodes: [{ nodeId: firstShopId }] } },
        { name: '主线 06：风蚀的碑', intro: '碑文磨灭，只剩“勿忘”二字，久青默默记下。', conditions: { requireItems: [{ itemId: 'moon-item-armor-1', count: 1 }] } },
        { name: '主线 07：夜鸮之眼', intro: '夜鸮盘旋，提醒他们前方有伏兵。', conditions: { requireItems: [{ itemId: 'moon-item-potion-3', count: 1 }] } },
        // 覆盖 requireKills（累计任意击杀）
        { name: '主线 08：狼影试锋', intro: '月辉狼的嚎叫回荡山谷，这是第一场真正的战斗。', conditions: { requireKills: 3 } },
        { name: '主线 09：风裂栈桥', intro: '破损的栈桥在风里颤抖，队伍轮流通过。', conditions: { requireCoins: 12 } },
        { name: '主线 10：碎星遗迹', intro: '拾起一片碎星，像某种失落的铭记。', conditions: { requireItems: [{ itemId: 'moon-item-other-1', count: 1 }] } },
        { name: '主线 11：苔痕灯语', intro: '暗苔闪烁，它们似乎会“说话”。', conditions: { requireItems: [{ itemId: 'moon-item-potion-4', count: 1 }] } },
        { name: '主线 12：银甲之路', intro: '银甲虻成群而来，唯有掩护突进。', conditions: { requireItems: [{ itemId: 'moon-item-armor-2', count: 1 }] } },
        { name: '主线 13：澄海望台', intro: '在望台上看见远处的月塔与更远的城。', conditions: { requireCoins: 18 } },
        { name: '主线 14：影枭涧底', intro: '影枭俯冲，久青顶盾，队形滴水不漏。', conditions: { requireItems: [{ itemId: 'moon-item-weapon-3', count: 1 }] } },
        // 覆盖 acceptAtType：只能在战斗节点上领取（比如临阵受命）
        { name: '主线 15：碎月之匙', intro: '集齐碎月，钥匙在月光里拼出形状。', conditions: { requireItems: [{ itemId: 'moon-item-other-2', count: 1 }], acceptAtType: 'combat' } },
        { name: '主线 16：星砂回廊', intro: '回廊地面如砂，脚印被迅速抹平。', conditions: { requireItems: [{ itemId: 'moon-item-potion-5', count: 1 }] } },
        { name: '主线 17：苇岸密谈', intro: '在苇岸与守夜人换来一段情报。', conditions: { requireCoins: 20 } },
        { name: '主线 18：月潮之门', intro: '潮起潮落间，门只在三息内开启。', conditions: { requireItems: [{ itemId: 'moon-item-armor-3', count: 1 }] } },
        { name: '主线 19：空庭试弓', intro: '星玥的箭掠过空庭，风声给出正确的弧线。', conditions: { requireItems: [{ itemId: 'moon-item-weapon-4', count: 1 }] } },
        { name: '主线 20：留声石', intro: '石中藏着某位少年的留言，和我们一样大。', conditions: { requireItems: [{ itemId: 'moon-item-other-3', count: 1 }] } },
        { name: '主线 21：月蚀之前', intro: '黑影提前扩散，必须更快赶路。', conditions: { requireItems: [{ itemId: 'moon-item-potion-6', count: 1 }] } },
        { name: '主线 22：弓弦与盾面', intro: '弓弦与盾面之声敲定队伍的节拍。', conditions: { requireItems: [{ itemId: 'moon-item-armor-4', count: 1 }] } },
        { name: '主线 23：火与溪', intro: '言时用火与溪改写地形，开出一条新路。', conditions: { requireItems: [{ itemId: 'moon-item-weapon-5', count: 1 }] } },
        // 覆盖 requireNode：到达任一商店节点即可（类型匹配）
        { name: '主线 24：月牙关', intro: '关门如牙，只有携“碎月之匙”方能安然过关。', conditions: { requireNode: { type: 'shop' } } },
        { name: '主线 25：彗影广场', intro: '广场中央的彗影像一只巨大的箭头。', conditions: { requireCoins: 25 } },
        // 覆盖 acceptAtNodes：只能在一个特定事件节点上领取
        { name: '主线 26：骑士旧誓', intro: '月牙骑士残留的誓词，提醒我们为何出发。', conditions: { requireItems: [{ itemId: 'moon-item-armor-5', count: 1 }], acceptAtNodes: [{ nodeId: firstEventId }] } },
        { name: '主线 27：塔前合练', intro: '四人默契到只剩呼吸，像一支乐队。', conditions: { requireItems: [{ itemId: 'moon-item-weapon-6', count: 1 }] } },
        // 再次覆盖 requireKills，拉高阈值
        { name: '主线 28：玄殁之影', intro: '魔王的影子第一次在地上拉得那样长。', conditions: { requireKills: 8 } },
        // 覆盖 requireNode：到达终点（节点ID 或 类型均可，这里用节点ID 精确指向）
        { name: '主线 29：月塔登攀', intro: '带着“勿忘”的碑拓，迈上最后的台阶。', conditions: { requireNode: { nodeId: endNodeId } } },
        // 终章：ALL_AT_END 用于通关
        { name: '主线 30：终章·玄殁陨落', intro: '同心抵达终点，迎战魔王。', conditions: { kind: 'ALL_AT_END' } },
    ];
    const sideQuests = [
        { name: '支线 01：采一把月苔', intro: '苔会发光，但只有唱歌时。', conditions: { requireItems: [{ itemId: 'moon-item-potion-4', count: 1 }], acceptAtNodes: [{ nodeId: firstEventId }] } },
        { name: '支线 02：修理弓弦', intro: '老弓匠说，弓要听你的呼吸。', conditions: { requireCoins: 12 } },
        // 覆盖 kills（支线版本，较低需求）
        { name: '支线 03：喂养月兔', intro: '月兔喜欢静静地靠着你晒背。', conditions: { requireKills: 2 } },
        { name: '支线 04：护送渔灯', intro: '渔灯要过风口，我们替它挡一阵风。', conditions: { requireCoins: 10 } },
        // 覆盖 requireNode（类型匹配：战斗）
        { name: '支线 05：留影在碑', intro: '把我们的名字留在“勿忘”旁边。', conditions: { requireNode: { type: 'combat' } } },
        { name: '支线 06：苇岸的信', intro: '守夜人的信要送到澄海望台。', conditions: { requireCoins: 14 } },
        { name: '支线 07：棋局未完', intro: '老人想找人陪他下完一局月棋。', conditions: { requireItems: [{ itemId: 'moon-item-other-2', count: 1 }] } },
        { name: '支线 08：替换护片', intro: '久青的护片需要一块更轻的皮。', conditions: { requireItems: [{ itemId: 'moon-item-armor-2', count: 1 }], acceptAtType: 'shop' } },
        // 覆盖 requireReachNodes（再覆盖一次）
        { name: '支线 09：给夜鸮写信', intro: '它不会回信，但一定会再来。', conditions: { requireReachNodes: reachIds.map(id => ({ nodeId: id })) } },
        { name: '支线 10：为栈桥募修', intro: '每一枚钉子都能让后来者走得更稳。', conditions: { requireCoins: 16 } },
    ];
    let order = 1;
    // 将 requireItems 补全 name 字段，统一 itemId 形态
    const itemNameById = new Map(createdItems.map(i => [i.id, i.name]));
    function normalizeCond(cond) {
        const c = cond || {};
        if (Array.isArray(c.requireItems)) {
            c.requireItems = c.requireItems.map((r) => {
                const itemId = String(r.itemId || r.id || '');
                const count = Math.max(1, Number(r.count || 1));
                const name = itemNameById.get(itemId) || r.name || undefined;
                return { itemId, count, name };
            });
        }
        return c;
    }
    for (const q of mainQuests) {
        await prisma.quest.create({ data: { scriptId, type: 'MAIN', name: q.name, intro: q.intro, conditions: JSON.stringify(normalizeCond(q.conditions)), rewards: null, order: order++ } });
    }
    for (const q of sideQuests) {
        await prisma.quest.create({ data: { scriptId, type: 'SIDE', name: q.name, intro: q.intro, conditions: JSON.stringify(normalizeCond(q.conditions)), rewards: null, order: order++ } });
    }
    console.log('月之旅 剧本已重建：');
    console.log(`- 地图节点：${map.nodes.length}`);
    console.log('- 职业：4');
    console.log('- 角色：4');
    console.log('- 物品：50');
    console.log('- 怪物：15');
    console.log('- 行动事件：', 12 + 8 + 8 + 2);
    console.log('- 任务：主线30，支线10');
}
main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
