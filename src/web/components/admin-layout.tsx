import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import {
  ArrowLeftRight, BellRing, Boxes, CreditCard, Handshake, Paintbrush, FolderTree, KeyRound, LayoutDashboard, LogOut, Menu, Package, Receipt, Settings, ShoppingBag, Ticket, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, getAdminToken, setAdminToken } from "@/lib/api";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/admin", label: "仪表盘", icon: LayoutDashboard, end: true },
  { to: "/admin/orders", label: "订单管理", icon: Receipt },
  { to: "/admin/categories", label: "商品分类", icon: FolderTree },
  { to: "/admin/products", label: "商品管理", icon: Package },
  { to: "/admin/cards", label: "卡密管理", icon: KeyRound },
  { to: "/admin/upstream", label: "货源管理", icon: Boxes },
  { to: "/admin/coupons", label: "优惠券", icon: Ticket },
  { to: "/admin/channels", label: "支付通道", icon: CreditCard },
  { to: "/admin/supply", label: "供货管理", icon: Handshake },
  { to: "/admin/notify", label: "推送管理", icon: BellRing },
  { to: "/admin/design", label: "商城装修", icon: Paintbrush },
  { to: "/admin/migrate", label: "数据迁移", icon: ArrowLeftRight },
  { to: "/admin/settings", label: "系统设置", icon: Settings },
];

export function AdminLayout() {
  const navigate = useNavigate();
  const [me, setMe] = useState<{ username: string } | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!getAdminToken()) {
      navigate("/admin/login", { replace: true });
      return;
    }
    api("/api/admin/me").then(setMe).catch(() => {});
  }, [navigate]);

  const sidebar = (
    <nav className="grid gap-1 p-3">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.end}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
              isActive ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )
          }
        >
          <n.icon className="size-4" />
          {n.label}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="bg-muted/30 flex min-h-svh">
      <aside className="bg-background hidden w-56 shrink-0 border-r md:block">
        <Link to="/admin" className="flex h-14 items-center gap-2 border-b px-5 font-semibold">
          <ShoppingBag className="size-5" />
          管理后台
        </Link>
        {sidebar}
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/40" />
          <aside className="bg-background absolute inset-y-0 left-0 w-60" onClick={(e) => e.stopPropagation()}>
            <div className="flex h-14 items-center justify-between border-b px-5 font-semibold">
              管理后台
              <Button size="icon" variant="ghost" onClick={() => setOpen(false)}>
                <X />
              </Button>
            </div>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background flex h-14 items-center justify-between border-b px-4">
          <Button size="icon" variant="ghost" className="md:hidden" onClick={() => setOpen(true)}>
            <Menu />
          </Button>
          <div className="flex-1" />
          <div className="flex items-center gap-3 text-sm">
            <a href="/" target="_blank" className="text-muted-foreground hover:text-foreground">
              访问前台
            </a>
            <span className="text-muted-foreground">{me?.username}</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAdminToken("");
                navigate("/admin/login");
              }}
            >
              <LogOut />
              退出
            </Button>
          </div>
        </header>
        <main className="flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
