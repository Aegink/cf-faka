import { useState } from "react";
import { toast } from "sonner";
import { BellRing, Loader2, Mail, Pencil, Plus, Send, Smartphone, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Confirm } from "@/components/confirm";
import { Empty, Field, PageHeader, Pager } from "@/components/common";
import { ProductPicker } from "@/components/product-picker";
import { api, fmtTime } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";

interface Meta {
  events: { value: string; label: string }[];
  types: { value: string; name: string; fields: { key: string; label: string; help?: string; required?: boolean; secret?: boolean }[] }[];
}
interface Channel { id?: number; name: string; type: string; config: Record<string, string>; events: string[]; product_ids: string; enabled: number | boolean }

const TYPE_ICON: Record<string, typeof Send> = { telegram: Send, bark: Smartphone, email: Mail };

export default function NotifyPage() {
  const { data: meta } = useAsync(() => api<Meta>("/api/admin/notify/meta"));
  const { data: channels, reload } = useAsync(() => api<Channel[]>("/api/admin/notify/channels"));
  const { data: products } = useAsync(() => api<{ id: number; name: string; category_name: string }[]>("/api/admin/products"));
  const [edit, setEdit] = useState<(Channel & { ids: number[] }) | null>(null);
  const [testing, setTesting] = useState(false);
  const [logPage, setLogPage] = useState(1);
  const { data: logs, reload: reloadLogs } = useAsync(() => api<{ rows: any[]; total: number }>(`/api/admin/notify/logs?page=${logPage}`), [logPage]);

  const eventLabel = (e: string) => meta?.events.find((x) => x.value === e)?.label || e;
  const typeDef = meta?.types.find((t) => t.value === edit?.type);
  const payload = () => edit && { ...edit, product_ids: edit.ids };

  const save = async () => {
    if (!edit) return;
    if (!edit.events.length) return toast.error("请至少选择一个推送事件");
    try {
      await api("/api/admin/notify/channels", { json: payload() });
      toast.success("已保存");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      await api("/api/admin/notify/test", { json: payload() });
      toast.success("测试消息已发送，请查收");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setTesting(false);
    }
  };

  const newChannel = (type: string) =>
    setEdit({ name: meta?.types.find((t) => t.value === type)?.name || "", type, config: { low_stock_threshold: "5" }, events: ["order_paid", "manual_pending", "stock_insufficient"], product_ids: "", enabled: 1, ids: [] });

  return (
    <div>
      <PageHeader
        title="推送管理"
        desc="订单、库存等事件发生时，通过 Telegram、Bark 或邮件通知你"
        actions={meta?.types.map((t) => {
          const Icon = TYPE_ICON[t.value] || BellRing;
          return <Button key={t.value} variant={t.value === "telegram" ? "default" : "outline"} onClick={() => newChannel(t.value)}><Plus /><Icon />{t.name}</Button>;
        })}
      />
      <Tabs defaultValue="channels" onValueChange={(v) => v === "logs" && reloadLogs()}>
        <TabsList>
          <TabsTrigger value="channels">推送渠道</TabsTrigger>
          <TabsTrigger value="logs">推送记录</TabsTrigger>
        </TabsList>
        <TabsContent value="channels">
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow><TableHead>名称</TableHead><TableHead>类型</TableHead><TableHead>推送事件</TableHead><TableHead>商品范围</TableHead><TableHead>状态</TableHead><TableHead className="text-right">操作</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {channels?.map((ch) => {
                  const Icon = TYPE_ICON[ch.type] || BellRing;
                  const ids = ch.product_ids ? ch.product_ids.split(",").map(Number) : [];
                  return (
                    <TableRow key={ch.id}>
                      <TableCell className="font-medium">{ch.name}</TableCell>
                      <TableCell><span className="flex items-center gap-1.5"><Icon className="size-4" />{meta?.types.find((t) => t.value === ch.type)?.name}</span></TableCell>
                      <TableCell className="max-w-80"><div className="flex flex-wrap gap-1">{ch.events.map((e) => <Badge key={e} variant="secondary">{eventLabel(e)}</Badge>)}</div></TableCell>
                      <TableCell className="text-sm">
                        {ids.length === 0 ? "全部商品" : ids.length === 1 ? products?.find((p) => p.id === ids[0])?.name || `#${ids[0]}` : `${ids.length} 个商品`}
                      </TableCell>
                      <TableCell>
                        <Switch checked={!!ch.enabled} onCheckedChange={async (v) => {
                          await api("/api/admin/notify/channels", { json: { ...ch, enabled: v, product_ids: ids } });
                          reload();
                        }} />
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <Button size="icon" variant="ghost" onClick={() => setEdit({ ...ch, ids })}><Pencil /></Button>
                        <Confirm title={`删除推送渠道「${ch.name}」？`} onConfirm={async () => { await api(`/api/admin/notify/channels/${ch.id}`, { method: "DELETE" }); reload(); }}>
                          <Button size="icon" variant="ghost"><Trash2 /></Button>
                        </Confirm>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {channels?.length === 0 && <Empty>还没有推送渠道，点右上角添加</Empty>}
          </Card>
        </TabsContent>
        <TabsContent value="logs">
          <Card className="py-0">
            <Table>
              <TableHeader><TableRow><TableHead>时间</TableHead><TableHead>渠道</TableHead><TableHead>事件</TableHead><TableHead>标题</TableHead><TableHead>结果</TableHead></TableRow></TableHeader>
              <TableBody>
                {logs?.rows.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs whitespace-nowrap">{fmtTime(l.created_at)}</TableCell>
                    <TableCell>{l.channel_name || "（已删除）"}</TableCell>
                    <TableCell><Badge variant="outline">{eventLabel(l.event)}</Badge></TableCell>
                    <TableCell className="max-w-64 truncate">{l.title}</TableCell>
                    <TableCell className="max-w-72">{l.ok ? <Badge>成功</Badge> : <span className="text-destructive text-xs break-all">失败：{l.error}</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {logs?.rows.length === 0 && <Empty>暂无推送记录</Empty>}
          </Card>
          {logs && logs.total > 30 && <div className="mt-4"><Pager page={logPage} size={30} total={logs.total} onChange={setLogPage} /></div>}
        </TabsContent>
      </Tabs>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "编辑" : "添加"} {typeDef?.name} 推送</DialogTitle>
            <DialogDescription>保存前可以先点「发送测试」确认配置正确</DialogDescription>
          </DialogHeader>
          {edit && typeDef && (
            <div className="grid gap-4">
              <Field label="名称"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              {typeDef.fields.map((f) => (
                <Field key={f.key} label={f.label} hint={f.help}>
                  <Input type={f.secret ? "password" : "text"} value={edit.config[f.key] || ""} onChange={(e) => setEdit({ ...edit, config: { ...edit.config, [f.key]: e.target.value } })} />
                </Field>
              ))}
              <Field label="推送事件">
                <div className="grid gap-2 sm:grid-cols-2">
                  {meta!.events.map((ev) => (
                    <label key={ev.value} className={cn("flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm", edit.events.includes(ev.value) && "border-primary bg-primary/5")}>
                      <Checkbox checked={edit.events.includes(ev.value)}
                        onCheckedChange={(v) => setEdit({ ...edit, events: v ? [...edit.events, ev.value] : edit.events.filter((x) => x !== ev.value) })} />
                      {ev.label}
                    </label>
                  ))}
                </div>
              </Field>
              {edit.events.includes("low_stock") && (
                <Field label="库存预警阈值" hint="自动发货后剩余卡密小于等于该数量时推送">
                  <Input type="number" min={0} value={edit.config.low_stock_threshold ?? "5"} onChange={(e) => setEdit({ ...edit, config: { ...edit.config, low_stock_threshold: e.target.value } })} />
                </Field>
              )}
              <Field label="商品范围" hint="只推送所选商品的订单与库存事件，可以选择一个或多个商品">
                <ProductPicker products={products || []} value={edit.ids} onChange={(ids) => setEdit({ ...edit, ids })} />
              </Field>
              <label className="flex items-center gap-3 text-sm"><Switch checked={!!edit.enabled} onCheckedChange={(v) => setEdit({ ...edit, enabled: v })} />启用</label>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={test} disabled={testing}>{testing ? <Loader2 className="animate-spin" /> : <Send />}发送测试</Button>
            <Button onClick={save}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
