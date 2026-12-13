import { useState } from "react";
import { toast } from "sonner";
import { Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/components/confirm";
import { Empty, Field, PageHeader, SimpleSelect } from "@/components/common";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

interface Driver { id: string; name: string; watch?: boolean; fields: { key: string; label: string; type?: string; options?: { value: string; label: string }[]; placeholder?: string; help?: string }[] }
interface Channel { id?: number; name: string; driver: string; config: Record<string, string>; enabled: number | boolean; sort: number }

export default function ChannelsPage() {
  const { data, reload } = useAsync(() => api<Channel[]>("/api/admin/channels"));
  const { data: drivers } = useAsync(() => api<Driver[]>("/api/admin/payment-drivers"));
  const [edit, setEdit] = useState<Channel | null>(null);
  const driver = drivers?.find((d) => d.id === edit?.driver);

  const save = async () => {
    try {
      await api("/api/admin/channels", { json: edit });
      toast.success("已保存");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div>
      <PageHeader title="支付通道" desc="支持易支付（彩虹易支付等兼容平台）、支付宝当面付、Epusdt、USDT / TRX 链上收款"
        actions={<Button onClick={() => setEdit({ name: "", driver: drivers?.[0]?.id || "epay", config: {}, enabled: 1, sort: 0 })}><Plus />添加通道</Button>} />
      <Card className="py-0">
        <Table>
          <TableHeader><TableRow><TableHead>名称</TableHead><TableHead>类型</TableHead><TableHead>回调地址</TableHead><TableHead>排序</TableHead><TableHead>状态</TableHead><TableHead /></TableRow></TableHeader>
          <TableBody>
            {data?.map((c) => {
              const notify = `${location.origin}/api/pay/notify/${c.id}`;
              const watching = drivers?.find((d) => d.id === c.driver)?.watch;
              return (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell>{drivers?.find((d) => d.id === c.driver)?.name || c.driver}</TableCell>
                  <TableCell>
                    {watching ? (
                      <span className="text-muted-foreground text-xs">链上监听，无需配置回调</span>
                    ) : (
                      <button className="text-muted-foreground hover:text-foreground flex items-center gap-1 font-mono text-xs" onClick={() => { navigator.clipboard.writeText(notify); toast.success("已复制"); }}>
                        {notify}<Copy className="size-3" />
                      </button>
                    )}
                  </TableCell>
                  <TableCell>{c.sort}</TableCell>
                  <TableCell>{c.enabled ? <Badge>启用</Badge> : <Badge variant="outline">停用</Badge>}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="icon" variant="ghost" onClick={() => setEdit({ ...c })}><Pencil /></Button>
                    <Confirm title="删除该支付通道？" onConfirm={async () => { await api(`/api/admin/channels/${c.id}`, { method: "DELETE" }); reload(); }}>
                      <Button size="icon" variant="ghost"><Trash2 /></Button>
                    </Confirm>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {data?.length === 0 && <Empty>还没有支付通道</Empty>}
      </Card>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "编辑支付通道" : "添加支付通道"}</DialogTitle>
            <DialogDescription>名称会展示给买家，例如“支付宝”“微信支付”</DialogDescription>
          </DialogHeader>
          {edit && (
            <div className="grid gap-4">
              <Field label="显示名称"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="接口类型">
                <SimpleSelect value={edit.driver} onChange={(v) => setEdit({ ...edit, driver: v, config: {} })} options={(drivers || []).map((d) => ({ value: d.id, label: d.name }))} />
              </Field>
              {driver?.fields.map((f) => (
                <Field key={f.key} label={f.label} hint={f.help && <Linkify text={f.help} />}>
                  {f.type === "textarea" ? (
                    <Textarea rows={4} className="font-mono text-xs" value={edit.config[f.key] || ""} onChange={(e) => setEdit({ ...edit, config: { ...edit.config, [f.key]: e.target.value } })} />
                  ) : f.type === "select" ? (
                    <SimpleSelect value={edit.config[f.key] || ""} onChange={(v) => setEdit({ ...edit, config: { ...edit.config, [f.key]: v } })} options={f.options || []} />
                  ) : (
                    <Input type={f.type === "password" ? "password" : "text"} placeholder={f.placeholder} value={edit.config[f.key] || ""}
                      onChange={(e) => setEdit({ ...edit, config: { ...edit.config, [f.key]: e.target.value } })} />
                  )}
                </Field>
              ))}
              <Field label="排序（越大越靠前）"><Input type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: Number(e.target.value) })} /></Field>
              <div className="flex items-center gap-3"><Switch checked={!!edit.enabled} onCheckedChange={(v) => setEdit({ ...edit, enabled: v })} />启用</div>
            </div>
          )}
          <DialogFooter><Button onClick={save}>保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** 把说明文字中的网址渲染成链接 */
function Linkify({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s，。；）)]+)/).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{part}</a>
        ) : (
          part
        ),
      )}
    </>
  );
}
