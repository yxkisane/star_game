"use client";
import React, { useMemo, useState, useRef, useEffect, useCallback } from "react";
import Image from "next/image";
import type { Stats } from "@/lib/types";

import { useAppSelector } from "@/lib/store";
import type { RootState } from "@/lib/store";
import type {
  PlayerSummary,
  MapData,
  CombatPayload,
  ItemStack,
  CombatLogEntry,
  Character,
  ApiAck,
  CombatEnemy,
} from "@/lib/types";
import { getSocket, getClientId } from "@/lib/socket";
import { GraphQLClient, gql } from "graphql-request";
import { getGraphqlUrl, normalizeImageUrl } from "@/lib/env";
import { aStar } from "@/lib/pathfinding";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useRouter } from "next/navigation";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Drawer,
  DrawerContent as DrawerContentBase,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
} from "@/components/ui/drawer";
import { slotLabel, EQUIP_SLOT_ORDER, armorTypeToSlot } from "@/lib/equip";

// re-alias DrawerContent to avoid name clash with DialogContent
const DrawerContent = DrawerContentBase;

// 主游戏页面组件（此前被破坏的函数封装恢复）
export default function GamePage() {
  const router = useRouter();
  const isMobile = useIsMobile();
  // 基础选择器（全部放在组件内，避免顶层 hooks 非法调用）
  const roomId = useAppSelector((s: RootState) => s.room.id);
  const roomCode = useAppSelector((s: RootState) => s.room.code);
  const roomStatus = useAppSelector((s: RootState) => s.room.status);
  const roomTurn = useAppSelector((s: RootState) => s.room.turn);
  const roomActive = useAppSelector((s: RootState) => s.room.activePlayerId);
  const ownerId = useAppSelector((s: RootState) => s.room.owner);
  // 直接从 store 读取，利用 ?? 默认值，避免 useMemo 对 || 回退造成的依赖警告
  const storePlayers = useAppSelector((s: RootState) => s.room.players);
  const players = useMemo<PlayerSummary[]>(() => storePlayers ?? [], [storePlayers]);
  const stats = useAppSelector((s: RootState) => s.room.stats) as Record<string, Stats> | undefined;
  const tradeLogs = useAppSelector((s: RootState) => s.room.tradeLogs);
  const nodeLabels = useAppSelector((s: RootState) => s.room.nodeLabels) as Record<string, string> | undefined;
  const equippedMap = useAppSelector((s: RootState) => s.room.equipped);
  const storePositions = useAppSelector((s: RootState) => s.room.positions);
  const positions = useMemo<Record<string, string>>(() => storePositions ?? {}, [storePositions]);
  const roomSettings = useAppSelector((s: RootState) => s.room.settings);
  const map = useAppSelector((s: RootState) => s.game.map) as MapData | undefined;
  const myId = getClientId();
  const isScriptRoom = !!roomSettings?.scriptId;
  const [mounted, setMounted] = useState(false); useEffect(() => setMounted(true), []);

  // 交互 / 回合相关本地状态（原先散落的顶层变量全部迁移进来）
  const [turnInfo, setTurnInfo] = useState<{ playerId?: string; ap?: number; turn?: number; layer?: number; skipTurnsRemaining?: number } | null>(null);
  const [eventInfo, setEventInfo] = useState<null | { type?: string; nodeId: string }>(null);
  const [actionInfo, setActionInfo] = useState<null | { category?: { key?: string; name?: string; intro?: string; imageUrl?: string }; event?: { id?: string; name?: string; intro?: string; imageUrl?: string; type?: string }; effect?: Record<string, unknown>; source?: string }>(null);
  // 路径规划
  const [path, setPath] = useState<string[] | null>(null);
  const plannedPathRef = useRef<string[] | null>(null);
  const lastSentRef = useRef<string | null>(null);
  const myNode = positions[myId || ""];
  const myNodeType = useMemo(() => {
    if (!myNode || !map) return undefined; return map.nodes.find(n => n.id === myNode)?.type;
  }, [myNode, map]);

  // 移动端抽屉状态
  const [mobileTeamOpen, setMobileTeamOpen] = useState(false);
  const [mobileLogOpen, setMobileLogOpen] = useState(false);
  const [mobileQuestOpen, setMobileQuestOpen] = useState(false);

  // 角色详情独立子组件，避免在渲染分支内直接使用 Hook 造成 Hook 顺序不一致
  function PlayerDetailView({ playerId }: { playerId: string }) {
    const p = players.find(x => x.id === playerId);
    const s = stats?.[playerId];
    const eq = (equippedMap?.[playerId] ?? {}) as { weapon?: ItemStack | null; armors?: Record<string, ItemStack | null> };
    const equippedItemsBySlot: Record<string, ItemStack | null> = {};
    EQUIP_SLOT_ORDER.forEach(slot => {
      if (slot === 'weapon') equippedItemsBySlot[slot] = eq.weapon || null;
      else equippedItemsBySlot[slot] = (eq.armors || {})[slot] || null;
    });
    const attrKeys = ['hp', 'attack', 'defense', 'speed', 'crit', 'critDamage', 'luck', 'wisdom', 'stamina'] as const;
    type AttrKey = typeof attrKeys[number];
    const readAttrs = (stack: ItemStack | null | undefined): Partial<Record<AttrKey, number>> => {
      const eff = stack?.effect;
      if (eff && typeof eff === 'object') {
        const maybe = (eff as Record<string, unknown>).attrs as unknown;
        if (maybe && typeof maybe === 'object') {
          const out: Partial<Record<AttrKey, number>> = {};
          for (const k of attrKeys) {
            const raw = (maybe as Record<string, unknown>)[k];
            if (typeof raw === 'number' && Number.isFinite(raw)) out[k] = raw;
          }
          return out;
        }
      }
      return {};
    };
    const equipTotals: Record<string, number> = {};
    attrKeys.forEach(k => equipTotals[k] = 0);
    Object.values(equippedItemsBySlot).forEach(it => {
      if (!it) return;
      const attrs = readAttrs(it);
      for (const k of attrKeys) {
        const v = Number(attrs[k] || 0);
        if (v) equipTotals[k] = (equipTotals[k] || 0) + v;
      }
    });
    const attrLabel: Record<string, string> = { hp: 'HP', attack: '攻击', defense: '防御', speed: '速度', crit: '暴击', critDamage: '暴伤', luck: '幸运', wisdom: '智力', stamina: '体力' };
    const compact = isMobile;
    const [tab, setTab] = useState<'base' | 'equip' | 'attr'>('base');
    if (!p) return <div className="p-4 text-sm text-muted-foreground">未找到该角色</div>;

    const BaseSection = (
      <div className="space-y-3 text-sm">
        <div className="flex items-center gap-3">
          <Avatar className="size-12 ring-1 ring-border"><AvatarFallback>{(p.name || '?').slice(0, 2)}</AvatarFallback></Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-medium leading-tight truncate" title={p.name}>{p.name}</div>
            <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
              <span>职业 {p.cls || '-'}</span><span>星币 {p.coins ?? '-'}</span>{'hp' in (s || {}) && <span>HP {s?.hp}</span>}
            </div>
          </div>
        </div>
        {!compact && (
          <div className="grid grid-cols-3 md:grid-cols-4 gap-2 text-[11px]">
            {Object.keys(attrLabel).slice(0, 8).map(k => (
              <div key={k} className="rounded border px-2 py-1 flex items-center justify-between"><span>{attrLabel[k]}</span><span className="text-muted-foreground">{(s as Record<string, number> | undefined)?.[k] ?? '-'}</span></div>
            ))}
          </div>
        )}
      </div>
    );

    const EquipSection = (
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {EQUIP_SLOT_ORDER.map(slot => {
          const item = equippedItemsBySlot[slot];
          return (
            <div key={slot} className="border rounded p-1 flex flex-col items-center gap-1 text-[11px] min-h-[82px] bg-muted/40">
              {item ? (item.imageUrl ? <Image src={normalizeImageUrlCb(item.imageUrl)} alt={item.name || 'item'} width={40} height={40} className="w-10 h-10 rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />) : <div className="w-10 h-10 rounded bg-slate-200/60 flex items-center justify-center text-[10px] text-muted-foreground">空</div>}
              <div className="w-full truncate text-center" title={item?.name || slotLabel(slot)}>{item?.name || slotLabel(slot)}</div>
              {item && (() => { const attrsObj = readAttrs(item); const keys = Object.keys(attrsObj).filter(k => Number((attrsObj as Record<string, number>)[k]) !== 0).slice(0, 2); if (!keys.length) return null; return <div className="flex flex-wrap justify-center gap-1 text-[10px] text-emerald-600">{keys.map(k => { const v = (attrsObj as Record<string, number>)[k]; return <span key={k}>{v > 0 ? '+' : ''}{v}{attrLabel[k] || k}</span>; })}</div>; })()}
            </div>
          );
        })}
      </div>
    );

    const AttrSection = (
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
        {Object.keys(attrLabel).map(k => {
          const val = (s as Record<string, number> | undefined)?.[k]; const bonus = equipTotals[k]; return (
            <div key={k} className="rounded border p-2 flex items-center justify-between text-sm">
              <span>{attrLabel[k]}</span>
              <span className="text-muted-foreground ml-2 flex items-center gap-1 text-xs">{val ?? '-'}{bonus ? <em className="not-italic text-emerald-600">+{bonus}</em> : null}</span>
            </div>
          );
        })}
      </div>
    );

    return (
      <div className="flex flex-col h-full max-h-[80vh]">
        <div className="px-4 pt-4 pb-2 pr-10 border-b">{/* pr-10 为右上角默认关闭按钮留出空间 */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="font-medium mr-2">角色详情</div>
            <div className="flex gap-1 text-xs flex-wrap">
              <button onClick={() => setTab('base')} className={["px-2 py-1 rounded", tab === 'base' ? "bg-primary text-primary-foreground" : "hover:bg-muted"].join(' ')}>概要</button>
              <button onClick={() => setTab('equip')} className={["px-2 py-1 rounded", tab === 'equip' ? "bg-primary text-primary-foreground" : "hover:bg-muted"].join(' ')}>装备</button>
              <button onClick={() => setTab('attr')} className={["px-2 py-1 rounded", tab === 'attr' ? "bg-primary text-primary-foreground" : "hover:bg-muted"].join(' ')}>属性</button>
            </div>
          </div>
        </div>
        <div className="p-4 overflow-auto flex-1 space-y-4">
          {tab === 'base' && BaseSection}
          {tab === 'equip' && EquipSection}
          {tab === 'attr' && AttrSection}
        </div>
      </div>
    );
  }

  // 实时 AP（由 game:ap 推送维护），初始取 turnInfo?.ap
  const [apRealtime, setApRealtime] = useState<number>(0);

  // Mini 任务列表组件（移动端任务抽屉使用）
  function MiniQuestList() {
    const roomSettingsInner = useAppSelector((s: RootState) => s.room.settings);
    const roomQuests = useAppSelector((s: RootState) => s.room.quests) as Array<{ id: string; type?: string; name?: string; intro?: string | null; conditions?: string | null; completed?: boolean }> | undefined;
    const scriptIdInner = roomSettingsInner?.scriptId || undefined;
    const [quests, setQuests] = useState<Array<{ id: string; type: string; name: string; intro?: string | null; conditions?: string | null; completed?: boolean }>>([]);
    const client = useMemo(() => new GraphQLClient(getGraphqlUrl()), []);
    useEffect(() => {
      if (Array.isArray(roomQuests) && roomQuests.length) {
        setQuests(roomQuests.map(q => ({ id: q.id, type: String(q.type || 'MAIN').toUpperCase(), name: q.name || '', intro: q.intro ?? null, conditions: q.conditions ?? null, completed: !!q.completed })));
        return;
      }
      (async () => {
        if (!scriptIdInner) { setQuests([]); return; }
        try { const q = gql`query($scriptId: String!) { quests(scriptId: $scriptId) { id type name intro } }`; const data = await client.request<{ quests: Array<{ id: string; type: string; name: string; intro?: string | null }> }>(q, { scriptId: scriptIdInner }); setQuests((data.quests || []).map(q => ({ ...q, type: String(q.type || 'MAIN').toUpperCase(), completed: false }))); } catch { setQuests([]); }
      })();
    }, [client, scriptIdInner, roomQuests]);
    const mains = quests.filter(q => q.type === 'MAIN');
    const sides = quests.filter(q => q.type === 'SIDE');
    return (
      <div className="space-y-3">
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">主线 {mains.filter(q => q.completed).length}/{mains.length}</div>
          <div className="space-y-1">
            {mains.length === 0 && <div className="text-muted-foreground">（暂无）</div>}
            {mains.map(q => <div key={q.id} className="rounded border px-2 py-1 flex items-center justify-between"><span className="truncate mr-2">{q.name}</span>{q.completed ? <span className="px-1 rounded bg-emerald-500/20 text-emerald-700 text-[10px]">完成</span> : <span className="px-1 rounded bg-slate-500/20 text-slate-500 text-[10px]">未完成</span>}</div>)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground mb-1">支线 {sides.filter(q => q.completed).length}/{sides.length}</div>
          <div className="space-y-1">
            {sides.length === 0 && <div className="text-muted-foreground">（暂无）</div>}
            {sides.map(q => <div key={q.id} className="rounded border px-2 py-1 flex items-center justify-between"><span className="truncate mr-2">{q.name}</span>{q.completed ? <span className="px-1 rounded bg-emerald-500/20 text-emerald-700 text-[10px]">完成</span> : <span className="px-1 rounded bg-slate-500/20 text-slate-500 text-[10px]">未完成</span>}</div>)}
          </div>
        </div>
      </div>
    );
  }

  // 以下原先顶层的逻辑保持不变（仅缩进）

  // 实时 AP（由 game:ap 推送维护），初始取 turnInfo?.ap
  // （原行保留，实际逻辑在上方）

  useEffect(() => {
    setApRealtime(Number(turnInfo?.ap || 0));
  }, [turnInfo?.ap]);
  const [shopInfo, setShopInfo] = useState<{ playerId: string; eventId?: string; items: ItemStack[] } | null>(null);
  const [openShopItems, setOpenShopItems] = useState<ItemStack[] | null>(null);
  const [shopPendingIndex, setShopPendingIndex] = useState<number | null>(null);
  const [combatInfo, setCombatInfo] = useState<CombatPayload | null>(null);
  // 战斗日志改为结构化：仅在当前会话内累积，不通过刷新恢复
  type LocalCombatLogEntry = {
    round: number;
    attacker: string;
    defender: string;
    damage: number;
    crit?: boolean;
    defenderHpAfter?: number;
    raw?: unknown;
    text?: string; // 后端生成的直接可显示文本
    attackerId?: string;
    defenderId?: string;
  };
  // 旧版 combat 字段兼容（单敌）
  type LegacyCombat = {
    enemyName?: string;
    enemyId?: string;
    enemyHpLeft?: number;
    enemyHpBefore?: number;
    enemyMaxHp?: number;
  };
  const [combatLog, setCombatLog] = useState<LocalCombatLogEntry[]>([]);
  // 本地持久化键（按房间隔离 + 兼容旧键迁移）
  const LS_GENERIC_INFO = 'combat.persist.info';
  const LS_GENERIC_LOG = 'combat.persist.log';
  const computeLsKeys = useCallback(() => {
    const rid = roomId || '';
    const rcode = roomCode || '';
    const ns = rid || rcode || '';
    if (!ns) return null;
    return {
      info: `${LS_GENERIC_INFO}:${ns}`,
      log: `${LS_GENERIC_LOG}:${ns}`,
    };
  }, [roomId, roomCode]);
  const lsKeysRef = useRef<{ info: string; log: string } | null>(null);
  useEffect(() => { lsKeysRef.current = computeLsKeys(); }, [computeLsKeys]);
  // 记录最近一次已知的每个单位HP（用于日志渲染兜底）
  const combatLastHpRef = useRef<Record<string, number>>({});
  // 当前战斗指纹（用于判定是否为新战斗并清空旧日志）
  const combatSignatureRef = useRef<string>('');
  // 行动锚点引用（每条日志）
  const combatLogRefs = useRef<Array<HTMLDivElement | null>>([]);
  // 日志 / 时间轴滚动 & 虚拟化支持
  const combatLogScrollRef = useRef<HTMLDivElement | null>(null);
  const combatTimelineRef = useRef<HTMLDivElement | null>(null);
  const VIRTUAL_THRESHOLD = 300;
  const [virtualOffset, setVirtualOffset] = useState(0);
  const onVirtualScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (combatLog.length < VIRTUAL_THRESHOLD) return;
    setVirtualOffset((e.target as HTMLDivElement).scrollTop);
  }, [combatLog.length]);

  // 统一规范化图片地址（支持 /uploads/... 相对路径）
  const normalizeImageUrlCb = useCallback((url?: string | null) => normalizeImageUrl(url), []);
  // 渐进战斗日志显示控制
  const [combatDisplayCount, setCombatDisplayCount] = useState(0);
  // 标记：本次是从本地恢复（刷新后），不需要播放渐进动画
  const restoredFullRef = useRef(false);
  // 展示条数变化时自动滚动到底（延迟一帧确保渲染完成）
  useEffect(() => {
    if (combatDisplayCount <= 0) return;
    const sc = combatLogScrollRef.current; if (sc) requestAnimationFrame(() => { sc.scrollTop = sc.scrollHeight; });
    const tl = combatTimelineRef.current; if (tl) tl.scrollTop = tl.scrollHeight;
  }, [combatDisplayCount]);
  useEffect(() => {
    // 如果是恢复出来的 combatInfo，不清零
    if (!combatInfo) { setCombatDisplayCount(0); return; }
    if (restoredFullRef.current) {
      // 已恢复过，确保显示完整
      setCombatDisplayCount(combatLog.length);
      return;
    }
    // 新战斗正常清零
    setCombatDisplayCount(0);
  }, [combatInfo, combatLog.length]);
  useEffect(() => {
    if (!combatInfo) return;
    if (restoredFullRef.current) return; // 恢复模式下不播放动画
    if (combatDisplayCount >= combatLog.length) return;
    const t = setTimeout(() => setCombatDisplayCount(c => Math.min(combatLog.length, c + 1)), 400);
    return () => clearTimeout(t);
  }, [combatDisplayCount, combatLog, combatInfo]);
  // end turn（提前声明，供后续 hooks 使用，避免 TDZ）
  const [endingTurn, setEndingTurn] = useState(false);
  const endTurn = useCallback(() => {
    if (!roomId) {
      toast.error("未加入房间");
      return;
    }
    if (endingTurn) return;
    setEndingTurn(true);
    const socket = getSocket();
    socket.emit("game:endStep", { roomId }, (res: ApiAck) => {
      setEndingTurn(false);
      if (!res?.ok) toast.error(res?.error || "结束回合失败");
      else {
        toast.success("已结束回合");
        // 结束回合后立即关闭所有节点交互面板，避免界面残留
        setEventInfo(null);
        setActionInfo(null);
        setShopInfo(null);
        setCombatInfo(null);
      }
    });
  }, [roomId, endingTurn]);
  // 自动跳过回合：当轮到我且 skipTurnsRemaining>0 时立即结束回合（只触发一次）
  const autoSkipRef = useRef<string | null>(null);
  useEffect(() => {
    const skipRemain = Number(turnInfo?.skipTurnsRemaining || 0);
    const isMyTurn = (turnInfo?.playerId ?? roomActive) === myId;
    const turnKey = `${turnInfo?.turn || roomTurn || 0}:${turnInfo?.playerId || roomActive || ''}`;
    if (isMyTurn && skipRemain > 0) {
      if (autoSkipRef.current !== turnKey) {
        autoSkipRef.current = turnKey;
        // 延迟少量时间让界面显示“跳过中”再结束
        setTimeout(() => { if (!endingTurn) endTurn(); }, 300);
      }
    } else if (!isMyTurn) {
      autoSkipRef.current = null;
    }
  }, [turnInfo?.turn, turnInfo?.playerId, turnInfo?.skipTurnsRemaining, roomActive, myId, endingTurn, endTurn, roomTurn]);
  const [summary, setSummary] = useState<
    | null
    | {
      roomId: string;
      turn: number;
      layers: number;
      duration: number;
      result?: "success" | "failure" | string;
      players: Array<{
        id: string;
        name: string;
        kills: number;
        coinsGained: number;
        coinsSpent: number;
        finalCoins: number;
      }>;
    }
  >(null);
  const lastCombatKeyRef = useRef<string | null>(null);
  // 最近一次处理的 combatId（后端提供）；用于去重
  const lastCombatIdRef = useRef<string | null>(null);
  // 移除旧交互弹窗缓存 lastNodeModalRef

  // derived turn
  const currentTurn = turnInfo?.turn ?? roomTurn ?? 1;
  const currentPlayerId = turnInfo?.playerId ?? roomActive;
  const activePlayerRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    activePlayerRef.current = turnInfo?.playerId ?? roomActive;
  }, [turnInfo?.playerId, roomActive]);

  // end turn

  // 工具：清理当前房间的持久化键（提前声明，供 sockets 使用）
  const clearCombatPersist = useCallback(() => {
    try {
      const keys = lsKeysRef.current;
      if (keys) {
        localStorage.removeItem(keys.info);
        localStorage.removeItem(keys.log);
      }
      // 兼容旧键
      localStorage.removeItem(LS_GENERIC_INFO);
      localStorage.removeItem(LS_GENERIC_LOG);
    } catch { }
  }, []);

  // characters dictionary for avatars/stats
  const [charDict, setCharDict] = useState<Record<string, Character>>({});
  useEffect(() => {
    const ids = Array.from(
      new Set(players.map((p) => p.charId).filter((x): x is string => Boolean(x)))
    );
    if (!ids.length) {
      setCharDict({});
      return;
    }
    const client = new GraphQLClient(getGraphqlUrl());
    (async () => {
      try {
        const q = gql`
          query($ids: [ID!]!) {
            charactersByIds(ids: $ids) {
              id
              name
              avatarUrl
              hp
              attack
              defense
              speed
              crit
              critDamage
              luck
              wisdom
              stamina
            }
          }
        `;
        const data = await client.request<{ charactersByIds: Character[] }>(q, { ids });
        const dict: Record<string, Character> = {};
        for (const c of data.charactersByIds) dict[c.id] = c;
        setCharDict(dict);
      } catch {
        setCharDict({});
      }
    })();
  }, [players]);

  // sockets
  useEffect(() => {
    const socket = getSocket();

    const onEvent = (payload: { type?: string; nodeId?: string } | null) => {
      if (payload?.type === "event" && payload?.nodeId) {
        if (activePlayerRef.current !== myId) return;
        setEventInfo({ type: payload.type, nodeId: payload.nodeId });
        // inline 交互面板无需缓存
      }
    };

    type ActionPayload = {
      category?: { key?: string; name?: string; intro?: string; imageUrl?: string };
      event?: { id?: string; name?: string; intro?: string; imageUrl?: string; type?: string };
      effect?: Record<string, unknown>;
      source?: string;
    };
    const onAction = (payload: ActionPayload | null) => {
      if (payload?.category?.key === "item" || payload?.source === "item" || payload?.event?.type === "item")
        return;
      if (activePlayerRef.current !== myId) return;
      if (payload && payload.category && payload.event) {
        setEventInfo(null);
        setActionInfo(payload);
        // inline 交互面板无需缓存
      }
    };

    const onTurn = (payload: { playerId?: string; ap?: number; turn?: number; layer?: number; skipTurnsRemaining?: number } | null) => {
      if (payload?.playerId) {
        setTurnInfo({
          playerId: payload.playerId,
          ap: Number(payload.ap || 0),
          turn: Number(payload.turn || 1),
          layer: Number(payload.layer || 1),
          skipTurnsRemaining: Number(payload.skipTurnsRemaining || 0),
        });
        if (payload.playerId !== myId) { setEventInfo(null); setActionInfo(null); setShopInfo(null); setCombatInfo(null); }
      }
    };

    const onAp = (payload: { playerId?: string; ap?: number } | null) => {
      if (!payload || !payload.playerId) return;
      if (payload.playerId === myId) {
        setApRealtime(Number(payload.ap || 0));
      }
    };
    socket.on("game:ap", onAp);

    const onShop = (payload: { playerId: string; items: ItemStack[]; eventId?: string }) => {
      if (!payload || !Array.isArray(payload.items)) return;
      if (payload.playerId !== myId) return;
      setEventInfo(null);
      setShopInfo(payload);
      setOpenShopItems(payload.items || []);
      // inline 交互面板无需缓存
    };

    const onCombat = (payload: CombatPayload) => {
      if (!(payload && typeof payload.win === "boolean")) return;
      if (payload.playerId && payload.playerId !== myId) return;
      // 用 combatId 去重（若无则后退到旧 key 逻辑）
      if (payload.combatId) {
        if (lastCombatIdRef.current === payload.combatId) return;
        lastCombatIdRef.current = payload.combatId;
        // 新战斗：重置显示进度
        restoredFullRef.current = false;
        setCombatDisplayCount(0);
      }
      try {
        if (payload?.enemies) {
          // 调试：打印敌人头像与 hp 信息
          console.debug('[combat] enemies payload', payload.enemies.map(e => ({ id: e.id, name: e.name, avatar: e.avatarUrl, hp: e.hp, hpLeft: e.hpLeft })));
          // 头像缺失时尝试从 log raw 中推断（暂无其他来源，只记录）
          const missingAvatar = payload.enemies.filter(e => !e.avatarUrl).map(e => e.id);
          if (missingAvatar.length) console.debug('[combat] missing avatarUrl for enemies:', missingAvatar);
          // hpLeft fallback：若未提供且战斗未胜利，保留 maxHp；若已胜利且缺失则 0
          for (const e of payload.enemies) {
            if (typeof e.hpLeft !== 'number' || !Number.isFinite(e.hpLeft)) {
              e.hpLeft = payload.win ? 0 : (Number(e.hp) || Number(e.maxHp) || 0);
            }
          }
        }
      } catch { }
      // 放宽为 unknown[]，并在后续用守卫筛选
      let rawLog: unknown[] = Array.isArray(payload.log) ? (payload.log as unknown[]) : [];
      // 如果是一次新的战斗（根据 win/hpLeft+第一条日志指纹判断），清空旧日志防止残留造成“幽灵怪”错觉
      try {
        const first = rawLog[0] as Partial<CombatLogEntry> | undefined;
        const combatSignature = `${payload.playerId || ''}|${payload.win ? 'W' : 'L'}|${rawLog.length > 0 ? (first?.round || '') + ':' + (first?.attackerId || '') + ':' + (first?.defenderId || '') : 'empty'}`;
        if (combatSignatureRef.current !== combatSignature) {
          combatSignatureRef.current = combatSignature;
          setCombatLog([]);
          combatLastHpRef.current = {};
        }
      } catch { }
      try {
        // 前端再做一层防御性过滤：仅保留 attacker / defender 都属于参与实体集合的日志
        const enemyIds = (payload.enemies || []).map(e => e.id).filter(Boolean);
        const enemySet = new Set<string>(enemyIds as string[]);
        const isLogObj = (x: unknown): x is CombatLogEntry | (CombatLogEntry & { attackerName?: string; defenderName?: string; text?: string }) =>
          !!x && typeof x === 'object' && x !== null && 'defenderId' in (x as Record<string, unknown>);
        rawLog = rawLog.filter(en => {
          if (!isLogObj(en)) return false;
          const d = en.defenderId;
          if (!d) return false;
          return enemySet.has(d) || d === payload.playerId;
        });
      } catch { }
      const keyObj = {
        playerId: payload.playerId,
        win: !!payload.win,
        hpLeft: Number(payload.hpLeft || 0),
        len: rawLog.length,
        first: rawLog[0] || null,
        last: rawLog[rawLog.length - 1] || null,
      };
      const key = JSON.stringify(keyObj);
      if (lastCombatKeyRef.current === key) return;
      lastCombatKeyRef.current = key;
      setEventInfo(null);
      let lastEnemyHp: number | undefined = undefined;
      try {
        for (let i = rawLog.length - 1; i >= 0; i--) {
          const e = rawLog[i] as unknown;
          if (e && typeof e === 'object' && 'defenderId' in (e as Record<string, unknown>)) {
            const obj = e as Partial<CombatLogEntry>;
            if (obj.defenderId && obj.defenderId !== payload.playerId) {
              const v = Number(obj.defenderHpAfter);
              if (Number.isFinite(v)) { lastEnemyHp = v; break; }
            }
          }
        }
      } catch { }
      // 累积结构化日志（去重连续重复）
      setCombatLog((prev) => {
        const next: LocalCombatLogEntry[] = [...prev];
        const lastHpMap: Record<string, number> = { ...combatLastHpRef.current };
        // 初始化：玩家初始hp / 敌人初始hp
        try {
          // removed unused: const meName = players.find(p=>p.id===myId)?.name || '我方';
          // 以稳定的玩家ID作为键，避免名字变更导致的映射出错
          const meKey = payload.playerId || myId || 'player';
          if (!(meKey in lastHpMap)) lastHpMap[meKey] = Number(payload.playerMaxHp || payload.hpLeft || 0);
          const ens = Array.isArray(payload.enemies) ? payload.enemies : [];
          if (ens.length > 0) {
            ens.forEach((en, idx) => {
              const label = en.id || (ens.length > 1 ? `${en.name}#${idx + 1}` : en.name);
              const baseMax = Number(en.maxHp ?? en.hp ?? 0);
              const initHp = baseMax > 0 ? baseMax : Number(en.hpLeft ?? 0);
              if (!(label in lastHpMap)) lastHpMap[label] = initHp;
            });
          } else {
            // 单敌人旧格式（若存在）
            const legacy = payload as unknown as LegacyCombat;
            if (legacy && legacy.enemyName) {
              const label = legacy.enemyName;
              if (!(label in lastHpMap)) lastHpMap[label] = Number(legacy.enemyHpLeft || legacy.enemyMaxHp || 0);
            }
          }
        } catch { }
        for (const e of rawLog) {
          if (!e || typeof e === 'string') continue; // 忽略纯字符串
          const obj = e as Partial<CombatLogEntry> & { attackerName?: string; defenderName?: string; text?: string };
          const r = Number(obj.round || 0);
          const attackerId = obj.attackerId || '';
          const defenderId = obj.defenderId || '';
          // 展示名称优先使用 name，但血量映射一律按 id 记账，避免同名多体造成 oscillation
          const attacker = obj.attackerName || attackerId || '未知';
          const defender = obj.defenderName || defenderId || '目标';
          const entry: LocalCombatLogEntry = {
            round: r,
            attacker,
            defender,
            damage: Math.max(0, Number(obj.damage || 0)),
            crit: !!obj.isCrit,
            defenderHpAfter: Number(obj.defenderHpAfter),
            raw: e,
            text: obj.text,
            attackerId,
            defenderId,
          };
          if (!Number.isFinite(entry.defenderHpAfter)) {
            // 尝试根据上一条 HP 与伤害推导
            const prevHp = lastHpMap[defenderId || defender];
            if (Number.isFinite(prevHp)) {
              entry.defenderHpAfter = Math.max(0, prevHp - entry.damage);
            }
          }
          if (Number.isFinite(entry.defenderHpAfter)) lastHpMap[defenderId || defender] = entry.defenderHpAfter as number;
          const last = next[next.length - 1];
          if (!(last && last.round === entry.round && last.attacker === entry.attacker && last.defender === entry.defender && last.damage === entry.damage && last.crit === entry.crit && last.defenderHpAfter === entry.defenderHpAfter)) {
            next.push(entry);
          }
        }
        combatLastHpRef.current = lastHpMap;
        return next;
      });
      const enriched = {
        ...payload,
        enemyHpLeft: payload.win ? 0 : Number.isFinite(Number(lastEnemyHp)) ? Number(lastEnemyHp) : undefined,
      } as CombatPayload & { enemyHpLeft?: number };
      setCombatInfo(enriched);
      // 不再维护字符串数组
      // inline 交互面板无需缓存
    };

    const onShopResult = (payload: { itemIndex?: number; itemsLeft?: ItemStack[] } | null) => {
      if (payload && typeof payload.itemIndex === "number") toast.success("购买成功");
      if (Array.isArray(payload?.itemsLeft)) setOpenShopItems(payload.itemsLeft);
    };

    const onInfo = (payload: { type?: string; playerId?: string; nodeId?: string; toPlayerId?: string; reason?: string; event?: { id?: string; name?: string } } | null) => {
      if (payload?.type === "bossWait") {
        toast.info("首领战等待：请全员汇合后开始");
      } else if (payload?.type === "help") {
        const from = players.find((p) => p.id === payload.playerId)?.name || payload?.playerId || "队友";
        const at = payload?.toPlayerId ? players.find((p) => p.id === payload.toPlayerId)?.name || payload.toPlayerId : "";
        toast.message(`${from} 请求救援${at ? `（@${at}）` : ""}`);
      } else if (payload?.type === "eventBlocked") {
        const nm = payload?.event?.name || "事件";
        toast.error(`${nm} 条件未满足${payload?.reason ? `：${payload.reason}` : ""}`);
      }
    };

    const onSummary = (
      payload:
        | {
          roomId: string;
          turn: number;
          layers: number;
          duration: number;
          result?: "success" | "failure" | string;
          players: Array<{ id: string; name: string; kills: number; coinsGained: number; coinsSpent: number; finalCoins: number }>;
        }
        | null
    ) => {
      if (payload && Array.isArray(payload.players)) {
        setSummary(payload);
        setEventInfo(null);
        setActionInfo(null);
        setShopInfo(null);
        setCombatInfo(null);
      }
    };

    const onClosed = () => {
      clearCombatPersist();
      try {
        const code = localStorage.getItem("room.code");
        if (code) {
          const base = isScriptRoom ? '/room/script' : '/room';
          router.push(`${base}/${String(code).toUpperCase()}`);
        } else {
          router.push("/");
        }
      } catch {
        router.push("/");
      }
    };
    const onKicked = () => {
      toast.error("你已被移出房间");
      clearCombatPersist();
      try {
        const code = localStorage.getItem("room.code");
        if (code) {
          const base = isScriptRoom ? '/room/script' : '/room';
          router.push(`${base}/${String(code).toUpperCase()}`);
        }
        else router.push("/");
      } catch {
        router.push("/");
      }
    };

    socket.on("game:event", onEvent);
    socket.on("game:action", onAction);
    socket.on("game:turn", onTurn);
    socket.on("game:ap", onAp);
    socket.on("game:shop", onShop);
    socket.on("game:combat", onCombat);
    socket.on("game:shopResult", onShopResult);
    socket.on("game:info", onInfo);
    socket.on("game:summary", onSummary);
    socket.on("room:closed", onClosed);
    socket.on("room:kicked", onKicked);

    return () => {
      socket.off("game:event", onEvent);
      socket.off("game:action", onAction);
      socket.off("game:turn", onTurn);
      socket.off("game:ap", onAp);
      socket.off("game:shop", onShop);
      socket.off("game:combat", onCombat);
      socket.off("game:shopResult", onShopResult);
      socket.off("game:summary", onSummary);
      socket.off("game:info", onInfo);
      socket.off("room:closed", onClosed);
      socket.off("room:kicked", onKicked);
    };
  }, [myId, router, players, clearCombatPersist, isScriptRoom]);

  // 持久化：combatInfo 或 combatLog 变化时写入 localStorage
  useEffect(() => {
    try {
      const keys = lsKeysRef.current;
      const key = keys?.info || LS_GENERIC_INFO;
      if (combatInfo) {
        // 存储精简 combatInfo（不含循环引用）
        const rest = { ...(combatInfo as CombatPayload & { [k: string]: unknown }) };
        // 去除日志字段，避免循环/无用数据
        delete (rest as Record<string, unknown>).log;
        localStorage.setItem(key, JSON.stringify(rest));
        // 若当前使用了泛用键且房间键可用，迁移到房间键
        if (keys && key === LS_GENERIC_INFO) {
          localStorage.setItem(keys.info, JSON.stringify(rest));
          localStorage.removeItem(LS_GENERIC_INFO);
        }
      } else {
        localStorage.removeItem(key);
      }
    } catch { }
  }, [combatInfo, lsKeysRef]);
  useEffect(() => {
    try {
      const keys = lsKeysRef.current;
      const key = keys?.log || LS_GENERIC_LOG;
      if (combatLog.length > 0) {
        localStorage.setItem(key, JSON.stringify(combatLog));
        if (keys && key === LS_GENERIC_LOG) {
          localStorage.setItem(keys.log, JSON.stringify(combatLog));
          localStorage.removeItem(LS_GENERIC_LOG);
        }
      } else {
        localStorage.removeItem(key);
      }
    } catch { }
  }, [combatLog]);
  // 初始恢复（仅在首次挂载且当前没有 combatInfo/log 时）
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    const keys = lsKeysRef.current;
    // 等 roomId/roomCode 可用后再尝试恢复；若一直不可用，则仍尝试使用旧泛用键
    if (!keys && !localStorage.getItem(LS_GENERIC_INFO) && !localStorage.getItem(LS_GENERIC_LOG)) return;
    restoredRef.current = true;
    try {
      let restored = false;
      // 优先读房间键，其次泛用键
      const infoStr = (keys && localStorage.getItem(keys.info)) || localStorage.getItem(LS_GENERIC_INFO);
      const logStr = (keys && localStorage.getItem(keys.log)) || localStorage.getItem(LS_GENERIC_LOG);
      if (!combatInfo && infoStr) {
        const parsed = JSON.parse(infoStr) as CombatPayload;
        if (parsed && typeof parsed === 'object') { setCombatInfo(parsed); restored = true; }
      }
      if ((combatLog?.length || 0) === 0 && logStr) {
        const parsed = JSON.parse(logStr) as LocalCombatLogEntry[];
        if (Array.isArray(parsed)) {
          setCombatLog(parsed);
          setCombatDisplayCount(parsed.length);
          restored = true;
        }
      }
      if (restored) {
        restoredFullRef.current = true;
        // 迁移：若读自泛用键且房间键可用，则写入房间键并清除泛用
        if (keys) {
          if (infoStr && !localStorage.getItem(keys.info)) localStorage.setItem(keys.info, infoStr);
          if (logStr && !localStorage.getItem(keys.log)) localStorage.setItem(keys.log, logStr);
          localStorage.removeItem(LS_GENERIC_INFO);
          localStorage.removeItem(LS_GENERIC_LOG);
        }
      }
    } catch { }
  }, [roomId, roomCode, combatInfo, combatLog.length]);



  // redirect back to room when in lobby (unless summary open)
  useEffect(() => {
    if (!summary && roomStatus === "in_lobby" && roomCode) {
      const base = isScriptRoom ? '/room/script' : '/room';
      router.push(`${base}/${String(roomCode).toUpperCase()}`);
    }
  }, [roomStatus, roomCode, router, summary, isScriptRoom]);

  // map layout
  const layout = useMemo(() => {
    if (!map)
      return null as null | {
        positions: Record<string, { x: number; y: number }>;
        width: number;
        height: number;
        maxPerRow: number;
      };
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

  // pan/zoom handlers
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const draggingRef = useRef<{ x: number; y: number } | null>(null);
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
    if (!draggingRef.current) return;
    setOffset({ x: e.clientX - draggingRef.current.x, y: e.clientY - draggingRef.current.y });
  };
  const onMouseUp = () => {
    draggingRef.current = null;
  };

  // --- Mobile touch drag & pinch zoom ---
  const touchDragRef = useRef<null | { startX: number; startY: number; baseX: number; baseY: number; moved: boolean }>(null);
  const pinchRef = useRef<null | { dist: number; startScale: number; ending?: boolean }>(null);
  const lastTouchCenterRef = useRef<{ x: number; y: number } | null>(null);
  const clampScale = (v: number) => Math.max(0.4, Math.min(2.5, v));
  const getDistance = (a: { clientX: number; clientY: number }, b: { clientX: number; clientY: number }) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      touchDragRef.current = { startX: t.clientX, startY: t.clientY, baseX: offset.x, baseY: offset.y, moved: false };
      pinchRef.current = null; // 单指开始时取消 pinch
    } else if (e.touches.length === 2) {
      // 进入双指缩放模式
      const [t1, t2] = [e.touches[0], e.touches[1]];
      pinchRef.current = { dist: getDistance(t1, t2), startScale: scale };
      // 记录中心（后续可用于更平滑的缩放定位，当前未偏移 translate）
      lastTouchCenterRef.current = { x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 };
      touchDragRef.current = null; // 双指时取消拖拽
    }
  };
  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinchRef.current && e.touches.length === 2) {
      const [t1, t2] = [e.touches[0], e.touches[1]];
      const nd = getDistance(t1, t2);
      if (pinchRef.current.dist > 0) {
        const ratio = nd / pinchRef.current.dist;
        const ns = clampScale(pinchRef.current.startScale * ratio);
        setScale(ns);
        e.preventDefault();
      }
      return;
    }
    if (touchDragRef.current && e.touches.length === 1) {
      const t = e.touches[0];
      const dx = t.clientX - touchDragRef.current.startX;
      const dy = t.clientY - touchDragRef.current.startY;
      if (!touchDragRef.current.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        touchDragRef.current.moved = true;
      }
      setOffset({ x: touchDragRef.current.baseX + dx, y: touchDragRef.current.baseY + dy });
      // 阻止页面滚动
      e.preventDefault();
    }
  };
  const onTouchEnd = () => {
    // 手指全部抬起后清理引用
  if (pinchRef.current?.ending) return;
    pinchRef.current = null;
    touchDragRef.current = null;
  };

  // detail/inventory dialogs state
  const [detailPlayerId, setDetailPlayerId] = useState<string | null>(null);
  const [inventoryOpenFor, setInventoryOpenFor] = useState<string | null>(null);
  const [sellInfo, setSellInfo] = useState<null | { itemIndex: number; max: number; name: string }>(null);
  const [sellQty, setSellQty] = useState<string>("1");
  const [invSearch, setInvSearch] = useState<string>("");
  const [invSort, setInvSort] = useState<string>("name");
  const [useInfo, setUseInfo] = useState<null | { itemIndex: number; max: number; name: string }>(null);
  const [useQty, setUseQty] = useState<string>("1");
  const [transferTo, setTransferTo] = useState<string>("");
  const [transferAmt, setTransferAmt] = useState<string>("");
  const [useOnInfo, setUseOnInfo] = useState<
    | null
    | { itemIndex: number; name: string; targets: Array<{ id: string; name: string }> }
  >(null);
  const [useOnTarget, setUseOnTarget] = useState<string>("");
  const [itemTransferInfo, setItemTransferInfo] = useState<
    | null
    | { itemIndex: number; name: string; max: number; targets: Array<{ id: string; name: string }> }
  >(null);
  const [itemTransferTarget, setItemTransferTarget] = useState<string>("");
  const [itemTransferQty, setItemTransferQty] = useState<string>("1");
  // 已移除交易撤销功能，相关状态删除

  useEffect(() => {
    if (!roomId || !myId) return;
    const socket = getSocket();
    socket.emit('game:sync', { roomId }, (res: ApiAck & { ap?: number; interaction?: { kind?: string; payload?: unknown } }) => {
      if (res?.ok) {
        if (typeof res.ap === 'number') setApRealtime(Number(res.ap));
        const inter = res.interaction;
        if (inter && inter.kind) {
          if (inter.kind === 'event') {
            const nodeId = positions[myId] || '';
            const p = (inter.payload as { type?: string } | undefined);
            setEventInfo({ type: p?.type || 'event', nodeId });
          } else if (inter.kind === 'shop') {
            type ShopInterPayload = { playerId?: string; items?: ItemStack[]; eventId?: string };
            const p = (inter.payload || {}) as ShopInterPayload;
            // 兼容旧数据：如果缺失 playerId，则视为自己的商店
            if (!p.playerId) p.playerId = myId;
            if (p.playerId === myId) {
              setShopInfo({ playerId: p.playerId!, items: Array.isArray(p.items) ? p.items : [], eventId: p.eventId });
              setOpenShopItems(Array.isArray(p.items) ? p.items : []);
            }
          } else if (inter.kind === 'action') {
            const p = inter.payload || {};
            setActionInfo(p);
          } else if (inter.kind === 'combat') {
            // 刷新仅恢复概要，不恢复详细日志（combatLog 保持为空）
            const p = (inter.payload || {}) as CombatPayload;
            setCombatInfo(p);
          }
        }
      }
    });
  }, [roomId, myId, positions]);

  return (
    <div className="h-svh overflow-hidden flex flex-col p-4 md:p-6 pb-20 md:pb-6">
      {/* 顶部状态栏 */}
      <div className="mb-4 rounded-lg border p-3 flex flex-wrap items-center gap-3 justify-between shrink-0">
        <div className="text-base">
          回合 {currentTurn} · 层数 {(() => {
            // 开放地图：固定 1/1；若后端 summary.layers 提供则回退显示
            const total = Number(summary?.layers || 1);
            return `1/${Math.max(1, total)}`;
          })()} · 当前：{(() => {
            const pid = currentPlayerId;
            return players.find((p) => p.id === pid)?.name || (pid ?? "-");
          })()}
        </div>
        <div className="flex items-center gap-2 ml-auto">
          {roomCode && (
            <Button size="sm" variant="outline" onClick={() => {
              try {
                clearCombatPersist();
                const base = isScriptRoom ? '/room/script' : '/room';
                router.push(`${base}/${String(roomCode).toUpperCase()}`);
              } catch { }
            }}>返回大厅</Button>
          )}
        </div>
      </div>

      {/* 主区域：桌面三列，移动端仅地图与交互 */}
      <div className="flex-1 min-h-0 overflow-hidden h-full grid md:grid-cols-12 gap-4">
        {/* 左：队伍列表（移动端隐藏，改为抽屉） */}
        <div className="md:col-span-3 min-h-0 h-full hidden md:block">
          <div className="rounded border p-3 h-full min-h-0 flex flex-col">
            <div className="text-sm font-medium mb-1">队伍</div>
            <ScrollArea className="flex-1 pr-2" hideScrollbar>
              <div className="space-y-2 text-xs">
                {players.map((pl) => {
                  const ch = pl.charId ? charDict[pl.charId] : undefined;
                  const s = stats?.[pl.id];
                  const isTurn = pl.id === currentPlayerId;
                  const isMe = pl.id === myId;
                  return (
                    <div key={pl.id} className={`relative rounded border p-2 flex gap-2 items-center ${isTurn ? 'border-primary' : ''}`}>
                      <Avatar className="size-8 ring-1 ring-background cursor-pointer" onClick={() => setDetailPlayerId(pl.id)}>
                        {ch?.avatarUrl ? <AvatarImage src={normalizeImageUrlCb(ch.avatarUrl)} alt={pl.name} /> : <AvatarImage alt={pl.name} />}
                        <AvatarFallback>{(pl.name || '?').slice(0, 2).toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="truncate font-medium" title={pl.name}>{pl.name}</span>
                          {isTurn && <span className="text-[10px] px-1 rounded bg-primary/10 text-primary">回合</span>}
                          {isMe && <span className="text-[10px] px-1 rounded bg-sky-500/10 text-sky-600">我</span>}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>HP {s?.hp ?? '-'}</span>
                          <span>币 {pl.coins ?? '-'}</span>
                          {isTurn && <span>AP {apRealtime}</span>}
                        </div>
                      </div>
                      <span
                        className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer select-none text-lg leading-none px-1 rounded hover:bg-muted"
                        title="详情"
                        onClick={() => setDetailPlayerId(pl.id)}
                      >…</span>
                    </div>
                  );
                })}
                {players.length === 0 && <div className="text-muted-foreground">（暂无玩家）</div>}
              </div>
            </ScrollArea>
          </div>
        </div>

        {/* 中：地图 / 内联交互面板 */}
        <div className="md:col-span-6 min-h-0 h-full">
          {(() => {
            const hasInteraction = currentPlayerId === myId && (eventInfo || actionInfo || shopInfo || combatInfo);
            if (!map) return <div className="rounded border p-6 text-sm text-muted-foreground h-full flex items-center justify-center">等待房主开始游戏…</div>;
            if (hasInteraction) {
              return (
                <div className="rounded border p-4 h-full flex flex-col gap-3 overflow-hidden">
                  {eventInfo && (
                    <div className="flex-1 flex flex-col">
                      <div className="font-medium mb-1">触发事件 · 节点 {eventInfo.nodeId}</div>
                      <div className="text-sm text-muted-foreground flex-1">类型：{eventInfo.type}</div>
                    </div>
                  )}
                  {actionInfo && (
                    <div className="flex-1 flex flex-col overflow-hidden">
                      <div className="font-medium mb-1 truncate">{actionInfo.category?.name || '事件'} - {actionInfo.event?.name || ''}</div>
                      {(actionInfo.event?.intro || actionInfo.category?.intro) && <div className="text-xs text-muted-foreground mb-2 line-clamp-3">{actionInfo.event?.intro || actionInfo.category?.intro}</div>}
                      {actionInfo.effect && (
                        <div className="text-xs overflow-auto pr-2 flex-1">
                          <div className="font-medium mb-1">效果</div>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {(() => {
                              type EventEffect = { attrs?: Record<string, number>; coinsDelta?: number; actionPointsDelta?: number; skipTurns?: number; extraTurns?: number; };
                              const eff = (actionInfo?.effect || {}) as EventEffect;
                              const name = (() => { const pid = currentPlayerId; return players.find(p => p.id === pid)?.name || '该玩家'; })();
                              const statName: Record<string, string> = { hp: '生命', attack: '攻击', defense: '防御', speed: '速度', crit: '暴击率', critDamage: '暴击伤害', luck: '幸运', wisdom: '智慧', stamina: '体力' };
                              const lines: React.ReactNode[] = [];
                              const attrs = eff.attrs || {};
                              for (const [k, vv] of Object.entries(attrs)) { const v = Number(vv || 0); if (!v) continue; const cn = statName[k] || k; lines.push(<li key={k} className={v > 0 ? 'text-emerald-600' : 'text-red-600'}>{v > 0 ? `${name} 获得了 ${v} 点${cn}` : `${name} 失去了 ${Math.abs(v)} 点${cn}`}</li>); }
                              if (eff.coinsDelta) { const v = Number(eff.coinsDelta); lines.push(<li key='coins' className={v > 0 ? 'text-emerald-600' : 'text-red-600'}>{v > 0 ? `${name} 获得了 ${v} 星币` : `${name} 失去了 ${Math.abs(v)} 星币`}</li>); }
                              if (eff.actionPointsDelta) { const v = Number(eff.actionPointsDelta); lines.push(<li key='ap' className={v > 0 ? 'text-emerald-600' : 'text-red-600'}>{v > 0 ? `${name} 获得了 ${v} 点行动点` : `${name} 失去了 ${Math.abs(v)} 点行动点`}</li>); }
                              if (eff.skipTurns) lines.push(<li key='skip' className='text-red-600'>{`${name} 将跳过 ${eff.skipTurns} 个回合`}</li>);
                              if (eff.extraTurns) lines.push(<li key='extra' className='text-emerald-600'>{`${name} 获得了 ${eff.extraTurns} 个额外回合`}</li>);
                              return lines;
                            })()}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                  {shopInfo && (
                    <div className="flex-1 flex flex-col overflow-hidden">
                      <div className="font-medium mb-1">商店</div>
                      <div className="text-xs text-muted-foreground mb-2">{myNodeType === 'start' ? '商店浏览完可结束回合继续' : '购买道具或点击“结束回合”继续'}</div>
                      <div className="text-xs mb-2">我的星币：{(() => { const me = players.find(p => p.id === myId); return me?.coins ?? 0; })()}</div>
                      <ScrollArea className="flex-1 pr-2" hideScrollbar>
                        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(180px,1fr))]">
                          {(openShopItems ?? shopInfo.items ?? []).length === 0 && <div className="text-xs text-muted-foreground">（暂无商品）</div>}
                          {(openShopItems ?? shopInfo.items ?? []).map?.((it: ItemStack, idx: number) => (
                            <div key={idx} className={`border rounded-md p-2 flex flex-col gap-1 ${shopPendingIndex === idx ? 'opacity-60' : 'opacity-100'}`}>
                              <div className="flex items-center gap-2">
                                {(() => {
                                  const src = normalizeImageUrlCb(it.imageUrl);
                                  if (!src) return <div className="w-12 h-12 rounded bg-slate-200" />;
                                  return (
                                    <Image
                                      src={src}
                                      alt={it.name || 'item'}
                                      width={48}
                                      height={48}
                                      className="w-12 h-12 rounded object-cover"
                                      onError={(e: React.SyntheticEvent<HTMLImageElement>) => { const img = e.currentTarget; img.style.display = 'none'; if (process.env.NODE_ENV !== 'production') console.warn('[shop image] load fail', src); const parent = img.parentElement as HTMLElement | null; if (parent) { const div = document.createElement('div'); div.className = 'w-12 h-12 rounded bg-slate-200'; parent.appendChild(div); } }}
                                    />
                                  );
                                })()}
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium truncate">{it.name || '道具'}</div>
                                  <div className="text-[11px] text-muted-foreground mt-0.5 whitespace-nowrap">价格：{Math.max(0, Number(it.price || 0))} · 库存：x{Math.max(1, Number(it.count || 1))}</div>
                                </div>
                              </div>
                              <div className="flex justify-end">
                                <Button size="sm" className="h-7 px-2" disabled={shopPendingIndex === idx} onClick={() => { if (!roomId) return; const socket = getSocket(); setShopPendingIndex(idx); socket.emit('game:shopBuy', { roomId, itemIndex: idx }, (res: ApiAck) => { if (!res?.ok) { toast.error(res?.error || '购买失败'); setShopPendingIndex(null); } else { setTimeout(() => setShopPendingIndex(null), 150); } }); }}>购买</Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </ScrollArea>
                    </div>
                  )}
                  {combatInfo && (
                    <div className="flex-1 flex flex-col overflow-hidden">
                      <div className="font-medium mb-1 flex items-center justify-between">
                        <span>战斗 {(combatInfo.boss || combatInfo.elite) ? '· 首领' : ''} {combatInfo.win ? '胜利' : '失败'}</span>
                        <div className="flex items-center gap-2">
                          {combatDisplayCount < combatLog.length && (
                            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setCombatDisplayCount(combatLog.length)}>快进</Button>
                          )}
                        </div>
                      </div>
                      {(() => {
                        const me = players.find(p => p.id === myId);
                        const myMax = Number((combatInfo?.playerMaxHp) || stats?.[myId || '']?.hp || 100) || 100;
                        // 动态 HP 回放
                        interface HpRuntime { max: number; cur: number; }
                        const hpMap: Record<string, HpRuntime> = {};
                        const ensure = (id: string, guess: number) => { if (!id) return; if (!hpMap[id]) hpMap[id] = { max: guess, cur: guess }; };
                        const playerKey = myId || 'player';
                        ensure(playerKey, myMax);
                        const enemiesArrDyn: CombatEnemy[] = Array.isArray(combatInfo?.enemies) ? (combatInfo!.enemies as CombatEnemy[]) : [];
                        if (enemiesArrDyn.length > 0) {
                          enemiesArrDyn.forEach(en => { const eMax = Number(en.maxHp || en.hp || en.hpLeft || 100) || 100; ensure(en.id || en.name, eMax); });
                        } else if ((combatInfo as unknown as LegacyCombat)?.enemyName) {
                          const legacy = combatInfo as unknown as LegacyCombat;
                          const singleMax = Number(legacy?.enemyMaxHp || legacy?.enemyHpBefore || legacy?.enemyHpLeft || 100) || 100; ensure(legacy?.enemyId || legacy?.enemyName || 'enemy', singleMax);
                        }
                        const revealedDyn = combatLog.slice(0, combatDisplayCount);
                        const firstDefDyn: Record<string, { after: number; dmg: number }> = {};
                        for (const l of revealedDyn) {
                          if (l.defenderId && Number.isFinite(l.defenderHpAfter) && firstDefDyn[l.defenderId] === undefined) firstDefDyn[l.defenderId] = { after: l.defenderHpAfter as number, dmg: l.damage };
                        }
                        Object.entries(firstDefDyn).forEach(([id, info]) => { const init = info.after + info.dmg; ensure(id, init); if (hpMap[id]) { hpMap[id].max = Math.max(hpMap[id].max, init); hpMap[id].cur = hpMap[id].max; } });
                        for (const l of revealedDyn) {
                          const id = l.defenderId || l.defender;
                          if (!id) continue;
                          ensure(id, (Number.isFinite(l.defenderHpAfter) ? (l.defenderHpAfter as number) + l.damage : l.damage) || 1);
                          if (Number.isFinite(l.defenderHpAfter)) hpMap[id].cur = Math.max(0, Math.min(hpMap[id].max, l.defenderHpAfter as number));
                          else hpMap[id].cur = Math.max(0, hpMap[id].cur - l.damage);
                        }
                        const myHp = hpMap[playerKey]?.cur ?? myMax;
                        const enemies: CombatEnemy[] = Array.isArray(combatInfo?.enemies) ? (combatInfo!.enemies as CombatEnemy[]) : [];
                        const bar = (cur: number, max: number, color: string) => <div className="h-2 w-full rounded bg-slate-200 dark:bg-slate-700 overflow-hidden"><div className={`h-full ${color} transition-all duration-500`} style={{ width: `${(max ? cur / max : 0) * 100}%` }} /></div>;
                        if (enemies.length === 0) {
                          // 单敌动态：从 hpMap 中取
                          const legacy = combatInfo as unknown as LegacyCombat;
                          const enemyIdKey = legacy?.enemyId || legacy?.enemyName || 'enemy';
                          const enemyMax = hpMap[enemyIdKey]?.max ?? (Number(legacy?.enemyMaxHp || legacy?.enemyHpBefore || 100) || 100);
                          const enemyHp = hpMap[enemyIdKey]?.cur ?? Math.max(0, Math.min(enemyMax, Number(legacy?.enemyHpLeft ?? enemyMax)));
                          const enemyName = legacy?.enemyName || '敌人';
                          return (
                            <div className="mb-3 grid grid-cols-2 gap-4 items-center">
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-2">
                                  <Avatar className="size-10 ring-1 ring-background">
                                    {(() => { const ch = players.find(p => p.id === myId)?.charId ? charDict[players.find(p => p.id === myId)!.charId!] : undefined; return ch?.avatarUrl ? <AvatarImage src={normalizeImageUrlCb(ch.avatarUrl)} alt={me?.name || '我方'} /> : <AvatarFallback>{(me?.name || '?').slice(0, 2)}</AvatarFallback>; })()}
                                  </Avatar>
                                  <div className="text-xs font-medium truncate" title={me?.name}>{me?.name || '我方'}</div>
                                </div>
                                <div className="text-[10px] text-muted-foreground">HP {myHp}/{myMax}</div>
                                {bar(myHp, myMax, 'bg-emerald-500')}
                              </div>
                              <div className="flex flex-col gap-1 items-end">
                                <div className="flex items-center gap-2 flex-row-reverse">
                                  <Avatar className="size-10 ring-1 ring-background"><AvatarFallback>{enemyName.slice(0, 2)}</AvatarFallback></Avatar>
                                  <div className="text-xs font-medium truncate" title={enemyName}>{enemyName}</div>
                                </div>
                                <div className="text-[10px] text-muted-foreground">HP {enemyHp}/{enemyMax}</div>
                                {bar(enemyHp, enemyMax, 'bg-red-500')}
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div className="mb-3 flex flex-col gap-3">
                            <div className="flex items-start gap-4">
                              <div className="flex flex-col gap-1 min-w-[120px]">
                                <div className="flex items-center gap-2">
                                  <Avatar className="size-10 ring-1 ring-background">
                                    {(() => { const ch = players.find(p => p.id === myId)?.charId ? charDict[players.find(p => p.id === myId)!.charId!] : undefined; return ch?.avatarUrl ? <AvatarImage src={normalizeImageUrlCb(ch.avatarUrl)} alt={me?.name || '我方'} /> : <AvatarFallback>{(me?.name || '?').slice(0, 2)}</AvatarFallback>; })()}
                                  </Avatar>
                                  <div className="text-xs font-medium truncate" title={me?.name}>{me?.name || '我方'}</div>
                                </div>
                                <div className="text-[10px] text-muted-foreground">HP {myHp}/{myMax}</div>
                                {bar(myHp, myMax, 'bg-emerald-500')}
                              </div>
                              <div className="flex-1 grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(120px,1fr))' }}>
                                {enemies.map((en, i) => {
                                  // 动态多敌血量：优先使用 hpMap 中记录（按 id 或 name 兜底）
                                  const key = en.id || en.name;
                                  const dynMax = key && hpMap[key]?.max;
                                  const dynCur = key && hpMap[key]?.cur;
                                  const fallbackMax = Number(en.maxHp || en.hp || en.hpLeft || 100) || 100;
                                  const eMax = Number.isFinite(dynMax as number) ? (dynMax as number) : fallbackMax;
                                  // 如果 hpMap 有值用 cur，否则用服务器提供的 hpLeft/hp
                                  const fallbackCur = Math.max(0, Math.min(fallbackMax, Number(en.hpLeft ?? en.hp ?? fallbackMax)));
                                  const eHp = Number.isFinite(dynCur as number) ? Math.max(0, Math.min(eMax, dynCur as number)) : fallbackCur;
                                  return (
                                    <div key={en.id || i} className="rounded border p-2 flex flex-col gap-1">
                                      <div className="flex items-center gap-2">
                                        <Avatar className="size-8 ring-1 ring-background">
                                          {en.avatarUrl ? <AvatarImage src={normalizeImageUrlCb(en.avatarUrl)} alt={en.name || '敌人'} /> : <AvatarFallback>{(en.name || '敌').slice(0, 2)}</AvatarFallback>}
                                        </Avatar>
                                        <div className="min-w-0 flex-1">
                                          <div className="text-[11px] font-medium truncate" title={en.name}>{en.name || '敌人'}</div>
                                          <div className="text-[10px] text-muted-foreground">HP {eHp}/{eMax}</div>
                                        </div>
                                      </div>
                                      {bar(eHp, eMax, 'bg-red-500')}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                      <div className="text-xs text-muted-foreground mb-2">
                        {typeof combatInfo.coinsRewarded === 'number' && <>获得星币：+{Math.max(0, Number(combatInfo.coinsRewarded || 0))} · </>}
                        {combatInfo.win ? '战斗胜利' : '战斗失败'}
                      </div>
                      {/* 战斗日志 + 左侧行动头像时间轴 */}
                      <div className="flex h-44 md:h-56 lg:h-64 gap-2 mb-2">
                        {/* 行动轴：按出现顺序显示攻击者头像，可横向滚动 */}
                        <div className="w-56 flex flex-col rounded border overflow-auto py-1 no-scrollbar">
                          {combatLog.length === 0 && <div className="text-center text-[11px] text-muted-foreground">--</div>}
                          {combatLog.slice(0, combatDisplayCount).map((e, i) => {

                            const attackerPlayer = players.find(p => p.id === e.attackerId);
                            // 敌人头像：尝试从 combatInfo.enemies 匹配 id/name
                            const enemiesArr: CombatEnemy[] = Array.isArray(combatInfo?.enemies) ? (combatInfo!.enemies as CombatEnemy[]) : [];
                            let avatarUrl: string | undefined = undefined;
                            let initials = e.attacker.slice(0, 2);
                            if (attackerPlayer) {
                              const ch = attackerPlayer.charId ? charDict[attackerPlayer.charId] : undefined;
                              avatarUrl = (ch?.avatarUrl || undefined) as string | undefined;
                              initials = attackerPlayer.name.slice(0, 2);
                            } else {
                              const enemyObj = enemiesArr.find(en => en.id === e.attackerId || en.name === e.attacker);
                              if (enemyObj) {
                                avatarUrl = enemyObj.avatarUrl ?? undefined;
                                initials = (enemyObj.name || '敌').slice(0, 2);
                              }
                            }
                            const active = i === combatDisplayCount - 1;
                            return (
                              <button key={i} onClick={() => {
                                const el = combatLogRefs.current[i];
                                el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }} className={`relative group flex items-center gap-2 px-2 py-1 text-left text-[11px] border-b last:border-b-0 hover:bg-accent/40 ${active ? 'bg-accent/60 font-medium' : ''}`}>
                                <Avatar className="size-6 ring-1 ring-background shrink-0">
                                  {avatarUrl ? <AvatarImage src={normalizeImageUrlCb(avatarUrl)} alt={e.attacker} /> : <AvatarFallback className="text-[10px]">{initials}</AvatarFallback>}
                                </Avatar>
                                <div className="min-w-0 flex-1 truncate">{e.attacker}</div>
                                <span className="absolute right-1 top-1 text-[9px] text-muted-foreground">R{e.round}</span>
                              </button>
                            );
                          })}
                        </div>
                        {/* 日志主体（虚拟列表 + 自动滚动 + 暴击图标） */}
                        <div ref={combatLogScrollRef} onScroll={onVirtualScroll} className="flex-1 rounded border overflow-auto no-scrollbar">
                          <div className="p-2 text-[11px] pr-3 relative">
                            {combatLog.length === 0 && <div className="text-muted-foreground">（无战斗日志）</div>}
                            {(() => {
                              const shown = combatLog.slice(0, combatDisplayCount);
                              if (shown.length === 0) return null;
                              if (combatLog.length < 300) {
                                return shown.map((e, i) => {
                                  const remainHp = (() => {
                                    if (Number.isFinite(e.defenderHpAfter || NaN)) return e.defenderHpAfter;
                                    const prev = combatLastHpRef.current[e.defenderId || e.defender];
                                    if (typeof prev === 'number') {
                                      if (e.damage >= prev) return 0;
                                      return Math.max(0, prev - e.damage);
                                    }
                                    return '?';
                                  })();
                                  const text = e.text || `${e.attacker} 对 ${e.defender} 造成 ${e.damage} 伤害，剩余HP ${remainHp}`;
                                  return (
                                    <div key={i} ref={(el) => { combatLogRefs.current[i] = el; }} className="flex items-start gap-2 mb-1">
                                      <span className="text-[10px] px-1 rounded bg-slate-200/60 dark:bg-slate-700/50 shrink-0">R{e.round}</span>
                                      <span className="whitespace-pre-wrap break-words leading-snug flex-1">
                                        {text}
                                        {e.crit && <span className="ml-1 inline-flex items-center text-rose-600"><svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 9.5 8.5 2 9.5l6 4.5L6.5 21 12 17.5 17.5 21 16 14l6-4.5-7.5-1L12 2z" /></svg>暴击</span>}
                                      </span>
                                    </div>
                                  );
                                });
                              }
                              // 虚拟化
                              const ROW_EST = 20;
                              const top = virtualOffset;
                              const viewportH = combatLogScrollRef.current?.clientHeight || 0;
                              const startIndex = Math.max(0, Math.floor(top / ROW_EST) - 5);
                              const visible = Math.ceil(viewportH / ROW_EST) + 10;
                              const endIndex = Math.min(shown.length, startIndex + visible);
                              const padTop = startIndex * ROW_EST;
                              const padBottom = Math.max(0, (shown.length - endIndex) * ROW_EST);
                              return (
                                <div style={{ paddingTop: padTop, paddingBottom: padBottom }}>
                                  {shown.slice(startIndex, endIndex).map((e, iReal) => {
                                    const i = startIndex + iReal;
                                    const remainHp = (() => {
                                      if (Number.isFinite(e.defenderHpAfter || NaN)) return e.defenderHpAfter;
                                      const prev = combatLastHpRef.current[e.defenderId || e.defender];
                                      if (typeof prev === 'number') {
                                        if (e.damage >= prev) return 0;
                                        return Math.max(0, prev - e.damage);
                                      }
                                      return '?';
                                    })();
                                    const text = e.text || `${e.attacker} 对 ${e.defender} 造成 ${e.damage} 伤害，剩余HP ${remainHp}`;
                                    return (
                                      <div key={i} ref={(el) => { combatLogRefs.current[i] = el; }} className="flex items-start gap-2 mb-1" style={{ minHeight: ROW_EST }}>
                                        <span className="text-[10px] px-1 rounded bg-slate-200/60 dark:bg-slate-700/50 shrink-0">R{e.round}</span>
                                        <span className="whitespace-pre-wrap break-words leading-snug flex-1">
                                          {text}
                                          {e.crit && <span className="ml-1 inline-flex items-center text-rose-600"><svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 9.5 8.5 2 9.5l6 4.5L6.5 21 12 17.5 17.5 21 16 14l6-4.5-7.5-1L12 2z" /></svg>暴击</span>}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                      {Array.isArray(combatInfo?.drops) && (combatInfo.drops?.length || 0) > 0 && (
                        <div className="mb-2 text-xs"><div className="font-medium mb-1">奖励品</div><div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>{(combatInfo.drops || []).map((d, idx: number) => (<div key={idx} className="flex items-center gap-2 border rounded p-1">{d.imageUrl ? <Image src={normalizeImageUrlCb(d.imageUrl)} alt={d.name} width={28} height={28} className="w-7 h-7 rounded object-cover" /> : <div className="w-7 h-7 rounded bg-slate-200" />}<div className="flex-1 min-w-0"><div className="truncate text-[11px]">{d.name}</div><div className="text-[10px] text-muted-foreground">x{Math.max(1, Number(d.count || 1))}</div></div></div>))}</div></div>
                      )}
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div className="rounded border p-3 h-full">
                <div
                  className="relative overflow-hidden touch-none"
                  style={{ width: '100%', height: '100%' }}
                  onWheel={onWheel}
                  onMouseDown={onMouseDown}
                  onMouseMove={onMouseMove}
                  onMouseUp={onMouseUp}
                  onTouchStart={onTouchStart}
                  onTouchMove={onTouchMove}
                  onTouchEnd={onTouchEnd}
                  onTouchCancel={onTouchEnd}
                >
                  <div className="absolute" style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transformOrigin: '0 0', width: layout!.width, height: layout!.height }}>
                    <svg className="absolute inset-0" width={layout!.width} height={layout!.height}>{map.edges.map((e: { from: string; to: string }, i: number) => { const a = layout!.positions[e.from]; const b = layout!.positions[e.to]; return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#94a3b8" strokeWidth={2} />; })}</svg>
                    {map.nodes.map((n: { id: string; type: string }) => {
                      const p = layout!.positions[n.id];
                      const inPlanned = path?.includes(n.id);
                      const reachable = myNode
                        ? map.edges.some((e: { from: string; to: string }) =>
                          (e.from === myNode && e.to === n.id) || (e.to === myNode && e.from === n.id)
                        )
                        : false;
                      const playersHere = players.filter((pl) => positions[pl.id] === n.id);
                      const meHere = playersHere.some((pl) => pl.id === myId);
                      const cardW = 128, cardH = 72;
                      const colorMap: Record<string, string> = { event: 'bg-emerald-500', combat: 'bg-red-500', shop: 'bg-amber-500', heal: 'bg-blue-500', question: 'bg-violet-500', boss: 'bg-purple-600' };
                      const dotColor = colorMap[n.type] ?? 'bg-slate-500';
                      return (
                        <div
                          key={n.id}
                          className={['absolute rounded-lg border bg-card shadow-sm text-card-foreground', 'transition-all', reachable ? 'border-primary' : 'border-border', inPlanned ? 'ring-1 ring-violet-400/60' : '', meHere ? 'outline outline-2 outline-sky-400/60' : ''].join(' ')}
                          style={{ left: p.x - cardW / 2, top: p.y - cardH / 2, width: cardW, height: cardH }}
                          onClick={() => {
                            if (!myNode || !roomId) return;
                            const pth = aStar(map, myNode, n.id);
                            setPath(pth);
                            plannedPathRef.current = pth;
                            lastSentRef.current = null;
                            if (!pth || pth.length < 2) return;
                            const nextHop = pth[1];
                            const socket = getSocket();
                            socket.emit('game:move', { roomId, to: nextHop }, (ack: ApiAck) => {
                              if (ack?.ok) lastSentRef.current = nextHop; else plannedPathRef.current = null;
                            });
                          }}
                        >
                          <div className="p-2 h-full flex flex-col">
                            <div className="flex items-center gap-2 text-xs">
                              <span className={`inline-block h-2 w-2 rounded-full ${dotColor}`} />
                              <span className="truncate" title={(nodeLabels?.[n.id]) || ''}>{nodeLabels?.[n.id] || ''}</span>
                            </div>
                            <div className="mt-auto flex items-center gap-1">
                              {playersHere.slice(0, 4).map((pl) => {
                                const initials = (pl.name || '?').trim().slice(0, 2).toUpperCase();
                                const ch = pl.charId ? charDict[pl.charId] : undefined;
                                return (
                                  <Avatar key={pl.id} className="size-6 ring-1 ring-background">
                                    {ch?.avatarUrl ? <AvatarImage src={normalizeImageUrlCb(ch.avatarUrl)} alt={pl.name} /> : <AvatarImage alt={pl.name} />}
                                    <AvatarFallback className="text-[10px]">{initials}</AvatarFallback>
                                  </Avatar>
                                );
                              })}
                              {playersHere.length > 4 && <div className="text-[10px] text-muted-foreground">+{playersHere.length - 4}</div>}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* 右侧：日志/任务面板（移动端隐藏） */}
        <div className="md:col-span-3 min-h-0 h-full hidden md:block">
          {isScriptRoom ? (
            <ScriptSidePanel players={players} tradeLogs={tradeLogs} mounted={mounted} />
          ) : (
            <div className="rounded border p-3 flex flex-col h-full min-h-0">
              <div className="text-sm text-muted-foreground">全局日志</div>
              <div className="mt-2 flex-1 overflow-hidden min-h-0">
                <ScrollArea className="h-full">
                  <div className="space-y-1 text-xs pr-2">
                    {(!tradeLogs || tradeLogs.length === 0) && (
                      <div className="text-muted-foreground">（暂无交易）</div>
                    )}
                    {tradeLogs?.slice().reverse().map((log) => {
                      const fromName = players.find((p) => p.id === log.from)?.name || log.from;
                      const toName = players.find((p) => p.id === log.to)?.name || log.to;
                      return (
                        <div key={log.id} className="flex items-center gap-2">
                          <div className="flex-1 truncate">
                            {log.msg ? (
                              <span>{log.msg}</span>
                            ) : log.type === "coins" ? (
                              <span>
                                {fromName} → {toName} 转账 {log.amount ?? 0}
                              </span>
                            ) : (
                              <span>
                                {fromName} → {toName} 物品 {log.item?.name || "物品"} x{Math.max(1, Number(log.item?.count || 1))}
                              </span>
                            )}
                            <span className="ml-2 text-muted-foreground" suppressHydrationWarning>
                              {mounted ? new Date(log.ts).toLocaleTimeString() : ""}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </ScrollArea>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 底部操作栏（桌面端） */}
      <div className="mt-4 rounded border p-3 flex flex-wrap gap-2 justify-end shrink-0 hidden md:flex">
        {(() => { const hp = Number(stats?.[myId || ""]?.hp || 0); return currentPlayerId === myId && hp <= 0; })() && (
          <Button size="sm" variant="outline" onClick={() => { if (!roomId) return; const socket = getSocket(); socket.emit("game:askHelp", { roomId }, (res: ApiAck) => { if (!res?.ok) toast.error(res?.error || "请求失败"); }); }}>请求救援</Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => { if (myId) { setInventoryOpenFor(myId); setTransferTo(""); setTransferAmt(""); } }}>仓库</Button>
        {(() => {
          const isMyTurn = currentPlayerId === myId;
          if (!isMyTurn) return null;
          const hasPanel = !!(eventInfo || actionInfo || shopInfo || combatInfo);
          return (
            <>
              {hasPanel && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={endingTurn}
                  onClick={() => { setEventInfo(null); setActionInfo(null); setShopInfo(null); setCombatInfo(null); }}
                >关闭</Button>
              )}
              <Button size="sm" disabled={endingTurn} onClick={endTurn}>结束回合</Button>
            </>
          );
        })()}
        {ownerId === myId && (<Button size="sm" variant="destructive" onClick={() => { if (!roomId) return; const socket = getSocket(); socket.emit("room:end", { roomId }, (res: ApiAck) => { if (!res?.ok) toast.error(res?.error || "结束游戏失败"); }); }}>结束游戏</Button>)}
      </div>

      {/* 移动端底部工具栏 */}
      {isMobile && (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/70 px-2 py-2 flex items-center gap-2 justify-around md:hidden">
          <Button size="sm" variant="secondary" className="flex-1" onClick={() => setMobileTeamOpen(true)}>队伍</Button>
          <Button size="sm" variant="secondary" className="flex-1" onClick={() => setMobileLogOpen(true)}>日志</Button>
          {isScriptRoom && <Button size="sm" variant="secondary" className="flex-1" onClick={() => setMobileQuestOpen(true)}>任务</Button>}
          <Button size="sm" variant="secondary" className="flex-1" onClick={() => { if (myId) { setInventoryOpenFor(myId); setTransferTo(''); setTransferAmt(''); } }}>仓库</Button>
          {(() => { const isMyTurn = currentPlayerId === myId; if (!isMyTurn) return null; return <Button size="sm" className="flex-1" disabled={endingTurn} onClick={endTurn}>结束</Button>; })()}
        </div>
      )}
      {/* 抽屉：队伍 */}
      {isMobile && (
        <Drawer open={mobileTeamOpen} onOpenChange={setMobileTeamOpen}>
          <DrawerContent className="max-h-[85vh] flex flex-col">
            <DrawerHeader>
              <DrawerTitle>队伍</DrawerTitle>
              <DrawerDescription>玩家状态</DrawerDescription>
            </DrawerHeader>
            <div className="px-4 pb-4 overflow-auto flex-1">
              <div className="space-y-2 text-xs">
                {players.map(pl => {
                  const ch = pl.charId ? charDict[pl.charId] : undefined; const s = stats?.[pl.id]; const isTurn = pl.id === currentPlayerId; const isMe = pl.id === myId;
                  return (
                    <div key={pl.id} className={`relative rounded border p-2 flex gap-2 items-center ${isTurn ? 'border-primary' : ''}`}>
                      <Avatar className="size-8 ring-1 ring-background" onClick={() => setDetailPlayerId(pl.id)}>
                        {ch?.avatarUrl ? <AvatarImage src={normalizeImageUrlCb(ch.avatarUrl)} alt={pl.name} /> : <AvatarImage alt={pl.name} />}
                        <AvatarFallback>{(pl.name || '?').slice(0, 2).toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="truncate font-medium" title={pl.name}>{pl.name}</span>
                          {isTurn && <span className="text-[10px] px-1 rounded bg-primary/10 text-primary">回合</span>}
                          {isMe && <span className="text-[10px] px-1 rounded bg-sky-500/10 text-sky-600">我</span>}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>HP {s?.hp ?? '-'}</span>
                          <span>币 {pl.coins ?? '-'}</span>
                          {isTurn && <span>AP {apRealtime}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {players.length === 0 && <div className="text-muted-foreground">（暂无玩家）</div>}
              </div>
            </div>
            <div className="p-4 pt-0 flex justify-end"><DrawerClose asChild><Button size="sm" variant="secondary">关闭</Button></DrawerClose></div>
          </DrawerContent>
        </Drawer>
      )}
      {/* 抽屉：日志 */}
      {isMobile && (
        <Drawer open={mobileLogOpen} onOpenChange={setMobileLogOpen}>
          <DrawerContent className="max-h-[85vh] flex flex-col">
            <DrawerHeader>
              <DrawerTitle>日志</DrawerTitle>
              <DrawerDescription>{isScriptRoom ? '战斗 / 交易 / 系统' : '交易与系统'}</DrawerDescription>
            </DrawerHeader>
            <div className="px-4 pb-4 overflow-auto flex-1">
              <div className="space-y-1 text-xs pr-1">
                {(!tradeLogs || tradeLogs.length === 0) && <div className="text-muted-foreground">（暂无日志）</div>}
                {tradeLogs?.slice().reverse().map(log => {
                  const fromName = players.find(p => p.id === log.from)?.name || log.from; const toName = players.find(p => p.id === log.to)?.name || log.to;
                  return (
                    <div key={log.id} className="flex items-center gap-2">
                      <div className="flex-1 truncate">
                        {log.msg ? <span>{log.msg}</span> : log.type === 'coins' ? <span>{fromName} → {toName} 转账 {log.amount ?? 0}</span> : <span>{fromName} → {toName} 物品 {log.item?.name || '物品'} x{Math.max(1, Number(log.item?.count || 1))}</span>}
                        <span className="ml-2 text-muted-foreground" suppressHydrationWarning>{mounted ? new Date(log.ts).toLocaleTimeString() : ''}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="p-4 pt-0 flex justify-end"><DrawerClose asChild><Button size="sm" variant="secondary">关闭</Button></DrawerClose></div>
          </DrawerContent>
        </Drawer>
      )}
      {/* 抽屉：任务（剧本房间） */}
      {isMobile && isScriptRoom && (
        <Drawer open={mobileQuestOpen} onOpenChange={setMobileQuestOpen}>
          <DrawerContent className="max-h-[85vh] flex flex-col">
            <DrawerHeader>
              <DrawerTitle>任务</DrawerTitle>
              <DrawerDescription>主线与支线</DrawerDescription>
            </DrawerHeader>
            <div className="px-4 pb-4 overflow-auto flex-1 text-xs space-y-3">
              <MiniQuestList />
            </div>
            <div className="p-4 pt-0 flex justify-end"><DrawerClose asChild><Button size="sm" variant="secondary">关闭</Button></DrawerClose></div>
          </DrawerContent>
        </Drawer>
      )}

      {/* 结算弹窗（保留） */}
      <Dialog open={!!summary} onOpenChange={(o) => { if (!o) setSummary(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{summary?.result === "failure" ? "冒险失败" : "冒险成功"}</DialogTitle>
            <DialogDescription>
              回合 {summary?.turn ?? "-"} · 层数 {summary?.layers ?? "-"} · 用时 {summary ? Math.ceil((summary.duration || 0) / 1000) : "-"} 秒
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            {(summary?.players || []).map((p) => (
              <div key={p.id} className="rounded border p-2 flex flex-wrap items-center gap-2 justify-between">
                <div className="min-w-0">
                  <div className="font-medium truncate max-w-[180px]">{p.name}</div>
                </div>
                <div className="flex gap-4 text-xs text-muted-foreground">
                  <span>击杀 {p.kills}</span>
                  <span>获得币 {p.coinsGained}</span>
                  <span>消耗币 {p.coinsSpent}</span>
                  <span>结算币 {p.finalCoins}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setSummary(null)}>
              关闭
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (roomCode) {
                  clearCombatPersist();
                  const base = isScriptRoom ? '/room/script' : '/room';
                  router.push(`${base}/${String(roomCode).toUpperCase()}`);
                } else {
                  router.push("/");
                }
              }}
            >
              返回房间
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 已移除节点交互弹窗，改为中间内联面板 */}

      {/* 角色详情弹窗（使用独立组件，避免渲染分支内 Hook） */}
      <Dialog open={!!detailPlayerId} onOpenChange={(o) => { if (!o) setDetailPlayerId(null); }}>
        <DialogContent size="lg" className="max-w-xl p-0 overflow-hidden">
          {detailPlayerId && <PlayerDetailView playerId={detailPlayerId} />}
        </DialogContent>
      </Dialog>


      {/* 仓库：桌面 Dialog / 移动端 Drawer */}
      {(() => {
        if (!inventoryOpenFor) return null;
        const pid = inventoryOpenFor || "";
        const p = players.find((x) => x.id === pid);
        const equippedForPid = p ? (equippedMap?.[pid] ?? {}) as { weapon?: ItemStack | null; armors?: Record<string, ItemStack | null> } : { weapon: null, armors: {} };
        const equippedItemsBySlot: Record<string, ItemStack | null> = {};
        EQUIP_SLOT_ORDER.forEach(s => { if (s === 'weapon') equippedItemsBySlot[s] = equippedForPid.weapon || null; else equippedItemsBySlot[s] = (equippedForPid.armors || {})[s] || null; });
        const meAtSame = (otherId: string) => positions[otherId] && positions[myId || ""] && positions[otherId] === positions[myId || ""];
        const candidatesTrade = players.filter((u) => u.id !== pid && meAtSame(u.id));
        const candidatesUseOn = players.filter((u) => u.id !== pid);
        type ViewItem = ItemStack & { __orig: number };
        const rawBag: ItemStack[] = p && Array.isArray(p.items) ? p.items : [];
        let view: ViewItem[] = rawBag.map((it, i) => ({ ...it, __orig: i }));
        if (invSearch && invSearch.trim()) { const q = invSearch.trim().toLowerCase(); view = view.filter((x) => String(x?.name || "").toLowerCase().includes(q)); }
        if (invSort === 'name') view = [...view].sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
        if (invSort === 'price') view = [...view].sort((a, b) => Math.max(0, Number(a?.price || 0)) - Math.max(0, Number(b?.price || 0)));

        const inventoryContent = !p ? <div className="text-sm text-muted-foreground">未找到玩家</div> : (
          <div className="space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <div>持有星币：{p?.coins ?? 0}</div>
              {pid === myId && candidatesTrade.length > 0 && (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const to = transferTo || candidatesTrade[0]?.id || '';
                    const amt = Math.max(1, Math.floor(Number(transferAmt || '0')));
                    if (!to || !amt) { toast.error('请选择收款人并输入金额'); return; }
                    if (!roomId) return;
                    const socket = getSocket();
                    socket.emit('game:transferCoins', { roomId, toPlayerId: to, amount: amt }, () => { });
                    setTransferAmt('');
                  }}
                >
                  <Select value={transferTo || candidatesTrade[0]?.id || ''} onValueChange={setTransferTo}>
                    <SelectTrigger className="w-32 h-8"><SelectValue placeholder="选择队友" /></SelectTrigger>
                    <SelectContent>
                      {candidatesTrade.map((c) => (<SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>))}
                    </SelectContent>
                  </Select>
                  <Input name="amt" type="number" min={1} className="h-8 w-24" placeholder="星币" value={transferAmt} onChange={(e) => setTransferAmt(e.target.value)} />
                  <Button size="sm" type="submit">转账</Button>
                </form>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Input value={invSearch} onChange={(e) => setInvSearch(e.target.value)} placeholder="搜索名称" className="h-8" />
              <Select value={invSort} onValueChange={setInvSort}>
                <SelectTrigger className="w-28 h-8"><SelectValue placeholder="排序" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="name">按名称</SelectItem>
                  <SelectItem value="price">按价格</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" variant="ghost" className="h-8" onClick={() => setInventoryOpenFor(null)}>关闭</Button>
            </div>
            <div className="flex flex-col lg:flex-row gap-4">
              <div className="lg:w-72 rounded border p-2 bg-slate-50 dark:bg-slate-800/30 flex flex-col">
                <div className="text-xs font-semibold mb-2">装备槽</div>
                <div className="grid grid-cols-3 gap-2">
                  {EQUIP_SLOT_ORDER.map(slot => {
                    const item = equippedItemsBySlot[slot];
                    return (
                      <div key={slot} className="relative border rounded p-1 h-24 flex flex-col items-center justify-between bg-white/60 dark:bg-slate-900/40">
                        <div className="text-[10px] text-muted-foreground truncate w-full text-center" title={slotLabel(slot)}>{slotLabel(slot)}</div>
                        {item ? (item.imageUrl ? <Image src={normalizeImageUrlCb(item.imageUrl)} alt={item.name || 'item'} width={40} height={40} className="w-10 h-10 rounded object-cover" /> : <div className="w-10 h-10 rounded bg-slate-200" />) : <div className="w-10 h-10 rounded bg-slate-200/60 flex items-center justify-center text-[10px] text-muted-foreground">空</div>}
                        <div className="w-full text-center text-[10px] truncate" title={item?.name || ''}>{item?.name || ''}</div>
                        {item && pid === myId && currentPlayerId === myId && (
                          <button
                            className="absolute top-1 right-1 text-[10px] px-1 py-0.5 rounded bg-red-500/80 text-white hover:bg-red-600"
                            onClick={() => { if (!roomId) return; const socket = getSocket(); socket.emit('game:unequipItem', { roomId, slot }, (res: ApiAck) => { if (!res?.ok) toast.error(res?.error || '卸下失败'); else toast.success('已卸下'); }); }}
                          >卸</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="flex-1 max-h-[520px] overflow-auto pr-1 flex flex-col gap-px">
                {view.length === 0 && <div className="text-muted-foreground">（无物品）</div>}
                {view.map((it: ViewItem, idx: number) => {
                  const rawSlot = (() => {
                    const slotVal = (it?.slot ? String(it.slot) : '').toLowerCase();
                    if (slotVal === 'weapon' || slotVal.startsWith('armor:')) return slotVal;
                    const t = (it?.type ? String(it.type) : '').toLowerCase();
                    if (t === 'weapon') return 'weapon';
                    if (t === 'armor') {
                      // 前端兜底：尝试通过名称关键词再细分，避免全部显示为胸甲
                      const name = String(it?.name || '').toLowerCase();
                      const map: Array<[RegExp, string]> = [
                        [/头|盔|helm|crown/, 'armor:head'],
                        [/腿|护腿|胫|greave|leg/, 'armor:legs'],
                        [/靴|鞋|boots?/, 'armor:boots'],
                        [/手套|手|glove/, 'armor:gloves'],
                        [/腰|带|belt/, 'armor:belt'],
                        [/披风|斗篷|cloak|cape/, 'armor:cloak'],
                        [/项链|吊坠|坠|amulet|neck/, 'armor:amulet'],
                        [/戒|ring/, 'armor:ring'],
                      ];
                      const found = map.find(([re]) => re.test(name));
                      return found ? found[1] : 'armor:body';
                    }
                    if (t.startsWith('armor:')) return t;
                    return armorTypeToSlot(t) || undefined;
                  })();
                  const equipable = !!rawSlot && (rawSlot === 'weapon' || rawSlot.startsWith('armor:'));
                  const labelSlot = equipable ? rawSlot : undefined;
                  return (
                    <div key={idx} className={`border rounded p-1 text-[11px] flex gap-2 items-center ${it?.rarity === 'legendary' ? 'ring-2 ring-yellow-400' : it?.rarity === 'epic' ? 'ring-2 ring-fuchsia-400' : it?.rarity === 'rare' ? 'ring-2 ring-sky-400' : ''}`}>
                      {it.imageUrl ? <Image src={normalizeImageUrlCb(it.imageUrl)} alt={it.name || 'item'} width={32} height={32} className="w-8 h-8 rounded object-cover flex-shrink-0" /> : <div className="w-8 h-8 rounded bg-slate-200 flex-shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 min-w-0 flex-wrap leading-none">
                          <span className="font-medium truncate text-[11px]">{it.name || '物品'}</span>
                          {labelSlot && (labelSlot === 'weapon' ? <span className="px-1 rounded bg-red-500/80 text-white text-[9px] leading-none">武器</span> : <span className="px-1 rounded bg-blue-500/80 text-white text-[9px] leading-none">{slotLabel(labelSlot)}</span>)}
                        </div>
                        {/* 属性加成徽章：仅显示正向数值 */}
                        {(() => {
                          // 支持两种结构：
                          // 1) 旧：effect 直接平铺 { attack: 10, hp: 50 }
                          // 2) 新：effect.attrs 内嵌 { attrs: { attack: 10, hp: 50 } }
                          const effRoot = it?.effect && typeof it.effect === 'object' ? it.effect as Record<string, unknown> : null;
                          if (!effRoot) return null;
                          const attrsObj = ((): Record<string, unknown> => {
                            const nested = (effRoot as Record<string, unknown>).attrs;
                            if (nested && typeof nested === 'object') return nested as Record<string, unknown>;
                            return effRoot; // 回退：直接平铺
                          })();
                          const labelMap: Record<string, string> = { hp: '生命', attack: '攻击', defense: '防御', speed: '速度', crit: '暴击', critDamage: '暴击伤害', luck: '幸运', wisdom: '智慧', stamina: '体力' };
                          const bonuses: Array<{ k: string; label: string; v: number; old?: number }> = [];
                          // 基准装备（同槽）
                          const baselineEffect = (equipable && labelSlot) ? equippedItemsBySlot[labelSlot || '']?.effect : undefined;
                          const baselineAttrs = ((): Record<string, unknown> | undefined => {
                            if (baselineEffect && typeof baselineEffect === 'object') {
                              const nested = (baselineEffect as Record<string, unknown>).attrs;
                              if (nested && typeof nested === 'object') return nested as Record<string, unknown>;
                              return baselineEffect as Record<string, unknown>;
                            }
                            return undefined;
                          })();
                          for (const k in labelMap) {
                            const raw = attrsObj[k];
                            const num = typeof raw === 'number' ? raw : Number(raw);
                            if (Number.isFinite(num) && num !== 0) {
                              let oldVal = 0;
                              if (baselineAttrs) {
                                const br = baselineAttrs[k];
                                const bnum = typeof br === 'number' ? br : Number(br);
                                if (Number.isFinite(bnum)) oldVal = bnum;
                              }
                              bonuses.push({ k, label: labelMap[k], v: num, old: oldVal });
                            }
                          }
                          if (!bonuses.length) return null;
                          return (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {bonuses.map(b => {
                                const diff = b.v - (b.old ?? 0);
                                const positive = b.v > 0;
                                const badgeClass = positive
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                  : 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/40';
                                return (
                                  <span
                                    key={b.k}
                                    className={`px-1.5 py-0.5 rounded border text-[9px] leading-none flex items-center gap-0.5 ${badgeClass}`}
                                  >
                                    <span>{b.label}:{positive ? `+${b.v}` : b.v}</span>
                                    {baselineAttrs && diff !== 0 && (
                                      <span className={diff > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}>
                                        {diff > 0 ? `+${diff}` : `${diff}`}
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          );
                        })()}
                        <div className="mt-0.5 flex gap-2 text-[10px] text-muted-foreground leading-none">
                          <span>x{Math.max(1, Number(it?.count || 1))}</span>
                          <span>¥{Math.max(0, Math.floor(Number(it.price) || 0))}</span>
                        </div>
                      </div>
                      {pid === myId && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" className="h-6 w-6 p-0 text-xs" aria-label="操作">…</Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>物品操作</DropdownMenuLabel>
                            {currentPlayerId === myId && (
                              <>
                                {!equipable && (
                                  <DropdownMenuItem onClick={() => { if (!roomId) return; const socket = getSocket(); socket.emit('game:useItem', { roomId, itemIndex: it.__orig }, (res: ApiAck & { delta?: { attrsDelta?: Record<string, number>; coinsDelta?: number }; coinsDelta?: number }) => { if (!res?.ok) { toast.error(res?.error || '使用失败'); return; } toast.success('使用成功'); }); }}>使用</DropdownMenuItem>
                                )}
                                {!equipable && (
                                  <DropdownMenuItem onClick={() => { const max = Math.max(1, Number(it?.count || 1)); setUseInfo({ itemIndex: it.__orig, max, name: it?.name || '物品' }); setUseQty('1'); }}>批量使用</DropdownMenuItem>
                                )}
                                {!equipable && candidatesUseOn.length > 0 && (
                                  <DropdownMenuItem onClick={() => { setUseOnInfo({ itemIndex: it.__orig, name: it?.name || '物品', targets: candidatesUseOn.map((c: PlayerSummary) => ({ id: c.id, name: c.name })) }); setUseOnTarget(candidatesUseOn[0]?.id || ''); }}>对队友使用</DropdownMenuItem>
                                )}
                                {equipable && (
                                  <DropdownMenuItem onClick={() => { if (!roomId) return; const socket = getSocket(); socket.emit('game:equipItem', { roomId, itemIndex: it.__orig }, (res: ApiAck) => { if (!res?.ok) toast.error(res?.error || '装备失败'); else toast.success('装备成功'); }); }}>装备</DropdownMenuItem>
                                )}
                              </>
                            )}
                            {myNodeType === 'shop' && (
                              <DropdownMenuItem onClick={() => { const max = Math.max(1, Number(it?.count || 1)); setSellInfo({ itemIndex: it.__orig, max, name: it?.name || '物品' }); setSellQty('1'); }}>出售</DropdownMenuItem>
                            )}
                            {candidatesTrade.length > 0 && (
                              <DropdownMenuItem onClick={() => { const max = Math.max(1, Number(it?.count || 1)); setItemTransferInfo({ itemIndex: it.__orig, name: it?.name || '物品', max, targets: candidatesTrade.map((c: PlayerSummary) => ({ id: c.id, name: c.name })) }); setItemTransferTarget(candidatesTrade[0]?.id || ''); setItemTransferQty('1'); }}>交换</DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => setInventoryOpenFor(null)}>关闭</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );

        if (isMobile) {
          return (
            <Drawer open={!!inventoryOpenFor} onOpenChange={(o) => { if (!o) setInventoryOpenFor(null); }}>
              <DrawerContent className="max-h-[85vh]">
                <div className="p-4 overflow-y-auto max-h-[calc(85vh-1rem)]">
                  <div className="mb-3"><div className="text-sm font-semibold">仓库</div><div className="text-xs text-muted-foreground">查看、出售、装备、交换物品与星币</div></div>
                  {inventoryContent}
                </div>
              </DrawerContent>
            </Drawer>
          );
        }
        return (
          <Dialog open={!!inventoryOpenFor} onOpenChange={(o) => { if (!o) setInventoryOpenFor(null); }}>
            <DialogContent size="wide" className="w-full">
              <DialogHeader>
                <DialogTitle>仓库</DialogTitle>
                <DialogDescription>查看、出售、装备、交换物品与星币</DialogDescription>
              </DialogHeader>
              {inventoryContent}
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* 出售数量选择弹窗 */}
      <Dialog open={!!sellInfo} onOpenChange={(o) => { if (!o) setSellInfo(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>出售数量</DialogTitle>
            <DialogDescription>{sellInfo ? `${sellInfo.name} · 持有 ${sellInfo.max}` : ""}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">数量</span>
            <Select value={sellQty} onValueChange={setSellQty}>
              <SelectTrigger className="w-28 h-8">
                <SelectValue placeholder="选择数量" />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: Math.max(1, sellInfo?.max || 1) }, (_, i) => String(i + 1)).map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setSellInfo(null)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (!sellInfo) return;
                const max = Math.max(1, sellInfo.max);
                const cnt = Math.max(1, Math.min(max, Math.floor(Number(sellQty) || 1)));
                if (!roomId) return;
                const socket = getSocket();
                socket.emit("game:sellItem", { roomId, itemIndex: sellInfo.itemIndex, count: cnt }, () => { });
                setSellInfo(null);
              }}
            >
              确认出售
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 批量使用数量选择弹窗 */}
      <Dialog open={!!useInfo} onOpenChange={(o) => { if (!o) setUseInfo(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>批量使用</DialogTitle>
            <DialogDescription>{useInfo ? `${useInfo.name} · 持有 ${useInfo.max}` : ""}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">次数</span>
            <Select value={useQty} onValueChange={setUseQty}>
              <SelectTrigger className="w-28 h-8">
                <SelectValue placeholder="选择次数" />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: Math.max(1, useInfo?.max || 1) }, (_, i) => String(i + 1)).map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setUseInfo(null)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                if (!useInfo) return;
                const max = Math.max(1, useInfo.max);
                const times = Math.max(1, Math.min(max, Math.floor(Number(useQty) || 1)));
                if (!roomId) return;
                const socket = getSocket();
                const totals: Record<string, number> = {};
                let coinsSum = 0;
                let success = 0;
                for (let i = 0; i < times; i++) {
                  const res: ApiAck & {
                    effect?: { attrs?: Record<string, number>; attrsDelta?: Record<string, number>; coinsDelta?: number };
                    delta?: { attrs?: Record<string, number>; attrsDelta?: Record<string, number>; coinsDelta?: number };
                    coinsDelta?: number;
                  } = await new Promise((resolve) => {
                    socket.emit(
                      "game:useItem",
                      { roomId, itemIndex: useInfo.itemIndex },
                      (
                        ack: ApiAck & {
                          effect?: { attrs?: Record<string, number>; attrsDelta?: Record<string, number>; coinsDelta?: number };
                          delta?: { attrs?: Record<string, number>; attrsDelta?: Record<string, number>; coinsDelta?: number };
                          coinsDelta?: number;
                        }
                      ) => resolve(ack)
                    );
                  });
                  if (!res?.ok) {
                    toast.error(res?.error || `第 ${i + 1} 次使用失败`);
                    break;
                  }
                  success++;
                  const e = (res?.effect || res?.delta || {}) as Partial<{
                    attrs: Record<string, number>;
                    attrsDelta: Record<string, number>;
                    coinsDelta: number;
                  }>;
                  const attrs = (e.attrs || e.attrsDelta || {}) as Record<string, number>;
                  for (const [k, v] of Object.entries(attrs)) {
                    const n = Number(v || 0);
                    if (!n) continue;
                    totals[k] = (totals[k] || 0) + n;
                  }
                  const c = Number(e?.coinsDelta ?? (res.coinsDelta as number | undefined) ?? 0);
                  if (c) coinsSum += c;
                }
                if (success > 0) {
                  const name = players.find((p) => p.id === myId)?.name || "你";
                  const statName: Record<string, string> = {
                    hp: "生命",
                    attack: "攻击",
                    defense: "防御",
                    speed: "速度",
                    crit: "暴击率",
                    critDamage: "暴击伤害",
                    luck: "幸运",
                    wisdom: "智慧",
                    stamina: "体力",
                  };
                  const parts: string[] = [];
                  for (const [k, v] of Object.entries(totals)) {
                    const n = Number(v || 0);
                    if (!n) continue;
                    const cn = statName[k] || String(k).toUpperCase();
                    parts.push(n > 0 ? `${name} 获得了 ${n} 点${cn}` : `${name} 失去了 ${Math.abs(n)} 点${cn}`);
                  }
                  if (coinsSum)
                    parts.push(
                      coinsSum > 0
                        ? `${name} 获得了 ${coinsSum} 星币`
                        : `${name} 失去了 ${Math.abs(coinsSum)} 星币`
                    );
                  const prefix = times > 1 ? `已使用 ${success} 次：` : "";
                  toast.success(parts.length ? prefix + parts.join("，") : prefix || "使用成功");
                }
                setUseInfo(null);
              }}
            >
              确认使用
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 对队友使用物品弹窗 */}
      <Dialog open={!!useOnInfo} onOpenChange={(o) => { if (!o) setUseOnInfo(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>对队友使用</DialogTitle>
            <DialogDescription>{useOnInfo ? useOnInfo.name : ""}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">目标</span>
            <Select value={useOnTarget} onValueChange={setUseOnTarget}>
              <SelectTrigger className="w-40 h-8">
                <SelectValue placeholder="选择队友" />
              </SelectTrigger>
              <SelectContent>
                {useOnInfo?.targets.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setUseOnInfo(null)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (!useOnInfo) return;
                const tid = useOnTarget || useOnInfo.targets[0]?.id || "";
                if (!tid) {
                  toast.error("请选择目标");
                  return;
                }
                if (!roomId) return;
                const socket = getSocket();
                socket.emit("game:useItem", { roomId, itemIndex: useOnInfo.itemIndex, toPlayerId: tid }, (res: ApiAck) => {
                  if (!res?.ok) toast.error(res?.error || "使用失败");
                  else toast.success("使用成功");
                });
                setUseOnInfo(null);
              }}
            >
              确认使用
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 交换物品弹窗 */}
      <Dialog open={!!itemTransferInfo} onOpenChange={(o) => { if (!o) setItemTransferInfo(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>交换物品</DialogTitle>
            <DialogDescription>
              {itemTransferInfo ? `${itemTransferInfo.name} · 持有 ${itemTransferInfo.max}` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">目标</span>
            <Select value={itemTransferTarget} onValueChange={setItemTransferTarget}>
              <SelectTrigger className="w-40 h-8">
                <SelectValue placeholder="选择队友" />
              </SelectTrigger>
              <SelectContent>
                {itemTransferInfo?.targets.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="text-sm text-muted-foreground">数量</span>
            <Select value={itemTransferQty} onValueChange={setItemTransferQty}>
              <SelectTrigger className="w-28 h-8">
                <SelectValue placeholder="选择数量" />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: Math.max(1, itemTransferInfo?.max || 1) }, (_, i) => String(i + 1)).map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setItemTransferInfo(null)}>
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => {
                if (!itemTransferInfo) return;
                const tid = itemTransferTarget || itemTransferInfo.targets[0]?.id || "";
                const max = Math.max(1, itemTransferInfo.max);
                const cnt = Math.max(1, Math.min(max, Math.floor(Number(itemTransferQty || "1"))));
                if (!tid) {
                  toast.error("请选择目标");
                  return;
                }
                if (!roomId) return;
                const socket = getSocket();
                socket.emit(
                  "game:transferItem",
                  { roomId, toPlayerId: tid, itemIndex: itemTransferInfo.itemIndex, count: cnt },
                  () => { }
                );
                setItemTransferInfo(null);
              }}
            >
              确认交换
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// 剧本模式右侧面板：上方日志（含交易/系统），下方任务（主线/支线 Tabs）
function ScriptSidePanel({ players, tradeLogs, mounted }: { players: Array<{ id: string; name: string }>; tradeLogs?: Array<{ id: string; ts: number; type?: 'coins' | 'item' | string; from?: string; to?: string; amount?: number; item?: ItemStack; msg?: string }>; mounted: boolean; }) {
  const roomSettings = useAppSelector((s: RootState) => s.room.settings);
  const roomQuests = useAppSelector((s: RootState) => s.room.quests) as Array<{ id: string; type?: string; name?: string; intro?: string | null; conditions?: string | null; completed?: boolean }> | undefined;
  const map = useAppSelector((s: RootState) => s.game.map) as MapData | undefined;
  const nodeLabels = useAppSelector((s: RootState) => s.room.nodeLabels) as Record<string, string> | undefined;
  const scriptId = roomSettings?.scriptId || undefined;
  const [tab, setTab] = useState<'MAIN' | 'SIDE'>('MAIN');
  const [quests, setQuests] = useState<Array<{ id: string; type: string; name: string; intro?: string | null; conditions?: string | null; completed?: boolean }>>([]);
  const [questDetail, setQuestDetail] = useState<null | { id: string; name?: string; intro?: string | null; conditions?: string | null; completed?: boolean }>(null);
  const client = useMemo(() => new GraphQLClient(getGraphqlUrl()), []);

  useEffect(() => {
    // 优先使用服务端 runtime 带下来的 quests（含完成状态），否则回退 GraphQL 列表
    if (Array.isArray(roomQuests) && roomQuests.length) {
      setQuests(roomQuests.map(q => ({ id: q.id, type: String(q.type || 'MAIN').toUpperCase(), name: q.name || '', intro: q.intro ?? null, conditions: q.conditions ?? null, completed: !!q.completed })));
      return;
    }
    (async () => {
      if (!scriptId) { setQuests([]); return; }
      try {
        const q = gql`query($scriptId: String!) { quests(scriptId: $scriptId) { id type name intro } }`;
        const data = await client.request<{ quests: Array<{ id: string; type: string; name: string; intro?: string | null }> }>(q, { scriptId });
        setQuests((data.quests || []).map(q => ({ ...q, type: String(q.type || 'MAIN').toUpperCase(), completed: false })));
      } catch { setQuests([]); }
    })();
  }, [client, scriptId, roomQuests]);

  const mains = quests.filter(q => q.type === 'MAIN');
  const sides = quests.filter(q => q.type === 'SIDE');
  // 条件中文化
  function nodeLabelById(id: string) {
    try {
      // 优先使用运行时下发的自定义节点标签
      if (nodeLabels && nodeLabels[id]) return nodeLabels[id];
      const n = map?.nodes?.find?.((x: MapData['nodes'][number]) => x.id === id);
      if (!n) return `节点 ${id}`;
      // 如果节点本身有 name 字段则使用（如果未来 schema 增加）
      if ((n as Record<string, unknown>).hasOwnProperty('name')) {
        const maybeName = (n as Record<string, unknown>)['name'];
        if (typeof maybeName === 'string' && maybeName.trim()) return maybeName;
      }
      // 回退仅显示类型，不再显示行列位置
      return `${n.type}`;
    } catch { return `节点 ${id}`; }
  }
  function stringifyQuestConditions(json?: string | null): string[] {
    if (!json) return [];
    let cUnknown: unknown = null; try { cUnknown = JSON.parse(String(json)); } catch { cUnknown = null; }
    if (!cUnknown || typeof cUnknown !== 'object') return [];
    const c = cUnknown as { [k: string]: unknown };
    const items: string[] = [];
    const kind = String(((c.kind as string) || (c.type as string) || '')).toUpperCase();
    if (kind === 'ALL_AT_END') items.push('完成所有主线后自动结算');
    if (typeof c.requireCoins === 'number' && c.requireCoins > 0) items.push(`团队星币 ≥ ${Math.floor(Number(c.requireCoins))}`);
    const requireItems = Array.isArray(c.requireItems) ? (c.requireItems as Array<{ name?: string; itemName?: string; itemId?: string; count?: number }>) : [];
    if (requireItems.length) {
      for (const it of requireItems) {
        const name = it?.name || it?.itemName || it?.itemId || '未知物品';
        const cnt = Math.max(1, Math.floor(Number(it?.count || 1)));
        items.push(`持有 ${name} ×${cnt}（团队总计，含装备）`);
      }
    }
    const requireKill = Array.isArray(c.requireKill) ? (c.requireKill as Array<{ name?: string; monsterName?: string; monsterId?: string; count?: number }>) : [];
    if (requireKill.length) {
      for (const r of requireKill) {
        const name = r?.name || r?.monsterName || r?.monsterId || '怪物';
        const cnt = Math.max(1, Math.floor(Number(r?.count || 1)));
        items.push(`累计击杀 ${name} ×${cnt}`);
      }
    } else if (typeof c.requireKills === 'number' && c.requireKills > 0) {
      items.push(`累计击杀任意怪物 ≥ ${Math.floor(Number(c.requireKills))}`);
    }
    if (c.requireNode) {
      const rn = c.requireNode as unknown;
      if (typeof rn === 'string') items.push(`到达 ${nodeLabelById(rn)} 或同类型节点`);
      else if (rn && typeof rn === 'object') {
        const rno = rn as { nodeId?: string; type?: string };
        if (rno.nodeId) items.push(`到达 ${nodeLabelById(String(rno.nodeId))}`);
        if (rno.type) items.push(`到达类型为「${String(rno.type)}」的任一节点`);
      }
    }
    const requireReachNodes = Array.isArray(c.requireReachNodes) ? (c.requireReachNodes as Array<{ nodeId?: string } | string>) : [];
    if (requireReachNodes.length) {
      const ids = requireReachNodes.map((x) => typeof x === 'string' ? x : String((x as { nodeId?: string }).nodeId || '')).filter(Boolean);
      if (ids.length) items.push(`到达以下任意节点：${ids.map((id: string) => nodeLabelById(id)).join('、')}`);
    }
    const acc: string[] = [];
    const acceptAtNodes = Array.isArray(c.acceptAtNodes) ? (c.acceptAtNodes as Array<{ nodeId?: string } | string>) : [];
    if (acceptAtNodes.length) {
      const ids = acceptAtNodes.map((x) => typeof x === 'string' ? x : String((x as { nodeId?: string }).nodeId || '')).filter(Boolean);
      if (ids.length) acc.push(`指定节点：${ids.map((id: string) => nodeLabelById(id)).join('、')}`);
    }
    if (c.acceptAtType) acc.push(`指定类型：${String(c.acceptAtType)}`);
    if (c.acceptAt) {
      const a = c.acceptAt as unknown;
      if (typeof a === 'string') acc.push(`指定节点或类型：${a}`);
      else if (a && typeof a === 'object') {
        const ao = a as { nodeId?: string; type?: string };
        if (ao.nodeId) acc.push(`指定节点：${nodeLabelById(String(ao.nodeId))}`);
        if (ao.type) acc.push(`指定类型：${String(ao.type)}`);
      }
    }
    if (acc.length) items.push(`可领取地点限制：${acc.join('；')}`);
    return items;
  }
  // 计算任务的“未解锁/需在X节点领取”提示（仅前端提示，不改变服务器逻辑）
  const positions = useAppSelector((s: RootState) => s.room.positions) as Record<string, string> | undefined;
  function someoneAtNode(nodeId: string): boolean {
    try {
      if (!positions) return false;
      return Object.values(positions).some(nid => nid === nodeId);
    } catch { return false; }
  }
  function someoneAtType(t: string): boolean {
    try {
      const type = String(t || '').toLowerCase();
      if (!positions || !map?.nodes?.length) return false;
      return Object.values(positions).some(nid => {
        const n = map.nodes.find(nn => nn.id === nid);
        if (!n) return false;
        const nt = String(n.type || '').toLowerCase();
        return nt === type;
      });
    } catch { return false; }
  }
  function questHint(q: { id: string; type: string; conditions?: string | null; completed?: boolean }): string | null {
    try {
      if (q.completed) return null;
      if (q.type === 'MAIN') {
        // 主线：仅第一个未完成为“已解锁”，其余标记“未解锁”
        const firstIdx = mains.findIndex(m => !m.completed);
        const idx = mains.findIndex(m => m.id === q.id);
        if (firstIdx !== -1 && idx !== -1 && idx !== firstIdx) return '未解锁';
      }
      // 领取地点限制提示
      let cUnknown: unknown = null; if (q.conditions) { try { cUnknown = JSON.parse(String(q.conditions)); } catch { cUnknown = null; } }
      if (!cUnknown || typeof cUnknown !== 'object') return null;
      const c = cUnknown as { acceptAtNodes?: Array<{ nodeId?: string } | string>; acceptAtType?: string; acceptAt?: { nodeId?: string; type?: string } | string };
      // 优先节点要求
      if (Array.isArray(c.acceptAtNodes) && c.acceptAtNodes.length) {
        const ids = c.acceptAtNodes.map(x => typeof x === 'string' ? x : String((x as { nodeId?: string }).nodeId || '')).filter(Boolean);
        if (ids.length && !ids.some(id => someoneAtNode(id))) {
          const label = ids.map(id => nodeLabelById(id)).join('、');
          return `需在${label}领取`;
        }
      }
      if (c.acceptAtType) {
        const t = String(c.acceptAtType);
        if (!someoneAtType(t)) return `需在类型「${t}」节点领取`;
      }
      if (c.acceptAt) {
        const a = c.acceptAt as { nodeId?: string; type?: string } | string;
        if (typeof a === 'string') {
          // 尝试当成类型或节点ID
          if (!someoneAtNode(a) && !someoneAtType(a)) return `需在「${a}」领取`;
        } else if (a && typeof a === 'object') {
          if (a.nodeId && !someoneAtNode(String(a.nodeId))) return `需在${nodeLabelById(String(a.nodeId))}领取`;
          if (a.type && !someoneAtType(String(a.type))) return `需在类型「${String(a.type)}」节点领取`;
        }
      }
      return null;
    } catch { return null; }
  }
  const mainDone = mains.filter(q => q.completed).length;
  const sideDone = sides.filter(q => q.completed).length;

  return (
    <div className="rounded border p-3 flex flex-col h-full min-h-0 overflow-hidden">
      <div className="text-sm text-muted-foreground mb-2">日志</div>
      <div className="h-[220px] md:h-[240px]">
        <ScrollArea className="h-full" viewportClassName="h-full">
          <div className="space-y-1 text-xs pr-2">
            {(!tradeLogs || tradeLogs.length === 0) && (
              <div className="text-muted-foreground">（暂无日志）</div>
            )}
            {tradeLogs?.slice().reverse().map((log) => {
              const fromName = players.find((p) => p.id === log.from)?.name || (log.from || '');
              const toName = players.find((p) => p.id === log.to)?.name || (log.to || '');
              return (
                <div key={log.id} className="flex items-center gap-2">
                  <div className="flex-1 truncate">
                    {log.msg ? (
                      <span>{log.msg}</span>
                    ) : log.type === 'coins' ? (
                      <span>
                        {fromName} → {toName} 转账 {log.amount ?? 0}
                      </span>
                    ) : (
                      <span>
                        {fromName} → {toName} 物品 {log.item?.name || '物品'} x{Math.max(1, Number(log.item?.count || 1))}
                      </span>
                    )}
                    <span className="ml-2 text-muted-foreground" suppressHydrationWarning>
                      {mounted ? (' ' + new Date(log.ts).toLocaleTimeString()) : ''}
                    </span>
                  </div>
                </div>
              );
            })}
            {/* 移除本地任务完成重复插入，避免与服务器日志重复 */}
          </div>
        </ScrollArea>
      </div>
      <div className="mt-3 flex-1 min-h-0 flex flex-col">
        <div className="flex items-center justify-between mb-2">
          <div className="text-sm text-muted-foreground">任务</div>
          <div className="text-[11px] text-muted-foreground">
            主线 {mainDone}/{mains.length}
            <span className="mx-2 opacity-50">|</span>
            支线 {sideDone}/{sides.length}
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs border-b mb-2">
          <button className={["px-2 py-1", tab === 'MAIN' ? "border-b-2 border-primary font-medium" : "text-muted-foreground"].join(' ')} onClick={() => setTab('MAIN')}>主线</button>
          <button className={["px-2 py-1", tab === 'SIDE' ? "border-b-2 border-primary font-medium" : "text-muted-foreground"].join(' ')} onClick={() => setTab('SIDE')}>支线</button>
        </div>
        <div className="flex-1 min-h-0 flex">
          <ScrollArea className="flex-1 h-full pr-2">
            <div className="space-y-2 pr-2">
              {(() => {
                const list = tab === 'MAIN' ? mains : sides;
                if (list.length === 0) return <div className="text-xs text-muted-foreground">（暂无任务）</div>;
                return list.map(q => {
                  const hint = questHint(q);
                  return (
                    <button key={q.id} className="rounded border p-2 w-full text-left hover:bg-accent/40" onClick={() => setQuestDetail(q)}>
                      <div className="text-xs font-medium flex items-center gap-2">
                        <span>{q.name}</span>
                        {q.completed ? (
                          <span className="px-1 rounded bg-emerald-500/20 text-emerald-700 text-[10px]">已完成</span>
                        ) : (
                          <span className="px-1 rounded bg-slate-500/20 text-slate-500 text-[10px]">未完成</span>
                        )}
                        {!!hint && (
                          <span className="px-1 rounded bg-amber-500/20 text-amber-700 text-[10px] inline-flex items-center gap-1">
                            {/* 小锁图标用一个简单的方块替代，避免引入图标库 */}
                            <span className="inline-block w-[10px] h-[10px] rounded-sm bg-amber-700/30" />
                            {hint}
                          </span>
                        )}
                      </div>
                      {q.intro && <div className="text-[11px] text-muted-foreground mt-0.5">{q.intro}</div>}
                    </button>
                  );
                });
              })()}
            </div>
          </ScrollArea>
        </div>
      </div>
      {/* 任务详情弹窗 */}
      <Dialog open={!!questDetail} onOpenChange={(o) => { if (!o) setQuestDetail(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{questDetail?.name || '任务详情'}</DialogTitle>
            {!!questDetail?.completed && <div className="text-xs text-emerald-600">已完成</div>}
          </DialogHeader>
          <div className="space-y-2 text-sm">
            {questDetail?.intro && (
              <div>
                <div className="text-xs text-muted-foreground mb-1">简介</div>
                <div className="text-sm leading-snug whitespace-pre-wrap break-words">{questDetail.intro}</div>
              </div>
            )}
            {!!questDetail?.conditions && (() => {
              const list = stringifyQuestConditions(questDetail?.conditions);
              if (!list.length) return null;
              return (
                <div>
                  <div className="text-xs text-muted-foreground mb-1">完成条件</div>
                  <div className="rounded border bg-muted/40 p-2 text-sm">
                    <ul className="list-disc pl-5 space-y-1">
                      {list.map((t, i) => (<li key={i}>{t}</li>))}
                    </ul>
                  </div>
                </div>
              );
            })()}
          </div>
          <div className="pt-2 flex justify-end">
            <Button size="sm" variant="secondary" onClick={() => setQuestDetail(null)}>关闭</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// 任务详情弹窗（挂在组件末尾，点击任务项打开）
// 注意：此弹窗依赖上面的 questDetail 状态
