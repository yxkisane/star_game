"use client";
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter, usePathname } from 'next/navigation';
import { useAppSelector } from '@/lib/store';
import type { RootState } from '@/lib/store';
import type { PlayerState } from '@/state/playerSlice';
import { getSocket, getClientId } from '@/lib/socket';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { GraphQLClient, gql } from 'graphql-request';
import { getGraphqlUrl } from '@/lib/env';
import { toast } from 'sonner';
import Image from 'next/image';
import type { Character } from '@/lib/types';
import { normalizeImageUrl } from '@/lib/env';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export default function RoomPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  // const dispatch = useAppDispatch();
  const room = useAppSelector((s: RootState) => s.room);
  const player = useAppSelector((s: RootState) => s.player) as PlayerState;
  const [name, setName] = useState('');
  const [needName, setNeedName] = useState(false);
  const [classes, setClasses] = useState<{ key: string; name: string; desc?: string | null }[]>([]);
  const [cls, setCls] = useState('');
  const [characters, setCharacters] = useState<Character[]>([]);
  const [charId, setCharId] = useState('');
  const [charDict, setCharDict] = useState<Record<string, Character>>({});
  const [renameOpen, setRenameOpen] = useState(false);
  const [rename, setRename] = useState('');
  const [initCoins, setInitCoins] = useState<number>(100);
  const [maxPlayers, setMaxPlayers] = useState<number>(4);
  const [rows, setRows] = useState<number>(8);
  const [minPerRow, setMinPerRow] = useState<number>(2);
  const [maxPerRow, setMaxPerRow] = useState<number>(4);
  const [quotaMin, setQuotaMin] = useState<{ event:number; combat:number; shop:number }>({ event: 1, combat: 1, shop: 1 });
  const [quotaMax, setQuotaMax] = useState<{ event:number; combat:number; shop:number }>({ event: 999, combat: 999, shop: 1 });
  // 房间设置弹窗开关（原先内联面板改为弹窗）
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scripts, setScripts] = useState<{ id: string; key: string; name: string }[]>([]);
  const [scriptId, setScriptId] = useState<string>('');
  // 普通房间高级地图配置（行数 / 行节点 / 配额）显示切换
  const [advancedMapOpen, setAdvancedMapOpen] = useState(true);
  const applyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  type RoomSettingsPatch = {
    initCoins: number;
    maxPlayers: number;
    rows: number;
    minPerRow: number;
    maxPerRow: number;
    quotaMin: { event: number; combat: number; shop: number };
    quotaMax: { event: number; combat: number; shop: number };
    scriptId?: string | null;
  };
  const pushSettings = (vals?: Partial<RoomSettingsPatch>) => {
    if (!room.id) return;
    // 普通房间不携带 scriptId；仅当当前房间已是剧本房（有 scriptId）时才同步 scriptId
    const basePatch: RoomSettingsPatch = {
      initCoins: Number(initCoins) || 0,
      maxPlayers,
      rows,
      minPerRow,
      maxPerRow: Math.max(maxPerRow, minPerRow),
      quotaMin,
      quotaMax,
    };
    const merged: RoomSettingsPatch = { ...basePatch, ...(vals || {}) } as RoomSettingsPatch;
    const patch: RoomSettingsPatch = scriptId ? { ...merged, scriptId: scriptId || null } : merged;
    const socket = getSocket();
    socket.emit('room:setSettings', { roomId: room.id, patch }, () => {});
  };
  const applyDebounced = () => {
    if (applyTimer.current) clearTimeout(applyTimer.current);
    applyTimer.current = setTimeout(() => pushSettings(), 400);
  };
  // copy feedback handled by toast
  const inputRef = useRef<HTMLInputElement | null>(null);

  const gqlClient = useMemo(() => new GraphQLClient(getGraphqlUrl()), []);
  const codeUpper = String(code).toUpperCase();
  const pathname = usePathname();
  const isScriptRoute = useMemo(() => typeof pathname === 'string' && /\/room\/script\//.test(pathname), [pathname]);

  useEffect(() => {
    // nickname gate
    try {
      const saved = localStorage.getItem('nickname');
      if (saved) setName(saved);
      setNeedName(!saved);
    } catch { setNeedName(true); }
  }, []);

  useEffect(() => {
    // fetch classes; 在剧本房路由下，等待 scriptId 同步后再拉取，避免先显示普通模式数据
    if (isScriptRoute && !scriptId) return;
    (async () => {
      try {
        const cached = null; // 不再使用跨剧本缓存，避免脚本作用域混淆
        if (cached) setClasses(JSON.parse(cached));
      } catch {}
      try {
        const q = gql`query($scriptId: String){ classes(scriptId: $scriptId){ key name desc } }`;
        const data = await gqlClient.request<{ classes: { key: string; name: string; desc?: string | null }[] }>(q, { scriptId: scriptId || undefined });
        if (data.classes) {
          setClasses(data.classes);
          // 不缓存，避免不同脚本混用
        }
      } catch {}
    })();
  }, [gqlClient, scriptId, isScriptRoute]);

  useEffect(() => {
    // fetch characters when class changes
    (async () => {
      if (!cls) { setCharacters([]); return; }
      try {
  const q = gql`query($classKey: String, $scriptId: String){ characters(classKey: $classKey, scriptId: $scriptId){ id name avatarUrl hp attack defense speed crit critDamage luck wisdom stamina } }`;
  const data = await gqlClient.request<{ characters: Character[] }>(q, { classKey: cls, scriptId: scriptId || undefined });
        setCharacters(data.characters || []);
      } catch { setCharacters([]); }
    })();
  }, [cls, gqlClient, scriptId]);

  // 当房间玩家的 charId 变化时，批量拉取详细角色信息用于展示
  useEffect(() => {
  const ids = Array.from(new Set(room.players.map((p: PlayerLite) => p.charId).filter(Boolean)));
    if (!ids.length) { setCharDict({}); return; }
    (async () => {
      try {
    const q = gql`query($ids: [ID!]!){ charactersByIds(ids: $ids){ id name avatarUrl hp attack defense speed crit critDamage luck wisdom stamina }} `;
    const data = await gqlClient.request<{ charactersByIds: Character[] }>(q, { ids });
    const dict: Record<string, Character> = {};
        for (const c of data.charactersByIds) dict[c.id] = c;
        setCharDict(dict);
      } catch { setCharDict({}); }
    })();
  }, [room.players, gqlClient]);

  const roomReady = useAppSelector((s: RootState) => s.room.players.length > 0);
  type PlayerLite = { id: string; ready?: boolean; name?: string; cls?: string; charId?: string; online?: boolean };
  const me = useMemo(() => room.players.find((p: PlayerLite) => p.id === player.id) as PlayerLite | undefined, [room.players, player.id]);
  const allReady = useMemo(() => room.players.length > 0 && room.players.every((p: PlayerLite) => !!p.ready), [room.players]);

  useEffect(() => {
    // auto join this code if we have a name; avoid duplicate join if already in same room
  if (!codeUpper) return;
    const socket = getSocket();
    if (!needName && name) {
      const alreadyInSame = room.code === codeUpper && (room.players?.length || 0) > 0;
      if (alreadyInSame) return;
  socket.emit('room:join', { code: codeUpper, name, clientId: getClientId() || undefined }, (res: import('@/lib/types').ApiAck | undefined) => {
        if (res?.ok) {
          // rely on room:update to populate store; only persist locally
          try {
            const rid = (res && 'roomId' in res && typeof (res as { roomId?: unknown }).roomId === 'string') ? String((res as { roomId?: unknown }).roomId) : '';
            if (rid) localStorage.setItem('room.id', rid);
            localStorage.setItem('room.code', codeUpper);
          } catch {}
        } else {
          const msg = (res && 'error' in (res as Record<string, unknown>) && typeof (res as Record<string, unknown>).error === 'string')
            ? String((res as Record<string, unknown>).error)
            : '进入房间失败';
          toast.error(msg);
          // 房间不存在或加入失败，返回大厅
          router.push('/');
        }
  });
    }
  }, [codeUpper, needName, name, room.code, room.players?.length, gqlClient, router]);

  // 拉取剧本列表，并同步当前房间中的已选剧本到本地 UI
  useEffect(() => {
    (async () => {
      try {
        const q = gql`{ scripts { id key name } }`;
        const data = await gqlClient.request<{ scripts: { id: string; key: string; name: string }[] }>(q);
        setScripts(data.scripts || []);
      } catch {
        setScripts([]);
      }
    })();
  }, [gqlClient]);

  // 当后端房间设置变化时，同步到本地选择器
  useEffect(() => {
    const sid = room.settings?.scriptId || '';
    setScriptId(sid);
  }, [room.settings?.scriptId]);

  // 监听房间被关闭或被踢出，自动返回大厅
  useEffect(() => {
    const socket = getSocket();
  const onClosed = () => {
      try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
      router.push('/');
    };
  const onKicked = () => {
      try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
      toast.error('你已被移出房间');
      router.push('/');
    };
    socket.on('room:closed', onClosed);
    socket.on('room:kicked', onKicked);
    return () => { socket.off('room:closed', onClosed); socket.off('room:kicked', onKicked); };
  }, [router]);

  const onConfirmName = () => {
    if (!name) return;
    try { localStorage.setItem('nickname', name); } catch {}
    setNeedName(false);
  };

  const onSelectClass = (key: string) => {
    if (!room.id) return;
    setCls(key);
    setCharId('');
    const socket = getSocket();
    socket.emit('room:selectClass', { roomId: room.id, cls: key }, (res: { ok?: boolean; error?: string }) => {
      if (!res || !res.ok) toast.error(res?.error || '选择职业失败');
    });
  };
  const onSelectCharacter = (id: string) => {
    if (!room.id) return;
    setCharId(id);
    const socket = getSocket();
    socket.emit('room:selectCharacter', { roomId: room.id, charId: id }, (res: { ok?: boolean; error?: string }) => {
      if (!res || !res.ok) toast.error(res?.error || '选择角色失败');
    });
  };
  const onToggleReady = () => {
    if (!room.id) return;
    const socket = getSocket();
    socket.emit('room:ready', { roomId: room.id, ready: !me?.ready }, (res: { ok?: boolean; error?: string }) => {
      if (!res || !res.ok) toast.error(res?.error || '准备失败');
    });
  };
  const onStart = () => {
    if (!room.id) return;
    const socket = getSocket();
    socket.emit('room:start', { roomId: room.id }, (res: { ok?: boolean; error?: string }) => {
      if (!res || !res.ok) toast.error(res?.error || '开始失败');
    });
  };
  const onLeave = () => {
    if (!room.id) return;
    const socket = getSocket();
    socket.emit('room:leave', { roomId: room.id }, () => {
      try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
      router.push('/');
    });
  };
  const onDisband = () => {
    if (!room.id) return;
    if (room.owner !== player.id) {
      toast.error('只有房主可以解散房间');
      return;
    }
    const socket = getSocket();
    socket.emit('room:disband', { roomId: room.id }, (res: { ok?: boolean; error?: string }) => {
      if (res && res.ok) {
        try { localStorage.removeItem('room.id'); localStorage.removeItem('room.code'); } catch {}
        router.push('/');
      } else {
        toast.error(res?.error || '解散失败');
      }
    });
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const shareLink = `${origin}/room/${codeUpper}`;

  return (
    <div className="h-svh overflow-hidden p-4 md:p-8 gap-6 flex flex-col max-w-3xl mx-auto">
      <h1 className="text-2xl font-bold shrink-0">房间 {String(code).toUpperCase()}</h1>

  <div className="rounded border p-3 text-sm flex flex-col md:flex-row md:items-center gap-2 shrink-0">
        <span>分享链接：</span>
        <div className="flex-1 flex items-center gap-2">
          <Input ref={inputRef} readOnly value={shareLink} className="font-mono" />
          <Button
            variant="secondary"
            onClick={async () => {
              // try modern clipboard first
              const tryModern = async () => {
                await navigator.clipboard.writeText(shareLink);
              };
              const tryFallback = () => {
                try {
                  // prefer copying from existing input
                  const el = inputRef.current;
                  if (el) {
                    el.removeAttribute('readonly');
                    el.select();
                    el.setSelectionRange(0, el.value.length);
                    const ok = document.execCommand('copy');
                    el.setAttribute('readonly', 'true');
                    window.getSelection()?.removeAllRanges();
                    if (ok) return true;
                  }
                  // hidden textarea fallback
                  const ta = document.createElement('textarea');
                  ta.value = shareLink;
                  ta.style.position = 'fixed';
                  ta.style.opacity = '0';
                  document.body.appendChild(ta);
                  ta.focus();
                  ta.select();
                  const ok = document.execCommand('copy');
                  document.body.removeChild(ta);
                  return ok;
                } catch {
                  return false;
                }
              };
              try {
                if (navigator.clipboard && window.isSecureContext) {
                  await tryModern();
                  toast.success('链接已复制到剪贴板');
                } else {
                  const ok = tryFallback();
                  if (ok) {
                    toast.success('链接已复制到剪贴板');
                  } else {
                    toast.error('复制失败，请手动复制');
                  }
                }
              } catch {
                const ok = tryFallback();
                if (ok) {
                  toast.success('链接已复制到剪贴板');
                } else {
                  toast.error('复制失败，请手动复制');
                }
              }
            }}
          >复制</Button>
        </div>
      </div>

  <div className="rounded border p-3 flex items-center gap-2 shrink-0">
        {roomReady ? (
          <>
            <Button
              variant="outline"
              onClick={() => { setRename(name || ''); setRenameOpen(true); }}
            >修改昵称</Button>
            {room.owner === player.id ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSettingsOpen(true);
                  // 打开时立即同步一遍当前本地缓存值（与后端一致则无影响）
                  if (room.id) {
                    const socket = getSocket();
                    const patch: RoomSettingsPatch = {
                      initCoins: Number(initCoins) || 0,
                      maxPlayers,
                      rows,
                      minPerRow,
                      maxPerRow: Math.max(maxPerRow, minPerRow),
                      quotaMin,
                      quotaMax,
                      ...(scriptId ? { scriptId: scriptId || null } : {}),
                    };
                    socket.emit('room:setSettings', { roomId: room.id, patch }, () => {});
                  }
                }}
              >房间设置</Button>
            ) : null}
            {room.owner === player.id ? (
              <Button variant="destructive" onClick={onDisband}>解散房间</Button>
            ) : (
              <Button variant="secondary" onClick={onLeave}>退出房间</Button>
            )}
          </>
        ) : (
          <div className="text-sm text-muted-foreground">正在连接房间…</div>
        )}
      </div>

      {/* 房间设置弹窗 */}
      <Dialog open={settingsOpen} onOpenChange={(o) => {
        setSettingsOpen(o);
        if (o && room.id) {
          const socket = getSocket();
          const patch: RoomSettingsPatch = {
            initCoins: Number(initCoins) || 0,
            maxPlayers,
            rows,
            minPerRow,
            maxPerRow: Math.max(maxPerRow, minPerRow),
            quotaMin,
            quotaMax,
            ...(scriptId ? { scriptId: scriptId || null } : {}),
          };
          socket.emit('room:setSettings', { roomId: room.id, patch }, () => {});
        }
      }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>房间设置</DialogTitle>
            <DialogDescription>修改后会自动同步。关闭弹窗即可。</DialogDescription>
          </DialogHeader>
          <div className="max-h-[70vh] overflow-auto pr-1">
            <div className="grid gap-4 sm:grid-cols-3 items-end">
              {(isScriptRoute || !!scriptId) && (
                <div className="space-y-1 sm:col-span-3">
                  <Label htmlFor="script-select">剧本</Label>
                  <div className="max-w-sm">
                    <Select
                      value={isScriptRoute ? (scriptId || undefined) : ((scriptId && scriptId.length > 0) ? scriptId : 'none')}
                      onValueChange={(val) => {
                        const v = (val === 'none') ? '' : val;
                        setScriptId(v);
                        setCls('');
                        setCharId('');
                        if (room.id) {
                          const socket = getSocket();
                          socket.emit('room:setSettings', { roomId: room.id, patch: { scriptId: v || null } }, () => {});
                        }
                      }}
                    >
                      <SelectTrigger id="script-select" className="w-full">
                        <SelectValue placeholder={isScriptRoute ? "请选择剧本（必选）" : "选择剧本（可选）"} />
                      </SelectTrigger>
                      <SelectContent>
                        {!isScriptRoute && (
                          <SelectItem value="none">不使用剧本（随机/全局池）</SelectItem>
                        )}
                        {scripts.map(s => (
                          <SelectItem key={s.id} value={s.id}>{s.name}（{s.key}）</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="init-coins">初始星币</Label>
                <Input
                  id="init-coins"
                  type="number"
                  className="w-32"
                  value={initCoins}
                  min={0}
                  onChange={(e) => { setInitCoins(Math.max(0, Number(e.target.value || 0))); applyDebounced(); }}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="max-players">最大人数</Label>
                <Input id="max-players" type="number" className="w-32" value={maxPlayers} min={1} max={8} onChange={(e) => { setMaxPlayers(Math.max(1, Math.min(8, Number(e.target.value || 1)))); applyDebounced(); }} />
              </div>
              {!scriptId && !isScriptRoute && (
                <div className="sm:col-span-3 space-y-3 border rounded p-3 bg-muted/30">
                  <div className="flex items-center justify-between">
                    <div className="font-medium text-sm">地图与配额（普通房间）</div>
                    <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setAdvancedMapOpen(o=>!o)}>
                      {advancedMapOpen ? '收起' : '展开'}
                    </Button>
                  </div>
                  {advancedMapOpen && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-3 gap-4 max-w-xl">
                        <div className="space-y-1">
                          <Label htmlFor="rows" className="text-xs">地图总行数</Label>
                          <Input id="rows" type="number" className="w-28 h-8" value={rows} min={5} max={20} onChange={(e) => { setRows(Math.max(5, Math.min(20, Number(e.target.value || 8)))); applyDebounced(); }} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="min-per-row" className="text-xs">每行最少节点</Label>
                          <Input id="min-per-row" type="number" className="w-28 h-8" value={minPerRow} min={1} max={5} onChange={(e) => { setMinPerRow(Math.max(1, Math.min(5, Number(e.target.value || 2)))); applyDebounced(); }} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="max-per-row" className="text-xs">每行最多节点</Label>
                          <Input id="max-per-row" type="number" className="w-28 h-8" value={maxPerRow} min={1} max={6} onChange={(e) => { setMaxPerRow(Math.max(1, Math.min(6, Number(e.target.value || 4)))); applyDebounced(); }} />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <div className="text-xs font-medium">全图事件类型配额</div>
                        <div className="text-[11px] text-muted-foreground">用于软约束地图生成；最大值留空或极大即表示不限制。</div>
                        <div className="overflow-x-auto">
                          <div className="inline-grid grid-cols-4 gap-px bg-border rounded text-center">
                            <div className="bg-muted/40 px-2 py-1 text-[11px] font-medium">类别</div>
                            <div className="bg-muted/40 px-2 py-1 text-[11px] font-medium">事件</div>
                            <div className="bg-muted/40 px-2 py-1 text-[11px] font-medium">战斗</div>
                            <div className="bg-muted/40 px-2 py-1 text-[11px] font-medium">商店</div>
                            <div className="bg-background px-2 py-1 text-[11px]">最小</div>
                            <div className="bg-background px-2 py-1"><Input type="number" className="w-20 h-7 text-xs" value={quotaMin.event} min={0} onChange={(e)=>{ const v=Math.max(0, Number(e.target.value||0)); setQuotaMin(prev=>({ ...prev, event:v })); applyDebounced(); }} /></div>
                            <div className="bg-background px-2 py-1"><Input type="number" className="w-20 h-7 text-xs" value={quotaMin.combat} min={0} onChange={(e)=>{ const v=Math.max(0, Number(e.target.value||0)); setQuotaMin(prev=>({ ...prev, combat:v })); applyDebounced(); }} /></div>
                            <div className="bg-background px-2 py-1"><Input type="number" className="w-20 h-7 text-xs" value={quotaMin.shop} min={0} onChange={(e)=>{ const v=Math.max(0, Number(e.target.value||0)); setQuotaMin(prev=>({ ...prev, shop:v })); applyDebounced(); }} /></div>
                            <div className="bg-background px-2 py-1 text-[11px]">最大</div>
                            <div className="bg-background px-2 py-1"><Input type="number" className="w-20 h-7 text-xs" value={quotaMax.event} min={0} onChange={(e)=>{ const v=Math.max(0, Number(e.target.value||0)); setQuotaMax(prev=>({ ...prev, event:v })); applyDebounced(); }} /></div>
                            <div className="bg-background px-2 py-1"><Input type="number" className="w-20 h-7 text-xs" value={quotaMax.combat} min={0} onChange={(e)=>{ const v=Math.max(0, Number(e.target.value||0)); setQuotaMax(prev=>({ ...prev, combat:v })); applyDebounced(); }} /></div>
                            <div className="bg-background px-2 py-1"><Input type="number" className="w-20 h-7 text-xs" value={quotaMax.shop} min={0} onChange={(e)=>{ const v=Math.max(0, Number(e.target.value||0)); setQuotaMax(prev=>({ ...prev, shop:v })); applyDebounced(); }} /></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {isScriptRoute && !scriptId && (
                <div className="sm:col-span-3 text-xs text-muted-foreground">
                  已进入剧本房路由，正在同步剧本配置…（请稍候，或返回首页重新创建时选择具体剧本）
                </div>
              )}
              {scriptId && (
                <div className="sm:col-span-3 text-xs text-muted-foreground">
                  当前为剧本房间：地图与事件按所选剧本的定制配置运行，上述地图生成与配额设置将被忽略。
                </div>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>关闭</Button>
          </div>
        </DialogContent>
      </Dialog>

      {roomReady && (
        <div className="rounded border p-4">
          <h2 className="font-semibold mb-2">玩家列表</h2>
          <ul className="space-y-2 text-sm">
            {room.players.map((p: PlayerLite) => {
              const ch = p.charId ? charDict[p.charId] : undefined;
              const initials = (p.name || '?').trim().slice(0, 2).toUpperCase();
              return (
                <li key={p.id} className="flex items-center gap-3">
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div>
                          <Avatar className="size-8">
                            {ch?.avatarUrl ? <AvatarImage src={normalizeImageUrl(ch.avatarUrl)} alt={p.name} /> : <AvatarImage alt={p.name} />}
                            <AvatarFallback className="text-[10px]">{initials}</AvatarFallback>
                          </Avatar>
                        </div>
                      </TooltipTrigger>
                      {ch && (
                        <TooltipContent>
                          <div className="text-xs leading-5">
                            <div className="font-medium mb-1">{ch.name}</div>
                            <div className="grid grid-cols-3 gap-x-3 gap-y-1">
                              <div>HP {ch.hp}</div><div>ATK {ch.attack}</div><div>DEF {ch.defense}</div>
                              <div>SPD {ch.speed}</div><div>CR {ch.crit}</div><div>CD {ch.critDamage}</div>
                              <div>LUCK {ch.luck}</div><div>WIS {ch.wisdom}</div><div>STA {ch.stamina}</div>
                            </div>
                          </div>
                        </TooltipContent>
                      )}
                    </Tooltip>
                  </TooltipProvider>
                  <div className="flex-1 min-w-0">
                    <div className="truncate">
                      {p.name} {p.id === player.id ? '(你)' : ''} {p.id === room.owner ? '· 房主' : ''} {p.online === false ? '· 离线' : ''}
                    </div>
                    <div className="opacity-70 truncate">
                      {p.cls || '未选职业'} / {p.charId ? (ch?.name || '已选角色') : '未选角色'} / {p.ready ? '已准备' : '未准备'}
                    </div>
                    {ch && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        HP {ch.hp} · ATK {ch.attack} · DEF {ch.defense} · SPD {ch.speed}
                      </div>
                    )}
                  </div>
                  {room.owner === player.id && p.id !== player.id && (
                    <Button size="sm" variant="destructive" onClick={() => {
                      const socket = getSocket();
                      socket.emit('room:kick', { roomId: room.id, targetId: p.id }, (res: { ok?: boolean; error?: string }) => {
                        if (!res || !res.ok) toast.error(res?.error || '踢出失败');
                      });
                    }}>踢出</Button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="mt-4">
            <div className="text-sm mb-2">选择职业：</div>
            {classes.length ? (
              <div className="flex flex-wrap gap-2">
                {classes.map(c => (
                  <Button key={c.key} variant={cls === c.key ? 'default' : 'outline'} onClick={() => onSelectClass(c.key)}>
                    {c.name}
                  </Button>
                ))}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">暂无职业数据，请到 /admin 添加或稍后重试。</div>
            )}

            {!!cls && (
              <div className="mt-4">
                <div className="text-sm mb-2">选择角色：</div>
                {characters.length ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {characters.map(ch => (
                      <button key={ch.id} className={["flex items-center gap-2 border rounded p-2 text-left", charId === ch.id ? 'border-primary' : 'border-border'].join(' ')} onClick={() => onSelectCharacter(ch.id)}>
                        {ch.avatarUrl ? (
                          <Image src={normalizeImageUrl(ch.avatarUrl)} alt={ch.name} width={40} height={40} className="rounded object-cover" />
                        ) : (
                          <div className="w-10 h-10 rounded bg-slate-200" />
                        )}
                        <div className="flex-1">
                          <div className="font-medium">{ch.name}</div>
                          <div className="text-xs opacity-70">HP {ch.hp} · ATK {ch.attack} · DEF {ch.defense} · SPD {ch.speed} · CR {ch.crit} · CD {ch.critDamage}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">该职业暂无角色，请在 /admin 中添加。</div>
                )}
              </div>
            )}
            <div className="mt-3 flex gap-2 items-center">
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span>
                      <Button
                        variant={me?.ready ? 'outline' : 'default'}
                        onClick={onToggleReady}
                        disabled={!me?.cls || !me?.charId}
                      >
                        {me?.ready ? '取消准备' : '准备'}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  {!me?.cls ? (
                    <TooltipContent>请先选择职业</TooltipContent>
                  ) : (
                    !me?.charId ? <TooltipContent>请先选择角色</TooltipContent> : null
                  )}
                </Tooltip>
              </TooltipProvider>
              {room.owner === player.id && allReady && (
                <Button onClick={onStart}>开始游戏</Button>
              )}
            </div>
          </div>
        </div>
      )}

      <Dialog open={needName} onOpenChange={(o) => setNeedName(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>输入昵称</DialogTitle>
            <DialogDescription>进入房间前请设置你的昵称，你的昵称会保存在本地。</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input placeholder="你的昵称" value={name} onChange={(e) => setName(e.target.value)} />
            <Button onClick={onConfirmName} disabled={!name}>确定</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>修改昵称</DialogTitle>
            <DialogDescription>修改你的昵称并立即生效。</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input placeholder="新的昵称" value={rename} onChange={(e) => setRename(e.target.value)} />
            <Button
              onClick={() => {
                const newName = rename.trim();
                if (!newName) return;
                try { localStorage.setItem('nickname', newName); } catch {}
                setName(newName);
                const socket = getSocket();
                if (room.id) {
                  socket.emit('room:rename', { roomId: room.id, name: newName }, (res: import('@/lib/types').ApiAck | undefined) => {
                    if (res?.ok) {
                      toast.success('昵称已更新');
                    } else {
                      toast.error(res?.error || '修改失败');
                    }
                    setRenameOpen(false);
                  });
                } else {
                  setRenameOpen(false);
                }
              }}
              disabled={!rename.trim()}
            >保存</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
