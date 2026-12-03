import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { ArrowDown, ArrowLeft, ArrowUp, KeyRound, Loader2, Plus, Save, Search, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Confirm } from "@/components/confirm";
import { Empty, Field, SimpleSelect } from "@/components/common";
import { api, toCents, toYuanInput, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";
import type { Source, UpstreamItem } from "./upstream";

interface Binding {
  id: number; product_id: number; option_id: number; source_id: number; source_name: string; source_enabled: number; ref: string; name: string;
  cost: number; stock: number; priority: number; auto_price: number; enabled: number; available: number;
}
interface Option { id?: number; kind: "single" | "multi"; name: string; price: number; delivery_type: string; manual_stock: number; enabled: number; stock?: number; priceInput?: string }
interface Setup { product: { id: number; name: string; price: number; delivery_type: string; manual_stock: number; stock: number }; options: Option[]; bindings: Binding[] }

const DELIVERY = [{ value: "auto", label: "卡密自动发货" }, { value: "manual", label: "人工发货" }, { value: "upstream", label: "上游货源" }];
const stockText = (n?: number) => (n === undefined ? "-" : n < 0 || n >= 999999 ? "不限" : String(n));

export default function ProductSetupPage() {
  const { id } = useParams();
  const pid = Number(id);
  const { data, reload } = useAsync(() => api<Setup>(`/api/admin/products/${pid}/setup`), [pid]);
  const [draft, setDraft] = useState<Option[] | null>(null);
  const [saving, setSaving] = useState(false);
  const options = draft ?? data?.options.map((o) => ({ ...o, priceInput: toYuanInput(o.price) })) ?? [];
  const dirty = draft !== null;

  if (!data) return <Loader2 className="mx-auto mt-20 animate-spin" />;
  const singles = options.filter((o) => o.kind === "single");
  const multis = options.filter((o) => o.kind === "multi");

  const update = (idx: number, patch: Partial<Option>) => setDraft(options.map((o, i) => (i === idx ? { ...o, ...patch } : o)));
  const add = (kind: "single" | "multi") => setDraft([...options, { kind, name: "", price: 0, priceInput: "", delivery_type: "upstream", manual_stock: 0, enabled: 1 }]);

  const save = async () => {
    setSaving(true);
    try {
      await api(`/api/admin/products/${pid}/options`, { method: "PUT", json: { items: options.map((o) => ({ ...o, price: toCents(o.priceInput ?? "") })) } });
      toast.success("规格已保存");
      setDraft(null);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const optionRows = (kind: "single" | "multi") =>
    options
      .map((o, idx) => ({ o, idx }))
      .filter(({ o }) => o.kind === kind)
      .map(({ o, idx }) => (
        <div key={o.id ?? `new${idx}`} className="space-y-3 rounded-lg border p-4">
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_8rem_11rem_7rem_auto]">
            <Field label={kind === "single" ? "规格名称" : "附加项名称"}><Input value={o.name} onChange={(e) => update(idx, { name: e.target.value })} placeholder={kind === "single" ? "如：月卡" : "如：加急处理"} /></Field>
            <Field label={kind === "single" ? "售价（元）" : "加价（元）"}><Input inputMode="decimal" value={o.priceInput ?? ""} onChange={(e) => update(idx, { priceInput: e.target.value })} /></Field>
            <Field label="发货方式"><SimpleSelect value={o.delivery_type} onChange={(v) => update(idx, { delivery_type: v })} options={DELIVERY} /></Field>
            {o.delivery_type === "manual" ? (
              <Field label="库存"><Input type="number" value={o.manual_stock} onChange={(e) => update(idx, { manual_stock: Number(e.target.value) })} /></Field>
            ) : (
              <Field label="库存"><div className="flex h-9 items-center text-sm">{stockText(o.stock)}</div></Field>
            )}
            <div className="flex items-center gap-1 pb-1">
              <Switch checked={!!o.enabled} onCheckedChange={(v) => update(idx, { enabled: v ? 1 : 0 })} title="启用" />
              <Button size="icon" variant="ghost" onClick={() => setDraft(options.filter((_, i) => i !== idx))}><Trash2 /></Button>
            </div>
          </div>
          {o.id && !dirty && o.delivery_type === "upstream" && (
            <BindingList productId={pid} optionId={o.id} bindings={data.bindings.filter((b) => b.option_id === o.id)} onChange={reload} />
          )}
          {o.id && !dirty && o.delivery_type === "auto" && (
            <Button variant="outline" size="sm" asChild><Link to={`/admin/cards?product_id=${pid}&option_id=${o.id}`}><KeyRound />管理该规格的卡密</Link></Button>
          )}
          {(!o.id || dirty) && o.delivery_type === "upstream" && <p className="text-muted-foreground text-xs">保存规格后即可为它绑定货源</p>}
        </div>
      ));

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="icon" variant="ghost" asChild><Link to="/admin/products"><ArrowLeft /></Link></Button>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">规格与货源</h1>
            <p className="text-muted-foreground text-sm">{data.product.name}</p>
          </div>
        </div>
        {dirty && (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setDraft(null)}>放弃修改</Button>
            <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="animate-spin" /> : <Save />}保存规格</Button>
          </div>
        )}
      </div>

      {!singles.length && (
        <Card>
          <CardHeader>
            <CardTitle>商品本身</CardTitle>
            <CardDescription>
              当前发货方式：<b>{DELIVERY.find((d) => d.value === data.product.delivery_type)?.label}</b>，库存 {stockText(data.product.stock)}。
              发货方式在「商品管理 → 编辑」中修改；选择「上游货源」后在这里绑定货源。
            </CardDescription>
          </CardHeader>
          {data.product.delivery_type === "upstream" && (
            <CardContent><BindingList productId={pid} optionId={0} bindings={data.bindings.filter((b) => b.option_id === 0)} onChange={reload} /></CardContent>
          )}
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>规格（单选）</CardTitle>
          <CardDescription>买家必须选择其中一个，例如「月卡 / 季卡 / 年卡」。每个规格有独立的售价和发货方式，可以分别绑定不同的货源。设置规格后，商品本身的价格与发货方式不再使用。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {optionRows("single")}
          {!singles.length && <p className="text-muted-foreground text-sm">未设置规格</p>}
          <Button variant="outline" onClick={() => add("single")}><Plus />添加规格</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>附加项（多选）</CardTitle>
          <CardDescription>买家可以勾选任意个，每个附加项在单价上加价，并单独发货（可以绑定自己的货源）。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {optionRows("multi")}
          {!multis.length && <p className="text-muted-foreground text-sm">未设置附加项</p>}
          <Button variant="outline" onClick={() => add("multi")}><Plus />添加附加项</Button>
        </CardContent>
      </Card>
    </div>
  );
}

/* ------------------------------ 货源绑定列表 ------------------------------ */

function BindingList({ productId, optionId, bindings, onChange }: { productId: number; optionId: number; bindings: Binding[]; onChange: () => void }) {
  const [picking, setPicking] = useState(false);
  const patch = async (b: Binding, p: Partial<Binding>) => {
    await api("/api/admin/bindings", { json: { ...b, ...p } });
    onChange();
  };
  const move = async (i: number, dir: -1 | 1) => {
    const list = [...bindings];
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    await Promise.all(list.map((b, k) => (b.priority !== k ? api("/api/admin/bindings", { json: { ...b, priority: k } }) : null)));
    onChange();
  };

  return (
    <div className="bg-muted/30 space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">绑定的货源 <span className="text-muted-foreground font-normal">· 按顺序采购，失败自动切换下一个</span></div>
        <Button size="sm" variant="outline" onClick={() => setPicking(true)}><Plus />添加货源</Button>
      </div>
      {bindings.length === 0 ? (
        <Alert><AlertDescription>还没有绑定货源，买家下单后将无法发货。</AlertDescription></Alert>
      ) : (
        <Table>
          <TableHeader>
            <TableRow><TableHead className="w-16">顺序</TableHead><TableHead>货源 / 上游商品</TableHead><TableHead>进价</TableHead><TableHead>库存</TableHead><TableHead>跟随进价</TableHead><TableHead>启用</TableHead><TableHead /></TableRow>
          </TableHeader>
          <TableBody>
            {bindings.map((b, i) => (
              <TableRow key={b.id} className={cn((!b.enabled || !b.available || !b.source_enabled) && "opacity-60")}>
                <TableCell>
                  <div className="flex items-center">
                    <span className="w-4 text-xs tabular-nums">{i + 1}</span>
                    <Button size="icon" variant="ghost" className="size-6" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                    <Button size="icon" variant="ghost" className="size-6" disabled={i === bindings.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="font-medium">{b.source_name}</div>
                  <div className="text-muted-foreground text-xs">{b.name}{!b.available && " · 上游已下架"}{!b.source_enabled && " · 货源已停用"}</div>
                </TableCell>
                <TableCell className="tabular-nums">{yuan(b.cost)}</TableCell>
                <TableCell>{stockText(b.stock)}</TableCell>
                <TableCell><Switch checked={!!b.auto_price} onCheckedChange={(v) => patch(b, { auto_price: v ? 1 : 0 })} /></TableCell>
                <TableCell><Switch checked={!!b.enabled} onCheckedChange={(v) => patch(b, { enabled: v ? 1 : 0 })} /></TableCell>
                <TableCell className="text-right">
                  <Confirm title="解除该货源绑定？" onConfirm={async () => { await api(`/api/admin/bindings/${b.id}`, { method: "DELETE" }); onChange(); }}>
                    <Button size="icon" variant="ghost"><Trash2 /></Button>
                  </Confirm>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <p className="text-muted-foreground text-xs">「跟随进价」开启时，同步货源后会按货源的加价规则自动调整售价（以排在第一位的货源为准）。</p>
      {picking && (
        <BindingPicker
          onClose={() => setPicking(false)}
          onPick={async (sourceId, item, autoPrice) => {
            await api("/api/admin/bindings", { json: { product_id: productId, option_id: optionId, source_id: sourceId, ref: item.ref, priority: bindings.length, auto_price: autoPrice } });
            toast.success("已绑定");
            setPicking(false);
            onChange();
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------ 选择上游商品 ------------------------------ */

function BindingPicker({ onClose, onPick }: { onClose: () => void; onPick: (sourceId: number, item: UpstreamItem, autoPrice: boolean) => Promise<void> }) {
  const { data: sources } = useAsync(() => api<Source[]>("/api/admin/upstream/sources"));
  const [sourceId, setSourceId] = useState("");
  const { data, loading, error } = useAsync(
    () => (sourceId ? api<{ items: UpstreamItem[] }>(`/api/admin/upstream/sources/${sourceId}/catalog`) : Promise.resolve({ items: [] as UpstreamItem[] })),
    [sourceId],
  );
  const [kw, setKw] = useState("");
  const [picked, setPicked] = useState<UpstreamItem | null>(null);
  const [autoPrice, setAutoPrice] = useState(false);
  const [saving, setSaving] = useState(false);
  const list = useMemo(() => (data?.items || []).filter((i) => !kw || i.name.includes(kw) || i.category.includes(kw)), [data, kw]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>添加货源</DialogTitle>
          <DialogDescription>选择一个货源，再选择要对接的上游商品</DialogDescription>
        </DialogHeader>
        {sources?.length === 0 ? (
          <Empty>还没有货源，请先到 <Link className="underline" to="/admin/upstream">货源管理</Link> 添加</Empty>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-[14rem_1fr]">
              <SimpleSelect value={sourceId} onChange={(v) => { setSourceId(v); setPicked(null); }} placeholder="选择货源" options={(sources || []).map((s) => ({ value: String(s.id), label: s.name }))} />
              <div className="relative">
                <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                <Input className="pl-9" placeholder="搜索上游商品" value={kw} onChange={(e) => setKw(e.target.value)} />
              </div>
            </div>
            {sourceId && (loading ? <Loader2 className="mx-auto my-8 animate-spin" /> : error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : (
              <div className="max-h-96 overflow-y-auto rounded-md border">
                {list.map((i) => (
                  <button key={i.ref} type="button" disabled={!i.available} onClick={() => setPicked(i)}
                    className={cn("flex w-full items-center gap-3 border-b px-3 py-2 text-left text-sm last:border-0", picked?.ref === i.ref ? "bg-primary/10" : "hover:bg-accent", !i.available && "opacity-50")}>
                    <span className={cn("size-3.5 shrink-0 rounded-full border", picked?.ref === i.ref && "border-primary bg-primary")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{i.name}</span>
                      <span className="text-muted-foreground text-xs">{i.category}{i.bound && " · 已被其他商品绑定"}{i.input_label && ` · 需填写：${i.input_label}`}</span>
                    </span>
                    <span className="text-right text-xs tabular-nums">
                      <span className="block font-medium">{yuan(i.cost)}</span>
                      <span className="text-muted-foreground">库存 {stockText(i.stock)}</span>
                    </span>
                    <Badge variant="outline">{i.delivery === "auto" ? "自动" : "人工"}</Badge>
                  </button>
                ))}
                {!list.length && <Empty>没有商品</Empty>}
              </div>
            ))}
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={autoPrice} onCheckedChange={setAutoPrice} />跟随进价：按货源的加价规则自动设置并更新售价
              {picked && autoPrice && <span className="text-muted-foreground">（当前为 {yuan(picked.suggested_price)}）</span>}
            </label>
          </>
        )}
        <DialogFooter>
          <Button disabled={!picked || saving} onClick={async () => {
            setSaving(true);
            try {
              await onPick(Number(sourceId), picked!, autoPrice);
            } catch (e: any) {
              toast.error(e.message);
            } finally {
              setSaving(false);
            }
          }}>{saving && <Loader2 className="animate-spin" />}绑定</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
