import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Download, Loader2, Pencil, PlugZap, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Confirm } from "@/components/confirm";
import { Empty, Field, PageHeader, SimpleSelect } from "@/components/common";
import { api, fmtTime, toCents, toYuanInput, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";

export interface SourceType { value: string; name: string; help: string; fields: { key: string; label: string; required?: boolean; secret?: boolean }[] }
export interface Source {
  id: number; name: string; type: string; base_url: string; credentials: Record<string, string>; markup_type: string; markup_value: number;
  enabled: number; balance: string; last_sync_at: number | null; last_error: string; binding_count: number;
}
export interface UpstreamItem {
  ref: string; name: string; category: string; cost: number; stock: number; delivery: string; cover: string; input_label: string;
  available: boolean; bound: boolean; suggested_price: number;
}

const stockText = (n: number) => (n < 0 ? "不限" : n === 0 ? "缺货" : String(n));

export default function UpstreamPage() {
  const { data: types } = useAsync(() => api<SourceType[]>("/api/admin/upstream/meta"));
  const { data: sources, reload } = useAsync(() => api<Source[]>("/api/admin/upstream/sources"));
  const [edit, setEdit] = useState<(Omit<Source, "id" | "balance" | "last_sync_at" | "last_error" | "binding_count"> & { id?: number; markupInput: string }) | null>(null);
  const [busy, setBusy] = useState<string>("");
  const [browse, setBrowse] = useState<Source | null>(null);
  const typeDef = types?.find((t) => t.value === edit?.type);
  const typeName = (t: string) => types?.find((x) => x.value === t)?.name || t;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy("");
    }
  };

  const save = () =>
    run("save", async () => {
      if (!edit) return;
      const markup_value = edit.markup_type === "fixed" ? toCents(edit.markupInput) : Number(edit.markupInput) || 0;
      await api("/api/admin/upstream/sources", { json: { ...edit, markup_value } });
      toast.success("已保存，建议点「测试连接」确认");
      setEdit(null);
      reload();
    });

  return (
    <div>
      <PageHeader
        title="货源管理"
        desc="对接上游站点（Dujiao-Next / 异次元发卡 / CF-Faka），买家下单后自动向上游采购并发货"
        actions={
          <Button onClick={() => setEdit({ name: "", type: "dujiaonext", base_url: "", credentials: {}, markup_type: "percent", markup_value: 20, markupInput: "20", enabled: 1 })}>
            <Plus />添加货源
          </Button>
        }
      />
      <Alert className="mb-4">
        <AlertDescription>
          使用方式：① 添加货源并测试连接 ② 点「浏览商品」一键导入，或在「商品管理 → 规格与货源」把已有商品、规格绑定到一个或多个货源。
          采购从你在上游的账户余额扣款；同一商品绑定多个货源时按优先级采购，失败自动切换下一个。进价和库存每 10 分钟自动同步一次。
        </AlertDescription>
      </Alert>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>货源</TableHead><TableHead>类型</TableHead><TableHead>余额</TableHead><TableHead>加价规则</TableHead><TableHead>已绑定</TableHead>
              <TableHead>最近同步</TableHead><TableHead>状态</TableHead><TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sources?.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <div className="font-medium">{s.name}</div>
                  <div className="text-muted-foreground max-w-56 truncate font-mono text-xs">{s.base_url}</div>
                </TableCell>
                <TableCell><Badge variant="secondary">{typeName(s.type)}</Badge></TableCell>
                <TableCell className="tabular-nums">{s.balance || "-"}</TableCell>
                <TableCell>{s.markup_type === "fixed" ? `进价 + ${yuan(s.markup_value)}` : `进价 × ${(100 + s.markup_value) / 100}`}</TableCell>
                <TableCell>{s.binding_count}</TableCell>
                <TableCell className="max-w-48 text-xs">
                  {fmtTime(s.last_sync_at)}
                  {s.last_error && <div className="text-destructive truncate" title={s.last_error}>{s.last_error}</div>}
                </TableCell>
                <TableCell>{s.enabled ? <Badge>启用</Badge> : <Badge variant="outline">停用</Badge>}</TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(`test${s.id}`, async () => {
                    const r = await api<{ name: string; balance: string }>(`/api/admin/upstream/sources/${s.id}/test`, { method: "POST" });
                    toast.success(`连接成功：${r.name || s.name}，余额 ${r.balance}`);
                    reload();
                  })}>
                    {busy === `test${s.id}` ? <Loader2 className="animate-spin" /> : <PlugZap />}测试
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run(`sync${s.id}`, async () => {
                    const r = await api<{ items: number; bindings: number; missing: number }>(`/api/admin/upstream/sources/${s.id}/sync`, { method: "POST" });
                    toast.success(`同步完成：上游 ${r.items} 个商品，更新 ${r.bindings} 个绑定${r.missing ? `，${r.missing} 个已在上游下架` : ""}`);
                    reload();
                  })}>
                    {busy === `sync${s.id}` ? <Loader2 className="animate-spin" /> : <RefreshCw />}同步
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setBrowse(s)}><Download />浏览商品</Button>
                  <Button size="icon" variant="ghost" onClick={() => setEdit({ ...s, markupInput: s.markup_type === "fixed" ? toYuanInput(s.markup_value) : String(s.markup_value) })}><Pencil /></Button>
                  <Confirm title={`删除货源「${s.name}」？`} description={s.binding_count ? `将同时解除 ${s.binding_count} 个商品绑定。` : undefined}
                    onConfirm={async () => { await api(`/api/admin/upstream/sources/${s.id}`, { method: "DELETE" }); reload(); }}>
                    <Button size="icon" variant="ghost"><Trash2 /></Button>
                  </Confirm>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {sources?.length === 0 && <Empty>还没有货源</Empty>}
      </Card>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "编辑货源" : "添加货源"}</DialogTitle>
            {typeDef && <DialogDescription>{typeDef.help}</DialogDescription>}
          </DialogHeader>
          {edit && (
            <div className="grid gap-4">
              <Field label="上游类型">
                <div className="grid grid-cols-3 gap-2">
                  {types?.map((t) => (
                    <button key={t.value} type="button" onClick={() => setEdit({ ...edit, type: t.value, credentials: {} })}
                      className={cn("rounded-md border px-2 py-2 text-sm", edit.type === t.value ? "border-primary bg-primary/5 ring-primary ring-1" : "hover:bg-accent")}>
                      {t.name}
                    </button>
                  ))}
                </div>
              </Field>
              <Field label="名称"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder={typeDef?.name} /></Field>
              <Field label="上游地址" hint="上游站点首页地址，如 https://upstream.example.com">
                <Input value={edit.base_url} onChange={(e) => setEdit({ ...edit, base_url: e.target.value })} placeholder="https://" />
              </Field>
              {typeDef?.fields.map((f) => (
                <Field key={f.key} label={f.label}>
                  <Input type={f.secret ? "password" : "text"} value={edit.credentials[f.key] || ""} onChange={(e) => setEdit({ ...edit, credentials: { ...edit.credentials, [f.key]: e.target.value } })} />
                </Field>
              ))}
              <Field label="加价规则" hint="导入商品、以及开启「跟随进价」的绑定，售价按此规则自动计算">
                <div className="flex gap-2">
                  <SimpleSelect className="w-36" value={edit.markup_type} onChange={(v) => setEdit({ ...edit, markup_type: v })} options={[{ value: "percent", label: "按百分比" }, { value: "fixed", label: "固定加价" }]} />
                  <Input value={edit.markupInput} onChange={(e) => setEdit({ ...edit, markupInput: e.target.value })} />
                  <span className="text-muted-foreground self-center text-sm whitespace-nowrap">{edit.markup_type === "fixed" ? "元" : "%"}</span>
                </div>
              </Field>
              <label className="flex items-center gap-3 text-sm"><Switch checked={!!edit.enabled} onCheckedChange={(v) => setEdit({ ...edit, enabled: v ? 1 : 0 })} />启用</label>
            </div>
          )}
          <DialogFooter><Button onClick={save} disabled={busy === "save"}>{busy === "save" && <Loader2 className="animate-spin" />}保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {browse && <BrowseDialog source={browse} onClose={(changed) => { setBrowse(null); if (changed) reload(); }} />}
    </div>
  );
}

