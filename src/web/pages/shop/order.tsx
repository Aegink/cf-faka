import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Clock, Download, Loader2, PackageCheck, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CopyButton, Empty, StatusBadge } from "@/components/common";
import { api, fmtTime, rememberOrder, yuan } from "@/lib/api";
import { useSite } from "@/lib/site";
import { cn } from "@/lib/utils";

interface Order {
  order_no: string; product_id: number; product_name: string; quantity: number; unit_price: number; discount: number; total: number;
  contact: string; channel_id: number | null; channel_name: string; status: string; created_at: number; paid_at: number | null;
  expires_at: number; delivery: string; buyer_input: string; token?: string;
}

type Action =
  | { type: "redirect"; url: string }
  | { type: "qrcode"; content: string; url?: string }
  | { type: "crypto"; network: string; currency: string; address: string; amount: string; expires_at: number }
  | { type: "paid" };

function Countdown({ to }: { to: number }) {
  const [left, setLeft] = useState(to - Date.now());
  useEffect(() => {
    const t = setInterval(() => setLeft(to - Date.now()), 1000);
    return () => clearInterval(t);
  }, [to]);
  if (left <= 0) return <span>已过期</span>;
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return <span className="font-mono">{String(m).padStart(2, "0")}:{String(s).padStart(2, "0")}</span>;
}

