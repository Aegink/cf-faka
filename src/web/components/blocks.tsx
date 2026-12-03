import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  Clock, CreditCard, Gift, Headphones, Heart, ImageIcon, Megaphone, Package, Search, ShieldCheck, Star, ThumbsUp, Truck, Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty } from "@/components/common";
import { yuan } from "@/lib/api";
import {
  blockMeta, type Block, type FeaturesProps, type HeroProps, type HtmlProps, type ImagesProps, type NoticeProps, type ProductsProps, type RichTextProps,
  type SpacerProps,
} from "@/lib/blocks";
import { useSite } from "@/lib/site";
import { PREVIEW_LAYOUT, PREVIEW_SELECT, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export interface CatalogProduct {
  id: number; category_id: number; name: string; summary: string; cover: string; price: number; original_price: number;
  delivery_type: string; sales: number; stock: number; has_wholesale: boolean; has_options?: boolean; price_to?: number;
}
export interface Catalog {
  categories: { id: number; name: string; icon: string }[];
  products: CatalogProduct[];
}

export const FEATURE_ICONS: Record<string, typeof Zap> = {
  zap: Zap, shield: ShieldCheck, headphones: Headphones, clock: Clock, gift: Gift, star: Star, truck: Truck, card: CreditCard, heart: Heart, thumbs: ThumbsUp,
};

// Tailwind 需要完整类名，不能动态拼接
const COLS: Record<number, string> = { 1: "", 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-3 lg:grid-cols-4", 5: "md:grid-cols-4 lg:grid-cols-5" };
const MOBILE_COLS: Record<number, string> = { 1: "grid-cols-1", 2: "grid-cols-2" };
const HERO_SIZE = { sm: "py-6", md: "py-10", lg: "py-20" };

const withDefaults = <P,>(b: Block): P => ({ ...blockMeta(b.type)!.defaults(), ...b.props }) as P;

/* ------------------------------------------------------------------ */
/*  页面：按顺序渲染组件；预览模式下支持选中并上报布局给后台             */
/* ------------------------------------------------------------------ */

export function PageBlocks({ blocks, theme, catalog, loading }: { blocks: Block[]; theme: Theme; catalog: Catalog | null; loading: boolean }) {
  const { preview, selectedId } = useSite();
  const root = useRef<HTMLDivElement>(null);
  const visible = blocks.filter((b) => !b.hidden || preview);

  // 预览：上报每个组件的位置，供后台计算拖拽插入点
  useEffect(() => {
    if (!preview || !root.current) return;
    const report = () => {
      const rects = [...root.current!.querySelectorAll<HTMLElement>("[data-block-id]")].map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.dataset.blockId!, top: r.top, bottom: r.bottom };
      });
      window.parent.postMessage({ type: PREVIEW_LAYOUT, rects, viewport: window.innerHeight }, location.origin);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(root.current);
    window.addEventListener("scroll", report, { passive: true });
    window.addEventListener("resize", report);
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", report);
      window.removeEventListener("resize", report);
    };
  }, [preview, blocks]);

  // 预览：选中组件时滚动到可见区域
  useEffect(() => {
    if (!preview || !selectedId) return;
    root.current?.querySelector(`[data-block-id="${selectedId}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [preview, selectedId]);

  if (!visible.length && preview)
    return <div className="text-muted-foreground rounded-xl border-2 border-dashed py-24 text-center text-sm">从左侧拖入组件开始装修</div>;

  return (
    <div ref={root} className="space-y-6">
      {visible.map((b) => {
        const content = <BlockView block={b} theme={theme} catalog={catalog} loading={loading} />;
        if (!preview) return <div key={b.id}>{content}</div>;
        return (
          <div
            key={b.id}
            data-block-id={b.id}
            onClickCapture={(e) => {
              // 预览中点击用于选中组件，不跳转
              e.preventDefault();
              e.stopPropagation();
              window.parent.postMessage({ type: PREVIEW_SELECT, id: b.id }, location.origin);
            }}
            className={cn(
              "group/block relative cursor-pointer rounded-lg outline-2 outline-offset-4 transition-[outline-color]",
              selectedId === b.id ? "outline-primary outline" : "hover:outline-primary/40 outline-transparent hover:outline-dashed",
              b.hidden && "opacity-40",
            )}
          >
            <span className={cn(
              "bg-primary text-primary-foreground pointer-events-none absolute -top-3 left-2 z-20 rounded px-1.5 py-0.5 text-[10px] font-medium",
              selectedId === b.id ? "block" : "hidden group-hover/block:block",
            )}>
              {blockMeta(b.type)?.label}{b.hidden && "（已隐藏）"}
            </span>
            {content}
          </div>
        );
      })}
    </div>
  );
}

function BlockView({ block, theme, catalog, loading }: { block: Block; theme: Theme; catalog: Catalog | null; loading: boolean }) {
  switch (block.type) {
    case "hero": return <HeroBlock p={withDefaults<HeroProps>(block)} />;
    case "notice": return <NoticeBlock p={withDefaults<NoticeProps>(block)} />;
    case "products": return <ProductsBlock p={withDefaults<ProductsProps>(block)} theme={theme} catalog={catalog} loading={loading} />;
    case "images": return <ImagesBlock p={withDefaults<ImagesProps>(block)} />;
    case "features": return <FeaturesBlock p={withDefaults<FeaturesProps>(block)} />;
    case "richtext": return <RichTextBlock p={withDefaults<RichTextProps>(block)} />;
    case "html": return <HtmlBlock p={withDefaults<HtmlProps>(block)} />;
    case "spacer": return <div style={{ height: withDefaults<SpacerProps>(block).height }} />;
    default: return null;
  }
}

function Placeholder({ children }: { children: ReactNode }) {
  const { preview } = useSite();
  if (!preview) return null;
  return <div className="text-muted-foreground rounded-lg border border-dashed py-6 text-center text-sm">{children}</div>;
}

/* ------------------------------- 横幅 ------------------------------- */

function HeroBlock({ p }: { p: HeroProps }) {
  const { info } = useSite();
  const image = p.style === "image" && p.image;
  const title = p.title || info?.site.site_name;
  const subtitle = p.subtitle || info?.site.site_description;
  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-xl border px-6",
        HERO_SIZE[p.size],
        p.align === "center" && "text-center",
        p.style === "gradient" && "from-primary/15 via-primary/5 to-background bg-gradient-to-br",
        p.style === "solid" && "bg-primary text-primary-foreground border-transparent",
        image && "border-transparent bg-cover bg-center text-white",
      )}
      style={image ? { backgroundImage: `url("${p.image}")` } : undefined}
    >
      {image && <div className="absolute inset-0 bg-black/40" />}
      <div className="relative">
        <h1 className="text-2xl font-bold tracking-tight md:text-4xl">{title}</h1>
        {subtitle && <p className={cn("mt-2", p.style === "gradient" ? "text-muted-foreground" : "opacity-85")}>{subtitle}</p>}
        {p.buttonText && (
          <Button asChild className="mt-5" variant={p.style === "gradient" ? "default" : "secondary"}>
            <a href={p.buttonLink || "#"}>{p.buttonText}</a>
          </Button>
        )}
      </div>
    </section>
  );
}

/* ------------------------------- 公告 ------------------------------- */

function NoticeBlock({ p }: { p: NoticeProps }) {
  const { info } = useSite();
  const html = p.content || info?.site.site_notice;
  if (!html) return <Placeholder>公告内容为空（不会在前台显示）</Placeholder>;
  if (p.style === "banner")
    return (
      <div className="bg-primary text-primary-foreground flex gap-3 rounded-lg px-4 py-3">
        <Megaphone className="mt-0.5 size-5 shrink-0" />
        <div className="prose-content text-sm" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    );
  return (
    <Card>
      <CardContent className="flex gap-3">
        <Megaphone className="text-muted-foreground mt-0.5 size-5 shrink-0" />
        <div className="prose-content text-sm" dangerouslySetInnerHTML={{ __html: html }} />
      </CardContent>
    </Card>
  );
}

/* ----------------------------- 商品列表 ----------------------------- */

function ProductsBlock({ p, theme, catalog, loading }: { p: ProductsProps; theme: Theme; catalog: Catalog | null; loading: boolean }) {
  const [cat, setCat] = useState(0);
  const [kw, setKw] = useState("");
  const fixed = p.category > 0;

  const products = useMemo(() => {
    let list = catalog?.products || [];
    const c = fixed ? p.category : cat;
    if (c) list = list.filter((x) => x.category_id === c);
    if (kw.trim()) list = list.filter((x) => x.name.toLowerCase().includes(kw.trim().toLowerCase()));
    if (p.limit > 0) list = list.slice(0, p.limit);
    return list;
  }, [catalog, cat, kw, fixed, p.category, p.limit]);

  const gridCls = p.cardStyle === "list" ? "grid grid-cols-1 gap-3 md:grid-cols-2" : cn("grid gap-4", MOBILE_COLS[p.mobileColumns], COLS[p.columns]);
  const showTabs = !fixed && p.showCategories;

  return (
    <section className="space-y-4">
      {p.title && <h2 className="text-xl font-semibold tracking-tight">{p.title}</h2>}
      {(showTabs || p.showSearch) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {showTabs ? <Categories style={p.categoryStyle} items={[{ id: 0, name: "全部" }, ...(catalog?.categories || [])]} value={cat} onChange={setCat} /> : <span />}
          {p.showSearch && (
            <div className="relative w-full sm:w-64">
              <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input className="pl-9" placeholder="搜索商品" value={kw} onChange={(e) => setKw(e.target.value)} />
            </div>
          )}
        </div>
      )}
      {loading ? (
        <div className={gridCls}>{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className={p.cardStyle === "list" ? "h-24" : "h-64"} />)}</div>
      ) : products.length === 0 ? (
        <Empty>暂无商品</Empty>
      ) : (
        <div className={gridCls}>{products.map((x) => <ProductItem key={x.id} p={x} theme={theme} layout={p} />)}</div>
      )}
    </section>
  );
}

function Categories({ style, items, value, onChange }: { style: ProductsProps["categoryStyle"]; items: { id: number; name: string }[]; value: number; onChange: (id: number) => void }) {
  if (style === "tabs")
    return (
      <div className="flex flex-wrap gap-x-6 gap-y-2 border-b">
        {items.map((c) => (
          <button key={c.id} onClick={() => onChange(c.id)}
            className={cn("-mb-px border-b-2 pb-2 text-sm transition-colors", value === c.id ? "border-primary text-foreground font-medium" : "text-muted-foreground hover:text-foreground border-transparent")}>
            {c.name}
          </button>
        ))}
      </div>
    );
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((c) => (
        <button key={c.id} onClick={() => onChange(c.id)}
          className={cn("rounded-full border px-4 py-1.5 text-sm transition-colors", value === c.id ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent")}>
          {c.name}
        </button>
      ))}
    </div>
  );
}

function ProductItem({ p, theme, layout }: { p: CatalogProduct; theme: Theme; layout: ProductsProps }) {
  const soldOut = p.stock <= 0;
  const priceCls = theme.priceColor === "primary" ? "text-primary" : "text-red-600";
  const stockText = soldOut ? "已售罄" : p.stock >= 999999 ? "库存充足" : `库存 ${p.stock}`;
  const meta = [theme.showStock && stockText, theme.showSales && `已售 ${p.sales}`].filter(Boolean).join(" · ");
  const cover = (cls: string, style?: React.CSSProperties) => (
    <div className={cn("bg-muted relative overflow-hidden", cls)} style={style}>
      {p.cover ? (
        <img src={p.cover} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} className="size-full object-cover transition-transform group-hover:scale-105" />
      ) : (
        <div className="flex size-full items-center justify-center"><Package className="text-muted-foreground size-8" /></div>
      )}
      {theme.showBadge && layout.cardStyle !== "list" && (
        <Badge variant="secondary" className="absolute top-2 left-2">{p.delivery_type === "manual" ? "人工发货" : "自动发货"}</Badge>
      )}
    </div>
  );
  const price = (
    <div className="flex items-baseline gap-1.5 whitespace-nowrap">
      <span className={cn("text-lg font-semibold", priceCls)}>{yuan(p.price)}</span>
      {(p.price_to ?? p.price) > p.price && <span className="text-muted-foreground text-xs">起</span>}
      {!p.has_options && p.original_price > p.price && <span className="text-muted-foreground text-xs line-through">{yuan(p.original_price)}</span>}
    </div>
  );

  if (layout.cardStyle === "list")
    return (
      <Link to={`/product/${p.id}`} className={cn("group", soldOut && "opacity-60")}>
        <Card className="flex-row items-center gap-4 p-3 transition-shadow group-hover:shadow-md">
          {cover("size-20 shrink-0 rounded-md")}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="truncate font-medium">{p.name}</h3>
            {p.summary && <p className="text-muted-foreground truncate text-xs">{p.summary}</p>}
            <div className="flex flex-wrap items-end justify-between gap-x-2">{price}<span className="text-muted-foreground text-xs whitespace-nowrap">{meta}</span></div>
          </div>
        </Card>
      </Link>
    );

  if (layout.cardStyle === "minimal")
    return (
      <Link to={`/product/${p.id}`} className={cn("group flex flex-col gap-2", soldOut && "opacity-60")}>
        {cover("rounded-lg", { aspectRatio: layout.imageRatio })}
        <h3 className="line-clamp-2 text-sm leading-snug font-medium">{p.name}</h3>
        <div className="flex flex-wrap items-end justify-between gap-x-2">{price}<span className="text-muted-foreground text-xs whitespace-nowrap">{meta}</span></div>
      </Link>
    );

  return (
    <Link to={`/product/${p.id}`} className={cn("group", soldOut && "opacity-60")}>
      <Card className="h-full gap-0 overflow-hidden py-0 transition-shadow group-hover:shadow-md">
        {cover("", { aspectRatio: layout.imageRatio })}
        <CardContent className="flex flex-1 flex-col gap-2 p-4">
          <h3 className="line-clamp-2 leading-snug font-medium">{p.name}</h3>
          {p.summary && <p className="text-muted-foreground line-clamp-1 text-xs">{p.summary}</p>}
          <div className="mt-auto flex flex-wrap items-end justify-between gap-x-2 pt-1">{price}<span className="text-muted-foreground text-xs whitespace-nowrap">{meta}</span></div>
        </CardContent>
      </Card>
    </Link>
  );
}

/* ----------------------------- 图片广告 ----------------------------- */

function ImagesBlock({ p }: { p: ImagesProps }) {
  const items = p.items.length ? p.items : [{ image: "", link: "" }];
  return (
    <div className={cn("grid gap-4", COLS[p.columns])}>
      {items.map((it, i) => {
        const img = (
          <div className="bg-muted overflow-hidden rounded-xl" style={{ aspectRatio: p.ratio }}>
            {it.image ? (
              <img src={it.image} alt="" className="size-full object-cover transition-transform hover:scale-[1.02]" />
            ) : (
              <div className="text-muted-foreground flex size-full flex-col items-center justify-center gap-2 text-sm"><ImageIcon className="size-8" />请上传图片</div>
            )}
          </div>
        );
        return it.link ? <a key={i} href={it.link}>{img}</a> : <div key={i}>{img}</div>;
      })}
    </div>
  );
}

/* ----------------------------- 服务保障 ----------------------------- */

const FEATURE_COLS: Record<number, string> = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" };

function FeaturesBlock({ p }: { p: FeaturesProps }) {
  return (
    <section className="space-y-4">
      {p.title && <h2 className="text-xl font-semibold tracking-tight">{p.title}</h2>}
      <div className={cn("grid grid-cols-1 gap-4", FEATURE_COLS[p.columns])}>
        {p.items.map((it, i) => {
          const Icon = FEATURE_ICONS[it.icon] || Zap;
          return (
            <Card key={i} className="flex-row items-center gap-4 p-4">
              <div className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-lg"><Icon className="size-5" /></div>
              <div className="min-w-0">
                <div className="font-medium">{it.title}</div>
                {it.desc && <div className="text-muted-foreground text-sm">{it.desc}</div>}
              </div>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

/* ------------------------------- 图文 ------------------------------- */

function RichTextBlock({ p }: { p: RichTextProps }) {
  const body = <div className={cn("prose-content rich-text", p.align === "center" && "text-center")} dangerouslySetInnerHTML={{ __html: p.html }} />;
  return p.card ? <Card><CardContent>{body}</CardContent></Card> : body;
}

/* ------------------------------- HTML ------------------------------- */

function HtmlBlock({ p }: { p: HtmlProps }) {
  const body = p.mode === "iframe" ? <SandboxHtml html={p.html} height={p.height} /> : <InlineHtml html={p.html} />;
  return p.card ? <Card><CardContent>{body}</CardContent></Card> : body;
}

/** 直接插入页面；脚本仅在前台（非装修预览）执行，避免影响编辑器 */
function InlineHtml({ html }: { html: string }) {
  const { preview } = useSite();
  const ref = useRef<HTMLDivElement>(null);
  const hasScript = /<script[\s>]/i.test(html);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = html;
    if (!preview) {
      // innerHTML 插入的 <script> 不会执行，需要重新创建
      el.querySelectorAll("script").forEach((old) => {
        const s = document.createElement("script");
        for (const a of old.attributes) s.setAttribute(a.name, a.value);
        s.text = old.text;
        old.replaceWith(s);
      });
    }
    return () => {
      el.innerHTML = "";
    };
  }, [html, preview]);

  return (
    <div className="relative">
      <div ref={ref} />
      {preview && hasScript && (
        <span className="bg-muted text-muted-foreground absolute top-1 right-1 rounded px-1.5 py-0.5 text-[10px]">脚本将在发布后的前台运行</span>
      )}
    </div>
  );
}

// 测量内容包裹层（flow-root 防止外边距折叠），内容变短时也能缩小
const RESIZE_SCRIPT = `<script>(function(){var r=document.getElementById("__faka_root");function s(){parent.postMessage({__fakaHtmlHeight:Math.ceil(r.getBoundingClientRect().height)},"*")}new ResizeObserver(s).observe(r);addEventListener("load",s);s()})()<\/script>`;

/** 沙箱 iframe：完全隔离，无法访问本站 Cookie / 存储，可安全运行第三方代码 */
function SandboxHtml({ html, height }: { html: string; height: number }) {
  const { preview } = useSite();
  const ref = useRef<HTMLIFrameElement>(null);
  const [auto, setAuto] = useState(120);
  const doc = useMemo(
    () =>
      `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">` +
      `<style>html,body{margin:0;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}</style></head><body><div id="__faka_root" style="display:flow-root">${html}</div>${height > 0 ? "" : RESIZE_SCRIPT}</body></html>`,
    [html, height],
  );

  useEffect(() => {
    if (height > 0) return;
    const onMsg = (e: MessageEvent) => {
      if (e.source === ref.current?.contentWindow && typeof e.data?.__fakaHtmlHeight === "number") setAuto(Math.min(e.data.__fakaHtmlHeight, 5000));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [height]);

  return (
    <div className="relative">
      <iframe
        ref={ref}
        srcDoc={doc}
        title="HTML"
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
        className="block w-full border-0"
        style={{ height: height > 0 ? height : auto }}
      />
      {/* 装修预览中，iframe 会吞掉点击事件，用遮罩来选中组件 */}
      {preview && <div className="absolute inset-0" />}
    </div>
  );
}
