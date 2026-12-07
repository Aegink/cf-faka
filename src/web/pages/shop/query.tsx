import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Empty, Field, StatusBadge } from "@/components/common";
import { api, fmtTime, recentOrders, rememberOrder, yuan } from "@/lib/api";

interface OrderBrief {
  order_no: string; product_name: string; quantity: number; total: number; status: string; created_at: number; token?: string;
}

export default function QueryPage() {
  const [keyword, setKeyword] = useState(() => localStorage.getItem("faka_contact") || "");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<OrderBrief[] | null>(null);
  const [needPassword, setNeedPassword] = useState(0);
  const recent = recentOrders();

  const search = async () => {
    if (!keyword.trim()) return toast.error("请输入订单号或联系方式");
    setLoading(true);
    try {
      const r = await api<{ orders: OrderBrief[]; need_password: number }>("/api/orders/query", { json: { keyword: keyword.trim(), password } });
      r.orders.forEach((o) => o.token && rememberOrder(o.order_no, o.token));
      setResult(r.orders);
      setNeedPassword(r.need_password || 0);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>订单查询</CardTitle>
          <CardDescription>输入订单号或下单时填写的联系方式</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="订单号 / 联系方式">
            <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
          </Field>
          <Field label="查询密码" hint="下单时设置了查询密码才需要填写">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} />
          </Field>
          <Button className="w-full" onClick={search} disabled={loading}>
            {loading ? <Loader2 className="animate-spin" /> : <Search />}查询
          </Button>
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader><CardTitle>查询结果</CardTitle></CardHeader>
          <CardContent>
            {needPassword > 0 && (
              <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                还有 {needPassword} 个订单设置了查询密码，请输入正确的查询密码后再查询。多次输入错误会被暂时锁定。
              </p>
            )}
            {result.length === 0 ? (needPassword ? null : <Empty>未找到订单</Empty>) : <OrderList orders={result} />}
          </CardContent>
        </Card>
      )}

      {!result && recent.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>本机最近订单</CardTitle>
            <CardDescription>保存在当前浏览器中</CardDescription>
          </CardHeader>
          <CardContent className="divide-y">
            {recent.map((o) => (
              <Link key={o.order_no} to={`/order/${o.order_no}?token=${o.token}`} className="hover:bg-accent -mx-2 flex items-center justify-between rounded px-2 py-3 text-sm">
                <span className="font-mono">{o.order_no}</span>
                <span className="text-muted-foreground">{fmtTime(o.at)}</span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function OrderList({ orders }: { orders: OrderBrief[] }) {
  return (
    <div className="divide-y">
      {orders.map((o) => {
        const inner = (
          <>
            <div className="min-w-0 space-y-1">
              <div className="truncate font-medium">{o.product_name} × {o.quantity}</div>
              <div className="text-muted-foreground font-mono text-xs">{o.order_no} · {fmtTime(o.created_at)}</div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-medium">{yuan(o.total)}</span>
              <StatusBadge status={o.status} />
            </div>
          </>
        );
        return o.token ? (
          <Link key={o.order_no} to={`/order/${o.order_no}?token=${o.token}`} className="hover:bg-accent -mx-2 flex items-center justify-between gap-3 rounded px-2 py-3">
            {inner}
          </Link>
        ) : (
          <div key={o.order_no} className="flex items-center justify-between gap-3 py-3 opacity-70" title="查询密码错误，无法查看详情">
            {inner}
          </div>
        );
      })}
    </div>
  );
}