export default function OrderPage() {
  const { no } = useParams();
  const [sp] = useSearchParams();
  const token = sp.get("token") || "";
  const { info } = useSite();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const [paying, setPaying] = useState(false);
  const [channel, setChannel] = useState<number | null>(null);
  const autoPaid = useRef(false);

  const load = useCallback(async () => {
    try {
      const o = await api<Order>(`/api/orders/${no}?token=${encodeURIComponent(token)}`);
      setOrder(o);
      setChannel((c) => c ?? o.channel_id);
      if (o.token) rememberOrder(o.order_no, o.token);
      return o;
    } catch (e: any) {
      setError(e.message);
    }
  }, [no, token]);

  useEffect(() => {
    load();
  }, [load]);

  // 待支付时轮询订单状态
  useEffect(() => {
    if (!order || (order.status !== "pending" && order.status !== "paid")) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [order?.status, load]);

  const pay = useCallback(async () => {
    if (!order) return;
    setPaying(true);
    try {
      const r = await api<{ action: Action }>(`/api/orders/${order.order_no}/pay`, { json: { channel_id: channel } });
      if (r.action.type === "redirect") {
        window.location.href = r.action.url;
        return;
      }
      setAction(r.action);
      if (r.action.type === "paid") load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setPaying(false);
    }
  }, [order, channel, load]);

  useEffect(() => {
    if (order?.status === "pending" && sp.get("autopay") && !autoPaid.current && order.token) {
      autoPaid.current = true;
      pay();
    }
  }, [order, sp, pay]);

  if (error) return <Empty>{error}</Empty>;
  if (!order) return <Skeleton className="mx-auto h-96 max-w-2xl rounded-xl" />;

  const authorized = !!order.token;
  const cards = order.delivery ? order.delivery.split("\n").filter(Boolean) : [];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>订单详情</CardTitle>
            <StatusBadge status={order.status} />
          </div>
          <CardDescription className="font-mono">{order.order_no}</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <span className="text-muted-foreground">商品</span>
          <Link to={`/product/${order.product_id}`} className="hover:underline">{order.product_name}</Link>
          <span className="text-muted-foreground">数量</span>
          <span>{order.quantity} × {yuan(order.unit_price)}</span>
          {order.discount > 0 && (<><span className="text-muted-foreground">优惠</span><span className="text-green-600">-{yuan(order.discount)}</span></>)}
          <span className="text-muted-foreground">实付</span>
          <span className="font-semibold text-red-600">{yuan(order.total)}</span>
          <span className="text-muted-foreground">联系方式</span>
          <span>{order.contact}</span>
          {order.buyer_input && (<><span className="text-muted-foreground">附加信息</span><span>{order.buyer_input}</span></>)}
          <span className="text-muted-foreground">下单时间</span>
          <span>{fmtTime(order.created_at)}</span>
          {order.paid_at && (<><span className="text-muted-foreground">支付时间</span><span>{fmtTime(order.paid_at)}</span></>)}
        </CardContent>
      </Card>

      {order.status === "pending" && authorized && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Clock className="size-5" />等待支付</CardTitle>
            <CardDescription>
              请在 <Countdown to={order.expires_at} /> 内完成支付，支付完成后页面将自动刷新
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {action?.type === "crypto" ? (
              <div className="flex flex-col items-center gap-4">
                <div className="rounded-lg border bg-white p-4"><QRCodeSVG value={action.address} size={208} /></div>
                <div className="w-full space-y-3 text-sm">
                  <div className="bg-muted/50 rounded-md border p-3">
                    <div className="text-muted-foreground mb-1 text-xs">转账金额（{action.currency} · {action.network}）</div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-2xl font-semibold text-red-600">{action.amount}</span>
                      <CopyButton text={action.amount} label="复制金额" className="shrink-0" />
                    </div>
                  </div>
                  <div className="bg-muted/50 rounded-md border p-3">
                    <div className="text-muted-foreground mb-1 text-xs">收款地址（{action.network}）</div>
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 font-mono break-all">{action.address}</span>
                      <CopyButton text={action.address} label="复制地址" className="shrink-0" />
                    </div>
                  </div>
                </div>
                <Alert variant="destructive">
                  <AlertTriangle />
                  <AlertTitle>请转账精确金额 {action.amount} {action.currency}</AlertTitle>
                  <AlertDescription>
                    系统按金额（含小数尾数）自动识别订单，多转、少转或分多笔转账都无法自动到账。
                    {action.currency === "USDT" ? "请通过 TRC20 网络转账，" : ""}链上确认约 1 分钟，到账后页面自动刷新。
                  </AlertDescription>
                </Alert>
              </div>
            ) : action?.type === "qrcode" ? (
              <div className="flex flex-col items-center gap-4">
                <div className="rounded-lg border bg-white p-4"><QRCodeSVG value={action.content} size={208} /></div>
                <p className="text-muted-foreground text-sm">请使用 {order.channel_name || "对应 App"} 扫码支付 {yuan(order.total)}</p>
                {action.url && (
                  <Button asChild variant="outline"><a href={action.url}>在手机上打开支付</a></Button>
                )}
              </div>
            ) : (
              <>
                {(info?.channels.length ?? 0) > 1 && (
                  <div className="grid grid-cols-2 gap-2">
                    {info!.channels.map((c) => (
                      <button key={c.id} onClick={() => setChannel(c.id)}
                        className={cn("rounded-md border px-3 py-2 text-sm", channel === c.id ? "border-primary bg-primary/5 ring-primary ring-1" : "hover:bg-accent")}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
                <Button className="w-full" size="lg" onClick={pay} disabled={paying}>
                  {paying && <Loader2 className="animate-spin" />}立即支付 {yuan(order.total)}
                </Button>
              </>
            )}
            <Button variant="ghost" className="w-full" onClick={load}><RefreshCw />我已支付，刷新状态</Button>
          </CardContent>
        </Card>
      )}

      {order.status === "paid" && (
        <Alert>
          <Loader2 className="animate-spin" />
          <AlertTitle>支付成功，正在处理</AlertTitle>
          <AlertDescription>该订单需要人工处理或正在补货，处理完成后将通过邮件通知您，您也可以稍后在订单查询页查看。</AlertDescription>
        </Alert>
      )}

      {order.status === "delivered" && authorized && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2"><PackageCheck className="size-5 text-green-600" />卡密信息</CardTitle>
              <div className="flex gap-2">
                <CopyButton text={order.delivery} label="复制全部" />
                <Button variant="outline" size="sm" onClick={() => {
                  const blob = new Blob([order.delivery], { type: "text/plain;charset=utf-8" });
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = `${order.order_no}.txt`;
                  a.click();
                }}><Download />下载</Button>
              </div>
            </div>
            <CardDescription>请妥善保存，建议立即复制到本地</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {cards.map((c, i) => (
              <div key={i} className="bg-muted/50 flex items-start justify-between gap-3 rounded-md border p-3">
                <pre className="min-w-0 flex-1 font-mono text-sm break-all whitespace-pre-wrap">{c}</pre>
                <CopyButton text={c} label="" className="shrink-0" />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {!authorized && (
        <Alert>
          <CheckCircle2 />
          <AlertTitle>需要验证</AlertTitle>
          <AlertDescription>
            <span>为保护订单安全，请通过 <Link to="/query" className="underline">订单查询</Link> 验证联系方式后查看完整信息。</span>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
