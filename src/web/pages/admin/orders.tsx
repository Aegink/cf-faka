import { useState } from "react";
import { toast } from "sonner";
import { Eye, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/components/confirm";
import { CopyButton, Empty, Field, PageHeader, Pager, StatusBadge } from "@/components/common";
import { api, fmtTime, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

export default function OrdersPage() {
  const [status, setStatus] = useState("all");
  const [kw, setKw] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [view, setView] = useState<any>(null);
  const [deliverText, setDeliverText] = useState("");
  const { data, reload } = useAsync(
    () => api<{ rows: any[]; total: number }>(`/api/admin/orders?status=${status}&keyword=${encodeURIComponent(query)}&page=${page}&size=20`),
    [status, query, page],
  );

  const [parts, setParts] = useState<any[]>([]);
  const open = (o: any) => {
    setView(o);
    setDeliverText(o.delivery || "");
    setParts([]);
    api<any[]>(`/api/admin/orders/${o.id}/parts`).then(setParts).catch(() => {});
  };

  return (
    <div>
      <PageHeader title="订单管理" />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <TabsList>
            <TabsTrigger value="all">全部</TabsTrigger>
            <TabsTrigger value="pending">待支付</TabsTrigger>
            <TabsTrigger value="paid">待发货</TabsTrigger>
            <TabsTrigger value="delivered">已完成</TabsTrigger>
            <TabsTrigger value="expired">已过期</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          <Input className="w-64" placeholder="订单号 / 联系方式 / 流水号 / 商品" value={kw} onChange={(e) => setKw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (setQuery(kw), setPage(1))} />
          <Button variant="outline" onClick={() => { setQuery(kw); setPage(1); }}><Search /></Button>
        </div>
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>订单号</TableHead><TableHead>商品</TableHead><TableHead>金额</TableHead><TableHead>联系方式</TableHead>
              <TableHead>支付</TableHead><TableHead>状态</TableHead><TableHead>时间</TableHead><TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.rows.map((o) => (
              <TableRow key={o.id}>
                <TableCell className="font-mono text-xs">{o.order_no}</TableCell>
                <TableCell className="max-w-48 truncate">{o.product_name} × {o.quantity}</TableCell>
                <TableCell>{yuan(o.total)}</TableCell>
                <TableCell className="max-w-40 truncate">{o.contact}</TableCell>
                <TableCell>{o.channel_name || "-"}</TableCell>
                <TableCell><StatusBadge status={o.status} /></TableCell>
                <TableCell className="text-xs whitespace-nowrap">{fmtTime(o.created_at)}</TableCell>
                <TableCell className="text-right"><Button size="icon" variant="ghost" onClick={() => open(o)}><Eye /></Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data?.rows.length === 0 && <Empty />}
      </Card>
      {data && <div className="mt-4"><Pager page={page} size={20} total={data.total} onChange={setPage} /></div>}

      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>订单 {view?.order_no}</DialogTitle></DialogHeader>
          {view && (
            <div className="space-y-4">
              <div className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
                <span className="text-muted-foreground">状态</span><span><StatusBadge status={view.status} /></span>
                <span className="text-muted-foreground">商品</span><span>{view.product_name} × {view.quantity}（单价 {yuan(view.unit_price)}）</span>
                <span className="text-muted-foreground">实付</span><span>{yuan(view.total)}{view.discount > 0 && `（优惠 ${yuan(view.discount)} ${view.coupon_code}）`}</span>
                <span className="text-muted-foreground">联系方式</span><span>{view.contact}</span>
                {view.buyer_input && (<><span className="text-muted-foreground">附加信息</span><span className="break-all">{view.buyer_input}</span></>)}
                <span className="text-muted-foreground">支付方式</span><span>{view.channel_name || "-"}</span>
                <span className="text-muted-foreground">支付流水</span><span className="font-mono text-xs break-all">{view.trade_no || "-"}</span>
                <span className="text-muted-foreground">IP</span><span>{view.ip || "-"}</span>
                <span className="text-muted-foreground">下单时间</span><span>{fmtTime(view.created_at)}</span>
                <span className="text-muted-foreground">支付时间</span><span>{fmtTime(view.paid_at)}</span>
                {view.remark && view.remark !== "stock_deducted" && (<><span className="text-muted-foreground">备注</span><span className="text-amber-600">{view.remark}</span></>)}
              </div>
              {parts.length > 0 && (
                <div className="rounded-md border">
                  <div className="bg-muted/50 border-b px-3 py-2 text-sm font-medium">履约明细</div>
                  {parts.map((p) => (
                    <div key={p.id} className="flex items-start justify-between gap-3 border-b px-3 py-2 text-sm last:border-0">
                      <div className="min-w-0">
                        <div className="font-medium">{p.label} × {p.quantity}</div>
                        <div className="text-muted-foreground text-xs">
                          {p.delivery_type === "upstream" ? `上游${p.source_name ? `：${p.source_name}` : ""}${p.remote ? ` · 上游单号 ${p.remote}` : ""}` : p.delivery_type === "auto" ? "卡密" : "人工"}
                          {p.cost > 0 && ` · 采购成本 ${yuan(p.cost)}`}
                        </div>
                        {p.error && p.status !== "delivered" && <div className="text-xs text-amber-600 break-all">{p.error}</div>}
                      </div>
                      <Badge variant={p.status === "delivered" ? "default" : p.status === "failed" ? "destructive" : "outline"}>
                        {p.status === "delivered" ? "已发货" : p.status === "failed" ? "失败" : "处理中"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              <Field label={<span className="flex w-full items-center justify-between">发货内容 {view.delivery && <CopyButton text={view.delivery} />}</span>}>
                <Textarea rows={6} className="font-mono text-xs" value={deliverText} onChange={(e) => setDeliverText(e.target.value)} placeholder="人工发货时在此填写发货内容" />
              </Field>
            </div>
          )}
          <DialogFooter className="flex-wrap gap-2">
            {view && (
              <Confirm title="删除该订单？" onConfirm={async () => { await api(`/api/admin/orders/${view.id}`, { method: "DELETE" }); setView(null); reload(); }}>
                <Button variant="ghost" className="text-destructive mr-auto">删除</Button>
              </Confirm>
            )}
            {view && ["pending", "expired"].includes(view.status) && (
              <Confirm title="确认该订单已收款？" description="将标记为已支付并自动发货" onConfirm={async () => {
                const r = await api<{ ok: boolean; message: string }>(`/api/admin/orders/${view.id}/mark-paid`, { method: "POST" });
                toast.info(r.message); setView(null); reload();
              }}>
                <Button variant="outline">标记已支付</Button>
              </Confirm>
            )}
            {view?.status === "paid" && parts.some((p) => p.status !== "delivered" && p.delivery_type !== "manual") && (
              <Button variant="outline" onClick={async () => {
                try {
                  const r = await api<{ ok: boolean; message: string }>(`/api/admin/orders/${view.id}/retry`, { method: "POST" });
                  (r.ok ? toast.success : toast.info)(r.message); setView(null); reload();
                } catch (e: any) { toast.error(e.message); }
              }}>重新采购 / 发货</Button>
            )}
            {view?.status === "paid" && !parts.length && (
              <Button variant="outline" onClick={async () => {
                const r = await api<{ ok: boolean; message: string }>(`/api/admin/orders/${view.id}/mark-paid`, { method: "POST" });
                (r.ok ? toast.success : toast.error)(r.message); setView(null); reload();
              }}>尝试自动发货</Button>
            )}
            {view && (
              <Button disabled={!deliverText.trim()} onClick={async () => {
                try {
                  await api(`/api/admin/orders/${view.id}/deliver`, { json: { content: deliverText } });
                  toast.success("已发货"); setView(null); reload();
                } catch (e: any) { toast.error(e.message); }
              }}>{view.status === "delivered" ? "更新发货内容" : "人工发货"}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
