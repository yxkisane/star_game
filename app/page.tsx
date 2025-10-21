"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { getSocket, getClientId } from "@/lib/socket";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/ui/select";
import { GraphQLClient, gql } from "graphql-request";
import { toast } from "sonner";
import { getGraphqlUrl } from "@/lib/env";

export default function Home() {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [scriptMode, setScriptMode] = useState(false);
  const [scripts, setScripts] = useState<Array<{ id: string; key: string; name: string }>>([]);
  const [scriptId, setScriptId] = useState<string>("");
  const gqlClient = useMemo(()=> new GraphQLClient(getGraphqlUrl()), []);
  
  const router = useRouter();

  // Load saved nickname and share code on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('nickname');
      if (saved) setName(saved);
    } catch {}
    try {
      const url = new URL(window.location.href);
      const c = url.searchParams.get('code');
      if (c) setCode(c.toUpperCase());
    // 不再在首页恢复房间状态；进入房间页再处理
    } catch {}
  }, []);

  // Persist nickname locally
  useEffect(() => {
    try {
      if (name) localStorage.setItem('nickname', name);
    } catch {}
  }, [name]);

  // Load scripts for selector when scriptMode enabled (fetch once on mount as well)
  useEffect(() => {
    (async () => {
      try {
        const q = gql`{ scripts { id key name } }`;
        const data = await gqlClient.request<{ scripts: Array<{ id: string; key: string; name: string }> }>(q);
        setScripts(data.scripts || []);
      } catch {
        setScripts([]);
      }
    })();
  }, [gqlClient]);

  const onCreate = () => {
    if (scriptMode && !scriptId) {
      toast.error("已启用剧本模式，请先选择一个具体剧本再创建房间");
      return;
    }
    const socket = getSocket();
  socket.emit("room:create", { ownerName: name || "Player", clientId: getClientId() || undefined }, async (res: { ok?: boolean; roomId?: string; code?: string }) => {
      if (res && res.ok) {
  try { localStorage.setItem('room.id', res.roomId || ''); localStorage.setItem('room.code', res.code || ''); } catch {}
        if (scriptMode && scriptId) {
          // 设置剧本ID到房间设置，然后跳转到剧本房间页
          try {
            const socket2 = getSocket();
            await new Promise<void>((resolve) => {
              socket2.emit('room:setSettings', { roomId: res.roomId, patch: { scriptId } }, () => resolve());
            });
          } catch {}
          router.push(`/room/script/${res.code}`);
        } else {
          router.push(`/room/${res.code}`);
        }
      }
    });
  };
  const onJoin = () => {
    const socket = getSocket();
  socket.emit("room:join", { code, name: name || "Player", clientId: getClientId() || undefined }, (res: { ok?: boolean; roomId?: string }) => {
      if (res && res.ok) {
        try { localStorage.setItem('room.id', res.roomId || ''); localStorage.setItem('room.code', code); } catch {}
        router.push(`/room/${code}`);
      }
    });
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-4">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle>多人联机房间</CardTitle>
          <CardDescription>创建一个新房间或输入邀请码加入已有房间</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="create" className="w-full">
            <TabsList className="grid grid-cols-2 w-full">
              <TabsTrigger value="create">创建房间</TabsTrigger>
              <TabsTrigger value="join">加入房间</TabsTrigger>
            </TabsList>
            <TabsContent value="create" className="mt-4">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center">
                  <Input placeholder="你的昵称" value={name} onChange={(e) => setName(e.target.value)} />
                  <Button onClick={onCreate}>创建</Button>
                </div>
                <div className="rounded border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-medium">启用剧本模式</div>
                    <Switch checked={scriptMode} onCheckedChange={(v)=> setScriptMode(!!v)} />
                  </div>
                  {scriptMode && (
                    <div className="space-y-1">
                      <div className="text-xs text-muted-foreground">选择剧本</div>
                      <div className="max-w-sm">
                        <Select value={scriptId || 'none'} onValueChange={(v)=> setScriptId(v==='none'?'':v)}>
                          <SelectTrigger><SelectValue placeholder="请选择一个剧本" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">未选择</SelectItem>
                            {scripts.map(s => (<SelectItem key={s.id} value={s.id}>{s.name}（{s.key}）</SelectItem>))}
                          </SelectContent>
                        </Select>
                      </div>
                      {!scriptId && (
                        <div className="text-[11px] text-amber-600">未选择剧本：请先选择具体剧本再创建房间</div>
                      )}
                      {!scripts.length && <div className="text-xs text-muted-foreground">暂无可用剧本，请先在管理中创建。</div>}
                    </div>
                  )}
                </div>
              </div>
            </TabsContent>
            <TabsContent value="join" className="mt-4">
              <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center">
                <Input placeholder="你的昵称" value={name} onChange={(e) => setName(e.target.value)} />
                <Input placeholder="房间代码" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
                <Button onClick={onJoin}>加入</Button>
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
