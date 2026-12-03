import { useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/components/confirm";
import { CopyButton, Empty, Field, PageHeader, SimpleSelect } from "@/components/common";
import { api, fmtTime, toCents, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

export default function CouponsPage() {
  const { data, reload } = useAsync(() => api<any[]>("/api/admin/coupons"));
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: "", count: 1, prefix: "", type: "fixed", value: "", remaining: 1, product_ids: "", expires: "" });
  const [generated, setGenerated] = useState<string[]>([]);

  const create = async () => {
    try {
      const r = await api<{ codes: string[] }>("/api/admin/coupons", {
        json: {
          ...form,
          value: form.type === "percent" ? Number(form.value) : toCents(form.value),
          expires_at: form.expires ? new Date(form.expires).getTime() : 0,
        },
      });
      toast.success(`已创建 ${r.codes.length} 个优惠码`);
      setGenerated(r.codes);
      setOpen(false);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div>
      <PageHeader title="优惠券" actions={<Button onClick={() => setOpen(true)}><Plus />创建优惠码</Button>} />
      {generated.length > 1 && (
        <Card className="mb-4 p-4">
          <div className="mb-2 flex items-center justify-between text-sm font-medium">新生成的优惠码 <CopyButton text={generated.join("\n")} label="复制全部" /></div>
          <Textarea readOnly rows={4} className="font-mono text-xs" value={generated.join("\n")} />
        </Card>
      )}
      <Card className="py-0">
        <Table>
          <TableHeader><TableRow><TableHead>优惠码</TableHead><TableHead>优惠</TableHead><TableHead>适用商品</TableHead><TableHead>剩余次数</TableHead><TableHead>过期时间</TableHead><TableHead>状态</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {data?.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-mono">{c.code}</TableCell>
                <TableCell>{c.type === "percent" ? `${c.value}% off` : `减 ${yuan(c.value)}`}</TableCell>
                <TableCell>{c.product_ids || "全部"}</TableCell>
                <TableCell>{c.remaining < 0 ? "不限" : c.remaining}</TableCell>
                <TableCell className="text-xs">{c.expires_at ? fmtTime(c.expires_at) : "永久"}</TableCell>
                <TableCell>{c.enabled && c.remaining !== 0 ? <Badge>可用</Badge> : <Badge variant="outline">不可用</Badge>}</TableCell>
                <TableCell className="text-right">
                  <Confirm title="删除该优惠码？" onConfirm={async () => { await api(`/api/admin/coupons/${c.id}`, { method: "DELETE" }); reload(); }}>
                    <Button size="icon" variant="ghost"><Trash2 /></Button>
                  </Confirm>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data?.length === 0 && <Empty />}
      </Card>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>创建优惠码</DialogTitle></DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="生成数量"><Input type="number" min={1} max={500} value={form.count} onChange={(e) => setForm({ ...form, count: Number(e.target.value) })} /></Field>
            {form.count <= 1 ? (
              <Field label="优惠码（留空随机）"><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field>
            ) : (
              <Field label="前缀（可选）"><Input value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></Field>
            )}
            <Field label="类型">
              <SimpleSelect value={form.type} onChange={(v) => setForm({ ...form, type: v })} options={[{ value: "fixed", label: "固定金额" }, { value: "percent", label: "百分比折扣" }]} />
            </Field>
            <Field label={form.type === "percent" ? "折扣（%，如 10 表示减 10%）" : "抵扣金额（元）"}>
              <Input inputMode="decimal" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
            </Field>
            <Field label="可用次数（-1 不限）"><Input type="number" value={form.remaining} onChange={(e) => setForm({ ...form, remaining: Number(e.target.value) })} /></Field>
            <Field label="过期时间（可选）"><Input type="datetime-local" value={form.expires} onChange={(e) => setForm({ ...form, expires: e.target.value })} /></Field>
            <Field label="适用商品 ID（逗号分隔，留空为全部）" className="sm:col-span-2"><Input value={form.product_ids} onChange={(e) => setForm({ ...form, product_ids: e.target.value })} placeholder="1,2,3" /></Field>
          </div>
          <DialogFooter><Button onClick={create}>创建</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