/* ------------------------------ 浏览上游商品并导入 ------------------------------ */

function BrowseDialog({ source, onClose }: { source: Source; onClose: (changed: boolean) => void }) {
  const { data, error, loading } = useAsync(() => api<{ items: UpstreamItem[] }>(`/api/admin/upstream/sources/${source.id}/catalog`), [source.id]);
  const { data: cats } = useAsync(() => api<{ id: number; name: string }[]>("/api/admin/categories"));
  const [picked, setPicked] = useState<string[]>([]);
  const [kw, setKw] = useState("");
  const [category, setCategory] = useState("");
  const [importing, setImporting] = useState(false);
  const list = useMemo(() => (data?.items || []).filter((i) => !kw || i.name.includes(kw) || i.category.includes(kw)), [data, kw]);
  const selectable = list.filter((i) => i.available && !i.bound);

  const doImport = async () => {
    if (!category) return toast.error("请选择导入到哪个分类");
    setImporting(true);
    try {
      const r = await api<{ created: number; skipped: string[] }>(`/api/admin/upstream/sources/${source.id}/import`, { json: { refs: picked, category_id: Number(category) } });
      toast.success(`已导入 ${r.created} 个商品${r.skipped.length ? `，跳过 ${r.skipped.length} 个` : ""}`);
      onClose(true);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>上游商品 · {source.name}</DialogTitle>
          <DialogDescription>勾选一个或多个商品导入为本店商品，售价按加价规则计算并跟随进价自动调整。已绑定的商品不能重复导入。</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input className="pl-9" placeholder="搜索商品或分类" value={kw} onChange={(e) => setKw(e.target.value)} />
        </div>
        {loading ? <Loader2 className="mx-auto my-10 animate-spin" /> : error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox checked={selectable.length > 0 && selectable.every((i) => picked.includes(i.ref))}
                    onCheckedChange={(v) => setPicked(v ? [...new Set([...picked, ...selectable.map((i) => i.ref)])] : picked.filter((r) => !selectable.some((i) => i.ref === r)))} />
                </TableHead>
                <TableHead>商品</TableHead><TableHead>进价</TableHead><TableHead>建议售价</TableHead><TableHead>库存</TableHead><TableHead>发货</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((i) => (
                <TableRow key={i.ref} className={cn((!i.available || i.bound) && "opacity-50")}>
                  <TableCell>
                    <Checkbox disabled={!i.available || i.bound} checked={picked.includes(i.ref)}
                      onCheckedChange={(v) => setPicked((p) => (v ? [...p, i.ref] : p.filter((x) => x !== i.ref)))} />
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{i.name}</div>
                    <div className="text-muted-foreground text-xs">
                      {i.category}{i.input_label && ` · 需填写：${i.input_label}`}{i.bound && " · 已绑定"}{!i.available && " · 上游不可用"}
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">{yuan(i.cost)}</TableCell>
                  <TableCell className="tabular-nums">{yuan(i.suggested_price)}</TableCell>
                  <TableCell>{stockText(i.stock)}</TableCell>
                  <TableCell><Badge variant="outline">{i.delivery === "auto" ? "自动" : "人工"}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <span className="text-muted-foreground text-sm">已选 {picked.length} 个</span>
          <div className="flex gap-2">
            <SimpleSelect className="w-44" value={category} onChange={setCategory} placeholder="导入到分类" options={(cats || []).map((c) => ({ value: String(c.id), label: c.name }))} />
            <Button onClick={doImport} disabled={!picked.length || importing}>{importing && <Loader2 className="animate-spin" />}导入 {picked.length || ""} 个商品</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
