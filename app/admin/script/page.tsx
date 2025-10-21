"use client";
import { useEffect, useState } from 'react';
import { GraphQLClient, gql } from 'graphql-request';
import { useRouter } from 'next/navigation';
import { getGraphqlUrl } from '@/lib/env';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

type Script = { id: string; key: string; name: string; map: string };

function getError(e: unknown, fallback = '操作失败'){
  if (e && typeof e === 'object') {
    const anyObj = e as { response?: { errors?: Array<{ message?: string }> } } & { message?: string };
    return anyObj?.response?.errors?.[0]?.message || anyObj?.message || fallback;
  }
  return fallback;
}

export default function ScriptAdminPage(){
  const router = useRouter();
  const [scripts, setScripts] = useState<Script[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<{ key: string; name: string; map: string }>({ key: '', name: '', map: '{"nodes":[],"edges":[]}' });
  const [editing, setEditing] = useState<Script | null>(null);
  const [confirmDel, setConfirmDel] = useState<null | { id: string; name: string }>(null);

  async function loadScripts(){
    const data = await client.request<{ scripts: Script[] }>(gql`{ scripts { id key name map } }`);
    setScripts(data.scripts);
  }

  useEffect(()=>{ loadScripts(); }, []);

  function resetForm(){ setForm({ key: '', name: '', map: '{"nodes":[],"edges":[]}' }); }

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-semibold text-lg">剧本管理</h1>
        <Dialog open={open} onOpenChange={(o)=>{ setOpen(o); if (!o) resetForm(); }}>
          <DialogTrigger asChild><Button onClick={()=>{ resetForm(); setEditing(null); }}>新增剧本</Button></DialogTrigger>
          <DialogContent className="max-w-[720px]">
            <DialogHeader>
              <DialogTitle>{editing ? '重命名剧本' : '新增剧本'}</DialogTitle>
              <DialogDescription className="sr-only">创建或编辑剧本基本信息</DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div>
                <Input placeholder="例如：新手引导" value={form.name} onChange={(e)=> setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={()=> setOpen(false)}>取消</Button>
                {editing ? (
                  <Button onClick={async()=>{
                    try {
                      await client.request(gql`mutation($input:UpdateScriptInput!){ updateScript(input:$input){ id } }`, { input: { id: editing!.id, name: form.name } });
                      toast.success('已保存'); setOpen(false); setEditing(null); await loadScripts();
                    } catch(e){ toast.error(getError(e, '保存失败')); }
                  }}>保存</Button>
                ) : (
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={async()=>{
                      // 快速创建：仅名称
                      try {
                        const data = await client.request<{ addScriptQuick: Script }>(gql`mutation($name:String!){ addScriptQuick(name:$name){ id key name map } }`, { name: form.name || '未命名剧本' });
                        toast.success('已创建'); setOpen(false); await loadScripts();
                        router.push(`/admin/script`); // 列表刷新
                        router.push(`/script/${data.addScriptQuick.id}`);
                      } catch(e){ toast.error(getError(e, '创建失败')); }
                    }}>快速创建（仅名称）</Button>
                  </div>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* 剧本列表卡片网格 */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {scripts.map((s) => (
          <Card key={s.id} className="group relative overflow-hidden border hover:shadow-sm transition">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-base truncate">{s.name}</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <div className="text-xs text-muted-foreground truncate">{s.key}</div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" onClick={()=> router.push(`/script/${s.id}`)}>打开编辑器</Button>
                <Button size="sm" variant="outline" onClick={()=>{ setEditing(s); setForm({ key: s.key, name: s.name, map: s.map }); setOpen(true); }}>重命名</Button>
                <Button size="sm" variant="destructive" onClick={()=> setConfirmDel({ id: s.id, name: s.name })}>删除</Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {scripts.length===0 && (
          <div className="col-span-full text-sm text-muted-foreground">暂无剧本，点击右上角“新增剧本”开始创建。</div>
        )}
      </div>

      {/* 删除确认弹窗 */}
      <AlertDialog open={!!confirmDel} onOpenChange={(o)=>{ if(!o) setConfirmDel(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除</AlertDialogTitle>
            <AlertDialogDescription>确定要删除「{confirmDel?.name || '该剧本'}」吗？此操作不可恢复。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={()=> setConfirmDel(null)}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={async ()=>{
              if (!confirmDel) return;
              try {
                await client.request(gql`mutation($id:ID!){ deleteScript(id:$id) }`, { id: confirmDel.id });
                toast.success('已删除');
                setConfirmDel(null);
                await loadScripts();
              } catch(e){ toast.error(getError(e, '删除失败')); }
            }}>删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
