"use client";
import { useEffect, useMemo, useState } from 'react';
import { GraphQLClient, gql } from 'graphql-request';
import { getGraphqlUrl, normalizeImageUrl } from '@/lib/env';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { ImageCropper } from '@/components/ui/image-cropper';
import { uploadBase64 } from '@/lib/upload';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MoreVertical } from 'lucide-react';
import { toast } from 'sonner';
import Image from 'next/image';

const client = new GraphQLClient(getGraphqlUrl());

// -----------------------------
// Shared/simple types for Admin
// -----------------------------
type GqlClass = { key: string; name: string; desc?: string | null };
type StatKey = 'hp'|'attack'|'defense'|'speed'|'crit'|'critDamage'|'luck'|'wisdom'|'stamina';
type StatsShape = Record<StatKey, number>;
type CharacterFull = {
  id: string;
  classKey: string;
  name: string;
  intro?: string | null;
  avatarUrl?: string | null;
  cardUrl?: string | null;
} & StatsShape;
type Monster = {
  id: string;
  name: string;
  intro?: string | null;
  avatarUrl?: string | null;
  cardUrl?: string | null;
  category?: 'normal'|'elite'|'boss' | string;
  loot?: string | null;
} & StatsShape;
type ActionCategory = { id: string; key: string; name: string; color?: string | null; intro?: string | null; imageUrl?: string | null };
type ActionEvent = { id: string; categoryId: string; name: string; intro?: string | null; imageUrl?: string | null; effect?: string; conditions?: string | null; refreshProbability?: number; enabled?: boolean };

function getErrorMessage(e: unknown, fallback = '操作失败'): string {
  if (e && typeof e === 'object') {
    const anyObj = e as { response?: { errors?: Array<{ message?: string }> } } & { message?: string };
    return anyObj?.response?.errors?.[0]?.message || anyObj?.message || fallback;
  }
  return fallback;
}

type EffectObj = {
  attrs?: Partial<Record<StatKey, number>>;
  coinsDelta?: number;
  actionPointsDelta?: number;
  skipTurns?: number;
  extraTurns?: number;
};

function EffectEditor({ value, onChange }: { value: string; onChange: (json: string) => void }) {
  const stats = ['hp','attack','defense','speed','crit','critDamage','luck','wisdom','stamina'] as const;
  const statLabels: Record<typeof stats[number], string> = {
    hp: '血量',
    attack: '攻击',
    defense: '防御',
    speed: '速度',
    crit: '暴击',
    critDamage: '爆伤',
    luck: '幸运',
    wisdom: '智慧',
    stamina: '体力',
  };
  function parse(): EffectObj {
    try {
      const o = JSON.parse(value || '{}');
      const attrs: Partial<Record<StatKey, number>> = {};
      for (const k of stats) attrs[k] = Number(o?.attrs?.[k] || 0);
      const out: EffectObj = {
        attrs,
        coinsDelta: Number(o?.coinsDelta || 0),
        actionPointsDelta: Number(o?.actionPointsDelta || 0),
        skipTurns: Number(o?.skipTurns || 0),
        extraTurns: Number(o?.extraTurns || 0),
      };
      return out;
    } catch { return { attrs: {}, coinsDelta: 0, actionPointsDelta: 0, skipTurns: 0, extraTurns: 0 }; }
  }
  const obj = parse();
  function update(next: EffectObj) {
    onChange(JSON.stringify(next));
  }
  function setAttr(key: typeof stats[number], v: number) {
    const next: EffectObj = { ...obj, attrs: { ...(obj.attrs||{}), [key]: v } };
    update(next);
  }
  function setField(key: Exclude<keyof EffectObj,'attrs'>, v: number) {
    const next = { ...obj, [key]: v } as EffectObj;
    update(next);
  }
  // 合并回合：由 skipTurns/extraTurns 计算/设置
  const turnsDelta = Number(obj.extraTurns || 0) - Number(obj.skipTurns || 0);
  function setTurnsDelta(v: number) {
    const next: EffectObj = { ...obj, skipTurns: v < 0 ? -v : 0, extraTurns: v > 0 ? v : 0 };
    update(next);
  }
  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">效果编辑</div>
      <div className="rounded border">
        <div className="p-2 text-xs text-muted-foreground">属性变化（可正可负）</div>
        <div className="p-2 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {stats.map((k) => (
            <div key={k} className="space-y-1">
              <Label>{statLabels[k]}</Label>
              <div className="flex gap-2 items-center">
                <Select value={(Number(obj.attrs?.[k]||0) >= 0 ? '+' : '-')}
                  onValueChange={(sgn)=>{
                    const cur = Number(obj.attrs?.[k]||0);
                    const mag = Math.abs(cur);
                    setAttr(k, (sgn === '+' ? 1 : -1) * mag);
                  }}>
                  <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="+">+</SelectItem>
                    <SelectItem value="-">-</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  className="w-24"
                  value={String(Math.abs(Number(obj.attrs?.[k]||0)))}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D+/g, '');
                    const mag = digits ? parseInt(digits, 10) : 0;
                    const sign = Number(obj.attrs?.[k]||0) >= 0 ? 1 : -1;
                    setAttr(k, sign * mag);
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="rounded border">
        <div className="p-2 text-xs text-muted-foreground">其他效果</div>
        <div className="p-2 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
      {/* 星币变化 */}
          {(() => {
            const cur = Number(obj.coinsDelta || 0);
            const sign = cur >= 0 ? '+' : '-';
            const mag = Math.abs(cur);
            return (
              <div className="space-y-1">
        <Label>星币变化</Label>
                <div className="flex gap-2 items-center">
                  <Select value={sign} onValueChange={(sgn)=>{ const v = (sgn === '+' ? 1 : -1) * mag; setField('coinsDelta', v); }}>
                    <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="+">+</SelectItem>
                      <SelectItem value="-">-</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24"
                    value={String(mag)}
                    onChange={(e)=>{ const d=e.target.value.replace(/\D+/g,''); const m=d?parseInt(d,10):0; const s=(Number(obj.coinsDelta||0)>=0)?1:-1; setField('coinsDelta', s*m); }} />
                </div>
              </div>
            );
          })()}
          {/* 行动点变化 */}
          {(() => {
            const cur = Number(obj.actionPointsDelta || 0);
            const sign = cur >= 0 ? '+' : '-';
            const mag = Math.abs(cur);
            return (
              <div className="space-y-1">
                <Label>行动点变化</Label>
                <div className="flex gap-2 items-center">
                  <Select value={sign} onValueChange={(sgn)=>{ const v = (sgn === '+' ? 1 : -1) * mag; setField('actionPointsDelta', v); }}>
                    <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="+">+</SelectItem>
                      <SelectItem value="-">-</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24"
                    value={String(mag)}
                    onChange={(e)=>{ const d=e.target.value.replace(/\D+/g,''); const m=d?parseInt(d,10):0; const s=(Number(obj.actionPointsDelta||0)>=0)?1:-1; setField('actionPointsDelta', s*m); }} />
                </div>
              </div>
            );
          })()}
          {/* 回合变化（合并跳过/额外） */}
          {(() => {
            const cur = Number(turnsDelta || 0);
            const sign = cur >= 0 ? '+' : '-';
            const mag = Math.abs(cur);
            return (
              <div className="space-y-1">
                <Label>回合变化</Label>
                <div className="flex gap-2 items-center">
                  <Select value={sign} onValueChange={(sgn)=>{ const v = (sgn === '+' ? 1 : -1) * mag; setTurnsDelta(v); }}>
                    <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="+">+</SelectItem>
                      <SelectItem value="-">-</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input type="text" inputMode="numeric" pattern="[0-9]*" className="w-24"
                    value={String(mag)}
                    onChange={(e)=>{ const d=e.target.value.replace(/\D+/g,''); const m=d?parseInt(d,10):0; const s=(Number(turnsDelta||0)>=0)?1:-1; setTurnsDelta(s*m); }} />
                </div>
              </div>
            );
          })()}
        </div>
      </div>
      <div className="rounded border p-2">
        <div className="text-xs text-muted-foreground mb-1">预览</div>
        <ul className="text-sm list-disc pl-5 space-y-0.5">
          {Object.entries(obj.attrs||{}).filter(([,v]) => Number(v) !== 0).map(([k,v]) => (
            <li key={k} className={Number(v) >= 0 ? 'text-emerald-600' : 'text-red-600'}>{statLabels[k as keyof typeof statLabels]} {Number(v) >= 0 ? `+${v}` : v}</li>
          ))}
          {Number(obj.coinsDelta) !== 0 && (
            <li className={Number(obj.coinsDelta) >= 0 ? 'text-emerald-600' : 'text-red-600'}>星币 {Number(obj.coinsDelta) >= 0 ? `+${obj.coinsDelta}` : obj.coinsDelta}</li>
          )}
          {Number(obj.actionPointsDelta) !== 0 && (
            <li className={Number(obj.actionPointsDelta) >= 0 ? 'text-emerald-600' : 'text-red-600'}>行动点 {Number(obj.actionPointsDelta) >= 0 ? `+${obj.actionPointsDelta}` : obj.actionPointsDelta}</li>
          )}
          {Number(turnsDelta) !== 0 && (
            <li className={Number(turnsDelta) > 0 ? 'text-emerald-600' : 'text-red-600'}>回合 {Number(turnsDelta) > 0 ? `+${turnsDelta}` : turnsDelta}</li>
          )}
          {Object.values(obj.attrs||{}).every(v => Number(v) === 0) && Number(obj.coinsDelta||0)===0 && Number(obj.actionPointsDelta||0)===0 && Number(obj.skipTurns||0)===0 && Number(obj.extraTurns||0)===0 && (
            <li className="text-muted-foreground">无效果（全部为 0）</li>
          )}
        </ul>
        <div className="mt-2">
          <Button size="sm" variant="outline" onClick={() => onChange(JSON.stringify({ attrs: {}, coinsDelta: 0, actionPointsDelta: 0, skipTurns: 0, extraTurns: 0 }))}>重置为零</Button>
        </div>
      </div>
  {/* 移除可用字段提示 */}
    </div>
  );
}

// 条件编辑器：使用剧本同款布局
type ItemBrief = { id: string; name: string; imageUrl?: string | null };

