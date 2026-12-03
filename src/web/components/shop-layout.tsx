import { useEffect, useMemo } from "react";
import { Link, NavLink, Outlet } from "react-router";
import { Search, ShoppingBag } from "lucide-react";
import { useSite } from "@/lib/site";
import { applyTheme, parseTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function ShopLayout() {
  const { info } = useSite();
  const site = info?.site;
  const theme = useMemo(() => parseTheme(site?.theme), [site?.theme]);
  useEffect(() => applyTheme(theme), [theme]);
  const nav = ({ isActive }: { isActive: boolean }) =>
    cn("hover:text-foreground flex items-center gap-1.5 text-sm transition-colors", isActive ? "text-foreground font-medium" : "text-muted-foreground");
  return (
    <div className="flex min-h-svh flex-col">
      <header className="bg-background/80 sticky top-0 z-30 border-b backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            {site?.logo ? <img src={site.logo} className="size-7 rounded" /> : <ShoppingBag className="size-5" />}
            <span>{site?.site_name || "发卡商城"}</span>
          </Link>
          <nav className="flex items-center gap-6">
            <NavLink to="/" end className={nav}>
              首页
            </NavLink>
            <NavLink to="/query" className={nav}>
              <Search className="size-4" />
              订单查询
            </NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="text-muted-foreground border-t py-6 text-center text-xs">
        {site?.site_footer ? (
          <div className="prose-content" dangerouslySetInnerHTML={{ __html: site.site_footer }} />
        ) : (
          <span>© {new Date().getFullYear()} {site?.site_name}</span>
        )}
      </footer>
    </div>
  );
}
