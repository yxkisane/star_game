"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { GraphQLClient, gql } from 'graphql-request';
import { getGraphqlUrl } from '@/lib/env';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription, DialogClose } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import type { MapData, MapNode } from '@/lib/types';
import Image from 'next/image';
import { ImageCropper } from '@/components/ui/image-cropper';
import { uploadBase64 } from '@/lib/upload';
import { normalizeImageUrl } from '@/lib/env';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const client = new GraphQLClient(getGraphqlUrl());

// 固定的行动大类（仅用于选择/筛选，不在剧本页管理）
const FIXED_CATS: Array<{ key: 'start'|'end'|'shop'|'event'|'combat'; name: string }> = [
  { key: 'start', name: '起点' },
  { key: 'end', name: '终点' },
  { key: 'shop', name: '商店' },
  { key: 'event', name: '奇遇' },
  { key: 'combat', name: '战斗' },
];

type Script = { id: string; key: string; name: string; map: string };
type Quest = { id: string; scriptId: string; type: string; name: string; intro?: string | null; conditions: string; rewards?: string | null; order: number };
type Item = { id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number };
type Monster = { id: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; category: string; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number };
type ClassRow = { key: string; name: string; desc?: string | null };
type CharacterRow = { id: string; classKey: string; name: string; intro?: string | null; avatarUrl?: string | null; cardUrl?: string | null; hp: number; attack: number; defense: number; speed: number; crit: number; critDamage: number; luck: number; wisdom: number; stamina: number };
type ActionCategory = { id: string; key: string; name: string; color?: string | null; intro?: string | null; imageUrl?: string | null };
type ActionEvent = { id: string; categoryId: string; name: string; intro?: string | null; imageUrl?: string | null; effect: string; conditions?: string | null; refreshProbability: number; enabled: boolean };
type ActionBrief = { id: string; name: string; intro?: string | null; imageUrl?: string | null };

// Item 简要类型（条件/奖励编辑器使用）
type ItemBrief = { id: string; name: string };

