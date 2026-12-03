import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { KeyRound, Layers, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/components/confirm";
import { Empty, Field, ImageInput, PageHeader, SimpleSelect } from "@/components/common";
import { api, toCents, toYuanInput, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

interface Product {
  id?: number; category_id: number; category_name?: string; name: string; summary: string; description: string; cover: string;
  price: number; original_price: number; delivery_type: string; manual_stock: number; min_qty: number; max_qty: number;
  buy_prompt: string; wholesale: string; input_label: string; sort: number; enabled: number | boolean; stock?: number; sales?: number;
  price_from?: number; price_to?: number; option_count?: number; addon_count?: number; binding_count?: number;
}

type Form = Omit<Product, "price" | "original_price"> & { price: string; original_price: string };

const blank = (category_id = 0): Form => ({
  category_id, name: "", summary: "", description: "", cover: "", price: "", original_price: "", delivery_type: "auto",
  manual_stock: 0, min_qty: 1, max_qty: 0, buy_prompt: "", wholesale: "", input_label: "", sort: 0, enabled: 1,
});

export default function ProductsPage() {
  const { data, reload } = useAsync(() => api<Product[]>("/api/admin/products"));
  const { data: cats } = useAsync(() => api<{ id: number; name: string }[]>("/api/admin/categories"));
  const [edit, setEdit] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!edit) return;
    setSaving(true);
    try {
      await api("/api/admin/products", { json: { ...edit, price: toCents(edit.price), original_price: toCents(edit.original_price) } });
      toast.success("已保存");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setEdit((e) => (e ? { ...e, [k]: v } : e));

  return (
    <div>
      <PageHeader
        title="商品管理"
        desc="排序数字越大越靠前"
        actions={<Button disabled={!cats?.length} onClick={() => setEdit(blank(cats?.[0]?.id))}><Plus />新建商品</Button>}
      />
      {cats?.length === 0 && <p className="text-muted-foreground mb-4 text-sm">请先 <Link className="underline" to="/admin/categories">创建分类</Link></p>}
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>商品</TableHead><TableHead>分类</TableHead><TableHead>价格</TableHead><TableHead>发货</TableHead>
              <TableHead>库存</TableHead><TableHead>销量</TableHead><TableHead>状态</TableHead><TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <div className="bg-muted flex size-10 shrink-0 items-center justify-center overflow-hidden rounded">
                      {p.cover ? <img src={p.cover} className="size-full object-cover" /> : <Package className="text-muted-foreground size-4" />}
                    </div>
                    <span className="max-w-64 truncate font-medium">{p.name}</span>
                  </div>
                </TableCell>
                <TableCell>{p.category_name || "-"}</TableCell>
                <TableCell className="whitespace-nowrap">{p.option_count ? `${yuan(p.price_from ?? 0)}${(p.price_to ?? 0) > (p.price_from ?? 0) ? ` ~ ${yuan(p.price_to ?? 0)}` : ""}` : yuan(p.price)}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {p.option_count ? <Badge variant="secondary">{p.option_count} 个规格</Badge> : <Badge variant="outline">{p.delivery_type === "manual" ? "人工" : p.delivery_type === "upstream" ? "上游" : "自动"}</Badge>}
                    {!!p.addon_count && <Badge variant="secondary">{p.addon_count} 个附加项</Badge>}
                    {!!p.binding_count && <Badge variant="outline">{p.binding_count} 个货源</Badge>}
                  </div>
                </TableCell>
                <TableCell>{(p.stock ?? 0) >= 999999 ? "∞" : p.stock}</TableCell>
                <TableCell>{p.sales}</TableCell>
                <TableCell>{p.enabled ? <Badge>上架</Badge> : <Badge variant="outline">下架</Badge>}</TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  <Button size="icon" variant="ghost" asChild title="规格与货源"><Link to={`/admin/products/${p.id}/setup`}><Layers /></Link></Button>
                  {p.delivery_type === "auto" && !p.option_count && (
                    <Button size="icon" variant="ghost" asChild title="卡密"><Link to={`/admin/cards?product_id=${p.id}`}><KeyRound /></Link></Button>
                  )}
                  <Button size="icon" variant="ghost" onClick={() => setEdit({ ...p, price: toYuanInput(p.price), original_price: p.original_price ? toYuanInput(p.original_price) : "" })}><Pencil /></Button>
                  <Confirm title="删除该商品？" description="将同时删除该商品下未售出的卡密" onConfirm={async () => { await api(`/api/admin/products/${p.id}`, { method: "DELETE" }); reload(); }}>
                    <Button size="icon" variant="ghost"><Trash2 /></Button>
                  </Confirm>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data?.length === 0 && <Empty />}
      </Card>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{edit?.id ? "编辑商品" : "新建商品"}</DialogTitle></DialogHeader>
          {edit && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="商品名称" className="sm:col-span-2"><Input value={edit.name} onChange={(e) => set("name", e.target.value)} /></Field>
              <Field label="分类">
                <SimpleSelect value={String(edit.category_id)} onChange={(v) => set("category_id", Number(v))} options={(cats || []).map((c) => ({ value: String(c.id), label: c.name }))} />
              </Field>
              <Field label="发货方式">
                <SimpleSelect value={edit.delivery_type} onChange={(v) => set("delivery_type", v)} options={[{ value: "auto", label: "自动发货（卡密）" }, { value: "manual", label: "人工发货" }, { value: "upstream", label: "上游货源（自动采购）" }]} />
              </Field>
              <Field label="售价（元）" hint="设置了规格时以规格价格为准；绑定货源并开启「跟随进价」时会自动调整"><Input inputMode="decimal" value={edit.price} onChange={(e) => set("price", e.target.value)} /></Field>
              <Field label="原价（元，可选）"><Input inputMode="decimal" value={edit.original_price} onChange={(e) => set("original_price", e.target.value)} /></Field>
              {edit.delivery_type === "manual" && (
                <Field label="库存"><Input type="number" value={edit.manual_stock} onChange={(e) => set("manual_stock", Number(e.target.value))} /></Field>
              )}
              <Field label="最少购买"><Input type="number" value={edit.min_qty} onChange={(e) => set("min_qty", Number(e.target.value))} /></Field>
              <Field label="限购（0 不限）"><Input type="number" value={edit.max_qty} onChange={(e) => set("max_qty", Number(e.target.value))} /></Field>
              <Field label="排序"><Input type="number" value={edit.sort} onChange={(e) => set("sort", Number(e.target.value))} /></Field>
              <Field label="封面图" className="sm:col-span-2"><ImageInput value={edit.cover} onChange={(v) => set("cover", v)} /></Field>
              <Field label="简介" className="sm:col-span-2"><Input value={edit.summary} onChange={(e) => set("summary", e.target.value)} /></Field>
              <Field label="商品详情（支持 HTML）" className="sm:col-span-2"><Textarea rows={6} value={edit.description} onChange={(e) => set("description", e.target.value)} /></Field>
              <Field label="购买提示（支持 HTML）" className="sm:col-span-2"><Textarea rows={2} value={edit.buy_prompt} onChange={(e) => set("buy_prompt", e.target.value)} /></Field>
              <Field label="批发价" hint="每行一条：数量=单价，如 10=9.5 表示买 10 件及以上每件 9.5 元">
                <Textarea rows={3} value={edit.wholesale} onChange={(e) => set("wholesale", e.target.value)} placeholder={"10=9.5\n50=9"} />
              </Field>
              <Field label="买家附加输入（可选）" hint="例如“充值账号”，填写后买家下单时必须填写">
                <Input value={edit.input_label} onChange={(e) => set("input_label", e.target.value)} />
              </Field>
              <div className="flex items-center gap-3 sm:col-span-2"><Switch checked={!!edit.enabled} onCheckedChange={(v) => set("enabled", v)} />上架</div>
            </div>
          )}
          <DialogFooter><Button onClick={save} disabled={saving}>保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
