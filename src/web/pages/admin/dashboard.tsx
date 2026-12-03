import { CircleDollarSign, Package, Receipt, TrendingUp, Truck, Wallet } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/common";
import { api, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

interface Stats {
  today_orders: number; today_amount: number; total_orders: number; total_amount: number; pending_delivery: number;
  products: number; cards: number; series: { date: string; orders: number; amount: number }[];
}

export default function DashboardPage() {
  const { data } = useAsync(() => api<Stats>("/api/admin/stats"));
  if (!data) return <Skeleton className="h-96" />;
  const tiles = [
    { label: "今日销售额", value: yuan(data.today_amount), icon: CircleDollarSign },
    { label: "今日订单", value: data.today_orders, icon: Receipt },
    { label: "累计销售额", value: yuan(data.total_amount), icon: Wallet },
    { label: "累计订单", value: data.total_orders, icon: Receipt },
    { label: "待发货订单", value: data.pending_delivery, icon: Truck },
    { label: "商品 / 可用卡密", value: `${data.products} / ${data.cards}`, icon: Package },
  ];
  const max = Math.max(1, ...data.series.map((s) => s.amount));
  return (
    <div>
      <PageHeader title="仪表盘" desc="店铺经营概览" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {tiles.map((t) => (
          <Card key={t.label} className="gap-2">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-muted-foreground text-sm font-medium">{t.label}</CardTitle>
              <t.icon className="text-muted-foreground size-4" />
            </CardHeader>
            <CardContent><div className="text-2xl font-semibold tabular-nums">{t.value}</div></CardContent>
          </Card>
        ))}
      </div>
      <Card className="mt-6">
        <CardHeader><CardTitle className="flex items-center gap-2"><TrendingUp className="size-4" />近 14 日销售额</CardTitle></CardHeader>
        <CardContent>
          <div className="flex h-48 items-end gap-1.5">
            {data.series.map((s) => (
              <div key={s.date} className="group relative flex h-full flex-1 flex-col justify-end">
                <div className="bg-primary/80 group-hover:bg-primary min-h-[2px] rounded-t transition-colors" style={{ height: `${(s.amount / max) * 100}%` }} />
                <div className="bg-popover pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded border px-2 py-1 text-xs whitespace-nowrap shadow group-hover:block">
                  {s.date}：{yuan(s.amount)} / {s.orders} 单
                </div>
              </div>
            ))}
          </div>
          <div className="text-muted-foreground mt-2 flex gap-1.5 text-[10px]">
            {data.series.map((s) => <div key={s.date} className="flex-1 text-center">{s.date.slice(3)}</div>)}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
