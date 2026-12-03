import { useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Download, Loader2, Search, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/components/confirm";
import { Empty, Field, PageHeader, Pager, SimpleSelect } from "@/components/common";
import { api, fmtTime, getAdminToken } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

export default function CardsPage() {
  const [sp, setSp] = useSearchParams();
  const productId = sp.get("product_id") || "";
  const [status, setStatus] = useState("0");
  const [kw, setKw] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const { data: products } = useAsync(() => api<{ id: number; name: string; delivery_type: string }[]>("/api/admin/products"));
  const { data, reload } = useAsync(
    () => api<{ rows: any[]; total: number }>(`/api/admin/cards?product_id=${productId}&status=${status}&keyword=${encodeURIComponent(query)}&page=${page}&size=50`),
    [productId, status, query, page],
  );

  const [importOpen, setImportOpen] = useState(false);
  const [importForm, setImportForm] = useState({ product_id: "", content: "", is_loop: false, dedupe: true, separator: "line" });
  const [importing, setImporting] = useState(false);

  const doImport = async () => {
    setImporting(true);
    try {
      const r = await api<{ imported: number }>("/api/admin/cards/import", { json: { ...importForm, product_id: Number(importForm.product_id) } });
      toast.success(`成功导入 ${r.imported} 条卡密`);
      setImportOpen(false);
      setImportForm((f) => ({ ...f, content: "" }));
      reload();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setImporting(false);
    }
  };

  const productOptions = [{ value: "", label: "全部商品" }, ...(products || []).map((p) => ({ value: String(p.id), label: p.name }))];
  const lineCount = importForm.is_loop ? (importForm.content.trim() ? 1 : 0) : importForm.content.split(importForm.separator === "blank" ? /\n\s*\n/ : /\n/).filter((l) => l.trim()).length;

  return (
    <div>
      <PageHeader
        title="卡密管理"
        actions={
          <>
            {productId && (
              <Button variant="outline" onClick={async () => {
                const res = await fetch(`/api/admin/cards/export?product_id=${productId}`, { headers: { authorization: `Bearer ${getAdminToken()}` } });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(await res.blob());
                a.download = `cards-${productId}.txt`;
                a.click();
              }}><Download />导出未售</Button>
            )}
            <Button onClick={() => { setImportForm((f) => ({ ...f, product_id: productId || String(products?.find((p) => p.delivery_type === "auto")?.id || "") })); setImportOpen(true); }}>
              <Upload />导入卡密
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <SimpleSelect className="w-56" value={productId} onChange={(v) => { setSp(v ? { product_id: v } : {}); setPage(1); }} options={productOptions} />
        <SimpleSelect className="w-32" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: "all", label: "全部状态" }, { value: "0", label: "未售出" }, { value: "1", label: "已售出" }]} />
        <div className="flex gap-2">
          <Input className="w-56" placeholder="搜索卡密内容" value={kw} onChange={(e) => setKw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (setQuery(kw), setPage(1))} />
          <Button variant="outline" onClick={() => { setQuery(kw); setPage(1); }}><Search /></Button>
        </div>
        <div className="flex-1" />
        {selected.length > 0 && (
          <Confirm title={`删除选中的 ${selected.length} 条卡密？`} onConfirm={async () => { await api("/api/admin/cards/delete", { json: { ids: selected } }); setSelected([]); reload(); }}>
            <Button variant="destructive"><Trash2 />删除选中</Button>
          </Confirm>
        )}
        {productId && (
          <Confirm title="清空该商品已售出的卡密？" onConfirm={async () => { await api("/api/admin/cards/delete", { json: { product_id: Number(productId), scope: "sold" } }); reload(); }}>
            <Button variant="outline">清理已售</Button>
          </Confirm>
        )}
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  checked={!!data?.rows.length && selected.length === data.rows.length}
                  onCheckedChange={(v) => setSelected(v ? data!.rows.map((r) => r.id) : [])}
                />
              </TableHead>
              <TableHead>卡密</TableHead><TableHead>商品</TableHead><TableHead>状态</TableHead><TableHead>订单</TableHead><TableHead>时间</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.rows.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Checkbox checked={selected.includes(c.id)} onCheckedChange={(v) => setSelected((s) => (v ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
                </TableCell>
                <TableCell className="max-w-80 truncate font-mono text-xs" title={c.content}>{c.content}</TableCell>
                <TableCell className="max-w-40 truncate">{c.product_name}</TableCell>
                <TableCell>
                  {c.is_loop ? <Badge variant="secondary">循环</Badge> : c.status === 0 ? <Badge>未售</Badge> : <Badge variant="outline">已售</Badge>}
                </TableCell>
                <TableCell className="font-mono text-xs">{c.order_no || "-"}</TableCell>
                <TableCell className="text-xs whitespace-nowrap">{fmtTime(c.sold_at || c.created_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data?.rows.length === 0 && <Empty />}
      </Card>
      {data && <div className="mt-4"><Pager page={page} size={50} total={data.total} onChange={setPage} /></div>}

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>导入卡密</DialogTitle>
            <DialogDescription>每行一条卡密；多行卡密请选择“空行分隔”</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Field label="商品">
              <SimpleSelect value={importForm.product_id} onChange={(v) => setImportForm({ ...importForm, product_id: v })}
                options={(products || []).filter((p) => p.delivery_type === "auto").map((p) => ({ value: String(p.id), label: p.name }))} placeholder="选择商品" />
            </Field>
            <Field label={`卡密内容（${lineCount} 条）`}>
              <Textarea rows={10} className="font-mono text-xs" value={importForm.content} onChange={(e) => setImportForm({ ...importForm, content: e.target.value })} />
            </Field>
            <div className="flex flex-wrap items-center gap-6 text-sm">
              <label className="flex items-center gap-2">
                <Checkbox checked={importForm.dedupe} onCheckedChange={(v) => setImportForm({ ...importForm, dedupe: !!v })} />去重
              </label>
              <label className="flex items-center gap-2">
                <Checkbox checked={importForm.separator === "blank"} onCheckedChange={(v) => setImportForm({ ...importForm, separator: v ? "blank" : "line" })} />空行分隔
              </label>
              <label className="flex items-center gap-2">
                <Checkbox checked={importForm.is_loop} onCheckedChange={(v) => setImportForm({ ...importForm, is_loop: !!v })} />循环卡密（整段作为一条，可重复发放）
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={doImport} disabled={importing || !importForm.product_id || !lineCount}>
              {importing && <Loader2 className="animate-spin" />}导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