// 奖励编辑器（coins 与 items）
function RewardsEditor({ value, onChange, items }:{ value?: string | null; onChange: (json: string)=>void; items: ItemBrief[] }){
  type Reward = { coins?: number; items?: Array<{ itemId?: string; id?: string; name?: string; count?: number }> };
  function parse(): Reward {
    try { const o = JSON.parse(String(value||'{}')); return (o && typeof o==='object') ? o as Reward : {}; } catch { return {}; }
  }
  const obj = parse();
  const coins = Math.max(0, Math.floor(Number(obj.coins || 0)));
  const lst = Array.isArray(obj.items) ? obj.items.map(r=>({ itemId: r.itemId||r.id||'', name: r.name, count: Math.max(1, Math.floor(Number(r.count||1))) })) : [];
  function update(next: Reward){ onChange(JSON.stringify(next)); }
  function setCoins(v:number){ update({ ...obj, coins: Math.max(0, Math.floor(v)) }); }
  function setItem(idx:number, patch: Partial<{ itemId:string; name?: string; count:number }>) {
    const list = [...lst];
    const cur = list[idx] || { itemId:'', count:1 };
    list[idx] = { ...cur, ...patch };
    update({ ...obj, items: list });
  }
  function addItem(){ update({ ...obj, items: [...lst, { itemId: items[0]?.id || '', count: 1 }] }); }
  function delItem(idx:number){ const list = lst.filter((_,i)=>i!==idx); update({ ...obj, items: list }); }
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label>星币奖励</Label>
        <Input type="number" min={0} value={coins}
          onChange={(e)=> setCoins(Math.max(0, Math.floor(Number(e.target.value)||0)))} />
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label>物品奖励</Label>
          <Button type="button" variant="secondary" onClick={addItem}>添加一条</Button>
        </div>
        <div className="space-y-2">
          {lst.length === 0 && (<div className="text-xs text-muted-foreground">无（可选）。</div>)}
          {lst.map((row,idx)=> (
            <div key={idx} className="grid grid-cols-1 sm:grid-cols-8 gap-2 items-center">
              <div className="sm:col-span-5">
                <Select value={row.itemId || ''} onValueChange={(v)=> setItem(idx, { itemId: v })}>
                  <SelectTrigger><SelectValue placeholder="选择物品" /></SelectTrigger>
                  <SelectContent>
                    {items.map(it=> (<SelectItem key={it.id} value={it.id}>{it.name}</SelectItem>))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Input type="number" min={1} value={Math.max(1, Math.floor(Number(row.count||1)))} onChange={(e)=> setItem(idx, { count: Math.max(1, Math.floor(Number(e.target.value)||1)) })} />
              </div>
              <div className="sm:col-span-1">
                <Button type="button" variant="outline" onClick={()=> delItem(idx)}>删除</Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// 奖励物品编辑器（用于奇遇事件：写入 effect.items）
function RewardItemsEditor({ json, onChange, libItems }:{ json: string; onChange: (next: string)=>void; libItems: Array<{ id: string; name: string; imageUrl?: string | null }> }){
  type RewardRow = { itemId: string; name?: string; imageUrl?: string; chance?: number; min?: number; max?: number };
  function parse(): { items: RewardRow[] } { try { const o = JSON.parse(json||'{}'); const arr = Array.isArray(o.items)? o.items : []; return { items: arr }; } catch { return { items: [] }; } }
  const state = parse();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  function save(next: RewardRow[]) {
    try { const base = JSON.parse(json||'{}'); onChange(JSON.stringify({ ...base, items: next })); } catch { onChange(JSON.stringify({ items: next })); }
  }
  const items = state.items || [];
  return (
    <div className="space-y-3">
      <Dialog open={open} onOpenChange={setOpen}>
        <div className="flex gap-2">
          <DialogTrigger asChild>
            <Button type="button" variant="secondary" onClick={()=> setOpen(true)}>从物品库选择…</Button>
          </DialogTrigger>
          <Input className="w-64" placeholder="搜索已选…" value={q} onChange={(e)=> setQ(e.target.value)} />
        </div>
        <DialogContent className="max-w-[900px]">
          <DialogHeader><DialogTitle>选择奖励物品</DialogTitle></DialogHeader>
          <div className="border rounded divide-y max-h-[420px] overflow-auto">
            {libItems.filter(it=>{ const s=q.trim().toLowerCase(); if(!s) return true; return it.name.toLowerCase().includes(s); }).map(it => (
              <div key={it.id} className="p-2 flex items-center gap-3">
                <div className="w-10 h-10 rounded bg-slate-200" />
                <div className="flex-1"><div className="font-medium">{it.name}</div></div>
                <Button size="sm" onClick={()=>{ const next=[...items, { itemId: it.id, name: it.name, imageUrl: it.imageUrl || undefined, chance: 1, min: 1, max: 1 }]; save(next); }}>加入</Button>
              </div>
            ))}
            {libItems.length===0 && (<div className="p-4 text-sm text-muted-foreground">暂无物品</div>)}
          </div>
        </DialogContent>
      </Dialog>
      <div className="rounded border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead>名称</TableHead>
              <TableHead className="w-28">概率</TableHead>
              <TableHead className="w-24">最少</TableHead>
              <TableHead className="w-24">最多</TableHead>
              <TableHead className="text-right w-24">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.filter(r=>{ const s=q.trim().toLowerCase(); if(!s) return true; return (r.name||'').toLowerCase().includes(s); }).map((row, idx) => (
              <TableRow key={`${row.itemId}-${idx}`}>
                <TableCell>
                  <div className="max-w-[240px] truncate" title={row.name||row.itemId}>{row.name || row.itemId}</div>
                </TableCell>
                <TableCell>
                  <Input type="number" min={0} max={1} step="0.01" value={row.chance ?? 1} onChange={(e)=>{ const v=[...items]; v[idx] = { ...v[idx], chance: Math.max(0, Math.min(1, Number(e.target.value||0))) }; save(v); }} className="w-24" />
                </TableCell>
                <TableCell>
                  <Input type="number" min={1} value={row.min ?? 1} onChange={(e)=>{ const v=[...items]; const n=Math.max(1, Math.floor(Number(e.target.value||1))); v[idx] = { ...v[idx], min: n, max: Math.max(n, Number(v[idx].max||n)) }; save(v); }} className="w-20" />
                </TableCell>
                <TableCell>
                  <Input type="number" min={row.min ?? 1} value={row.max ?? row.min ?? 1} onChange={(e)=>{ const v=[...items]; const n=Math.max(v[idx].min||1, Math.floor(Number(e.target.value||1))); v[idx] = { ...v[idx], max: n }; save(v); }} className="w-20" />
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={()=> save(items.filter((_,i)=> i!==idx))}>删除</Button>
                </TableCell>
              </TableRow>
            ))}
            {items.length===0 && (
              <TableRow><TableCell className="p-4 text-sm text-muted-foreground" colSpan={5}>暂无奖励，点击“从物品库选择…”添加</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

// 商店编辑器（剧本作用域：从本剧本物品库选择）
function ShopEditor({ value, onChange, libItems }:{ value: string; onChange: (json: string)=>void; libItems: Array<{ id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number }> }){
  type Item = { id: string; type: 'Potion'|'Weapon'|'Armor'; name: string; price: number; sellPrice?: number; imageUrl?: string; effect?: unknown; chance?: number; min?: number; max?: number };
  type Shop = { shop: { items: Item[] } };
  const cfg = (()=>{ try{ return JSON.parse(value||'{}') as Shop; } catch { return { shop: { items: [] } }; }})();
  const items = cfg.shop?.items || [];
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const toItemType = (raw: string): Item['type'] => (raw==='consumable'?'Potion': raw==='weapon'?'Weapon':'Armor');
  const clampInt = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => Math.max(min, Math.min(max, Math.floor(Number(v) || 0)));
  const clamp01 = (v: unknown) => Math.max(0, Math.min(1, Number(v) || 0));
  function save(nextItems: Item[]){ onChange(JSON.stringify({ shop: { items: nextItems } })); }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">商店配置</div>
        <div className="flex gap-2">
          <Input className="w-56" placeholder="搜索已选商品…" value={q} onChange={(e)=> setQ(e.target.value)} />
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button type="button" variant="secondary" onClick={()=> setOpen(true)}>从物品库选择…</Button></DialogTrigger>
            <DialogContent className="max-w-[900px]">
              <DialogHeader><DialogTitle>选择物品加入商店</DialogTitle></DialogHeader>
              <div className="space-y-2">
                <Input placeholder="搜索物品库…" className="w-64" value={q} onChange={(e)=> setQ(e.target.value)} />
                <div className="border rounded divide-y max-h-[420px] overflow-auto">
                  {libItems.filter(it=>{ const s=q.trim().toLowerCase(); if(!s) return true; return it.name.toLowerCase().includes(s)||it.type.toLowerCase().includes(s); }).map(it => (
                    <div key={it.id} className="p-2 flex items-center gap-3">
                      <div className="w-10 h-10 rounded bg-slate-200" />
                      <div className="flex-1">
                        <div className="font-medium">{it.name} <span className="text-xs text-muted-foreground">[{it.type}]</span></div>
                        <div className="text-xs text-muted-foreground">基础价：{Math.max(0, Number(it.basePrice||0))} 星币</div>
                      </div>
                      <Button size="sm" onClick={()=>{ try{ const eff = JSON.parse(it.effect||'{}'); const added: Item = { id: it.id, type: toItemType(it.type), name: it.name, price: Math.max(0, Number(it.basePrice||0)), sellPrice: 0, imageUrl: it.imageUrl||undefined, effect: eff, chance: 1, min: 1, max: 1 }; const next: Item[] = [...items, added]; save(next); } catch{} }}>加入</Button>
                    </div>
                  ))}
                  {libItems.length===0 && (<div className="p-4 text-sm text-muted-foreground">暂无物品</div>)}
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      <div className="rounded border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead>名称</TableHead>
              <TableHead className="w-24">类型</TableHead>
              <TableHead className="w-32">回收价</TableHead>
              <TableHead className="w-28">出现概率</TableHead>
              <TableHead className="w-24">最少</TableHead>
              <TableHead className="w-24">最多</TableHead>
              <TableHead className="text-right w-24">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.filter(it=>{ const s=q.trim().toLowerCase(); if(!s) return true; return it.name.toLowerCase().includes(s); }).map((it, idx) => (
              <TableRow key={`${it.id}-${idx}`}>
                <TableCell><div className="max-w-[240px] truncate" title={it.name}>{it.name}</div></TableCell>
                <TableCell><div className="text-xs text-muted-foreground">{it.type}</div></TableCell>
                <TableCell>
                  <Input type="number" value={it.sellPrice ?? 0} onChange={(e)=>{ const ni=[...items]; const v = clampInt(e.target.value, 0); ni[idx] = { ...ni[idx], sellPrice: v }; save(ni); }} className="w-24" />
                </TableCell>
                <TableCell>
                  <Input type="number" step="0.01" min={0} max={1} value={it.chance ?? 1} onChange={(e)=>{ const ni=[...items]; ni[idx] = { ...ni[idx], chance: clamp01(e.target.value) }; save(ni); }} className="w-24" />
                </TableCell>
                <TableCell>
                  <Input type="number" min={1} value={it.min ?? 1} onChange={(e)=>{ const ni=[...items]; const n = clampInt(e.target.value, 1); const cur=ni[idx]; ni[idx] = { ...cur, min: n, max: Math.max(n, cur.max ?? n) }; save(ni); }} className="w-20" />
                </TableCell>
                <TableCell>
                  <Input type="number" min={it.min ?? 1} value={it.max ?? (it.min ?? 1)} onChange={(e)=>{ const ni=[...items]; const cur=ni[idx]; const n = clampInt(e.target.value, cur.min ?? 1); ni[idx] = { ...cur, max: n }; save(ni); }} className="w-20" />
                </TableCell>
                <TableCell className="text-right"><Button variant="outline" size="sm" onClick={()=> save(items.filter((_,i)=> i!==idx))}>删除</Button></TableCell>
              </TableRow>
            ))}
            {items.length===0 && (
              <TableRow><TableCell className="p-4 text-sm text-muted-foreground" colSpan={7}>暂无商品，点击右上角“从物品库选择…”添加</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

// 战斗编辑器（剧本作用域）
function CombatEditor({ value, onChange, monsters }:{ value: string; onChange: (json: string)=>void; monsters: Array<{ id: string; name: string }> }){
  type Enemy = { monsterId: string; count: number };
  type Combat = { combat: { enemies: Enemy[]; rewardCoinsMin?: number; rewardCoinsMax?: number } };
  const cfg = (()=>{ try{ return JSON.parse(value||'{}') as Combat; } catch { return { combat: { enemies: [], rewardCoinsMin: 0, rewardCoinsMax: 0 } }; } })();
  const enemies = cfg.combat?.enemies || [];
  function save(nextEnemies: Enemy[], reward?: { min?: number; max?: number }){
    onChange(JSON.stringify({ combat: { enemies: nextEnemies, rewardCoinsMin: reward?.min ?? cfg.combat?.rewardCoinsMin ?? 0, rewardCoinsMax: reward?.max ?? cfg.combat?.rewardCoinsMax ?? 0 } }));
  }
  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">遭遇战配置</div>
      {enemies.map((e, idx) => (
        <div key={idx} className="grid gap-3 sm:grid-cols-3 items-end">
          <div className="space-y-1">
            <Label>敌人</Label>
            <Select value={e.monsterId} onValueChange={(v)=>{ const ne=[...enemies]; ne[idx] = { ...ne[idx], monsterId: v }; save(ne); }}>
              <SelectTrigger><SelectValue placeholder="选择怪物" /></SelectTrigger>
              <SelectContent>
                {monsters.map((m)=> <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>数量</Label>
            <Input type="number" min={1} value={e.count} onChange={(ev)=>{ const ne=[...enemies]; ne[idx] = { ...ne[idx], count: Math.max(1, Number(ev.target.value||1)) }; save(ne); }} />
          </div>
          <div className="flex justify-end">
            <Button variant="outline" onClick={()=>{ const ne = enemies.filter((_,i)=>i!==idx); save(ne); }}>删除</Button>
          </div>
        </div>
      ))}
      <Button onClick={()=>{ const ne=[...enemies, { monsterId: (monsters[0]?.id)||'', count: 1 }]; save(ne); }}>添加敌人</Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>星币掉落（最小）</Label>
          <Input type="number" min={0} value={cfg.combat?.rewardCoinsMin ?? 0} onChange={(e)=>{ const v=Math.max(0,Math.floor(Number(e.target.value||0))); save(enemies, { min: v, max: Math.max(v, Number(cfg.combat?.rewardCoinsMax||0)) }); }} />
        </div>
        <div className="space-y-1">
          <Label>星币掉落（最大）</Label>
          <Input type="number" min={cfg.combat?.rewardCoinsMin ?? 0} value={cfg.combat?.rewardCoinsMax ?? 0} onChange={(e)=>{ const v=Math.max(cfg.combat?.rewardCoinsMin||0,Math.floor(Number(e.target.value||0))); save(enemies, { max: v }); }} />
        </div>
      </div>
    </div>
  );
}

// 任务条件编辑器：将每个条件拆成独立弹窗（需求星币、需求物品、需求杀怪、需求到达节点）
function QuestConditionEditor({ value, onChange, items, monsters, map }:{ value?: string | null; onChange: (json: string)=>void; items: Array<{ id: string; name: string }>; monsters: Array<{ id: string; name: string }>; map: MapData }){
  type Cond = {
    requireCoins?: number;
    requireItems?: Array<{ itemId: string; count: number; name?: string }>;
    requireKill?: Array<{ monsterId: string; count: number; name?: string }>;
    requireReachNodes?: Array<{ nodeId: string }>;
    // 新增：接取地点限制
    acceptAtNodes?: Array<{ nodeId: string }>;
    acceptAtType?: string;
    acceptAt?: { nodeId?: string; type?: string } | string;
  };
  function parse(): Cond {
    try { const o = JSON.parse(String(value||'{}')); if (o && typeof o==='object') return o as Cond; } catch {}
    return {};
  }
  const obj = parse();
  const coins = Math.max(0, Math.floor(Number(obj.requireCoins || 0)));
  const reqItems = Array.isArray(obj.requireItems) ? obj.requireItems.map((r: { itemId?: string; count?: number; name?: string })=>({ itemId: String(r.itemId||''), count: Math.max(1, Math.floor(Number(r.count||1))), name: r.name })) : [];
  const reqKill = Array.isArray(obj.requireKill) ? obj.requireKill.map((r: { monsterId?: string; count?: number; name?: string })=>({ monsterId: String(r.monsterId||''), count: Math.max(1, Math.floor(Number(r.count||1))), name: r.name })) : [];
  const reqReach = Array.isArray(obj.requireReachNodes) ? obj.requireReachNodes.map((r: { nodeId?: string })=>({ nodeId: String(r.nodeId||'') })) : [];
  const accNodes = Array.isArray(obj.acceptAtNodes) ? obj.acceptAtNodes.map((r: { nodeId?: string })=>({ nodeId: String(r.nodeId||'') })) : [];
  const accType = (()=>{
    if (typeof obj.acceptAtType === 'string') return obj.acceptAtType;
    const a: unknown = (obj as unknown as { acceptAt?: unknown }).acceptAt;
    if (a && typeof a === 'object' && (a as { type?: unknown }).type && typeof (a as { type?: unknown }).type === 'string') return String((a as { type?: string }).type);
    return '';
  })();
  function save(patch: Partial<Cond>){ const next = { ...obj, ...patch }; onChange(JSON.stringify(next)); }

  const [coinsOpen, setCoinsOpen] = useState(false);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [killsOpen, setKillsOpen] = useState(false);
  const [reachOpen, setReachOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);

  // Node label helper
  function nodeLabel(id: string){ const n = map.nodes.find(x=> x.id===id); if(!n) return id; return `第${n.row}行·列${n.col}（${n.type}）`; }

  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded border p-2 space-y-1">
          <div className="text-xs text-muted-foreground">需求星币</div>
          <div className="text-sm">{coins} 枚</div>
          <Dialog open={coinsOpen} onOpenChange={setCoinsOpen}>
            <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">编辑</Button></DialogTrigger>
            <DialogContent className="max-w-[520px]">
              <DialogHeader><DialogTitle>设置需求星币</DialogTitle></DialogHeader>
              <div className="space-y-1">
                <Label>至少需要星币</Label>
                <Input type="number" min={0} value={coins} onChange={(e)=> save({ requireCoins: Math.max(0, Math.floor(Number(e.target.value||0))) })} />
              </div>
              <div className="flex justify-end"><Button onClick={()=> setCoinsOpen(false)}>完成</Button></div>
            </DialogContent>
          </Dialog>
        </div>
        <div className="rounded border p-2 space-y-1">
          <div className="text-xs text-muted-foreground">需求物品</div>
          <div className="text-sm">{reqItems.length} 条</div>
          <Dialog open={itemsOpen} onOpenChange={setItemsOpen}>
            <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">编辑</Button></DialogTrigger>
            <DialogContent className="max-w-[800px]">
              <DialogHeader><DialogTitle>设置需求物品</DialogTitle></DialogHeader>
              <div className="space-y-2">
                <Button type="button" variant="outline" size="sm" onClick={()=> save({ requireItems: [...reqItems, { itemId: items[0]?.id || '', count: 1 }] })}>添加一条</Button>
                <div className="rounded border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>物品</TableHead><TableHead className="w-32">数量</TableHead><TableHead className="text-right w-24">操作</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {reqItems.map((row, idx)=> (
                        <TableRow key={`${row.itemId}-${idx}`}>
                          <TableCell>
                            <Select value={row.itemId} onValueChange={(v)=>{ const next=[...reqItems]; next[idx] = { ...next[idx], itemId: v }; save({ requireItems: next }); }}>
                              <SelectTrigger><SelectValue placeholder="选择物品" /></SelectTrigger>
                              <SelectContent>
                                {items.map(it=> (<SelectItem key={it.id} value={it.id}>{it.name}</SelectItem>))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Input type="number" min={1} value={row.count} onChange={(e)=>{ const n=Math.max(1, Math.floor(Number(e.target.value||1))); const next=[...reqItems]; next[idx] = { ...next[idx], count: n }; save({ requireItems: next }); }} />
                          </TableCell>
                          <TableCell className="text-right">
                            <Button variant="outline" size="sm" onClick={()=> save({ requireItems: reqItems.filter((_,i)=> i!==idx) })}>删除</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {reqItems.length===0 && (<TableRow><TableCell colSpan={3}><div className="p-3 text-sm text-muted-foreground">暂无需求</div></TableCell></TableRow>)}
                    </TableBody>
                  </Table>
                </div>
              </div>
              <div className="flex justify-end"><Button onClick={()=> setItemsOpen(false)}>完成</Button></div>
            </DialogContent>
          </Dialog>
        </div>
        <div className="rounded border p-2 space-y-1">
          <div className="text-xs text-muted-foreground">需求杀怪</div>
          <div className="text-sm">{reqKill.length} 条</div>
          <Dialog open={killsOpen} onOpenChange={setKillsOpen}>
            <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">编辑</Button></DialogTrigger>
            <DialogContent className="max-w-[800px]">
              <DialogHeader><DialogTitle>设置需求杀怪</DialogTitle></DialogHeader>
              <div className="space-y-2">
                <Button type="button" variant="outline" size="sm" onClick={()=> save({ requireKill: [...reqKill, { monsterId: monsters[0]?.id || '', count: 1 }] })}>添加一条</Button>
                <div className="rounded border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>怪物</TableHead><TableHead className="w-32">数量</TableHead><TableHead className="text-right w-24">操作</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {reqKill.map((row, idx)=> (
                        <TableRow key={`${row.monsterId}-${idx}`}>
                          <TableCell>
                            <Select value={row.monsterId} onValueChange={(v)=>{ const next=[...reqKill]; next[idx] = { ...next[idx], monsterId: v }; save({ requireKill: next }); }}>
                              <SelectTrigger><SelectValue placeholder="选择怪物" /></SelectTrigger>
                              <SelectContent>
                                {monsters.map(m=> (<SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Input type="number" min={1} value={row.count} onChange={(e)=>{ const n=Math.max(1, Math.floor(Number(e.target.value||1))); const next=[...reqKill]; next[idx] = { ...next[idx], count: n }; save({ requireKill: next }); }} />
                          </TableCell>
                          <TableCell className="text-right">
                            <Button variant="outline" size="sm" onClick={()=> save({ requireKill: reqKill.filter((_,i)=> i!==idx) })}>删除</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {reqKill.length===0 && (<TableRow><TableCell colSpan={3}><div className="p-3 text-sm text-muted-foreground">暂无需求</div></TableCell></TableRow>)}
                    </TableBody>
                  </Table>
                </div>
              </div>
              <div className="flex justify-end"><Button onClick={()=> setKillsOpen(false)}>完成</Button></div>
            </DialogContent>
          </Dialog>
        </div>
        <div className="rounded border p-2 space-y-1">
          <div className="text-xs text-muted-foreground">需求到达节点</div>
          <div className="text-sm">{reqReach.length} 条</div>
          <Dialog open={reachOpen} onOpenChange={setReachOpen}>
            <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">编辑</Button></DialogTrigger>
            <DialogContent className="max-w-[800px]">
              <DialogHeader><DialogTitle>设置需求到达节点</DialogTitle></DialogHeader>
              <div className="space-y-2">
                <Button type="button" variant="outline" size="sm" onClick={()=>{ const firstId = map.nodes[0]?.id || ''; save({ requireReachNodes: [...reqReach, { nodeId: firstId }] }); }}>添加一条</Button>
                <div className="rounded border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>节点</TableHead><TableHead className="text-right w-24">操作</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {reqReach.map((row, idx)=> (
                        <TableRow key={`${row.nodeId}-${idx}`}>
                          <TableCell>
                            <Select value={row.nodeId} onValueChange={(v)=>{ const next=[...reqReach]; next[idx] = { ...next[idx], nodeId: v }; save({ requireReachNodes: next }); }}>
                              <SelectTrigger><SelectValue placeholder="选择节点" /></SelectTrigger>
                              <SelectContent>
                                {map.nodes.map(n=> (<SelectItem key={n.id} value={n.id}>{nodeLabel(n.id)}</SelectItem>))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button variant="outline" size="sm" onClick={()=> save({ requireReachNodes: reqReach.filter((_,i)=> i!==idx) })}>删除</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {reqReach.length===0 && (<TableRow><TableCell colSpan={2}><div className="p-3 text-sm text-muted-foreground">暂无需求</div></TableCell></TableRow>)}
                    </TableBody>
                  </Table>
                </div>
              </div>
              <div className="flex justify-end"><Button onClick={()=> setReachOpen(false)}>完成</Button></div>
            </DialogContent>
          </Dialog>
        </div>
        <div className="rounded border p-2 space-y-1">
          <div className="text-xs text-muted-foreground">领取地点限制</div>
          <div className="text-sm">{accNodes.length ? `${accNodes.length} 个节点` : (accType ? `类型：${accType}` : '不限')}</div>
          <Dialog open={acceptOpen} onOpenChange={setAcceptOpen}>
            <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">编辑</Button></DialogTrigger>
            <DialogContent className="max-w-[800px]">
              <DialogHeader><DialogTitle>设置可领取地点</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div className="rounded border">
                  <Table>
                    <TableHeader>
                      <TableRow><TableHead>可领取的节点</TableHead><TableHead className="text-right w-24">操作</TableHead></TableRow>
                    </TableHeader>
                    <TableBody>
                      {accNodes.map((row, idx)=> (
                        <TableRow key={`${row.nodeId}-${idx}`}>
                          <TableCell>
                            <Select value={row.nodeId} onValueChange={(v)=>{ const next=[...accNodes]; next[idx] = { ...next[idx], nodeId: v }; save({ acceptAtNodes: next }); }}>
                              <SelectTrigger><SelectValue placeholder="选择节点" /></SelectTrigger>
                              <SelectContent>
                                {map.nodes.map(n=> (<SelectItem key={n.id} value={n.id}>{nodeLabel(n.id)}</SelectItem>))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button variant="outline" size="sm" onClick={()=> save({ acceptAtNodes: accNodes.filter((_,i)=> i!==idx) })}>删除</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {accNodes.length===0 && (<TableRow><TableCell colSpan={2}><div className="p-3 text-sm text-muted-foreground">未限制具体节点</div></TableCell></TableRow>)}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={()=>{ const firstId = map.nodes[0]?.id || ''; save({ acceptAtNodes: [...accNodes, { nodeId: firstId }] }); }}>添加节点</Button>
                  <div className="flex items-center gap-2">
                    <Label>或限制节点类型：</Label>
                    <Input placeholder="如 start / end / shop / event" value={accType} onChange={(e)=> save({ acceptAtType: e.target.value })} />
                  </div>
                </div>
              </div>
              <div className="flex justify-end"><Button onClick={()=> setAcceptOpen(false)}>完成</Button></div>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  );
}

function getError(e: unknown, fallback = '操作失败'){
  if (e && typeof e === 'object') {
    const anyObj = e as { response?: { errors?: Array<{ message?: string }> } } & { message?: string };
    return anyObj?.response?.errors?.[0]?.message || anyObj?.message || fallback;
  }
  return fallback;
}

// 效果编辑器（移植自管理页，简化版）
type StatKey = 'hp'|'attack'|'defense'|'speed'|'crit'|'critDamage'|'luck'|'wisdom'|'stamina';
type EffectObj = {
  attrs?: Partial<Record<StatKey, number>>;
  coinsDelta?: number;
  actionPointsDelta?: number;
  skipTurns?: number;
  extraTurns?: number;
};
function EffectEditor({ value, onChange }: { value: string; onChange: (json: string) => void }){
  const stats = ['hp','attack','defense','speed','crit','critDamage','luck','wisdom','stamina'] as const;
  const statLabels: Record<typeof stats[number], string> = { hp:'血量', attack:'攻击', defense:'防御', speed:'速度', crit:'暴击', critDamage:'爆伤', luck:'幸运', wisdom:'智慧', stamina:'体力' };
  function parse(): EffectObj {
    try {
      const o = JSON.parse(value || '{}') as Partial<EffectObj>;
      const attrs: Partial<Record<StatKey, number>> = {};
      const srcAttrs = (o && typeof o === 'object' ? o.attrs : undefined) as Partial<Record<StatKey, unknown>> | undefined;
      for (const k of stats) attrs[k] = Number((srcAttrs?.[k] as number | undefined) ?? 0);
      return {
        attrs,
        coinsDelta: Number((o?.coinsDelta as number | undefined) ?? 0),
        actionPointsDelta: Number((o?.actionPointsDelta as number | undefined) ?? 0),
        skipTurns: Number((o?.skipTurns as number | undefined) ?? 0),
        extraTurns: Number((o?.extraTurns as number | undefined) ?? 0),
      };
    } catch { return { attrs: {}, coinsDelta: 0, actionPointsDelta: 0, skipTurns: 0, extraTurns: 0 }; }
  }
  const obj = parse();
  function update(next: EffectObj){ onChange(JSON.stringify(next)); }
  function setAttr(key: typeof stats[number], v: number){ update({ ...obj, attrs: { ...(obj.attrs||{}), [key]: v } }); }
  function setField(key: Exclude<keyof EffectObj,'attrs'>, v: number){ update({ ...obj, [key]: v } as EffectObj); }
  const turnsDelta = Number(obj.extraTurns || 0) - Number(obj.skipTurns || 0);
  function setTurnsDelta(v: number){ update({ ...obj, skipTurns: v<0? -v: 0, extraTurns: v>0? v: 0 }); }
  return (
    <div className="space-y-3">
      <div className="rounded border">
        <div className="p-2 text-xs text-muted-foreground">属性变化（可正可负）</div>
        <div className="p-2 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {stats.map((k)=>{
            const cur = Number(obj.attrs?.[k]||0);
            const sign = cur >= 0 ? '+' : '-';
            const mag = Math.abs(cur);
            return (
              <div key={k} className="space-y-1">
                <Label>{statLabels[k]}</Label>
                <div className="flex gap-2 items-center">
                  <Select value={sign} onValueChange={(sgn)=>{ const v = (sgn==='+'?1:-1) * mag; setAttr(k, v); }}>
                    <SelectTrigger className="w-16"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="+">+</SelectItem>
                      <SelectItem value="-">-</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24" value={String(mag)} onChange={(e)=>{ const digits=e.target.value.replace(/\D+/g,''); const m=digits?parseInt(digits,10):0; const s=(Number(obj.attrs?.[k]||0)>=0)?1:-1; setAttr(k, s*m); }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="rounded border">
        <div className="p-2 text-xs text-muted-foreground">其他效果</div>
        <div className="p-2 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {(()=>{ const cur=Number(obj.coinsDelta||0); const sign=cur>=0?'+':'-'; const mag=Math.abs(cur); return (
            <div className="space-y-1">
              <Label>星币变化</Label>
              <div className="flex gap-2 items-center">
                <Select value={sign} onValueChange={(sgn)=> setField('coinsDelta', (sgn==='+'?1:-1)*mag)}>
                  <SelectTrigger className="w-16"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="+">+</SelectItem><SelectItem value="-">-</SelectItem></SelectContent>
                </Select>
                <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24" value={String(mag)} onChange={(e)=>{ const d=e.target.value.replace(/\D+/g,''); const m=d?parseInt(d,10):0; const s=(Number(obj.coinsDelta||0)>=0)?1:-1; setField('coinsDelta', s*m); }} />
              </div>
            </div>
          );})()}
          {(()=>{ const cur=Number(obj.actionPointsDelta||0); const sign=cur>=0?'+':'-'; const mag=Math.abs(cur); return (
            <div className="space-y-1">
              <Label>行动点变化</Label>
              <div className="flex gap-2 items-center">
                <Select value={sign} onValueChange={(sgn)=> setField('actionPointsDelta', (sgn==='+'?1:-1)*mag)}>
                  <SelectTrigger className="w-16"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="+">+</SelectItem><SelectItem value="-">-</SelectItem></SelectContent>
                </Select>
                <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24" value={String(mag)} onChange={(e)=>{ const d=e.target.value.replace(/\D+/g,''); const m=d?parseInt(d,10):0; const s=(Number(obj.actionPointsDelta||0)>=0)?1:-1; setField('actionPointsDelta', s*m); }} />
              </div>
            </div>
          );})()}
          {(()=>{ const cur=Number(turnsDelta||0); const sign=cur>=0?'+':'-'; const mag=Math.abs(cur); return (
            <div className="space-y-1">
              <Label>回合变化</Label>
              <div className="flex gap-2 items-center">
                <Select value={sign} onValueChange={(sgn)=> setTurnsDelta((sgn==='+'?1:-1)*mag)}>
                  <SelectTrigger className="w-16"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="+">+</SelectItem><SelectItem value="-">-</SelectItem></SelectContent>
                </Select>
                <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24" value={String(mag)} onChange={(e)=>{ const d=e.target.value.replace(/\D+/g,''); const m=d?parseInt(d,10):0; const s=(Number(turnsDelta||0)>=0)?1:-1; setTurnsDelta(s*m); }} />
              </div>
            </div>
          );})()}
        </div>
      </div>
    </div>
  );
}

// 地图可视化编辑器（简版）
function MapEditor({ value, onChange, eventOptions, nodeActions, onChangeNodeAction, eventDict }:{ value: MapData; onChange: (next: MapData)=>void; eventOptions: Record<'start'|'end'|'event'|'combat'|'shop', Array<{ id: string; name: string }>>; nodeActions: Record<string, string | undefined>; onChangeNodeAction: (nodeId: string, evId?: string)=>void; eventDict: Record<string, { id: string; name: string; intro?: string | null; imageUrl?: string | null }> }){
  const [map, setMap] = useState<MapData>(value);
  useEffect(()=>{ setMap(value); }, [value]);

  function nextColOfRow(row: number){
    const cols = map.nodes.filter(n=> n.row===row).map(n=> n.col);
    const maxCol = cols.length ? Math.max(...cols) : 0;
    return maxCol + 1;
  }
  function ensureId(){
    try { return crypto.randomUUID(); } catch { return 'n_'+Math.random().toString(36).slice(2,10); }
  }
  function hasStart(){ return map.nodes.some(n=> n.type==='start'); }
  function hasEnd(){ return map.nodes.some(n=> n.type==='end'); }
  function setRows(rows: number){
    const r = Math.max(1, Math.floor(rows||1));
    const kept = map.nodes.filter(n=> n.row<=r);
    const keptIds = new Set(kept.map(n=> n.id));
    const edges = map.edges.filter(e=> keptIds.has(e.from) && keptIds.has(e.to));
    const next = { rows: r, nodes: kept, edges } as MapData;
    setMap(next); onChange(next);
  }
  function addNode(row: number){
    const col = nextColOfRow(row);
    const type: MapNode['type'] = (!hasStart() && row===1) ? 'start' : ((!hasEnd() && row===map.rows) ? 'end' : 'event');
    const node: MapNode = { id: ensureId(), row, col, type };
    const next = { ...map, nodes: [...map.nodes, node] } as MapData;
    setMap(next); onChange(next);
  }
  function removeNode(id: string){
    const nodes = map.nodes.filter(n=> n.id!==id);
    const edges = map.edges.filter(e=> e.from!==id && e.to!==id);
    const next = { ...map, nodes, edges } as MapData;
    setMap(next); onChange(next);
    try { onChangeNodeAction(id, undefined); } catch {}
  }
  function setNodeType(id: string, type: MapNode['type']){
    // 起点/终点唯一性：如果设置为 start/end，其他同类改回 event
    let nodes = map.nodes.map(n=> n.id===id ? { ...n, type } : n);
    if (type==='start') nodes = nodes.map(n=> (n.id!==id && n.type==='start') ? { ...n, type: 'event' } : n);
    if (type==='end') nodes = nodes.map(n=> (n.id!==id && n.type==='end') ? { ...n, type: 'event' } : n);
    const next = { ...map, nodes } as MapData;
    setMap(next); onChange(next);
    // 若从可配置行动的大类切到其他类型，清理绑定
    if (!(type==='event'||type==='combat'||type==='shop'||type==='start'||type==='end')) { try { onChangeNodeAction(id, undefined); } catch {} }
  }
  function isLinked(from: string, to: string){ return map.edges.some(e=> e.from===from && e.to===to); }
  function toggleLink(from: string, to: string){
    if (isLinked(from, to)) {
      const edges = map.edges.filter(e=> !(e.from===from && e.to===to));
      const next = { ...map, edges } as MapData;
      setMap(next); onChange(next);
    } else {
      const next = { ...map, edges: [...map.edges, { from, to }] } as MapData;
      setMap(next); onChange(next);
    }
  }
  function clearAll(){
    const next = { rows: map.rows, nodes: [], edges: [] } as MapData;
    setMap(next); onChange(next);
  }

  // 保存前保证至少有起点/终点
  function normalizeAndSave(){
    let next = { ...map } as MapData;
    if (!next.nodes.some(n=> n.type==='start')){
      // 放在第1行第1列
      const exist = next.nodes.filter(n=> n.row===1);
      if (exist.length>0) {
        const firstId = exist[0].id;
        next = { ...next, nodes: next.nodes.map(n=> n.id===firstId? { ...n, type: 'start' } : n) };
      } else {
        next = { ...next, nodes: [...next.nodes, { id: ensureId(), row: 1, col: 1, type: 'start' }] };
      }
    }
    if (!next.nodes.some(n=> n.type==='end')){
      const exist = next.nodes.filter(n=> n.row===next.rows);
      if (exist.length>0) {
        const firstId = exist[0].id;
        next = { ...next, nodes: next.nodes.map(n=> n.id===firstId? { ...n, type: 'end' } : n) };
      } else {
        next = { ...next, nodes: [...next.nodes, { id: ensureId(), row: next.rows, col: 1, type: 'end' }] };
      }
    }
    onChange(next);
    return next;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Label>总行数</Label>
          <Input type="number" className="w-[120px]" min={1} value={map.rows} onChange={(e)=> setRows(Math.max(1, Math.floor(Number(e.target.value)||1)))} />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" onClick={clearAll}>清空地图</Button>
        </div>
      </div>
      <div className="space-y-4">
        {Array.from({ length: map.rows }).map((_, idx)=>{
          const row = idx+1;
          const thisRow = map.nodes.filter(n=> n.row===row).sort((a,b)=> a.col-b.col);
          const nextRow = map.nodes.filter(n=> n.row===row+1).sort((a,b)=> a.col-b.col);
          return (
            <div key={row} className="border rounded p-3">
              <div className="flex items-center justify-between mb-2">
                <div className="font-medium">第 {row} 行</div>
                <Button size="sm" variant="secondary" onClick={()=> addNode(row)}>在本行新增节点</Button>
              </div>
              {thisRow.length===0 && (<div className="text-xs text-muted-foreground">本行暂无节点</div>)}
              <div className="grid gap-3 md:grid-cols-2">
                {thisRow.map(n=> (
                  <div key={n.id} className="rounded border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm">列 {n.col}</div>
                      <div className="flex items-center gap-2">
                        <Select value={n.type} onValueChange={(v)=> setNodeType(n.id, v as MapNode['type'])}>
                          <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="start">起点</SelectItem>
                            <SelectItem value="event">奇遇</SelectItem>
                            <SelectItem value="combat">战斗</SelectItem>
                            <SelectItem value="shop">商店</SelectItem>
                            <SelectItem value="end">终点</SelectItem>
                          </SelectContent>
                        </Select>
                        <Button size="sm" variant="destructive" onClick={()=> removeNode(n.id)}>删除</Button>
                      </div>
                    </div>
                    {(n.type==='event'||n.type==='combat'||n.type==='shop'||n.type==='start'||n.type==='end') && (
                      <div className="mt-2 space-y-2">
                        <div>
                          <div className="text-xs text-muted-foreground mb-1">选择具体行动（{n.type==='event'?'奇遇':n.type==='combat'?'战斗':n.type==='shop'?'商店':n.type==='start'?'起点':'终点'}）</div>
                          <Select value={nodeActions[n.id] || ''} onValueChange={(v)=> onChangeNodeAction(n.id, v||undefined)}>
                            <SelectTrigger><SelectValue placeholder="未指定" /></SelectTrigger>
                            <SelectContent>
                              {eventOptions[n.type].map(opt => (<SelectItem key={opt.id} value={opt.id}>{opt.name}</SelectItem>))}
                            </SelectContent>
                          </Select>
                        </div>
                        {nodeActions[n.id] && eventDict[nodeActions[n.id]!] && (
                          <div className="rounded border p-2 flex items-start gap-2">
                            <div className="w-10 h-10 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                              {eventDict[nodeActions[n.id]!].imageUrl ? (
                                <Image src={normalizeImageUrl(eventDict[nodeActions[n.id]!].imageUrl!)} alt="preview" width={40} height={40} className="object-cover" />
                              ) : (<span className="text-[10px] text-muted-foreground">无图</span>)}
                            </div>
                            <div className="text-xs">
                              <div className="font-medium">{eventDict[nodeActions[n.id]!].name}</div>
                              <div className="text-muted-foreground line-clamp-2 max-w-[260px]">{eventDict[nodeActions[n.id]!].intro||''}</div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {nextRow.length>0 && (
                      <div className="mt-2">
                        <div className="text-xs text-muted-foreground mb-1">连接到下一行：</div>
                        <div className="flex flex-wrap gap-2">
                          {nextRow.map(m=> {
                            const linked = isLinked(n.id, m.id);
                            return (
                              <Button key={m.id} size="sm" variant={linked? 'default':'secondary'} onClick={()=> toggleLink(n.id, m.id)}>
                                → 第{m.row}行·列{m.col}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex justify-end">
        <Button onClick={()=> onChange(normalizeAndSave())}>应用更改（不保存到服务器）</Button>
      </div>
    </div>
  );
}

// 高级连线器：允许任意选择 From/To 添加/删除连线
function AdvancedLinker({ map, onChange }:{ map: MapData; onChange: (next: MapData)=>void }){
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  function add(){
    if (!from || !to) return;
    if (from===to) return;
    const exists = map.edges.some(e=> e.from===from && e.to===to);
    if (exists) return;
    // 放宽规则：允许任意节点之间连线（包括同一行或回连）。仅禁止自连。
    const nf = map.nodes.find(n=> n.id===from); const nt = map.nodes.find(n=> n.id===to);
    if (!nf || !nt) return;
    onChange({ ...map, edges: [...map.edges, { from, to }] });
  }
  function removeEdge(idx: number){
    const edges = map.edges.filter((_,i)=> i!==idx);
    onChange({ ...map, edges });
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button type="button" variant="outline">高级连线</Button></DialogTrigger>
      <DialogContent className="max-w-[720px]">
        <DialogHeader><DialogTitle>高级连线</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>From</Label>
              <Select value={from} onValueChange={setFrom}>
                <SelectTrigger><SelectValue placeholder="选择起点节点" /></SelectTrigger>
                <SelectContent>
                  {map.nodes.sort((a,b)=> a.row===b.row? a.col-b.col : a.row-b.row).map(n=> (
                    <SelectItem key={n.id} value={n.id}>第{n.row}行·列{n.col}（{n.type}）</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>To</Label>
              <Select value={to} onValueChange={setTo}>
                <SelectTrigger><SelectValue placeholder="选择终点节点" /></SelectTrigger>
                <SelectContent>
                  {map.nodes.sort((a,b)=> a.row===b.row? a.col-b.col : a.row-b.row).map(n=> (
                    <SelectItem key={n.id} value={n.id}>第{n.row}行·列{n.col}（{n.type}）</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end"><Button onClick={add}>添加连线</Button></div>
          <div className="rounded border">
            <Table>
              <TableHeader><TableRow><TableHead>From</TableHead><TableHead>To</TableHead><TableHead className="w-24 text-right">操作</TableHead></TableRow></TableHeader>
              <TableBody>
                {map.edges.map((e,idx)=>{
                  const nf = map.nodes.find(n=> n.id===e.from); const nt = map.nodes.find(n=> n.id===e.to);
                  return (
                    <TableRow key={`${e.from}-${e.to}-${idx}`}>
                      <TableCell className="text-xs">{nf?`第${nf.row}行·列${nf.col}（${nf.type}）`:e.from}</TableCell>
                      <TableCell className="text-xs">{nt?`第${nt.row}行·列${nt.col}（${nt.type}）`:e.to}</TableCell>
                      <TableCell className="text-right"><Button variant="destructive" size="sm" onClick={()=> removeEdge(idx)}>删除</Button></TableCell>
                    </TableRow>
                  );
                })}
                {map.edges.length===0 && (<TableRow><TableCell colSpan={3}><div className="p-3 text-sm text-muted-foreground">暂无连线</div></TableCell></TableRow>)}
              </TableBody>
            </Table>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 地图预览按钮：采用与游戏界面一致的渲染（平移/缩放 + SVG 连线 + 绝对定位卡片）
function MapPreviewButton({ map, nodeActions, eventDict }:{ map: MapData; nodeActions: Record<string,string|undefined>; eventDict: Record<string, { id: string; name: string; intro?: string | null; imageUrl?: string | null }> }){
  const [open, setOpen] = useState(false);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const draggingRef = useRef<{ x: number; y: number } | null>(null);
  // 计算布局：复用游戏端布局逻辑（按行等间距，列按该行节点数归一）
  const layout = useMemo(() => {
    if (!map) return null as null | { positions: Record<string, { x: number; y: number }>; width: number; height: number; maxPerRow: number };
    const stepX = 160;
    const stepY = 110;
    const paddingX = 48;
    const paddingY = 48;
    const perRowCount: Record<number, number> = {};
    for (const n of map.nodes) perRowCount[n.row] = Math.max(perRowCount[n.row] ?? 0, n.col + 1);
    const maxPerRow = Object.values(perRowCount).reduce((a, b) => Math.max(a, b || 0), 0) || 1;
    const width = paddingX * 2 + map.rows * stepX;
    const height = paddingY * 2 + maxPerRow * stepY;
    const positionsDict: Record<string, { x: number; y: number }> = {};
    for (const n of map.nodes) {
      const count = perRowCount[n.row] || 1;
      const x = paddingX + (n.row + 0.5) * stepX;
      const y = paddingY + ((n.col + 0.5) / count) * (maxPerRow * stepY);
      positionsDict[n.id] = { x, y };
    }
    return { positions: positionsDict, width, height, maxPerRow };
  }, [map]);

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = -e.deltaY;
    const factor = delta > 0 ? 1.1 : 0.9;
    const ns = Math.max(0.4, Math.min(2.5, scale * factor));
    setScale(ns);
  };
  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    draggingRef.current = { x: e.clientX - offset.x, y: e.clientY - offset.y };
  };
  const onMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const cur = draggingRef.current;
    if (!cur) return;
    setOffset({ x: e.clientX - cur.x, y: e.clientY - cur.y });
  };
  const onMouseUp = () => {
    draggingRef.current = null;
  };

  return (
    <Dialog open={open} onOpenChange={(o)=>{ setOpen(o); if(!o){ setScale(1); setOffset({x:0,y:0}); } }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">地图预览</Button>
      </DialogTrigger>
      <DialogContent fullScreen showCloseButton={false}>
        <div className="flex flex-col w-full h-full">
          <div className="flex items-center justify-between px-4 py-3 border-b">
            <DialogHeader className="text-left">
              <DialogTitle>整图预览</DialogTitle>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={()=>{ setScale(1); setOffset({x:0,y:0}); }}>重置视图</Button>
              <DialogClose asChild>
                <Button variant="outline" size="sm">关闭</Button>
              </DialogClose>
            </div>
          </div>
          <div
            className="relative flex-1 w-full overflow-hidden bg-background"
            onWheel={onWheel}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={onMouseUp}
          >
            {layout && (
              <div
                className="absolute"
                style={{
                  transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
                  transformOrigin: '0 0',
                  width: layout.width,
                  height: layout.height,
                }}
              >
                <svg className="absolute inset-0" width={layout.width} height={layout.height}>
                  {map.edges.map((e, i) => {
                    const a = layout.positions[e.from];
                    const b = layout.positions[e.to];
                    if (!a || !b) return null;
                    return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#94a3b8" strokeWidth={2} />;
                  })}
                </svg>
                {map.nodes.map((n) => {
                  const p = layout.positions[n.id];
                  const cardW = 140;
                  const cardH = 78;
                  const colorMap: Record<string, string> = {
                    start: 'bg-emerald-500',
                    end: 'bg-slate-800',
                    event: 'bg-emerald-500',
                    combat: 'bg-red-500',
                    shop: 'bg-amber-500',
                  };
                  const dotColor = colorMap[n.type] || 'bg-slate-500';
                  const evId = nodeActions[n.id];
                  const ev = evId ? eventDict[evId] : undefined;
                  return (
                    <div
                      key={n.id}
                      className="absolute rounded-lg border bg-card shadow-sm text-card-foreground"
                      style={{ left: p.x - cardW / 2, top: p.y - cardH / 2, width: cardW, height: cardH }}
                    >
                      <div className="p-2 h-full flex gap-2 items-start">
                        <div className={`mt-1 inline-block h-2 w-2 rounded-full ${dotColor}`} />
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] text-muted-foreground truncate">
                            第{n.row}行·列{n.col} · {n.type}
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="w-8 h-8 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                              {ev?.imageUrl ? (
                                <Image src={normalizeImageUrl(ev.imageUrl)} alt={ev.name} width={32} height={32} className="object-cover" />
                              ) : (
                                <span className="text-[10px] text-muted-foreground">无图</span>
                              )}
                            </div>
                            <div className="text-xs min-w-0">
                              <div className="font-medium truncate max-w-[92px]" title={ev?.name || ''}>{ev?.name || '未指定'}</div>
                              {ev?.intro && (
                                <div className="text-muted-foreground line-clamp-2 max-w-[120px]">{ev.intro}</div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function ScriptEditor(){
  const params = useParams();
  const router = useRouter();
  const id = String(params?.id || '');

  const [script, setScript] = useState<Script | null>(null);
  const [quests, setQuests] = useState<Quest[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [monsters, setMonsters] = useState<Monster[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<{ name: string; map: string }>({ name: '', map: '{"nodes":[],"edges":[]}' });
  const [mapData, setMapData] = useState<MapData>({ rows: 8, nodes: [], edges: [] });
  // 地图节点绑定的具体行动（仅 event/combat/shop 有意义）：nodeId -> actionEventId
  const [nodeActions, setNodeActions] = useState<Record<string, string>>({});
  // 供地图编辑器使用的行动选项（按大类）
  const [eventOptions, setEventOptions] = useState<Record<'start'|'end'|'event'|'combat'|'shop', Array<{ id: string; name: string }>>>({ start: [], end: [], event: [], combat: [], shop: [] });
  const [eventDict, setEventDict] = useState<Record<string, { id: string; name: string; intro?: string | null; imageUrl?: string | null }>>({});
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [characters, setCharacters] = useState<CharacterRow[]>([]);
  const [classFilter, setClassFilter] = useState<string>('');

  const [qOpen, setQOpen] = useState(false);
  const [qForm, setQForm] = useState<{ id?: string; type: string; name: string; intro?: string; conditions: string; rewards?: string; order: number }>({ type: 'MAIN', name: '', intro: '', conditions: '{"requireCoins":0}', rewards: '{"coins":0}', order: 0 });
  const [cats, setCats] = useState<ActionCategory[]>([]);
  const [catKey, setCatKey] = useState<string>('');
  const [events, setEvents] = useState<ActionEvent[]>([]);
  const [evOpen, setEvOpen] = useState(false);
  const [evEditing, setEvEditing] = useState<ActionEvent | null>(null);
  const [evForm, setEvForm] = useState<{ name: string; intro: string; imageUrl: string; effect: string; conditions: string; refreshProbability: number; enabled: boolean }>({ name: '', intro: '', imageUrl: '', effect: '{}', conditions: '{"requireCoins":0,"requireItems":[]}', refreshProbability: 0, enabled: true });
  const [evImgOpen, setEvImgOpen] = useState(false);
  // 物品新增/编辑
  const [openItemDlg, setOpenItemDlg] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [itemForm, setItemForm] = useState<{ name: string; type: string; imageUrl: string; effect: string; basePrice: number }>({ name: '', type: 'consumable', imageUrl: '', effect: '{"attrs":{}}', basePrice: 0 });
  const [itemImgOpen, setItemImgOpen] = useState(false);
  // 怪物新增/编辑
  const [openMonsterDlg, setOpenMonsterDlg] = useState(false);
  const [editingMonster, setEditingMonster] = useState<Monster | null>(null);
  const [monsterForm, setMonsterForm] = useState<{ name: string; intro: string; avatarUrl: string; cardUrl: string; category: 'normal'|'elite'|'boss' } & Record<StatKey, number>>({ name: '', intro: '', avatarUrl: '', cardUrl: '', category: 'normal', hp: 0, attack: 0, defense: 0, speed: 0, crit: 0, critDamage: 0, luck: 0, wisdom: 0, stamina: 0 });
  const [monsterAvatarOpen, setMonsterAvatarOpen] = useState(false);
  const [monsterCardOpen, setMonsterCardOpen] = useState(false);
  function updateMonsterStat<K extends StatKey>(key: K, v: number){ setMonsterForm((prev)=> ({ ...prev, [key]: v })); }
  function updateCharStat<K extends StatKey>(key: K, v: number){ setCharForm((prev)=> ({ ...prev, [key]: v })); }
  const statDefs: Array<{ k: StatKey; label: string }> = [
    {k:'hp',label:'血量 (HP)'},{k:'attack',label:'攻击 (ATK)'},{k:'defense',label:'防御 (DEF)'},{k:'speed',label:'速度 (SPD)'},{k:'crit',label:'暴击 (CR)'},{k:'critDamage',label:'爆伤 (CD)'},{k:'luck',label:'幸运 (LUCK)'},{k:'wisdom',label:'智慧 (WIS)'},{k:'stamina',label:'体力 (STA)'}
  ];
  function toMonsterCategory(v: string): 'normal'|'elite'|'boss' { return (v==='elite'||v==='boss') ? v : 'normal'; }
  // 职业新增
  const [openClassDlg, setOpenClassDlg] = useState(false);
  const [classForm, setClassForm] = useState<{ key: string; name: string; desc: string }>({ key: '', name: '', desc: '' });
  // 角色新增
  const [openCharDlg, setOpenCharDlg] = useState(false);
  const [charAvatarOpen, setCharAvatarOpen] = useState(false);
  const [charCardOpen, setCharCardOpen] = useState(false);
  const [charForm, setCharForm] = useState<{ classKey: string; name: string; intro: string; avatarUrl: string; cardUrl: string } & Record<StatKey, number>>({ classKey: '', name: '', intro: '', avatarUrl: '', cardUrl: '', hp: 0, attack: 0, defense: 0, speed: 0, crit: 0, critDamage: 0, luck: 0, wisdom: 0, stamina: 0 });
  const [editingChar, setEditingChar] = useState<CharacterRow | null>(null);
  // 行动分类在剧本页不支持增删改查，仅用于选择筛选

  // 统一删除确认弹窗状态
  const [confirmDel, setConfirmDel] = useState<null | { type: 'quest'|'item'|'monster'|'class'|'character'|'event'; id: string; name?: string }>(null);

  const load = useCallback(async function(){
    if (!id) return;
    const data = await client.request<{ script: Script }>(gql`query($id:ID){ script(id:$id){ id key name map } }`, { id });
    if (!data.script) { toast.error('剧本不存在'); router.push('/admin/script'); return; }
    setScript(data.script);
    setForm({ name: data.script.name, map: data.script.map || '{"nodes":[],"edges":[]}' });
    // 解析地图 JSON
    try {
      const obj = JSON.parse(data.script.map || '{}') as { rows?: unknown; nodes?: unknown; edges?: unknown; nodeActions?: unknown };
      const rows = Math.max(1, Math.floor(Number(obj.rows || 8)));
      type RawNode = { id?: unknown; row?: unknown; col?: unknown; type?: unknown };
      type RawEdge = { from?: unknown; to?: unknown };
      const nodes: MapNode[] = Array.isArray(obj.nodes)
        ? (obj.nodes as RawNode[]).map((n) => ({ id: String(n.id ?? ''), row: Number(n.row ?? 1) || 1, col: Number(n.col ?? 1) || 1, type: String(n.type ?? 'event') as MapNode['type'] }))
        : [];
      const edges = Array.isArray(obj.edges)
        ? (obj.edges as RawEdge[]).map((e) => ({ from: String(e.from ?? ''), to: String(e.to ?? '') }))
        : [];
      setMapData({ rows, nodes, edges });
      // 解析节点绑定的行动
      try {
        const na = (obj.nodeActions && typeof obj.nodeActions === 'object') ? (obj.nodeActions as Record<string, unknown>) : {};
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(na)) { if (typeof v === 'string') clean[k] = v; }
        setNodeActions(clean);
      } catch { setNodeActions({}); }
    } catch { setMapData({ rows: 8, nodes: [], edges: [] }); }
    const cls = await client.request<{ classes: ClassRow[] }>(gql`query($sid:String){ classes(scriptId:$sid){ key name desc } }`, { sid: data.script.id });
    setClasses(cls.classes);
    const chs = await client.request<{ characters: CharacterRow[] }>(gql`query($sid:String,$ck:String){ characters(scriptId:$sid, classKey:$ck){ id classKey name intro avatarUrl cardUrl hp attack defense speed crit critDamage luck wisdom stamina } }`, { sid: data.script.id, ck: classFilter || null });
    setCharacters(chs.characters);
    const qs = await client.request<{ quests: Quest[] }>(gql`query($sid:String!){ quests(scriptId:$sid){ id scriptId type name intro conditions rewards order } }`, { sid: data.script.id });
    setQuests(qs.quests);
    const its = await client.request<{ items: Item[] }>(gql`query($sid:String){ items(scriptId:$sid){ id name type imageUrl effect basePrice } }`, { sid: data.script.id });
    setItems(its.items);
    const mns = await client.request<{ monsters: Monster[] }>(gql`query($sid:String){ monsters(scriptId:$sid){ id name intro avatarUrl cardUrl category hp attack defense speed crit critDamage luck wisdom stamina } }`, { sid: data.script.id });
    setMonsters(mns.monsters);
  const acs = await client.request<{ actionCategories: ActionCategory[] }>(gql`{ actionCategories{ id key name color intro imageUrl } }`);
  setCats(acs.actionCategories);
    const evs = await client.request<{ actionEvents: ActionEvent[] }>(gql`query($ck:String,$sid:String){ actionEvents(categoryKey:$ck, includeDisabled:true, scriptId:$sid){ id categoryId name intro imageUrl effect conditions refreshProbability enabled } }`, { ck: (catKey || null), sid: data.script.id });
    setEvents(evs.actionEvents);
    // 供地图编辑器使用：分大类拉取本剧本下可选行动
    async function fetchByKey(k: 'start'|'end'|'event'|'combat'|'shop'){
      const d = await client.request<{ actionEvents: ActionBrief[] }>(gql`query($ck:String,$sid:String){ actionEvents(categoryKey:$ck, includeDisabled:true, scriptId:$sid){ id name intro imageUrl } }`, { ck: k, sid: data.script.id });
      return d.actionEvents;
    }
    try {
      const [stOpt, edOpt, evOpt, cbOpt, shOpt] = await Promise.all([fetchByKey('start'), fetchByKey('end'), fetchByKey('event'), fetchByKey('combat'), fetchByKey('shop')]);
      setEventOptions({
        start: stOpt.map(e=>({ id: e.id, name: e.name })),
        end: edOpt.map(e=>({ id: e.id, name: e.name })),
        event: evOpt.map(e=>({ id: e.id, name: e.name })),
        combat: cbOpt.map(e=>({ id: e.id, name: e.name })),
        shop: shOpt.map(e=>({ id: e.id, name: e.name })),
      });
      const dict: Record<string, { id: string; name: string; intro?: string | null; imageUrl?: string | null }> = {};
      [...stOpt, ...edOpt, ...evOpt, ...cbOpt, ...shOpt].forEach((e: ActionBrief)=> { dict[e.id] = { id: e.id, name: e.name, intro: e.intro || null, imageUrl: e.imageUrl || null }; });
      setEventDict(dict);
    } catch { setEventOptions({ start: [], end: [], event: [], combat: [], shop: [] }); setEventDict({}); }
  }, [id, classFilter, catKey, router]);

  useEffect(()=>{ load(); }, [load]);

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-semibold text-lg">剧本编辑器</h1>
        <div className="flex items-center gap-2">
          <div className="text-sm text-muted-foreground">ID: {script?.id}</div>
          <Button variant="outline" size="sm" onClick={()=> router.push('/admin/script')}>完成编辑</Button>
        </div>
      </div>

      <Tabs defaultValue="info" className="w-full">
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="info">信息</TabsTrigger>
          <TabsTrigger value="map">地图</TabsTrigger>
          <TabsTrigger value="quest">任务</TabsTrigger>
          <TabsTrigger value="class">职业</TabsTrigger>
          <TabsTrigger value="char">角色</TabsTrigger>
          <TabsTrigger value="item">物品</TabsTrigger>
          <TabsTrigger value="monster">怪物</TabsTrigger>
          <TabsTrigger value="action">行动</TabsTrigger>
        </TabsList>

        <TabsContent value="info">
          <div className="rounded border p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium">{script?.name || '未命名剧本'}</div>
                <div className="text-xs text-muted-foreground">Key: {script?.key}</div>
              </div>
              <Dialog open={editOpen} onOpenChange={setEditOpen}>
                <DialogTrigger asChild><Button size="sm">编辑</Button></DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>编辑剧本</DialogTitle>
                    <DialogDescription className="sr-only">编辑当前剧本的基础信息</DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-3">
                    <div>
                      <Label>名称</Label>
                      <Input value={form.name} onChange={(e)=> setForm({ ...form, name: e.target.value })} />
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={()=> setEditOpen(false)}>取消</Button>
                      <Button onClick={async()=>{
                        try { await client.request(gql`mutation($input:UpdateScriptInput!){ updateScript(input:$input){ id } }`, { input: { id, name: form.name } }); toast.success('已保存'); setEditOpen(false); await load(); }
                        catch(e){ toast.error(getError(e, '保存失败')); }
                      }}>保存</Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="map">
          <div className="rounded border p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-medium">地图编辑器</div>
              <div className="text-xs text-muted-foreground">至少需要 1 个起点与 1 个终点</div>
            </div>
            {/* 工具区：高级连线 + 地图预览 */}
            <div className="flex items-center gap-2">
              <AdvancedLinker map={mapData} onChange={(next)=> setMapData(next)} />
              <MapPreviewButton map={mapData} nodeActions={nodeActions} eventDict={eventDict} />
            </div>
            <MapEditor
              value={mapData}
              onChange={(next)=>{
                // 当行数减少或节点删除时，清理映射中不存在的 nodeId
                setMapData(next);
                setNodeActions(prev=>{
                  const keep = new Set(next.nodes.map(n=> n.id));
                  const out: Record<string,string> = {};
                  for (const [k,v] of Object.entries(prev)) if (keep.has(k) && typeof v==='string') out[k]=v;
                  return out;
                });
              }}
              eventOptions={eventOptions}
              nodeActions={nodeActions}
              onChangeNodeAction={(nodeId, evId)=> setNodeActions(prev=>{
                const next = { ...prev } as Record<string,string>;
                if (!evId) { delete next[nodeId]; } else { next[nodeId] = evId; }
                return next;
              })}
              eventDict={eventDict}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={()=>{
                // 回填 form.map 便于可视化调试
                const serialize = { ...mapData, nodeActions };
                setForm(f=> ({ ...f, map: JSON.stringify(serialize) }));
                toast.success('已应用到本页状态');
              }}>应用到本页</Button>
              <Button onClick={async()=>{
                try {
                  const text = JSON.stringify({ ...mapData, nodeActions });
                  await client.request(gql`mutation($input:UpdateScriptInput!){ updateScript(input:$input){ id } }`, { input: { id, map: text } });
                  toast.success('地图已保存');
                  await load();
                } catch(e){ toast.error(getError(e, '保存失败')); }
              }}>保存到服务器</Button>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="quest">
      {/* 任务 */}
      <div className="rounded border overflow-hidden">
        <div className="p-3 flex items-center justify-between">
          <div className="font-medium">任务</div>
          <Dialog open={qOpen} onOpenChange={setQOpen}>
            <DialogTrigger asChild><Button size="sm" variant="secondary" onClick={()=> setQForm({ type: 'MAIN', name: '', intro: '', conditions: '{"requireCoins":0}', rewards: '{"coins":0}', order: (quests[quests.length-1]?.order||0)+1 })}>新增任务</Button></DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{qForm.id ? '编辑任务' : '新增任务'}</DialogTitle>
                <DialogDescription className="sr-only">配置任务的类型、名称、条件与奖励</DialogDescription>
              </DialogHeader>
              <div className="grid gap-3">
                <div className="grid md:grid-cols-2 gap-3">
                  <div>
                    <Label>类型</Label>
                    <Select value={qForm.type} onValueChange={(v)=> setQForm({ ...qForm, type: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="MAIN">主线</SelectItem>
                        <SelectItem value="SIDE">支线</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>名称</Label>
                    <Input value={qForm.name} onChange={(e)=> setQForm({ ...qForm, name: e.target.value })} />
                  </div>
                </div>
                <div>
                  <Label>简介</Label>
                  <Input value={qForm.intro||''} onChange={(e)=> setQForm({ ...qForm, intro: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label>触发条件</Label>
                  <QuestConditionEditor
                    value={qForm.conditions}
                    onChange={(json)=> setQForm({ ...qForm, conditions: json })}
                    items={items.map(i=>({ id: i.id, name: i.name }))}
                    monsters={monsters.map(m=>({ id: m.id, name: m.name }))}
                    map={mapData}
                  />
                </div>
                <div className="space-y-1">
                  <Label>奖励</Label>
                  <RewardsEditor value={qForm.rewards||''} onChange={(json)=> setQForm({ ...qForm, rewards: json })} items={items.map(i=>({ id: i.id, name: i.name }))} />
                </div>
                <div>
                  <Label>排序</Label>
                  <Input type="number" value={qForm.order} onChange={(e)=> setQForm({ ...qForm, order: parseInt(e.target.value||'0', 10) })} />
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={()=> setQOpen(false)}>取消</Button>
                  {qForm.id ? (
                    <Button onClick={async()=>{
                      try { await client.request(gql`mutation($input:UpdateQuestInput!){ updateQuest(input:$input){ id } }`, { input: { id: qForm.id, type: qForm.type, name: qForm.name, intro: qForm.intro, conditions: qForm.conditions, rewards: qForm.rewards, order: qForm.order } }); toast.success('已保存'); setQOpen(false); await load(); }
                      catch(e){ toast.error(getError(e, '保存失败')); }
                    }}>保存</Button>
                  ) : (
                    <Button onClick={async()=>{
                      try { await client.request(gql`mutation($input:AddQuestInput!){ addQuest(input:$input){ id } }`, { input: { scriptId: id, type: qForm.type, name: qForm.name, intro: qForm.intro, conditions: qForm.conditions, rewards: qForm.rewards, order: qForm.order } }); toast.success('已创建'); setQOpen(false); await load(); }
                      catch(e){ toast.error(getError(e, '创建失败')); }
                    }}>创建</Button>
                  )}
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-28">类型</TableHead>
              <TableHead>名称</TableHead>
              <TableHead>简介</TableHead>
              <TableHead className="w-24">排序</TableHead>
              <TableHead className="w-28 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {quests.map(q => (
              <TableRow key={q.id}>
                <TableCell className="text-xs">{q.type==='MAIN' ? '主线' : '支线'}</TableCell>
                <TableCell className="font-medium">{q.name}</TableCell>
                <TableCell className="text-xs text-muted-foreground truncate max-w-[300px]">{q.intro||''}</TableCell>
                <TableCell>{q.order}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" size="sm" onClick={()=>{ setQForm({ id: q.id, type: q.type, name: q.name, intro: q.intro||'', conditions: q.conditions, rewards: q.rewards||'', order: q.order }); setQOpen(true); }}>编辑</Button>
                    <Button variant="destructive" size="sm" onClick={()=> setConfirmDel({ type:'quest', id: q.id, name: q.name })}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {quests.length===0 && (
              <TableRow><TableCell colSpan={5}><div className="p-3 text-sm text-muted-foreground">暂无任务</div></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
        </TabsContent>

        <TabsContent value="item">
      {/* 物品（按剧本作用域） */}
      <div className="rounded border overflow-hidden">
        <div className="p-3 flex items-center justify-between">
          <div className="font-medium">物品</div>
          <Dialog open={openItemDlg} onOpenChange={(o)=>{ setOpenItemDlg(o); if(!o){ setEditingItem(null); setItemForm({ name:'', type:'consumable', imageUrl:'', effect:'{"attrs":{}}', basePrice:0 }); } }}>
            <DialogTrigger asChild><Button size="sm" variant="secondary">新增物品</Button></DialogTrigger>
            <DialogContent size="wide" className="sm:max-w-[1100px]">
              <DialogHeader><DialogTitle>{editingItem? '编辑物品':'新增物品'}</DialogTitle></DialogHeader>
              <div className="flex flex-col xl:flex-row gap-6 max-h-[70vh] overflow-hidden">
                {/* 左侧主表单 */}
                <div className="flex-1 overflow-auto pr-1 space-y-6">
                  <section className="space-y-4">
                    <div className="text-xs font-semibold text-muted-foreground tracking-wide">基础信息</div>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                      <div className="space-y-1 col-span-1 lg:col-span-2">
                        <Label>名称</Label>
                        <Input value={itemForm.name} onChange={(e)=> setItemForm({ ...itemForm, name: e.target.value })} />
                      </div>
                      <div className="space-y-1 col-span-1">
                        <Label>基础价格</Label>
                        <Input type="number" min={0} value={itemForm.basePrice} onChange={(e)=> setItemForm({ ...itemForm, basePrice: Math.max(0, Number(e.target.value||0)) })} />
                      </div>
                      <div className="space-y-1 col-span-1 lg:col-span-3">
                        <Label>类型 / 子部位</Label>
                        <div className="flex flex-wrap gap-2">
                          <Select value={itemForm.type && itemForm.type.startsWith('armor:') ? 'armor' : (itemForm.type||'consumable')} onValueChange={(v)=> {
                            if (v === 'armor') {
                              setItemForm({ ...itemForm, type: itemForm.type && itemForm.type.startsWith('armor:') ? itemForm.type : 'armor:body' });
                            } else {
                              setItemForm({ ...itemForm, type: v });
                            }
                          }}>
                            <SelectTrigger className="w-44"><SelectValue placeholder="选择类型" /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="consumable">道具</SelectItem>
                              <SelectItem value="weapon">武器</SelectItem>
                              <SelectItem value="armor">防具</SelectItem>
                            </SelectContent>
                          </Select>
                          {itemForm.type?.startsWith('armor:') && (
                            <Select value={itemForm.type} onValueChange={(v)=> setItemForm({ ...itemForm, type: v })}>
                              <SelectTrigger className="w-44"><SelectValue placeholder="子部位" /></SelectTrigger>
                              <SelectContent className="max-h-[300px]">
                                <SelectItem value="armor:head">头盔</SelectItem>
                                <SelectItem value="armor:body">胸甲</SelectItem>
                                <SelectItem value="armor:legs">护腿</SelectItem>
                                <SelectItem value="armor:boots">战靴</SelectItem>
                                <SelectItem value="armor:gloves">手套</SelectItem>
                                <SelectItem value="armor:belt">腰带</SelectItem>
                                <SelectItem value="armor:cloak">披风</SelectItem>
                                <SelectItem value="armor:amulet">项链</SelectItem>
                                <SelectItem value="armor:ring">戒指</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                  <section className="space-y-3">
                    <div className="text-xs font-semibold text-muted-foreground tracking-wide">效果配置</div>
                    <EffectEditor value={itemForm.effect} onChange={(v)=> setItemForm({ ...itemForm, effect: v })} />
                  </section>
                </div>
                {/* 右侧侧栏 */}
                <div className="w-full xl:w-72 flex-shrink-0 overflow-auto pr-1 space-y-6">
                  <section className="space-y-3">
                    <div className="text-xs font-semibold text-muted-foreground tracking-wide">图片</div>
                    <div className="flex items-center gap-3">
                      <div className="w-20 h-20 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                        {itemForm.imageUrl ? (<Image src={normalizeImageUrl(itemForm.imageUrl)} alt="item" width={80} height={80} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}
                      </div>
                      <div className="flex flex-col gap-2">
                        <Dialog open={itemImgOpen} onOpenChange={setItemImgOpen}>
                          <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">上传/裁剪</Button></DialogTrigger>
                          <DialogContent className="max-w-[720px]">
                            <DialogHeader><DialogTitle>裁剪道具图片</DialogTitle></DialogHeader>
                            <ImageCropper aspect={1} targetWidth={128} targetHeight={128} value={itemForm.imageUrl} onChange={(data)=>{ setItemForm({ ...itemForm, imageUrl: data }); setItemImgOpen(false); }} label="上传并裁剪（导出为 128×128）" />
                          </DialogContent>
                        </Dialog>
                        {!itemForm.imageUrl?.startsWith('/uploads/') && itemForm.imageUrl?.startsWith('data:') && (
                          <Button size="sm" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(itemForm.imageUrl!, 'image'); setItemForm({ ...itemForm, imageUrl: url }); toast.success('图片已上传'); } catch(e){ toast.error(getError(e, '上传失败')); } }}>上传到服务器</Button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] text-muted-foreground leading-relaxed">
                      建议：统一 128×128 PNG 或 JPEG。裁剪后若未点击“上传到服务器”仍为 base64，将在保存时按当前值入库。
                    </div>
                  </section>
                </div>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="outline" onClick={()=> setOpenItemDlg(false)}>取消</Button>
                <Button onClick={async()=>{
                  try {
                    if (editingItem) {
                      await client.request(gql`mutation($input:UpdateItemInput!){ updateItem(input:$input){ id } }`, { input: { id: editingItem.id, name: itemForm.name||null, type: itemForm.type||null, imageUrl: itemForm.imageUrl||null, effect: itemForm.effect||null, basePrice: Math.max(0, Number(itemForm.basePrice||0)) } });
                      toast.success('已保存');
                    } else {
                      await client.request(gql`mutation($input:AddItemInput!){ addItem(input:$input){ id } }`, { input: { name: itemForm.name, type: itemForm.type, imageUrl: itemForm.imageUrl||null, effect: itemForm.effect||'{"attrs":{}}', basePrice: Math.max(0, Number(itemForm.basePrice||0)), scriptId: script?.id } });
                      toast.success('已创建');
                    }
                    setOpenItemDlg(false); setEditingItem(null);
                    await load();
                  } catch(e){ toast.error(getError(e, '保存失败')); }
                }}>保存</Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>类型</TableHead>
              <TableHead className="w-28 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(it => (
              <TableRow key={it.id}>
                <TableCell>{it.name}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{it.type}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={()=>{ setEditingItem(it); setItemForm({ name: it.name, type: it.type, imageUrl: it.imageUrl||'', effect: it.effect||'{"attrs":{}}', basePrice: Math.max(0, Number(it.basePrice||0)) }); setOpenItemDlg(true); }}>编辑</Button>
                    <Button size="sm" variant="destructive" onClick={()=> setConfirmDel({ type:'item', id: it.id, name: it.name })}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {items.length===0 && (
              <TableRow><TableCell colSpan={3}><div className="p-3 text-sm text-muted-foreground">暂无物品</div></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
        </TabsContent>

        <TabsContent value="monster">
      {/* 怪物（按剧本作用域） */}
      <div className="rounded border overflow-hidden">
        <div className="p-3 flex items-center justify-between">
          <div className="font-medium">怪物</div>
          <Dialog open={openMonsterDlg} onOpenChange={(o)=>{ setOpenMonsterDlg(o); if(!o){ setEditingMonster(null); setMonsterForm({ name:'', intro:'', avatarUrl:'', cardUrl:'', category:'normal', hp:0, attack:0, defense:0, speed:0, crit:0, critDamage:0, luck:0, wisdom:0, stamina:0 }); } }}>
            <DialogTrigger asChild><Button size="sm" variant="secondary">新增怪物</Button></DialogTrigger>
            <DialogContent className="max-w-[900px]">
              <DialogHeader><DialogTitle>{editingMonster? '编辑怪物':'新增怪物'}</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1"><Label>名称</Label><Input value={monsterForm.name} onChange={(e)=> setMonsterForm({ ...monsterForm, name: e.target.value })} /></div>
                  <div className="space-y-1">
                    <Label>分类</Label>
                    <Select value={monsterForm.category} onValueChange={(v)=> setMonsterForm({ ...monsterForm, category: v as 'normal'|'elite'|'boss' })}>
                      <SelectTrigger><SelectValue placeholder="选择分类" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="normal">普通</SelectItem>
                        <SelectItem value="elite">精英</SelectItem>
                        <SelectItem value="boss">首领</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1 md:col-span-2"><Label>介绍</Label><Input value={monsterForm.intro} onChange={(e)=> setMonsterForm({ ...monsterForm, intro: e.target.value })} /></div>
                  <div className="space-y-2">
                    <Label>头像（128×128）</Label>
                    <div className="flex items-center gap-3">
                      <div className="w-14 h-14 rounded bg-slate-200 overflow-hidden flex items-center justify-center">{monsterForm.avatarUrl ? (<Image src={normalizeImageUrl(monsterForm.avatarUrl)} alt="avatar" width={56} height={56} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}</div>
                      <div className="flex gap-2">
                        <Dialog open={monsterAvatarOpen} onOpenChange={setMonsterAvatarOpen}>
                          <DialogTrigger asChild><Button type="button" variant="secondary">上传/裁剪</Button></DialogTrigger>
                          <DialogContent className="max-w-[720px]"><DialogHeader><DialogTitle>裁剪头像</DialogTitle></DialogHeader><ImageCropper aspect={1} targetWidth={128} targetHeight={128} value={monsterForm.avatarUrl} onChange={(data)=>{ setMonsterForm({ ...monsterForm, avatarUrl: data }); setMonsterAvatarOpen(false); }} label="上传并裁剪头像（导出为 128×128）" /></DialogContent>
                        </Dialog>
                        {!monsterForm.avatarUrl?.startsWith('/uploads/') && monsterForm.avatarUrl?.startsWith('data:') && (
                          <Button type="button" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(monsterForm.avatarUrl!, 'avatar'); setMonsterForm({ ...monsterForm, avatarUrl: url }); toast.success('头像已上传'); } catch(e){ toast.error(getError(e, '上传失败')); } }}>上传到服务器</Button>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>立绘（512×768）</Label>
                    <div className="flex items-center gap-3">
                      <div className="w-20 h-28 rounded bg-slate-200 overflow-hidden flex items-center justify-center">{monsterForm.cardUrl ? (<Image src={normalizeImageUrl(monsterForm.cardUrl)} alt="card" width={80} height={112} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}</div>
                      <div className="flex gap-2">
                        <Dialog open={monsterCardOpen} onOpenChange={setMonsterCardOpen}>
                          <DialogTrigger asChild><Button type="button" variant="secondary">上传/裁剪</Button></DialogTrigger>
                          <DialogContent className="max-w-[820px]"><DialogHeader><DialogTitle>裁剪立绘</DialogTitle></DialogHeader><ImageCropper aspect={2/3} targetWidth={512} targetHeight={768} value={monsterForm.cardUrl} onChange={(data)=>{ setMonsterForm({ ...monsterForm, cardUrl: data }); setMonsterCardOpen(false); }} label="上传并裁剪立绘（导出为 512×768）" /></DialogContent>
                        </Dialog>
                        {!monsterForm.cardUrl?.startsWith('/uploads/') && monsterForm.cardUrl?.startsWith('data:') && (
                          <Button type="button" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(monsterForm.cardUrl!, 'card'); setMonsterForm({ ...monsterForm, cardUrl: url }); toast.success('立绘已上传'); } catch(e){ toast.error(getError(e, '上传失败')); } }}>上传到服务器</Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {statDefs.map(({k,label})=> (
                    <div className="space-y-1" key={k}><Label>{label}</Label><Input type="number" value={monsterForm[k]} onChange={(e)=> updateMonsterStat(k, Number(e.target.value||0))} /></div>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={()=> setOpenMonsterDlg(false)}>取消</Button>
                  <Button onClick={async()=>{
                    try {
                      if (editingMonster) {
                        await client.request(gql`mutation($id:ID!,$input:UpdateMonsterInput!){ updateMonster(id:$id,input:$input){ id } }`, { id: editingMonster.id, input: { name: monsterForm.name||null, intro: monsterForm.intro||null, avatarUrl: monsterForm.avatarUrl||null, cardUrl: monsterForm.cardUrl||null, category: monsterForm.category, hp: monsterForm.hp, attack: monsterForm.attack, defense: monsterForm.defense, speed: monsterForm.speed, crit: monsterForm.crit, critDamage: monsterForm.critDamage, luck: monsterForm.luck, wisdom: monsterForm.wisdom, stamina: monsterForm.stamina } });
                        toast.success('已保存');
                      } else {
                        await client.request(gql`mutation($input:AddMonsterInput!){ addMonster(input:$input){ id } }`, { input: { name: monsterForm.name, intro: monsterForm.intro||null, avatarUrl: monsterForm.avatarUrl||null, cardUrl: monsterForm.cardUrl||null, category: monsterForm.category, hp: monsterForm.hp, attack: monsterForm.attack, defense: monsterForm.defense, speed: monsterForm.speed, crit: monsterForm.crit, critDamage: monsterForm.critDamage, luck: monsterForm.luck, wisdom: monsterForm.wisdom, stamina: monsterForm.stamina, scriptId: script?.id } });
                        toast.success('已创建');
                      }
                      setOpenMonsterDlg(false); setEditingMonster(null);
                      await load();
                    } catch(e){ toast.error(getError(e, '保存失败')); }
                  }}>保存</Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>类别</TableHead>
              <TableHead className="w-28 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {monsters.map(m => (
              <TableRow key={m.id}>
                <TableCell>{m.name}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{m.category}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={()=>{ setEditingMonster(m); setMonsterForm({ name: m.name, intro: m.intro||'', avatarUrl: m.avatarUrl||'', cardUrl: m.cardUrl||'', category: toMonsterCategory(m.category as string), hp: m.hp, attack: m.attack, defense: m.defense, speed: m.speed, crit: m.crit, critDamage: m.critDamage, luck: m.luck, wisdom: m.wisdom, stamina: m.stamina }); setOpenMonsterDlg(true); }}>编辑</Button>
                    <Button size="sm" variant="destructive" onClick={()=> setConfirmDel({ type:'monster', id: m.id, name: m.name })}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {monsters.length===0 && (
              <TableRow><TableCell colSpan={3}><div className="p-3 text-sm text-muted-foreground">暂无怪物</div></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
        </TabsContent>

        <TabsContent value="class">
      {/* 职业（按剧本作用域） */}
      <div className="rounded border overflow-hidden">
        <div className="p-3 flex items-center justify-between">
          <div className="font-medium">职业</div>
          <div className="flex items-center gap-2">
            <Dialog open={openClassDlg} onOpenChange={(o)=>{ setOpenClassDlg(o); if(!o){ setClassForm({ key:'', name:'', desc:'' }); } }}>
              <DialogTrigger asChild><Button size="sm" variant="secondary">新增职业</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>新增职业</DialogTitle><DialogDescription className="sr-only">设置职业的标识、名称与描述</DialogDescription></DialogHeader>
                <div className="space-y-3">
                  <div className="space-y-1"><Label>职业标识 key</Label><Input placeholder="例如 sword" value={classForm.key} onChange={(e)=> setClassForm({ ...classForm, key: e.target.value })} /></div>
                  <div className="space-y-1"><Label>职业名称</Label><Input placeholder="例如 剑士" value={classForm.name} onChange={(e)=> setClassForm({ ...classForm, name: e.target.value })} /></div>
                  <div className="space-y-1"><Label>描述</Label><Input value={classForm.desc} onChange={(e)=> setClassForm({ ...classForm, desc: e.target.value })} /></div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={()=> setOpenClassDlg(false)}>取消</Button>
                    <Button onClick={async()=>{ try { await client.request(gql`mutation($input:AddClassInput!){ addClass(input:$input){ key } }`, { input: { key: classForm.key, name: classForm.name, desc: classForm.desc||null, scriptId: script?.id } }); toast.success('已创建'); setOpenClassDlg(false); await load(); } catch(e){ toast.error(getError(e, '保存失败')); } }}>保存</Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Key</TableHead>
              <TableHead>名称</TableHead>
              <TableHead>简介</TableHead>
              <TableHead className="w-28 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {classes.map(c => (
              <TableRow key={c.key}>
                <TableCell className="text-xs text-muted-foreground">{c.key}</TableCell>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell className="text-xs text-muted-foreground truncate max-w-[300px]">{c.desc||''}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="destructive" onClick={()=> setConfirmDel({ type:'class', id: c.key, name: c.name })}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {classes.length===0 && (
              <TableRow><TableCell colSpan={4}><div className="p-3 text-sm text-muted-foreground">暂无职业</div></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
        </TabsContent>

        <TabsContent value="char">
      {/* 角色（按剧本作用域，可按职业筛选） */}
      <div className="rounded border overflow-hidden">
        <div className="p-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="font-medium">角色</div>
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground">按职业筛选</Label>
            <Select value={(classFilter && classFilter.length>0) ? classFilter : 'all'} onValueChange={(v)=> setClassFilter(v==='all' ? '' : v)}>
              <SelectTrigger className="w-[200px]"><SelectValue placeholder="全部职业" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部职业</SelectItem>
                {classes.map(c => (<SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>))}
              </SelectContent>
            </Select>
            <Dialog open={openCharDlg} onOpenChange={(o)=>{ setOpenCharDlg(o); if(!o){ setEditingChar(null); setCharForm({ classKey:'', name:'', intro:'', avatarUrl:'', cardUrl:'', hp:0, attack:0, defense:0, speed:0, crit:0, critDamage:0, luck:0, wisdom:0, stamina:0 }); } }}>
              <DialogTrigger asChild><Button size="sm" variant="secondary">新增角色</Button></DialogTrigger>
              <DialogContent className="max-w-[900px]">
                <DialogHeader><DialogTitle>{editingChar? '编辑角色':'新增角色'}</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1"><Label>所属职业</Label>
                      <Select value={charForm.classKey || undefined} onValueChange={(v)=> setCharForm({ ...charForm, classKey: v })}>
                        <SelectTrigger><SelectValue placeholder="选择职业" /></SelectTrigger>
                        <SelectContent>{classes.map(c=> <SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1"><Label>角色名</Label><Input placeholder="角色名" value={charForm.name} onChange={(e)=> setCharForm({ ...charForm, name: e.target.value })} /></div>
                    <div className="space-y-1 md:col-span-2"><Label>简介</Label><Input placeholder="一句话介绍（可选）" value={charForm.intro} onChange={(e)=> setCharForm({ ...charForm, intro: e.target.value })} /></div>
                    <div className="space-y-2">
                      <Label>头像（128×128）</Label>
                      <div className="flex items-center gap-3">
                        <div className="w-14 h-14 rounded bg-slate-200 overflow-hidden flex items-center justify-center">{charForm.avatarUrl ? (<Image src={normalizeImageUrl(charForm.avatarUrl)} alt="avatar" width={56} height={56} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}</div>
                        <div className="flex gap-2">
                          <Dialog open={charAvatarOpen} onOpenChange={setCharAvatarOpen}>
                            <DialogTrigger asChild><Button type="button" variant="secondary">上传/裁剪</Button></DialogTrigger>
                            <DialogContent className="max-w-[720px]"><DialogHeader><DialogTitle>裁剪头像</DialogTitle></DialogHeader><ImageCropper aspect={1} targetWidth={128} targetHeight={128} value={charForm.avatarUrl} onChange={(data)=>{ setCharForm({ ...charForm, avatarUrl: data }); setCharAvatarOpen(false); }} label="上传并裁剪头像（导出为 128×128）" /></DialogContent>
                          </Dialog>
                          {!charForm.avatarUrl?.startsWith('/uploads/') && charForm.avatarUrl?.startsWith('data:') && (
                            <Button type="button" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(charForm.avatarUrl!, 'avatar'); setCharForm({ ...charForm, avatarUrl: url }); toast.success('头像已上传'); } catch(e){ toast.error(getError(e, '上传失败')); } }}>上传到服务器</Button>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>立绘（512×768）</Label>
                      <div className="flex items-center gap-3">
                        <div className="w-20 h-28 rounded bg-slate-200 overflow-hidden flex items-center justify-center">{charForm.cardUrl ? (<Image src={normalizeImageUrl(charForm.cardUrl)} alt="card" width={80} height={112} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}</div>
                        <div className="flex gap-2">
                          <Dialog open={charCardOpen} onOpenChange={setCharCardOpen}>
                            <DialogTrigger asChild><Button type="button" variant="secondary">上传/裁剪</Button></DialogTrigger>
                            <DialogContent className="max-w-[820px]"><DialogHeader><DialogTitle>裁剪立绘</DialogTitle></DialogHeader><ImageCropper aspect={2/3} targetWidth={512} targetHeight={768} value={charForm.cardUrl} onChange={(data)=>{ setCharForm({ ...charForm, cardUrl: data }); setCharCardOpen(false); }} label="上传并裁剪立绘（导出为 512×768）" /></DialogContent>
                          </Dialog>
                          {!charForm.cardUrl?.startsWith('/uploads/') && charForm.cardUrl?.startsWith('data:') && (
                            <Button type="button" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(charForm.cardUrl!, 'card'); setCharForm({ ...charForm, cardUrl: url }); toast.success('立绘已上传'); } catch(e){ toast.error(getError(e, '上传失败')); } }}>上传到服务器</Button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {statDefs.map(({k,label})=> (
                      <div className="space-y-1" key={k}><Label>{label}</Label><Input type="number" value={charForm[k]} onChange={(e)=> updateCharStat(k, Number(e.target.value||0))} /></div>
                    ))}
                  </div>
                  <div className="text-xs text-muted-foreground">要求：属性点总和必须为 650。</div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={()=> setOpenCharDlg(false)}>取消</Button>
                    <Button onClick={async()=>{
                      try {
                        const sum = charForm.hp + charForm.attack + charForm.defense + charForm.speed + charForm.crit + charForm.critDamage + charForm.luck + charForm.wisdom + charForm.stamina;
                        if (sum !== 650) { toast.error(`属性点总和必须为 650（当前: ${sum}）`); return; }
                        if (editingChar) {
                          await client.request(gql`mutation($id:ID!,$input:UpdateCharacterInput!){ updateCharacter(id:$id,input:$input){ id } }`, { id: editingChar.id, input: { ...charForm, intro: charForm.intro||null, avatarUrl: charForm.avatarUrl||null, cardUrl: charForm.cardUrl||null } });
                          toast.success('已保存');
                        } else {
                          await client.request(gql`mutation($input:AddCharacterInput!){ addCharacter(input:$input){ id } }`, { input: { ...charForm, intro: charForm.intro||null, avatarUrl: charForm.avatarUrl||null, cardUrl: charForm.cardUrl||null, scriptId: script?.id } });
                          toast.success('已创建');
                        }
                        setOpenCharDlg(false);
                        await load();
                      } catch(e){ toast.error(getError(e, '保存失败')); }
                    }}>保存</Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>职业</TableHead>
              <TableHead className="w-28 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {characters.map(ch => (
              <TableRow key={ch.id}>
                <TableCell>{ch.name}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{ch.classKey}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={()=>{ setEditingChar(ch); setCharForm({ classKey: ch.classKey, name: ch.name, intro: ch.intro||'', avatarUrl: ch.avatarUrl||'', cardUrl: ch.cardUrl||'', hp: ch.hp, attack: ch.attack, defense: ch.defense, speed: ch.speed, crit: ch.crit, critDamage: ch.critDamage, luck: ch.luck, wisdom: ch.wisdom, stamina: ch.stamina }); setOpenCharDlg(true); }}>编辑</Button>
                    <Button size="sm" variant="destructive" onClick={()=> setConfirmDel({ type:'character', id: ch.id, name: ch.name })}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {characters.length===0 && (
              <TableRow><TableCell colSpan={3}><div className="p-3 text-sm text-muted-foreground">暂无角色</div></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
        </TabsContent>

        <TabsContent value="action">
      {/* 行动事件（使用全局大类，仅选择，不展示/管理） */}
      <div className="rounded border overflow-hidden">
        <div className="p-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="font-medium">行动事件</div>
          <div className="flex items-center gap-2">
            <Select value={(catKey && catKey.length>0) ? catKey : 'all'} onValueChange={(v)=> setCatKey(v==='all' ? '' : v)}>
              <SelectTrigger className="w-[240px]"><SelectValue placeholder="选择大类" /></SelectTrigger>
              <SelectContent>
                <SelectItem key="all" value="all">全部</SelectItem>
                {FIXED_CATS.map(c => (<SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="secondary" onClick={()=>{
              if (!catKey) { toast.info('请先选择一个大类'); return; }
              setEvEditing(null);
              setEvForm({ name:'', intro:'', imageUrl:'', effect:'{"attrs":{}}', conditions:'{"requireCoins":0,"requireItems":[]}', refreshProbability:0, enabled:true });
              setEvOpen(true);
            }}>新增事件</Button>
          </div>
        </div>
        {/* 编辑事件弹窗 */}
        <Dialog open={evOpen} onOpenChange={setEvOpen}>
          <DialogContent size="wide" className="sm:max-w-[1100px]">
            <DialogHeader>
              <DialogTitle>{evEditing ? '编辑事件' : '新增事件'}</DialogTitle>
              <DialogDescription className="sr-only">设置事件的效果、条件、刷新概率等</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col xl:flex-row gap-6 max-h-[70vh] overflow-hidden">
              {/* 左侧主区域 */}
              <div className="flex-1 overflow-auto pr-1 space-y-6">
                <section className="space-y-4">
                  <div className="text-xs font-semibold text-muted-foreground tracking-wide">基础信息</div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1">
                      <Label>名称</Label>
                      <Input value={evForm.name} onChange={(e)=> setEvForm({ ...evForm, name: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>刷新概率（0-100，%）</Label>
                      <Input type="number" min={0} max={100} value={evForm.refreshProbability}
                        onChange={(e)=> setEvForm({ ...evForm, refreshProbability: Math.max(0, Math.min(100, Math.floor(Number(e.target.value)||0))) })} />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <Label>简介</Label>
                      <Input value={evForm.intro} onChange={(e)=> setEvForm({ ...evForm, intro: e.target.value })} />
                    </div>
                  </div>
                </section>
                <section className="space-y-4">
                  <div className="text-xs font-semibold text-muted-foreground tracking-wide">分类配置</div>
                  {catKey === 'shop' && (
                    <div className="space-y-1">
                      <Label>商店配置</Label>
                      <Dialog>
                        <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">打开商店配置</Button></DialogTrigger>
                        <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-[1100px]">
                          <DialogHeader><DialogTitle>编辑商店</DialogTitle></DialogHeader>
                          <div className="mt-2 max-h-[60vh] overflow-y-auto pr-1">
                            <ShopEditor value={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} libItems={items} />
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  )}
                  {catKey === 'combat' && (
                    <div className="space-y-1">
                      <Label>遭遇战配置</Label>
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button type="button" variant="secondary" size="sm">打开遭遇战配置</Button>
                        </DialogTrigger>
                        <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-[1100px]">
                          <DialogHeader><DialogTitle>编辑遭遇战</DialogTitle></DialogHeader>
                          <div className="mt-2 max-h-[60vh] overflow-y-auto pr-1">
                            <CombatEditor value={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} monsters={monsters.map(m=>({ id:m.id, name:m.name }))} />
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  )}
                  {catKey === 'event' && (
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <Label>效果</Label>
                        <EffectEditor value={evForm.effect} onChange={(v)=> setEvForm({ ...evForm, effect: v })} />
                      </div>
                      <div className="space-y-1">
                        <Label>奖励物品（可设概率与数量）</Label>
                        <RewardItemsEditor json={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} libItems={items.map(i=>({ id:i.id, name:i.name, imageUrl:i.imageUrl }))} />
                      </div>
                    </div>
                  )}
                  {(catKey === 'start' || catKey === 'end') && (
                    <div className="text-xs text-muted-foreground">该类目无需额外配置。</div>
                  )}
                </section>
                <section className="space-y-3">
                  <div className="text-xs font-semibold text-muted-foreground tracking-wide">触发条件</div>
                  <QuestConditionEditor
                    value={evForm.conditions}
                    onChange={(json)=> setEvForm({ ...evForm, conditions: json })}
                    items={items.map(i=>({ id: i.id, name: i.name }))}
                    monsters={monsters.map(m=>({ id: m.id, name: m.name }))}
                    map={mapData}
                  />
                </section>
              </div>
              {/* 右侧侧栏 */}
              <div className="w-full xl:w-72 flex-shrink-0 overflow-auto pr-1 space-y-6">
                <section className="space-y-3">
                  <div className="text-xs font-semibold text-muted-foreground tracking-wide">图片</div>
                  <div className="flex items-center gap-3">
                    <div className="w-20 h-20 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                      {evForm.imageUrl ? (<Image src={normalizeImageUrl(evForm.imageUrl)} alt="event" width={80} height={80} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}
                    </div>
                    <div className="flex flex-col gap-2">
                      <Dialog open={evImgOpen} onOpenChange={setEvImgOpen}>
                        <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">上传/裁剪</Button></DialogTrigger>
                        <DialogContent className="max-w-[720px]">
                          <DialogHeader><DialogTitle>裁剪事件图片</DialogTitle></DialogHeader>
                          <ImageCropper aspect={1} targetWidth={128} targetHeight={128} value={evForm.imageUrl} onChange={(data)=>{ setEvForm({ ...evForm, imageUrl: data }); setEvImgOpen(false); }} label="上传并裁剪（导出为 128×128）" />
                        </DialogContent>
                      </Dialog>
                      {!evForm.imageUrl?.startsWith('/uploads/') && evForm.imageUrl?.startsWith('data:') && (
                        <Button size="sm" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(evForm.imageUrl!, 'image'); setEvForm({ ...evForm, imageUrl: url }); toast.success('图片已上传'); } catch(e){ toast.error(getError(e, '上传失败')); } }}>上传到服务器</Button>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] text-muted-foreground leading-relaxed">推荐尺寸 128×128。未上传到服务器的 base64 将直接保存。</div>
                </section>
                <section className="space-y-3">
                  <div className="text-xs font-semibold text-muted-foreground tracking-wide">启用状态</div>
                  <Button type="button" variant={evForm.enabled? 'default':'secondary'} onClick={()=> setEvForm({ ...evForm, enabled: !evForm.enabled })}>{evForm.enabled? '已启用':'已禁用'}</Button>
                </section>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={()=> setEvOpen(false)}>取消</Button>
              <Button onClick={async()=>{
                try { if (evForm.effect) JSON.parse(evForm.effect); } catch { toast.error('Effect 不是合法 JSON'); return; }
                try { if (evForm.conditions) JSON.parse(evForm.conditions); } catch { toast.error('条件不是合法 JSON'); return; }
                try {
                  if (evEditing) {
                    await client.request(gql`mutation($id:ID!,$name:String,$intro:String,$imageUrl:String,$effect:String,$conditions:String,$refreshProbability:Int,$enabled:Boolean){ updateActionEvent(id:$id,name:$name,intro:$intro,imageUrl:$imageUrl,effect:$effect,conditions:$conditions,refreshProbability:$refreshProbability,enabled:$enabled){ id } }`, {
                      id: evEditing.id,
                      name: evForm.name || null,
                      intro: evForm.intro || null,
                      imageUrl: evForm.imageUrl || null,
                      effect: evForm.effect || '{}',
                      conditions: evForm.conditions || null,
                      refreshProbability: Math.max(0, Math.min(100, Number(evForm.refreshProbability||0))),
                      enabled: !!evForm.enabled,
                    });
                    toast.success('已保存');
                  } else {
                    if (!catKey) { toast.info('请先选择一个大类'); return; }
                    await client.request(gql`mutation($key:String!,$name:String!,$intro:String,$imageUrl:String,$effect:String!,$conditions:String,$refreshProbability:Int,$sid:String){ addActionEvent(categoryKey:$key, name:$name, intro:$intro, imageUrl:$imageUrl, effect:$effect, conditions:$conditions, refreshProbability:$refreshProbability, scriptId:$sid){ id } }`, {
                      key: catKey,
                      name: evForm.name,
                      intro: evForm.intro || null,
                      imageUrl: evForm.imageUrl || null,
                      effect: evForm.effect || '{}',
                      conditions: evForm.conditions || null,
                      refreshProbability: Math.max(0, Math.min(100, Number(evForm.refreshProbability||0))),
                      sid: script?.id,
                    });
                    toast.success('已创建');
                  }
                  setEvOpen(false); setEvEditing(null);
                  await load();
                } catch(e){ toast.error(getError(e, '保存失败')); }
              }}>保存</Button>
            </div>
          </DialogContent>
        </Dialog>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>刷新概率</TableHead>
              <TableHead className="w-36">启用</TableHead>
              <TableHead className="w-28 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events
              .filter(ev => !catKey || cats.find(c => c.key===catKey)?.id === ev.categoryId)
              .map(ev => (
              <TableRow key={ev.id}>
                <TableCell className="font-medium">{ev.name}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{ev.refreshProbability}%</TableCell>
                <TableCell>
                  <Button size="sm" variant={ev.enabled ? 'default' : 'secondary'} onClick={async()=>{
                    try { await client.request(gql`mutation($id:ID!,$enabled:Boolean){ updateActionEvent(id:$id, enabled:$enabled){ id } }`, { id: ev.id, enabled: !ev.enabled }); toast.success('已更新'); await load(); }
                    catch(e){ toast.error(getError(e, '更新失败')); }
                  }}>{ev.enabled ? '已启用' : '已禁用'}</Button>
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={()=>{
                      const cat = cats.find(c=> c.id === ev.categoryId);
                      setEvEditing(ev);
                      setEvForm({
                        name: ev.name,
                        intro: ev.intro || '',
                        imageUrl: ev.imageUrl || '',
                        effect: ev.effect || '{}',
                        conditions: ev.conditions || '{"requireCoins":0,"requireItems":[]}',
                        refreshProbability: Math.max(0, Number(ev.refreshProbability||0)),
                        enabled: !!ev.enabled,
                      });
                      setEvOpen(true);
                      if (cat && catKey !== cat.key) setCatKey(cat.key);
                    }}>编辑</Button>
                    <Button size="sm" variant="destructive" onClick={()=> setConfirmDel({ type:'event', id: ev.id, name: ev.name })}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {events.length===0 && (
              <TableRow><TableCell colSpan={4}><div className="p-3 text-sm text-muted-foreground">暂无事件</div></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
        </TabsContent>
      </Tabs>
      {/* 统一删除确认弹窗 */}
      <AlertDialog open={!!confirmDel} onOpenChange={(o)=>{ if(!o) setConfirmDel(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除</AlertDialogTitle>
            <AlertDialogDescription>
              确定要删除「{confirmDel?.name || '此项'}」吗？此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={()=> setConfirmDel(null)}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={async ()=>{
                if (!confirmDel) return;
                try {
                  if (confirmDel.type === 'quest') {
                    await client.request(gql`mutation($id:ID!){ deleteQuest(id:$id) }`, { id: confirmDel.id });
                  } else if (confirmDel.type === 'item') {
                    await client.request(gql`mutation($id:ID!){ deleteItem(id:$id) }`, { id: confirmDel.id });
                  } else if (confirmDel.type === 'monster') {
                    await client.request(gql`mutation($id:ID!){ deleteMonster(id:$id) }`, { id: confirmDel.id });
                  } else if (confirmDel.type === 'class') {
                    await client.request(gql`mutation($key:String!){ deleteClass(key:$key) }`, { key: confirmDel.id });
                  } else if (confirmDel.type === 'character') {
                    await client.request(gql`mutation($id:ID!){ deleteCharacter(id:$id) }`, { id: confirmDel.id });
                  } else if (confirmDel.type === 'event') {
                    await client.request(gql`mutation($id:ID!){ deleteActionEvent(id:$id) }`, { id: confirmDel.id });
                  }
                  toast.success('已删除');
                  setConfirmDel(null);
                  await load();
                } catch(e){ toast.error(getError(e, '删除失败')); }
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