// 条件编辑器（对齐剧本页布局，逻辑不变：仅星币与物品）
function QuestConditionEditor({ value, onChange, items }:{ value?: string | null; onChange: (json: string)=>void; items: Array<{ id: string; name: string }> }){
  type Cond = {
    requireCoins?: number;
    requireItems?: Array<{ itemId: string; count: number; name?: string }>;
  };
  function parse(): Cond { try { const o = JSON.parse(String(value||'{}')); if (o && typeof o==='object') return o as Cond; } catch {} return {}; }
  const obj = parse();
  const coins = Math.max(0, Math.floor(Number(obj.requireCoins || 0)));
  const reqItems = Array.isArray(obj.requireItems) ? obj.requireItems.map(r=>({ itemId: String(r.itemId||''), count: Math.max(1, Math.floor(Number(r.count||1))), name: r.name })) : [];
  function save(patch: Partial<Cond>){ const next = { ...obj, ...patch }; onChange(JSON.stringify(next)); }

  const [coinsOpen, setCoinsOpen] = useState(false);
  const [itemsOpen, setItemsOpen] = useState(false);

  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {/* 星币 */}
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
        {/* 物品 */}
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
      </div>
    </div>
  );
}

// 物品管理
function ItemManager() {
  type GqlItem = { id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number };
  const [items, setItems] = useState<GqlItem[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<GqlItem | null>(null);
  const [form, setForm] = useState<{ name: string; type: string; imageUrl?: string; effect: string; basePrice: number }>({ name: '', type: 'consumable', imageUrl: '', effect: '{"attrs":{}}', basePrice: 0 });
  const [imgOpen, setImgOpen] = useState(false);

  useEffect(() => { (async()=>{ const data = await client.request<{ items: GqlItem[] }>(gql`{ items(globalOnly:true) { id name type imageUrl effect basePrice } }`); setItems(data.items); })(); }, []);

  function typeLabel(t: string) {
  const map: Record<string, string> = { consumable: '道具', weapon: '武器', armor: '防具' };
    return map[t] || t;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">物品库</div>
        <div className="flex gap-2">
          <Input placeholder="搜索名称/类型…" className="w-56" value={q} onChange={(e)=> setQ(e.target.value)} />
          <Button onClick={()=>{ setEditing(null); setForm({ name: '', type: 'consumable', imageUrl: '', effect: '{"attrs":{}}', basePrice: 0 }); setOpen(true); }}>新增物品</Button>
        </div>
      </div>
      <div className="rounded border divide-y">
        {items.filter(it => {
          const s = q.trim().toLowerCase();
          if (!s) return true;
          return it.name.toLowerCase().includes(s) || it.type.toLowerCase().includes(s);
        }).map(it => (
          <div key={it.id} className="p-2 flex items-center gap-3">
            {it.imageUrl ? <Image src={normalizeImageUrl(it.imageUrl)} alt={it.name} width={40} height={40} className="rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
            <div className="flex-1">
              <div className="font-medium">{it.name} <span className="text-xs text-muted-foreground">[{typeLabel(it.type)}]</span></div>
              {/* 隐藏 effect JSON 防止过长挤压布局 */}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="更多操作"><MoreVertical className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={()=>{ setEditing(it); setForm({ name: it.name, type: it.type, imageUrl: it.imageUrl || '', effect: it.effect || '{"attrs":{}}', basePrice: Math.max(0, Number(it.basePrice||0)) }); setOpen(true); }}>编辑</DropdownMenuItem>
                <DropdownMenuItem onClick={async()=>{ try { await client.request(gql`mutation($id:ID!){ deleteItem(id:$id) }`, { id: it.id }); toast.success('已删除'); const data = await client.request<{ items: GqlItem[] }>(gql`{ items(globalOnly:true) { id name type imageUrl effect basePrice } }`); setItems(data.items); } catch(e){ toast.error(getErrorMessage(e, '删除失败')); } }}>删除</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
        {items.length === 0 && (<div className="p-4 text-sm text-muted-foreground">暂无物品</div>)}
      </div>

      <Dialog open={open} onOpenChange={(o)=>{ setOpen(o); if (!o) setEditing(null); }}>
        <DialogContent size="wide" className="sm:max-w-[1100px]">
          <DialogHeader><DialogTitle>{editing ? '编辑物品' : '新增物品'}</DialogTitle></DialogHeader>
          <div className="flex flex-col xl:flex-row gap-6 max-h-[70vh] overflow-hidden">
            {/* 左侧主内容 */}
            <div className="flex-1 overflow-auto pr-1 space-y-6">
              <section className="space-y-4">
                <div className="text-xs font-semibold text-muted-foreground tracking-wide">基础信息</div>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1 col-span-1 lg:col-span-2">
                    <Label>名称</Label>
                    <Input value={form.name} onChange={(e)=> setForm({ ...form, name: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label>基础价格（购买价）</Label>
                    <Input type="number" min={0} value={form.basePrice} onChange={(e)=> setForm({ ...form, basePrice: Math.max(0, Math.floor(Number(e.target.value||0))) })} />
                  </div>
                  <div className="space-y-1 col-span-1 lg:col-span-3">
                    <Label>类型 / 子部位</Label>
                    <div className="flex flex-wrap gap-2">
                      <Select value={form.type && form.type.startsWith('armor:') ? 'armor' : (form.type||'consumable')} onValueChange={(v)=> {
                        if (v === 'armor') {
                          setForm({ ...form, type: form.type && form.type.startsWith('armor:') ? form.type : 'armor:body' });
                        } else {
                          setForm({ ...form, type: v });
                        }
                      }}>
                        <SelectTrigger className="w-44"><SelectValue placeholder="选择类型" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="consumable">道具</SelectItem>
                          <SelectItem value="weapon">武器</SelectItem>
                          <SelectItem value="armor">防具</SelectItem>
                        </SelectContent>
                      </Select>
                      {form.type?.startsWith('armor:') && (
                        <Select value={form.type} onValueChange={(v)=> setForm({ ...form, type: v })}>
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
                <EffectEditor value={form.effect} onChange={(json)=> setForm({ ...form, effect: json })} />
              </section>
            </div>
            {/* 右侧侧栏 */}
            <div className="w-full xl:w-72 flex-shrink-0 overflow-auto pr-1 space-y-6">
              <section className="space-y-3">
                <div className="text-xs font-semibold text-muted-foreground tracking-wide">图片</div>
                <div className="flex items-center gap-3">
                  <div className="w-20 h-20 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                    {form.imageUrl ? (<Image src={normalizeImageUrl(form.imageUrl)} alt="item" width={80} height={80} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}
                  </div>
                  <div className="flex flex-col gap-2">
                    <Dialog open={imgOpen} onOpenChange={setImgOpen}>
                      <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">上传/裁剪</Button></DialogTrigger>
                      <DialogContent className="max-w-[720px]">
                        <DialogHeader><DialogTitle>裁剪道具图片</DialogTitle></DialogHeader>
                        <ImageCropper aspect={1} targetWidth={128} targetHeight={128} value={form.imageUrl} onChange={(data)=>{ setForm({ ...form, imageUrl: data }); setImgOpen(false); }} label="上传并裁剪（导出为 128×128）" />
                      </DialogContent>
                    </Dialog>
                    {!form.imageUrl?.startsWith('/uploads/') && form.imageUrl?.startsWith('data:') && (
                      <Button size="sm" variant="outline" onClick={async()=>{ try { const url = await uploadBase64(form.imageUrl!, 'image'); setForm({ ...form, imageUrl: url }); toast.success('图片已上传'); } catch(e){ toast.error(getErrorMessage(e, '上传失败')); } }}>上传到服务器</Button>
                    )}
                  </div>
                </div>
                <div className="text-[11px] text-muted-foreground leading-relaxed">建议尺寸 128×128 PNG/JPEG。未上传到服务器的 base64 将直接保存。</div>
              </section>
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={()=> setOpen(false)}>取消</Button>
            <Button onClick={async()=>{
              try { JSON.parse(form.effect || '{}'); } catch { toast.error('Effect 不是合法 JSON'); return; }
              try {
                if (editing) {
                  await client.request(gql`mutation($input:UpdateItemInput!){ updateItem(input:$input){ id } }`, { input: { id: editing.id, name: form.name, type: form.type, imageUrl: form.imageUrl || null, effect: form.effect, basePrice: Math.max(0, Number(form.basePrice||0)) } });
                } else {
                  await client.request(gql`mutation($input:AddItemInput!){ addItem(input:$input){ id } }`, { input: { name: form.name, type: form.type, imageUrl: form.imageUrl || null, effect: form.effect, basePrice: Math.max(0, Number(form.basePrice||0)) } });
                }
                toast.success('已保存'); setOpen(false); setEditing(null); { const data = await client.request<{ items: GqlItem[] }>(gql`{ items(globalOnly:true) { id name type imageUrl effect basePrice } }`); setItems(data.items); }
              } catch (e) { toast.error(getErrorMessage(e, '保存失败')); }
            }} disabled={!form.name || !form.type}>保存</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MonsterLootEditor({ value, onChange }: { value: Array<{ itemId: string; name?: string; chance?: number; min?: number; max?: number; imageUrl?: string }>; onChange: (v: Array<{ itemId: string; name?: string; chance?: number; min?: number; max?: number; imageUrl?: string }>) => void }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lib, setLib] = useState<Array<{ id: string; name: string; type: string; imageUrl?: string | null }>>([]);
  const [q, setQ] = useState('');
  return (
    <div className="space-y-3">
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <div className="flex gap-2">
          <DialogTrigger asChild>
            <Button type="button" variant="secondary" onClick={async()=>{ const d = await client.request<{ items: Array<{ id: string; name: string; type: string; imageUrl?: string | null }> }>(gql`{ items(globalOnly:true) { id name type imageUrl } }`); setLib(d.items); setPickerOpen(true); }}>从物品库选择…</Button>
          </DialogTrigger>
          <Input className="w-64" placeholder="搜索已选…" value={q} onChange={(e)=> setQ(e.target.value)} />
        </div>
        <DialogContent className="max-w-[900px]">
          <DialogHeader><DialogTitle>选择掉落</DialogTitle></DialogHeader>
          <div className="border rounded divide-y max-h-[420px] overflow-auto">
            {lib.filter(it=>{ const s=q.trim().toLowerCase(); if(!s) return true; return it.name.toLowerCase().includes(s)||it.type.toLowerCase().includes(s); }).map(it => (
              <div key={it.id} className="p-2 flex items-center gap-3">
                {it.imageUrl ? <Image src={normalizeImageUrl(it.imageUrl)} alt={it.name} width={40} height={40} className="rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
                <div className="flex-1"><div className="font-medium">{it.name} <span className="text-xs text-muted-foreground">[{it.type}]</span></div></div>
                <Button size="sm" onClick={()=>{ const next=[...value, { itemId: it.id, name: it.name, chance: 1, min: 1, max: 1, imageUrl: it.imageUrl || undefined }]; onChange(next); }}>加入</Button>
              </div>
            ))}
            {lib.length===0 && (<div className="p-4 text-sm text-muted-foreground">暂无物品</div>)}
          </div>
        </DialogContent>
      </Dialog>

      <div className="rounded border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead className="w-16">图</TableHead>
              <TableHead>名称</TableHead>
              <TableHead className="w-28">概率</TableHead>
              <TableHead className="w-24">最少</TableHead>
              <TableHead className="w-24">最多</TableHead>
              <TableHead className="text-right w-24">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {value.filter(r=>{ const s=q.trim().toLowerCase(); if(!s) return true; return (r.name||'').toLowerCase().includes(s); }).map((row, idx) => (
              <TableRow key={`${row.itemId}-${idx}`}>
                <TableCell>
                  {row.imageUrl ? <Image src={normalizeImageUrl(row.imageUrl)} alt={row.name||''} width={32} height={32} className="rounded object-cover" /> : <div className="w-8 h-8 rounded bg-slate-200" />}
                </TableCell>
                <TableCell>
                  <div className="max-w-[240px] truncate" title={row.name||row.itemId}>{row.name || row.itemId}</div>
                </TableCell>
                <TableCell>
                  <Input type="number" min={0} max={1} step="0.01" value={row.chance ?? 1} onChange={(e)=>{ const v=[...value]; v[idx] = { ...v[idx], chance: Math.max(0, Math.min(1, Number(e.target.value||0))) }; onChange(v); }} className="w-24" />
                </TableCell>
                <TableCell>
                  <Input type="number" min={1} value={row.min ?? 1} onChange={(e)=>{ const v=[...value]; const n=Math.max(1, Math.floor(Number(e.target.value||1))); v[idx] = { ...v[idx], min: n, max: Math.max(n, Number(v[idx].max||n)) }; onChange(v); }} className="w-20" />
                </TableCell>
                <TableCell>
                  <Input type="number" min={row.min ?? 1} value={row.max ?? row.min ?? 1} onChange={(e)=>{ const v=[...value]; const n=Math.max(v[idx].min||1, Math.floor(Number(e.target.value||1))); v[idx] = { ...v[idx], max: n }; onChange(v); }} className="w-20" />
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={()=> onChange(value.filter((_,i)=> i!==idx))}>删除</Button>
                </TableCell>
              </TableRow>
            ))}
            {value.length===0 && (
              <TableRow><TableCell className="p-4 text-sm text-muted-foreground" colSpan={6}>暂无掉落，点击“从物品库选择…”添加</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function RewardItemsEditor({ json, onChange }: { json: string; onChange: (next: string) => void }) {
  // json 是整个 effect JSON，我们只维护其中的 items 字段
  type RewardRow = { itemId: string; name?: string; imageUrl?: string; chance?: number; min?: number; max?: number };
  function parse(): { items: RewardRow[] } { try { const o = JSON.parse(json||'{}'); const arr = Array.isArray(o.items)? o.items : []; return { items: arr }; } catch { return { items: [] }; } }
  const state = parse();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lib, setLib] = useState<Array<{ id: string; name: string; type: string; imageUrl?: string | null }>>([]);
  const [q, setQ] = useState('');
  function save(next: RewardRow[]) {
    try { const base = JSON.parse(json||'{}'); onChange(JSON.stringify({ ...base, items: next })); } catch { onChange(JSON.stringify({ items: next })); }
  }
  const items = state.items || [];
  return (
    <div className="space-y-3">
      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <div className="flex gap-2">
          <DialogTrigger asChild>
            <Button type="button" variant="secondary" onClick={async()=>{ const d = await client.request<{ items: Array<{ id: string; name: string; type: string; imageUrl?: string | null }> }>(gql`{ items(globalOnly:true) { id name type imageUrl } }`); setLib(d.items); setPickerOpen(true); }}>从物品库选择…</Button>
          </DialogTrigger>
          <Input className="w-64" placeholder="搜索已选…" value={q} onChange={(e)=> setQ(e.target.value)} />
        </div>
        <DialogContent className="max-w-[900px]">
          <DialogHeader><DialogTitle>选择奖励物品</DialogTitle></DialogHeader>
          <div className="border rounded divide-y max-h-[420px] overflow-auto">
            {lib.filter(it=>{ const s=q.trim().toLowerCase(); if(!s) return true; return it.name.toLowerCase().includes(s)||it.type.toLowerCase().includes(s); }).map(it => (
              <div key={it.id} className="p-2 flex items-center gap-3">
                {it.imageUrl ? <Image src={normalizeImageUrl(it.imageUrl)} alt={it.name} width={40} height={40} className="rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
                <div className="flex-1"><div className="font-medium">{it.name} <span className="text-xs text-muted-foreground">[{it.type}]</span></div></div>
                <Button size="sm" onClick={()=>{ const next=[...items, { itemId: it.id, name: it.name, imageUrl: it.imageUrl || undefined, chance: 1, min: 1, max: 1 }]; save(next); }}>加入</Button>
              </div>
            ))}
            {lib.length===0 && (<div className="p-4 text-sm text-muted-foreground">暂无物品</div>)}
          </div>
        </DialogContent>
      </Dialog>

      <div className="rounded border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40">
              <TableHead className="w-16">图</TableHead>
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
                  {row.imageUrl ? <Image src={normalizeImageUrl(row.imageUrl)} alt={row.name||''} width={32} height={32} className="rounded object-cover" /> : <div className="w-8 h-8 rounded bg-slate-200" />}
                </TableCell>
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
              <TableRow><TableCell className="p-4 text-sm text-muted-foreground" colSpan={6}>暂无奖励，点击“从物品库选择…”添加</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

// 工具：安全解析 JSON
function parseJSON<T>(text: string, fallback: T): T {
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

// 固定行动大类 key
const FIXED_CATS = [
  { key: 'start', name: '起点' },
  { key: 'end', name: '终点' },
  { key: 'shop', name: '商店' },
  { key: 'event', name: '奇遇' },
  { key: 'combat', name: '战斗' },
] as const;

// type EffectCfg = ReturnType<typeof JSON.parse>;

// 商店配置编辑器（表格 + 仅价格/概率项，可从物品库选择；不支持直接新增空物品）
function ShopEditor({ value, onChange }: { value: string; onChange: (json: string) => void }) {
  type Item = { id: string; type: 'Potion'|'Weapon'|'Armor'; name: string; price: number; sellPrice?: number; imageUrl?: string; effect?: unknown; chance?: number; min?: number; max?: number };
  type Shop = { shop: { items: Item[] } };
  const cfg = parseJSON<Shop>(value || '{}', { shop: { items: [] } });
  const items = cfg.shop?.items || [];
  const [pickerOpen, setPickerOpen] = useState(false);
  const [libItems, setLibItems] = useState<Array<{ id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number }>>([]);
  const [q, setQ] = useState('');
  function save(nextItems: Item[]) { onChange(JSON.stringify({ shop: { items: nextItems } })); }
  // 首次挂载预取一次物品库以显示基础价与便捷计算 80%
  useEffect(() => { (async()=>{ try{ const d = await client.request<{ items: Array<{ id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number }> }>(gql`{ items(globalOnly:true) { id name type imageUrl effect basePrice } }`); setLibItems(d.items); } catch {} })(); }, []);

  const toItemType = (raw: string): Item['type'] => (raw==='consumable'?'Potion': raw==='weapon'?'Weapon':'Armor');
  const clampInt = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => Math.max(min, Math.min(max, Math.floor(Number(v) || 0)));
  const clamp01 = (v: unknown) => Math.max(0, Math.min(1, Number(v) || 0));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">商店配置</div>
        <div className="flex gap-2">
          <Input className="w-56" placeholder="搜索已选商品…" value={q} onChange={(e)=> setQ(e.target.value)} />
          <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
            <DialogTrigger asChild>
              <Button type="button" variant="secondary" onClick={async()=>{ try{ const d = await client.request<{ items: Array<{ id: string; name: string; type: string; imageUrl?: string | null; effect: string; basePrice: number }> }>(gql`{ items(globalOnly:true) { id name type imageUrl effect basePrice } }`); setLibItems(d.items); setPickerOpen(true);} catch(e){ toast.error(getErrorMessage(e)); } }}>从物品库选择…</Button>
            </DialogTrigger>
            <DialogContent className="max-w-[900px]">
              <DialogHeader><DialogTitle>选择物品加入商店</DialogTitle></DialogHeader>
              <div className="space-y-2">
                <Input placeholder="搜索物品库…" className="w-64" value={q} onChange={(e)=> setQ(e.target.value)} />
                <div className="border rounded divide-y max-h-[420px] overflow-auto">
                  {libItems.filter(it=>{ const s=q.trim().toLowerCase(); if(!s) return true; return it.name.toLowerCase().includes(s)||it.type.toLowerCase().includes(s); }).map(it => (
                    <div key={it.id} className="p-2 flex items-center gap-3">
                      {it.imageUrl ? <Image src={normalizeImageUrl(it.imageUrl)} alt={it.name} width={40} height={40} className="rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
                      <div className="flex-1">
                        <div className="font-medium">{it.name} <span className="text-xs text-muted-foreground">[{it.type}]</span></div>
                        <div className="text-xs text-muted-foreground">基础价：{Math.max(0, Number(it.basePrice||0))} 星币</div>
                      </div>
                      <Button size="sm" onClick={()=>{ try{ const eff = JSON.parse(it.effect||'{}'); const added: Item = { id: it.id, type: toItemType(it.type), name: it.name, price: Math.max(0, Number(it.basePrice||0)), sellPrice: 0, imageUrl: it.imageUrl||undefined, effect: eff, chance: 1, min: 1, max: 1 }; const next: Item[] = [...items, added]; save(next); toast.success('已加入'); } catch{ toast.error('解析物品效果失败'); } }}>加入</Button>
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
              <TableHead className="w-16">图</TableHead>
              <TableHead>名称</TableHead>
              <TableHead className="w-24">类型</TableHead>
              <TableHead className="w-28">基础价</TableHead>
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
                <TableCell>
                  {it.imageUrl ? <Image src={normalizeImageUrl(it.imageUrl)} alt={it.name} width={32} height={32} className="rounded object-cover" /> : <div className="w-8 h-8 rounded bg-slate-200" />}
                </TableCell>
                <TableCell>
                  <div className="max-w-[240px] truncate" title={it.name}>{it.name}</div>
                </TableCell>
                <TableCell>
                  <div className="text-xs text-muted-foreground">{it.type}</div>
                </TableCell>
                <TableCell>
                  <div className="text-xs">{(() => {
                    // 从物品库中找 basePrice 用于展示
                    const meta = libItems.find(x => x.id === it.id);
                    const bp = meta ? Math.max(0, Number(meta.basePrice||0)) : 0;
                    return <span className="tabular-nums">{bp} 星币</span>;
                  })()}</div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Input type="number" value={it.sellPrice ?? 0} onChange={(e)=>{ const ni=[...items]; const v = clampInt(e.target.value, 0); ni[idx] = { ...ni[idx], sellPrice: v }; save(ni); }} className="w-24" />
                    <Button size="sm" variant="outline" onClick={()=>{ const ni=[...items]; const cur=ni[idx]; const meta = libItems.find(x=>x.id===cur.id); const bp = meta ? Math.max(0, Number(meta.basePrice||0)) : 0; ni[idx] = { ...cur, sellPrice: Math.floor(bp * 0.8) }; save(ni); }}>80%</Button>
                  </div>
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
                <TableCell className="text-right">
                  <Button variant="outline" size="sm" onClick={()=> save(items.filter((_,i)=> i!==idx))}>删除</Button>
                </TableCell>
              </TableRow>
            ))}
            {items.length===0 && (
              <TableRow><TableCell className="p-4 text-sm text-muted-foreground" colSpan={9}>暂无商品，点击右上角“从物品库选择…”添加</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

// 战斗/强敌配置编辑器
function CombatEditor({ value, onChange, monsters }: { value: string; onChange: (json: string) => void; monsters: Monster[] }) {
  type Enemy = { monsterId: string; count: number };
  type Combat = { combat: { enemies: Enemy[]; rewardCoinsMin?: number; rewardCoinsMax?: number } };
  const cfg = parseJSON<Combat>(value || '{}', { combat: { enemies: [], rewardCoinsMin: 0, rewardCoinsMax: 0 } });
  const enemies = cfg.combat?.enemies || [];
  function save(nextEnemies: Enemy[], reward?: { min?: number; max?: number }) {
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
    <Button onClick={()=>{ const ne=[...enemies, { monsterId: monsters[0]?.id || '', count: 1 }]; save(ne); }}>添加敌人</Button>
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

function EliteEditor({ value, onChange, monsters }: { value: string; onChange: (json: string) => void; monsters: Monster[] }) {
  type Enemy = { monsterId: string; count: number };
  type Elite = { elite: { enemies: Enemy[]; bossId?: string; bossBoostPercent?: number; rewardCoinsMin?: number; rewardCoinsMax?: number } };
  const cfg = parseJSON<Elite>(value || '{}', { elite: { enemies: [], bossBoostPercent: 20, rewardCoinsMin: 0, rewardCoinsMax: 0 } });
  const elite = cfg.elite || { enemies: [], bossBoostPercent: 20, rewardCoinsMin: 0, rewardCoinsMax: 0 };
  function save(next: Elite['elite']) { onChange(JSON.stringify({ elite: next })); }
  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">首领配置</div>
      {(elite.enemies||[]).map((e, idx) => (
        <div key={idx} className="grid gap-3 sm:grid-cols-3 items-end">
          <div className="space-y-1">
            <Label>小怪</Label>
      <Select value={e.monsterId} onValueChange={(v)=>{ const ne=[...elite.enemies]; ne[idx] = { ...ne[idx], monsterId: v }; save({ ...elite, enemies: ne }); }}>
              <SelectTrigger><SelectValue placeholder="选择怪物" /></SelectTrigger>
              <SelectContent>
        {monsters.map((m)=> <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>数量</Label>
      <Input type="number" min={1} value={e.count} onChange={(ev)=>{ const ne=[...elite.enemies]; ne[idx] = { ...ne[idx], count: Math.max(1, Number(ev.target.value||1)) }; save({ ...elite, enemies: ne }); }} />
          </div>
          <div className="flex justify-end">
      <Button variant="outline" onClick={()=>{ const ne = (elite.enemies||[]).filter((_,i)=>i!==idx); save({ ...elite, enemies: ne }); }}>删除</Button>
          </div>
        </div>
      ))}
    <Button onClick={()=>{ const ne=[...(elite.enemies||[]), { monsterId: monsters[0]?.id || '', count: 1 }]; save({ ...elite, enemies: ne }); }}>添加小怪</Button>
  <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>首领</Label>
      <Select value={elite.bossId || ''} onValueChange={(v)=> save({ ...elite, bossId: v })}>
            <SelectTrigger><SelectValue placeholder="选择首领" /></SelectTrigger>
            <SelectContent>
        {monsters.map((m)=> <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>首领强化（%）</Label>
      <Input type="number" min={0} max={500} value={elite.bossBoostPercent ?? 20} onChange={(e)=> save({ ...elite, bossBoostPercent: Math.max(0, Number(e.target.value||0)) })} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>星币掉落（最小）</Label>
          <Input type="number" min={0} value={elite.rewardCoinsMin ?? 0} onChange={(e)=>{ const v=Math.max(0,Math.floor(Number(e.target.value||0))); save({ ...elite, rewardCoinsMin: v, rewardCoinsMax: Math.max(v, Number(elite.rewardCoinsMax||0)) }); }} />
        </div>
        <div className="space-y-1">
          <Label>星币掉落（最大）</Label>
          <Input type="number" min={elite.rewardCoinsMin ?? 0} value={elite.rewardCoinsMax ?? 0} onChange={(e)=>{ const v=Math.max(elite.rewardCoinsMin||0,Math.floor(Number(e.target.value||0))); save({ ...elite, rewardCoinsMax: v }); }} />
        </div>
      </div>
      <div className="text-xs text-muted-foreground">说明：首领强化将按百分比对其全部属性进行增幅。</div>
    </div>
  );
}

export default function AdminPage() {
  const [classes, setClasses] = useState<GqlClass[]>([]);
  const [form, setForm] = useState({ key: '', name: '', desc: '' });
  const [charForm, setCharForm] = useState({
    classKey: '', name: '', intro: '', avatarUrl: '', cardUrl: '',
    hp: 0, attack: 0, defense: 0, speed: 0, crit: 0, critDamage: 0, luck: 0, wisdom: 0, stamina: 0,
  });
  const [characters, setCharacters] = useState<CharacterFull[]>([]);
  const [filterKey, setFilterKey] = useState<string>('');
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  // 弹窗控制
  const [openAddClass, setOpenAddClass] = useState(false);
  const [openAddCharacter, setOpenAddCharacter] = useState(false);
  // const [openCatDlg, setOpenCatDlg] = useState(false);
  const [openEvDlg, setOpenEvDlg] = useState(false);
  const [confirm, setConfirm] = useState<{ type: 'cat'|'ev'|'monster', id: string, name?: string }|null>(null);
  const [confirmCR, setConfirmCR] = useState<{ type: 'class'|'character', id: string, name?: string }|null>(null);
  // 行动管理
  const [cats, setCats] = useState<ActionCategory[]>([]);
  const [events, setEvents] = useState<ActionEvent[]>([]);
  // const [catForm, setCatForm] = useState({ key: '', name: '', color: '', intro: '', imageUrl: '' });
  const [evForm, setEvForm] = useState({ categoryKey: '', name: '', intro: '', imageUrl: '', effect: '{"attrs":{}}', conditions: '{"requireCoins":0,"requireItems":[]}', refreshProbability: 0 });
  // const [catImgOpen, setCatImgOpen] = useState(false);
  const [evImgOpen, setEvImgOpen] = useState(false);
  // const [editingCat, setEditingCat] = useState<any|null>(null);
  const [editingEv, setEditingEv] = useState<ActionEvent|null>(null);
  const [editingClassKey, setEditingClassKey] = useState<string|undefined>(undefined);
  const [editingCharacter, setEditingCharacter] = useState<CharacterFull|null>(null);
  const [openEvEffectDlg, setOpenEvEffectDlg] = useState(false);
  // 怪物管理
  const [monsters, setMonsters] = useState<Monster[]>([]);
  const [monsterLoot, setMonsterLoot] = useState<Array<{ itemId: string; name?: string; chance?: number; min?: number; max?: number; imageUrl?: string }>>([]);
  type MonsterForm = { name: string; intro: string; avatarUrl: string; cardUrl: string; category: 'normal'|'elite'|'boss' } & StatsShape;
  const [monsterForm, setMonsterForm] = useState<MonsterForm>({ name: '', intro: '', avatarUrl: '', cardUrl: '', category: 'normal', hp: 0, attack: 0, defense: 0, speed: 0, crit: 0, critDamage: 0, luck: 0, wisdom: 0, stamina: 0 });
  const [monsterFilter, setMonsterFilter] = useState<'all'|'normal'|'elite'|'boss'>('all');
  const [openMonsterDlg, setOpenMonsterDlg] = useState(false);
  const [editingMonster, setEditingMonster] = useState<Monster|null>(null);
  const [monsterAvatarOpen, setMonsterAvatarOpen] = useState(false);
  const [monsterCardOpen, setMonsterCardOpen] = useState(false);
  // 物品简表（供条件编辑器使用）
  const [itemsBrief, setItemsBrief] = useState<ItemBrief[]>([]);

  async function fetchClasses() {
    const query = gql`{ classes(globalOnly:true) { key name desc } }`;
    const data = await client.request<{ classes: GqlClass[] }>(query);
    setClasses(data.classes);
  }
  async function fetchCharacters(classKey?: string) {
    const query = gql`query($classKey: String){ characters(classKey: $classKey, globalOnly:true){ id classKey name intro avatarUrl cardUrl hp attack defense speed crit critDamage luck wisdom stamina } }`;
    const data = await client.request<{ characters: CharacterFull[] }>(query, { classKey });
    setCharacters(data.characters);
  }

  useEffect(() => { fetchClasses(); fetchCharacters(); }, []);

  async function fetchCats() {
  const q = gql`{ actionCategories(globalOnly:true) { id key name color intro imageUrl } }`;
    const d = await client.request<{ actionCategories: ActionCategory[] }>(q);
    setCats(d.actionCategories);
  }
  async function fetchEvents(categoryKey?: string) {
  const q = gql`query($categoryKey: String){ actionEvents(categoryKey: $categoryKey, globalOnly:true){ id categoryId name intro imageUrl effect conditions refreshProbability enabled } }`;
    const d = await client.request<{ actionEvents: ActionEvent[] }>(q, { categoryKey });
    setEvents(d.actionEvents);
  }
  useEffect(() => { fetchCats(); fetchEvents(); }, []);
  useEffect(() => { (async()=>{ const q = gql`{ monsters(globalOnly:true) { id name intro avatarUrl cardUrl category loot hp attack defense speed crit critDamage luck wisdom stamina } }`; const d = await client.request<{ monsters: Monster[] }>(q); setMonsters(d.monsters); })(); }, []);
  // 预取物品简表供条件编辑器的选择器使用
  useEffect(() => { (async()=>{ try { const d = await client.request<{ items: ItemBrief[] }>(gql`{ items(globalOnly:true) { id name imageUrl } }`); setItemsBrief(d.items); } catch { /* ignore */ } })(); }, []);

  async function addClass() {
    const mutation = gql`mutation($input: AddClassInput!) { addClass(input: $input) { key name desc } }`;
    await client.request(mutation, { input: form });
    setForm({ key: '', name: '', desc: '' });
    fetchClasses();
  }

  async function saveClass() {
    if (!editingClassKey) return addClass();
    const mutation = gql`mutation($input: UpdateClassInput!){ updateClass(input:$input){ key } }`;
    await client.request(mutation, { input: { key: editingClassKey, name: form.name || null, desc: form.desc || null } });
    setEditingClassKey(undefined);
    setForm({ key: '', name: '', desc: '' });
    fetchClasses();
  }

  const isServerUrl = (u?: string | null) => !!u && !u.startsWith('data:') && (/^https?:\/\//i.test(u) || u.startsWith('/uploads/'));

  async function addCharacter() {
    const sum = charForm.hp + charForm.attack + charForm.defense + charForm.speed + charForm.crit + charForm.critDamage + charForm.luck + charForm.wisdom + charForm.stamina;
  if (sum !== 650) { toast.error(`属性点总和必须为 650（当前: ${sum}）`); return; }
    if (!isServerUrl(charForm.avatarUrl) || !isServerUrl(charForm.cardUrl)) {
  toast.info('请先点击“上传到服务器”，确保头像与立绘为服务器URL');
      return;
    }
    const mutation = gql`mutation($input: AddCharacterInput!) { addCharacter(input: $input) { id name classKey } }`;
    try {
      await client.request(mutation, { input: { ...charForm, intro: charForm.intro || null, avatarUrl: charForm.avatarUrl || null, cardUrl: charForm.cardUrl || null } });
    } catch (e) {
      toast.error(getErrorMessage(e, '保存失败'));
      return;
    }
  setCharForm({ classKey: '', name: '', intro: '', avatarUrl: '', cardUrl: '', hp: 0, attack: 0, defense: 0, speed: 0, crit: 0, critDamage: 0, luck: 0, wisdom: 0, stamina: 0 });
  fetchCharacters(filterKey || undefined);
  }

  const sumPoints = useMemo(() => charForm.hp + charForm.attack + charForm.defense + charForm.speed + charForm.crit + charForm.critDamage + charForm.luck + charForm.wisdom + charForm.stamina, [charForm]);

  return (
    <div className="max-w-6xl mx-auto p-6">
      <h1 className="text-xl font-bold mb-4">管理员 - 职业与角色管理</h1>
      <Tabs defaultValue="classes" className="w-full">
        <TabsList className="grid grid-cols-5 max-w-4xl">
          <TabsTrigger value="classes">职业管理</TabsTrigger>
          <TabsTrigger value="characters">角色管理</TabsTrigger>
          <TabsTrigger value="actions">行动管理</TabsTrigger>
          <TabsTrigger value="monsters">怪物管理</TabsTrigger>
          <TabsTrigger value="items">物品管理</TabsTrigger>
        </TabsList>

        <TabsContent value="classes" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground">已有职业列表</div>
      <Dialog open={openAddClass} onOpenChange={(o)=>{ setOpenAddClass(o); if(!o){ setEditingClassKey(undefined); setForm({ key:'', name:'', desc:'' }); } }}>
              <DialogTrigger asChild>
        <Button>新增职业</Button>
              </DialogTrigger>
              <DialogContent>
        <DialogHeader><DialogTitle>{editingClassKey ? '编辑职业' : '新增职业'}</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="cls-key">职业标识 key</Label>
          <Input id="cls-key" placeholder="例如 sword" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} disabled={!!editingClassKey} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="cls-name">职业名称</Label>
                    <Input id="cls-name" placeholder="例如 剑士" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="cls-desc">描述</Label>
                    <Input id="cls-desc" value={form.desc} onChange={(e) => setForm({ ...form, desc: e.target.value })} />
                  </div>
                  <div className="flex gap-2">
          <Button onClick={async ()=>{ if(editingClassKey){ await saveClass(); } else { await addClass(); } setOpenAddClass(false); }}>保存</Button>
                    <Button variant="outline" onClick={()=>setOpenAddClass(false)}>取消</Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>

          <div className="rounded border p-4">
            <ul className="text-sm space-y-1">
              {classes.map((c) => (
                <li key={c.key} className="flex items-center gap-2 border-b py-1">
                  <span className="flex-1">{c.name}</span>
                  <span className="opacity-70 mr-2">{c.key} - {c.desc}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="更多操作">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={()=>{ setEditingClassKey(c.key); setForm({ key: c.key, name: c.name, desc: c.desc||'' }); setOpenAddClass(true); }}>编辑</DropdownMenuItem>
                      <DropdownMenuItem onClick={()=> setConfirmCR({ type:'class', id: c.key, name: c.name })}>删除</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          </div>
        </TabsContent>

        <TabsContent value="items" className="mt-4 space-y-4">
          <ItemManager />
        </TabsContent>

        <TabsContent value="monsters" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="text-sm text-muted-foreground">已有怪物列表</div>
              <Select value={monsterFilter} onValueChange={(v)=> setMonsterFilter(v as 'all'|'normal'|'elite'|'boss')}>
                <SelectTrigger className="w-36 h-8"><SelectValue placeholder="按分类筛选" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部</SelectItem>
                  <SelectItem value="normal">普通</SelectItem>
                  <SelectItem value="elite">精英</SelectItem>
                  <SelectItem value="boss">首领</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Dialog open={openMonsterDlg} onOpenChange={(o)=>{ setOpenMonsterDlg(o); if(!o){ setEditingMonster(null); setMonsterForm({ name:'', intro:'', avatarUrl:'', cardUrl:'', category:'normal', hp:0, attack:0, defense:0, speed:0, crit:0, critDamage:0, luck:0, wisdom:0, stamina:0 }); setMonsterLoot([]);} }}>
              <DialogTrigger asChild><Button>新增怪物</Button></DialogTrigger>
              <DialogContent className="max-w-[900px]">
                <DialogHeader><DialogTitle>{editingMonster ? '编辑怪物' : '新增怪物'}</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="m-name">名称</Label>
                      <Input id="m-name" placeholder="怪物名" value={monsterForm.name} onChange={(e) => setMonsterForm({ ...monsterForm, name: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label>分类</Label>
                      <Select value={monsterForm.category} onValueChange={(v)=> setMonsterForm({ ...monsterForm, category: v as MonsterForm['category'] })}>
                        <SelectTrigger><SelectValue placeholder="选择分类" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="normal">普通</SelectItem>
                          <SelectItem value="elite">精英</SelectItem>
                          <SelectItem value="boss">首领</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <Label htmlFor="m-intro">介绍</Label>
                      <Input id="m-intro" value={monsterForm.intro} onChange={(e) => setMonsterForm({ ...monsterForm, intro: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>头像（128×128）</Label>
                      <div className="flex items-center gap-3">
                        <div className="w-14 h-14 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                          {monsterForm.avatarUrl ? (<Image src={normalizeImageUrl(monsterForm.avatarUrl)} alt="monster avatar" width={56} height={56} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}
                        </div>
                        <div className="flex gap-2">
              <Dialog open={monsterAvatarOpen} onOpenChange={setMonsterAvatarOpen}>
                            <DialogTrigger asChild><Button type="button" variant="secondary">上传/裁剪</Button></DialogTrigger>
                            <DialogContent className="max-w-[720px]">
                              <DialogHeader><DialogTitle>裁剪头像</DialogTitle></DialogHeader>
                <ImageCropper aspect={1} targetWidth={128} targetHeight={128} value={monsterForm.avatarUrl} onChange={(data) => { setMonsterForm({ ...monsterForm, avatarUrl: data }); setMonsterAvatarOpen(false); }} label="上传并裁剪头像（导出为 128×128）" />
                            </DialogContent>
                          </Dialog>
                          {!monsterForm.avatarUrl?.startsWith('/uploads/') && monsterForm.avatarUrl?.startsWith('data:') && (
                            <Button type="button" variant="outline" onClick={async () => { try { const url = await uploadBase64(monsterForm.avatarUrl!, 'avatar'); setMonsterForm({ ...monsterForm, avatarUrl: url }); toast.success('头像已上传'); } catch(e){ toast.error(getErrorMessage(e, '上传失败')); } }}>上传到服务器</Button>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>立绘（512×768）</Label>
                      <div className="flex items-center gap-3">
                        <div className="w-20 h-28 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                          {monsterForm.cardUrl ? (<Image src={normalizeImageUrl(monsterForm.cardUrl)} alt="monster card" width={80} height={112} className="object-cover" />) : (<span className="text-xs text-muted-foreground">无</span>)}
                        </div>
                        <div className="flex gap-2">
              <Dialog open={monsterCardOpen} onOpenChange={setMonsterCardOpen}>
                            <DialogTrigger asChild><Button type="button" variant="secondary">上传/裁剪</Button></DialogTrigger>
                            <DialogContent className="max-w-[820px]">
                              <DialogHeader><DialogTitle>裁剪立绘/卡面</DialogTitle></DialogHeader>
                <ImageCropper aspect={2/3} targetWidth={512} targetHeight={768} value={monsterForm.cardUrl} onChange={(data) => { setMonsterForm({ ...monsterForm, cardUrl: data }); setMonsterCardOpen(false); }} label="上传并裁剪立绘（导出为 512×768）" />
                            </DialogContent>
                          </Dialog>
                          {!monsterForm.cardUrl?.startsWith('/uploads/') && monsterForm.cardUrl?.startsWith('data:') && (
                            <Button type="button" variant="outline" onClick={async () => { try { const url = await uploadBase64(monsterForm.cardUrl!, 'card'); setMonsterForm({ ...monsterForm, cardUrl: url }); toast.success('立绘已上传'); } catch(e){ toast.error(getErrorMessage(e, '上传失败')); } }}>上传到服务器</Button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {[
                      { k: 'hp', label: '血量 (HP)' },
                      { k: 'attack', label: '攻击 (ATK)' },
                      { k: 'defense', label: '防御 (DEF)' },
                      { k: 'speed', label: '速度 (SPD)' },
                      { k: 'crit', label: '暴击 (CR)' },
                      { k: 'critDamage', label: '爆伤 (CD)' },
                      { k: 'luck', label: '幸运 (LUCK)' },
                      { k: 'wisdom', label: '智慧 (WIS)' },
                      { k: 'stamina', label: '体力 (STA)' },
                    ].map(({ k, label }) => (
                      <div className="space-y-1" key={k}>
                        <Label htmlFor={`mattr-${k}`}>{label}</Label>
                        <Input id={`mattr-${k}`} type="number" value={monsterForm[k as StatKey]} onChange={(e)=> setMonsterForm({ ...monsterForm, [k]: Number(e.target.value||0) } as MonsterForm)} />
                      </div>
                    ))}
                  </div>
                  <div className="space-y-2">
                    <div className="text-sm font-medium">战利品掉落</div>
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button type="button" variant="secondary">打开掉落配置</Button>
                      </DialogTrigger>
                      <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-[1100px]">
                        <DialogHeader><DialogTitle>编辑战利品掉落</DialogTitle></DialogHeader>
                        <div className="mt-2 max-h-[60vh] overflow-y-auto pr-1">
                          <MonsterLootEditor value={monsterLoot} onChange={setMonsterLoot} />
                        </div>
                      </DialogContent>
                    </Dialog>
                  </div>
                  <div className="flex gap-2">
        <Button onClick={async()=>{
                      try {
                        const lootText = JSON.stringify(monsterLoot.map(r=>({ itemId: r.itemId, chance: r.chance ?? 1, min: r.min ?? 1, max: r.max ?? 1 })));
                        if(editingMonster){
          await client.request(gql`mutation($id:ID!,$input: UpdateMonsterInput!){ updateMonster(id:$id,input:$input){ id } }`, { id: editingMonster.id, input: { name: monsterForm.name, intro: monsterForm.intro || null, avatarUrl: monsterForm.avatarUrl || null, cardUrl: monsterForm.cardUrl || null, category: monsterForm.category, hp: monsterForm.hp, attack: monsterForm.attack, defense: monsterForm.defense, speed: monsterForm.speed, crit: monsterForm.crit, critDamage: monsterForm.critDamage, luck: monsterForm.luck, wisdom: monsterForm.wisdom, stamina: monsterForm.stamina, loot: lootText } });
                          toast.success('已保存');
                        } else {
          const created = await client.request<{ addMonster: { id: string } }>(gql`mutation($input: AddMonsterInput!){ addMonster(input:$input){ id } }`, { input: { name: monsterForm.name, intro: monsterForm.intro || null, avatarUrl: monsterForm.avatarUrl || null, cardUrl: monsterForm.cardUrl || null, category: monsterForm.category, hp: monsterForm.hp, attack: monsterForm.attack, defense: monsterForm.defense, speed: monsterForm.speed, crit: monsterForm.crit, critDamage: monsterForm.critDamage, luck: monsterForm.luck, wisdom: monsterForm.wisdom, stamina: monsterForm.stamina } });
          if (monsterLoot.length) { await client.request(gql`mutation($id:ID!,$input: UpdateMonsterInput!){ updateMonster(id:$id,input:$input){ id } }`, { id: created.addMonster.id, input: { loot: lootText } }); }
                          toast.success('已新增');
                        }
                        const d = await client.request<{ monsters: Monster[] }>(gql`{ monsters(globalOnly:true) { id name intro avatarUrl cardUrl category loot hp attack defense speed crit critDamage luck wisdom stamina } }`);
                        setMonsters(d.monsters);
                        setOpenMonsterDlg(false);
                        setEditingMonster(null);
                      } catch(e){ toast.error(getErrorMessage(e, '保存失败')); }
                    }}>保存</Button>
                    <Button variant="outline" onClick={()=> setOpenMonsterDlg(false)}>取消</Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>

          <div className="rounded border p-4">
            <ul className="text-sm space-y-1">
              {monsters.filter(m => monsterFilter==='all' ? true : String(m.category||'normal')===monsterFilter).map(m => (
                <li key={m.id} className="flex items-center gap-2 border p-2 rounded">
                  {m.avatarUrl ? <Image src={normalizeImageUrl(m.avatarUrl)} alt={m.name} width={40} height={40} className="rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
                  <div className="flex-1">
                    <div className="font-medium flex items-center gap-2">
                      <span>{m.name}</span>
                      <span className={["inline-flex items-center px-1.5 py-0.5 rounded text-[11px]",
                        String(m.category||'normal')==='boss'? 'bg-purple-100 text-purple-700': String(m.category||'normal')==='elite'? 'bg-rose-100 text-rose-700': 'bg-slate-100 text-slate-700'].join(' ')}>
                        {String(m.category||'normal')==='boss'? '首领': String(m.category||'normal')==='elite'? '精英':'普通'}
                      </span>
                    </div>
                    <div className="text-xs opacity-70 truncate">{m.intro}</div>
                  </div>
                  <div className="text-xs tabular-nums mr-2">HP {m.hp} · ATK {m.attack} · DEF {m.defense} · SPD {m.speed} · CR {m.crit} · CD {m.critDamage} · LUCK {m.luck} · WIS {m.wisdom} · STA {m.stamina}</div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="更多操作">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={async ()=>{
                        setEditingMonster(m);
                        setMonsterForm({ name: m.name, intro: m.intro||'', avatarUrl: m.avatarUrl||'', cardUrl: m.cardUrl||'', category: (m.category as 'normal'|'elite'|'boss') || 'normal', hp: m.hp, attack: m.attack, defense: m.defense, speed: m.speed, crit: m.crit, critDamage: m.critDamage, luck: m.luck, wisdom: m.wisdom, stamina: m.stamina });
                        let rows: Array<{ itemId: string; name?: string; imageUrl?: string; chance?: number; min?: number; max?: number }> = [];
                        try {
                          rows = m.loot ? (JSON.parse(m.loot) as Array<{ itemId: string; chance?: number; min?: number; max?: number }>) : [];
                        } catch {
                          rows = [];
                        }
                        try {
                          if (rows.length) {
                            const data = await client.request<{ items: Array<{ id: string; name: string; imageUrl?: string | null }> }>(gql`{ items(globalOnly:true) { id name imageUrl } }`);
                            const map = new Map<string, { name: string; imageUrl?: string | null }>(data.items.map(i => [i.id, { name: i.name, imageUrl: i.imageUrl ?? undefined }]));
                            rows = rows.map(r => ({
                              ...r,
                              name: map.get(r.itemId)?.name ?? r.name,
                              imageUrl: map.get(r.itemId)?.imageUrl ?? r.imageUrl,
                            }));
                          }
                        } catch {
                          // ignore enrichment errors, fallback to raw ids
                        }
                        setMonsterLoot(rows);
                        setOpenMonsterDlg(true);
                      }}>编辑</DropdownMenuItem>
                      <DropdownMenuItem onClick={()=> setConfirm({ type:'monster', id: m.id, name: m.name })}>删除</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          </div>
        </TabsContent>

        <TabsContent value="characters" className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground">已有角色列表</div>
      <Dialog open={openAddCharacter} onOpenChange={(o)=>{ setOpenAddCharacter(o); if(!o){ setEditingCharacter(null); } }}>
              <DialogTrigger asChild><Button>新增角色</Button></DialogTrigger>
              <DialogContent className="max-w-[900px]">
        <DialogHeader><DialogTitle>{editingCharacter ? '编辑角色' : '新增角色'}</DialogTitle></DialogHeader>
                {/* 原新增角色表单搬入弹窗 */}
                <div className="space-y-3">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-1">
                      <Label>所属职业</Label>
                      <Select value={charForm.classKey || undefined} onValueChange={(v) => setCharForm({ ...charForm, classKey: v })}>
                        <SelectTrigger><SelectValue placeholder="选择职业" /></SelectTrigger>
                        <SelectContent>
                          {classes.map(c => <SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="ch-name">角色名</Label>
                      <Input id="ch-name" placeholder="角色名" value={charForm.name} onChange={(e) => setCharForm({ ...charForm, name: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>头像（规范 128×128）</Label>
                      <div className="flex items-center gap-3">
                        <div className="w-14 h-14 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                          {charForm.avatarUrl ? (
                            <Image src={normalizeImageUrl(charForm.avatarUrl)} alt="avatar" width={56} height={56} className="object-cover" />
                          ) : (
                            <span className="text-xs text-muted-foreground">无</span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <Dialog open={avatarOpen} onOpenChange={setAvatarOpen}>
                            <DialogTrigger asChild>
                              <Button type="button" variant="secondary">上传/裁剪</Button>
                            </DialogTrigger>
                            <DialogContent className="max-w-[720px]">
                              <DialogHeader>
                                <DialogTitle>裁剪头像</DialogTitle>
                              </DialogHeader>
                              <ImageCropper
                                aspect={1}
                                targetWidth={128}
                                targetHeight={128}
                                value={charForm.avatarUrl}
                                onChange={(data) => { setCharForm({ ...charForm, avatarUrl: data }); setAvatarOpen(false); }}
                                label="上传并裁剪头像（导出为 128×128）"
                              />
                            </DialogContent>
                          </Dialog>
                          {!isServerUrl(charForm.avatarUrl) && charForm.avatarUrl && (
                            <Button type="button" variant="outline" onClick={async () => {
                              try { const url = await uploadBase64(charForm.avatarUrl!, 'avatar'); setCharForm({ ...charForm, avatarUrl: url }); toast.success('头像已上传'); }
                              catch (e){ toast.error(getErrorMessage(e, '上传失败')); }
                            }}>上传到服务器</Button>
                          )}
                          {isServerUrl(charForm.avatarUrl) && (<span className="text-xs text-emerald-600">已上传</span>)}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>立绘/卡面（规范 512×768，纵向）</Label>
                      <div className="flex items-center gap-3">
                        <div className="w-20 h-28 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                          {charForm.cardUrl ? (
                            <Image src={normalizeImageUrl(charForm.cardUrl)} alt="card" width={80} height={112} className="object-cover" />
                          ) : (
                            <span className="text-xs text-muted-foreground">无</span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <Dialog open={cardOpen} onOpenChange={setCardOpen}>
                            <DialogTrigger asChild>
                              <Button type="button" variant="secondary">上传/裁剪</Button>
                            </DialogTrigger>
                            <DialogContent className="max-w-[820px]">
                              <DialogHeader>
                                <DialogTitle>裁剪立绘/卡面</DialogTitle>
                              </DialogHeader>
                              <ImageCropper
                                aspect={2/3}
                                targetWidth={512}
                                targetHeight={768}
                                value={charForm.cardUrl}
                                onChange={(data) => { setCharForm({ ...charForm, cardUrl: data }); setCardOpen(false); }}
                                label="上传并裁剪立绘（导出为 512×768）"
                              />
                            </DialogContent>
                          </Dialog>
                          {!isServerUrl(charForm.cardUrl) && charForm.cardUrl && (
                            <Button type="button" variant="outline" onClick={async () => {
                              try { const url = await uploadBase64(charForm.cardUrl!, 'card'); setCharForm({ ...charForm, cardUrl: url }); toast.success('立绘已上传'); }
                              catch (e){ toast.error(getErrorMessage(e, '上传失败')); }
                            }}>上传到服务器</Button>
                          )}
                          {isServerUrl(charForm.cardUrl) && (<span className="text-xs text-emerald-600">已上传</span>)}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <Label htmlFor="ch-intro">介绍</Label>
                      <Input id="ch-intro" value={charForm.intro} onChange={(e) => setCharForm({ ...charForm, intro: e.target.value })} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {[
                      { k: 'hp', label: '血量 (HP)' },
                      { k: 'attack', label: '攻击 (ATK)' },
                      { k: 'defense', label: '防御 (DEF)' },
                      { k: 'speed', label: '速度 (SPD)' },
                      { k: 'crit', label: '暴击 (CR)' },
                      { k: 'critDamage', label: '爆伤 (CD)' },
                      { k: 'luck', label: '幸运 (LUCK)' },
                      { k: 'wisdom', label: '智慧 (WIS)' },
                      { k: 'stamina', label: '体力 (STA)' },
                    ].map(({ k, label }) => (
                      <div className="space-y-1" key={k}>
                        <Label htmlFor={`attr-${k}`}>{label}</Label>
                        <Input id={`attr-${k}`} type="number" min={0} max={100} value={charForm[k as StatKey] as number}
                          onChange={(e) => { const raw = Number(e.target.value); const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0; setCharForm({ ...charForm, [k]: clamped } as typeof charForm); }} />
                      </div>
                    ))}
                  </div>
                  <div className="text-sm">当前总点数：<span className={sumPoints === 650 ? 'text-emerald-600' : 'text-red-600'}>{sumPoints}</span> / 650</div>
                  <div className="flex gap-2">
                    <Button onClick={async()=>{ 
                      if(editingCharacter){
                        const mutation = gql`mutation($id:ID!,$input: UpdateCharacterInput!){ updateCharacter(id:$id,input:$input){ id } }`;
                        try {
                          await client.request(mutation, { id: editingCharacter.id, input: { ...charForm, intro: charForm.intro || null, avatarUrl: charForm.avatarUrl || null, cardUrl: charForm.cardUrl || null } });
                          toast.success('已保存');
                          fetchCharacters(filterKey || undefined);
                          setOpenAddCharacter(false);
                        } catch(e){ toast.error(getErrorMessage(e, '保存失败')); }
                      } else {
                        await addCharacter(); setOpenAddCharacter(false);
                      }
                    }}>保存角色</Button>
                    <Button variant="outline" onClick={()=>setOpenAddCharacter(false)}>取消</Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          </div>

          <div className="rounded border p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
              <div className="w-full sm:w-64">
                <Select
                  value={filterKey === '' ? 'all' : filterKey}
                  onValueChange={(v) => {
                    if (v === 'all') { setFilterKey(''); fetchCharacters(undefined); }
                    else { setFilterKey(v); fetchCharacters(v); }
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="全部职业" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部职业</SelectItem>
                    {classes.map(c => <SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <ul className="text-sm space-y-1">
              {characters.map(ch => (
                <li key={ch.id} className="border p-2 rounded">
                  <div className="flex items-center gap-2">
                    {ch.avatarUrl ? <Image src={normalizeImageUrl(ch.avatarUrl)} alt={ch.name} width={40} height={40} className="rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
                    <div className="flex-1">
                      <div className="font-medium">{ch.name} <span className="opacity-70">[{ch.classKey}]</span></div>
                      <div className="text-xs opacity-70 truncate">{ch.intro}</div>
                    </div>
                    <div className="text-xs tabular-nums mr-2">
                      HP {ch.hp} · ATK {ch.attack} · DEF {ch.defense} · SPD {ch.speed} · CR {ch.crit} · CD {ch.critDamage} · LUCK {ch.luck} · WIS {ch.wisdom} · STA {ch.stamina}
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label="更多操作">
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={()=>{ setEditingCharacter(ch); setCharForm({ classKey: ch.classKey, name: ch.name, intro: ch.intro||'', avatarUrl: ch.avatarUrl||'', cardUrl: ch.cardUrl||'', hp: ch.hp, attack: ch.attack, defense: ch.defense, speed: ch.speed, crit: ch.crit, critDamage: ch.critDamage, luck: ch.luck, wisdom: ch.wisdom, stamina: ch.stamina }); setOpenAddCharacter(true); }}>编辑</DropdownMenuItem>
                        <DropdownMenuItem onClick={()=> setConfirmCR({ type:'character', id: ch.id, name: ch.name })}>删除</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </TabsContent>

  <TabsContent value="actions" className="mt-4 space-y-6">

          <div className="rounded border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-base font-semibold">行动事件</div>
              <Button onClick={() => { setEditingEv(null); setEvForm({ categoryKey:'', name:'', intro:'', imageUrl:'', effect:'{"attrs":{}}', conditions: '{"requireCoins":0,"requireItems":[]}', refreshProbability: 0 }); setOpenEvDlg(true); }}>新增事件</Button>
            </div>
            {/* 新增/编辑事件弹窗 */}
            <Dialog open={openEvDlg} onOpenChange={setOpenEvDlg}>
              <DialogContent size="wide" className="sm:max-w-[1100px]">
                <DialogHeader><DialogTitle>{editingEv ? '编辑事件' : '新增事件'}</DialogTitle></DialogHeader>
                <div className="flex flex-col xl:flex-row gap-6 max-h-[70vh] overflow-hidden">
                  {/* 左侧主区域 */}
                  <div className="flex-1 overflow-auto pr-1 space-y-6">
                    <section className="space-y-4">
                      <div className="text-xs font-semibold text-muted-foreground tracking-wide">基础信息</div>
                      <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-1">
                          <Label>所属大类</Label>
                          <Select value={evForm.categoryKey || undefined} onValueChange={(v) => setEvForm({ ...evForm, categoryKey: v })} disabled={!!editingEv}>
                            <SelectTrigger><SelectValue placeholder="选择大类" /></SelectTrigger>
                            <SelectContent>
                              {FIXED_CATS.map(c => <SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>名称</Label>
                          <Input value={evForm.name} onChange={(e) => setEvForm({ ...evForm, name: e.target.value })} />
                        </div>
                        <div className="space-y-1 md:col-span-2">
                          <Label>介绍</Label>
                          <Input value={evForm.intro} onChange={(e) => setEvForm({ ...evForm, intro: e.target.value })} />
                        </div>
                      </div>
                    </section>
                    <section className="space-y-4">
                      <div className="text-xs font-semibold text-muted-foreground tracking-wide">分类配置</div>
                      {evForm.categoryKey === 'shop' && (
                        <div className="space-y-1">
                          <Label>商店配置</Label>
                          <Dialog>
                            <DialogTrigger asChild>
                              <Button type="button" variant="secondary" size="sm">打开商店配置</Button>
                            </DialogTrigger>
                            <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-[1100px]">
                              <DialogHeader>
                                <DialogTitle>编辑商店</DialogTitle>
                              </DialogHeader>
                              <div className="mt-2 max-h-[60vh] overflow-y-auto pr-1">
                                <ShopEditor value={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} />
                              </div>
                            </DialogContent>
                          </Dialog>
                        </div>
                      )}
                      {evForm.categoryKey === 'combat' && (
                        <div className="space-y-1">
                          <Label>遭遇战配置</Label>
                          <Dialog>
                            <DialogTrigger asChild>
                              <Button type="button" variant="secondary" size="sm">打开遭遇战配置</Button>
                            </DialogTrigger>
                            <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-[1100px]">
                              <DialogHeader>
                                <DialogTitle>编辑遭遇战</DialogTitle>
                              </DialogHeader>
                              <div className="mt-2 max-h-[60vh] overflow-y-auto pr-1">
                                <CombatEditor value={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} monsters={monsters} />
                              </div>
                            </DialogContent>
                          </Dialog>
                        </div>
                      )}
                      {evForm.categoryKey === 'elite' && (
                        <EliteEditor value={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} monsters={monsters} />
                      )}
                      {evForm.categoryKey === 'event' && (
                        <div className="space-y-3">
                          <div className="space-y-1">
                            <Label>效果</Label>
                            <Button type="button" variant="secondary" size="sm" onClick={()=> setOpenEvEffectDlg(true)}>编辑效果…</Button>
                            <Dialog open={openEvEffectDlg} onOpenChange={setOpenEvEffectDlg}>
                              <DialogContent className="max-w-[900px]">
                                <DialogHeader><DialogTitle>编辑效果</DialogTitle></DialogHeader>
                                <EffectEditor value={evForm.effect} onChange={(json) => setEvForm({ ...evForm, effect: json })} />
                                <div className="flex gap-2"><Button onClick={()=> setOpenEvEffectDlg(false)}>完成</Button></div>
                              </DialogContent>
                            </Dialog>
                          </div>
                          <div className="space-y-1">
                            <Label>奖励物品（可设概率与数量）</Label>
                            <Dialog>
                              <DialogTrigger asChild>
                                <Button type="button" variant="secondary" size="sm">打开奖励物品配置</Button>
                              </DialogTrigger>
                              <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-[1100px]">
                                <DialogHeader><DialogTitle>编辑奖励物品</DialogTitle></DialogHeader>
                                <div className="mt-2 max-h-[60vh] overflow-y-auto pr-1">
                                  <RewardItemsEditor json={evForm.effect} onChange={(json)=> setEvForm({ ...evForm, effect: json })} />
                                </div>
                              </DialogContent>
                            </Dialog>
                          </div>
                        </div>
                      )}
                      {(evForm.categoryKey === 'start' || evForm.categoryKey === 'end') && (
                        <div className="text-xs text-muted-foreground">该类目无需额外配置。</div>
                      )}
                    </section>
                    <section className="space-y-3">
                      <div className="text-xs font-semibold text-muted-foreground tracking-wide">触发条件与刷新概率</div>
                      <div className="space-y-2">
                        <Label>触发条件</Label>
                        <QuestConditionEditor value={evForm.conditions} onChange={(json)=> setEvForm({ ...evForm, conditions: json })} items={itemsBrief} />
                      </div>
                      <div className="space-y-1">
                        <Label>刷新概率（0-100，%）</Label>
                        <Input type="number" min={0} max={100} value={Number(evForm.refreshProbability||0)}
                          onChange={(e)=> setEvForm({ ...evForm, refreshProbability: Math.max(0, Math.min(100, Math.floor(Number(e.target.value)||0))) })} />
                      </div>
                    </section>
                  </div>
                  {/* 右侧侧栏 */}
                  <div className="w-full xl:w-72 flex-shrink-0 overflow-auto pr-1 space-y-6">
                    <section className="space-y-3">
                      <div className="text-xs font-semibold text-muted-foreground tracking-wide">图片</div>
                      <div className="flex items-center gap-3">
                        <div className="w-32 h-20 rounded bg-slate-200 overflow-hidden flex items-center justify-center">
                          {evForm.imageUrl ? <Image src={normalizeImageUrl(evForm.imageUrl)} alt="event" width={128} height={80} className="object-cover" /> : <span className="text-xs text-muted-foreground">无</span>}
                        </div>
                        <div className="flex flex-col gap-2">
                          <Dialog open={evImgOpen} onOpenChange={setEvImgOpen}>
                            <DialogTrigger asChild><Button type="button" variant="secondary" size="sm">上传/裁剪</Button></DialogTrigger>
                            <DialogContent className="max-w-[820px]">
                              <DialogHeader><DialogTitle>裁剪事件图片</DialogTitle></DialogHeader>
                              <ImageCropper aspect={16/10} targetWidth={512} targetHeight={320} value={evForm.imageUrl} onChange={(data) => { setEvForm({ ...evForm, imageUrl: data }); setEvImgOpen(false); }} label="上传并裁剪（建议 512×320）" />
                            </DialogContent>
                          </Dialog>
                          {!evForm.imageUrl?.startsWith('/uploads/') && evForm.imageUrl?.startsWith('data:') && (
                            <Button size="sm" variant="outline" onClick={async () => {
                              try { const url = await uploadBase64(evForm.imageUrl!, 'image'); setEvForm({ ...evForm, imageUrl: url }); toast.success('已上传'); }
                              catch (e){ toast.error(getErrorMessage(e, '上传失败')); }
                            }}>上传到服务器</Button>
                          )}
                        </div>
                      </div>
                      <div className="text-[11px] text-muted-foreground leading-relaxed">推荐 512×320 比例图。未上传到服务器的 base64 将直接保存。</div>
                    </section>
                  </div>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <Button variant="outline" onClick={()=>{ setOpenEvDlg(false); setEditingEv(null); }}>取消</Button>
                  <Button onClick={async () => {
                    try { JSON.parse(evForm.effect || '{}'); } catch { toast.error('Effect 不是合法 JSON'); return; }
                    try { if (evForm.conditions) JSON.parse(evForm.conditions); } catch { toast.error('条件不是合法 JSON'); return; }
                    try {
                      if (editingEv) {
                        await client.request(gql`mutation($id:ID!,$name:String,$intro:String,$imageUrl:String,$effect:String,$conditions:String,$refreshProbability:Int,$enabled:Boolean){ updateActionEvent(id:$id,name:$name,intro:$intro,imageUrl:$imageUrl,effect:$effect,conditions:$conditions,refreshProbability:$refreshProbability,enabled:$enabled){ id } }`, { id: editingEv.id, name: evForm.name || null, intro: evForm.intro || null, imageUrl: evForm.imageUrl || null, effect: evForm.effect, conditions: evForm.conditions || null, refreshProbability: Number(evForm.refreshProbability||0) });
                        toast.success('已保存');
                      } else {
                        await client.request(gql`mutation($categoryKey:String!,$name:String!,$intro:String,$imageUrl:String,$effect:String!,$conditions:String,$refreshProbability:Int){ addActionEvent(categoryKey:$categoryKey,name:$name,intro:$intro,imageUrl:$imageUrl,effect:$effect,conditions:$conditions,refreshProbability:$refreshProbability){ id } }`, { categoryKey: evForm.categoryKey, name: evForm.name, intro: evForm.intro || null, imageUrl: evForm.imageUrl || null, effect: evForm.effect, conditions: evForm.conditions || null, refreshProbability: Number(evForm.refreshProbability||0) });
                        toast.success('已新增');
                      }
                      setOpenEvDlg(false);
                      setEditingEv(null);
                      setEvForm({ categoryKey: '', name: '', intro: '', imageUrl: '', effect: '{"attrs":{}}', conditions: '{"requireCoins":0,"requireItems":[]}', refreshProbability: 0 });
                      fetchCats();
                      fetchEvents();
                    } catch (e) { toast.error(getErrorMessage(e, '失败')); }
                  }} disabled={!evForm.categoryKey || !evForm.name}>保存</Button>
                </div>
              </DialogContent>
            </Dialog>
            
            <ul className="text-sm space-y-1">
        {events.map(ev => (
                <li key={ev.id} className="flex items-center gap-2 border p-2 rounded">
                  {ev.imageUrl ? <Image src={normalizeImageUrl(ev.imageUrl)} alt={ev.name} width={40} height={40} className="object-cover rounded" /> : <div className="w-10 h-10 rounded bg-slate-200" />}
                  <div className="flex-1">
                    <div className="font-medium">
                      {ev.name}
          {(() => { const cat = cats.find((c) => c.id === ev.categoryId); return cat ? <span className="ml-2 text-xs text-muted-foreground">[{cat.name}]</span> : null; })()}
                    </div>
                    <div className="text-xs opacity-70 truncate">{ev.intro}</div>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="更多操作">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => { const catKey = (cats.find((c) => c.id === ev.categoryId)?.key) || ''; setEditingEv(ev); setEvForm({ categoryKey: catKey, name: ev.name, intro: ev.intro||'', imageUrl: ev.imageUrl||'', effect: ev.effect || '{"attrs":{}}', conditions: ev.conditions || '{"requireCoins":0,"requireItems":[]}', refreshProbability: Number(ev.refreshProbability||0) }); setOpenEvDlg(true); }}>编辑</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setConfirm({ type:'ev', id: ev.id, name: ev.name })}>删除</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          </div>
        </TabsContent>

        {/* 删除确认弹窗 */}
        <AlertDialog open={!!confirm} onOpenChange={(o)=>!o && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>确认删除</AlertDialogTitle>
              <AlertDialogDescription>确定要删除「{confirm?.name || '此项'}」吗？此操作不可撤销。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={()=>setConfirm(null)}>取消</AlertDialogCancel>
              <AlertDialogAction onClick={async ()=>{
                try {
                  if (confirm?.type === 'cat') {
                    await client.request(gql`mutation($id:ID!){ deleteActionCategory(id:$id) }`, { id: confirm.id });
                  } else if (confirm?.type === 'ev') {
                    await client.request(gql`mutation($id:ID!){ deleteActionEvent(id:$id) }`, { id: confirm.id });
                  } else if (confirm?.type === 'monster') {
                    await client.request(gql`mutation($id:ID!){ deleteMonster(id:$id) }`, { id: confirm.id });
                  }
                  toast.success('已删除');
                  setConfirm(null);
                  fetchEvents();
                  const d = await client.request<{ monsters: Monster[] }>(gql`{ monsters(globalOnly:true) { id name intro avatarUrl cardUrl category hp attack defense speed crit critDamage luck wisdom stamina } }`);
                  setMonsters(d.monsters);
                } catch (e) { toast.error(getErrorMessage(e, '删除失败')); }
              }}>删除</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {/* 职业/角色 删除确认弹窗 */}
        <AlertDialog open={!!confirmCR} onOpenChange={(o)=>!o && setConfirmCR(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>确认删除</AlertDialogTitle>
              <AlertDialogDescription>确定要删除「{confirmCR?.name || '此项'}」吗？此操作不可撤销。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={()=>setConfirmCR(null)}>取消</AlertDialogCancel>
              <AlertDialogAction onClick={async ()=>{
                try {
                  if (confirmCR?.type === 'class') {
                    await client.request(gql`mutation($key:String!){ deleteClass(key:$key) }`, { key: confirmCR.id });
                    fetchClasses(); fetchCharacters(filterKey || undefined);
                  } else if (confirmCR?.type === 'character') {
                    await client.request(gql`mutation($id:ID!){ deleteCharacter(id:$id) }`, { id: confirmCR.id });
                    fetchCharacters(filterKey || undefined);
                  }
                  toast.success('已删除');
                  setConfirmCR(null);
                } catch (e) { toast.error(getErrorMessage(e, '删除失败')); }
              }}>删除</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Tabs>
    </div>
  );
}
