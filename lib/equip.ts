// 装备槽与防具子类工具
export type ArmorSubKey = 'head' | 'body' | 'legs' | 'boots' | 'gloves' | 'belt' | 'cloak' | 'amulet' | 'ring';

export const ARMOR_SUBS: Array<{ key: ArmorSubKey; label: string }> = [
	{ key: 'head', label: '头盔' },
	{ key: 'body', label: '胸甲' },
	{ key: 'legs', label: '护腿' },
	{ key: 'boots', label: '战靴' },
	{ key: 'gloves', label: '手套' },
	{ key: 'belt', label: '腰带' },
	{ key: 'cloak', label: '披风' },
	{ key: 'amulet', label: '项链' },
	{ key: 'ring', label: '戒指' },
];

export function slotLabel(slot?: string | null): string {
	if (!slot) return '无';
	if (slot === 'weapon') return '武器';
	if (slot.startsWith('armor:')) {
		const sub = slot.split(':')[1] as ArmorSubKey | undefined;
		const found = ARMOR_SUBS.find(s => s.key === sub);
		return found?.label || '防具';
	}
	return slot;
}

export function armorTypeToSlot(typeLike?: string | null): string | undefined {
	if (!typeLike) return undefined;
	const t = String(typeLike).toLowerCase();
	if (t === 'weapon') return 'weapon';
	if (t === 'armor') return 'armor:body';
	if (t.startsWith('armor:')) return t; // already fully qualified
	return undefined;
}

// 用于前端界面展示顺序（左 -> 右 / 上 -> 下）
export const EQUIP_SLOT_ORDER: string[] = [
	'weapon',
	'armor:head',
	'armor:body',
	'armor:legs',
	'armor:boots',
	'armor:gloves',
	'armor:belt',
	'armor:cloak',
	'armor:amulet',
	'armor:ring',
];

