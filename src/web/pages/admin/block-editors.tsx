import { AlertTriangle, Plus, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { FEATURE_ICONS } from "@/components/blocks";
import { Field, ImageInput, SimpleSelect } from "@/components/common";
import {
  blockMeta, type Block, type FeaturesProps, type HeroProps, type HtmlProps, type ImagesProps, type NoticeProps, type ProductsProps, type RichTextProps,
  type SpacerProps,
} from "@/lib/blocks";
import { cn } from "@/lib/utils";
import { Choice, Toggle } from "./design-controls";

interface EditorProps<P> {
  p: P;
  set: <K extends keyof P>(k: K, v: P[K]) => void;
  /** 一次修改多个属性 */
  patch: (v: Partial<P>) => void;
  categories: { id: number; name: string }[];
}

export function BlockEditor({ block, onChange, categories }: { block: Block; onChange: (props: Record<string, any>) => void; categories: { id: number; name: string }[] }) {
  const p = { ...blockMeta(block.type)!.defaults(), ...block.props } as any;
  const set = (k: any, v: any) => onChange({ ...p, [k]: v });
  const patch = (v: Record<string, any>) => onChange({ ...p, ...v });
  const props = { p, set, patch, categories };
  switch (block.type) {
    case "hero": return <HeroEditor {...props} />;
    case "notice": return <NoticeEditor {...props} />;
    case "products": return <ProductsEditor {...props} />;
    case "images": return <ImagesEditor {...props} />;
    case "features": return <FeaturesEditor {...props} />;
    case "richtext": return <RichTextEditor {...props} />;
    case "html": return <HtmlEditor {...props} />;
    case "spacer": return <SpacerEditor {...props} />;
    default: return null;
  }
}

function HeroEditor({ p, set }: EditorProps<HeroProps>) {
  return (
    <>
      <Field label="标题" hint="留空使用站点名称"><Input value={p.title} onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="副标题" hint="留空使用站点副标题"><Input value={p.subtitle} onChange={(e) => set("subtitle", e.target.value)} /></Field>
      <Field label="背景">
        <Choice value={p.style} onChange={(v) => set("style", v)} options={[{ value: "gradient", label: "渐变" }, { value: "solid", label: "纯色" }, { value: "image", label: "图片" }]} />
      </Field>
      {p.style === "image" && <Field label="背景图"><ImageInput value={p.image} onChange={(v) => set("image", v)} /></Field>}
      <Field label="高度">
        <Choice value={p.size} onChange={(v) => set("size", v)} options={[{ value: "sm", label: "紧凑" }, { value: "md", label: "适中" }, { value: "lg", label: "宽大" }]} />
      </Field>
      <Field label="对齐">
        <Choice value={p.align} onChange={(v) => set("align", v)} options={[{ value: "left", label: "居左" }, { value: "center", label: "居中" }]} />
      </Field>
      <Field label="按钮文字（可选）"><Input value={p.buttonText} onChange={(e) => set("buttonText", e.target.value)} placeholder="如：立即选购" /></Field>
      {p.buttonText && <Field label="按钮链接"><Input value={p.buttonLink} onChange={(e) => set("buttonLink", e.target.value)} placeholder="/product/1 或 https://..." /></Field>}
    </>
  );
}

function NoticeEditor({ p, set }: EditorProps<NoticeProps>) {
  return (
    <>
      <Field label="公告内容（支持 HTML）" hint="留空则使用「系统设置」里的公告">
        <Textarea rows={5} value={p.content} onChange={(e) => set("content", e.target.value)} />
      </Field>
      <Field label="样式">
        <Choice value={p.style} onChange={(v) => set("style", v)} options={[{ value: "card", label: "卡片" }, { value: "banner", label: "醒目横条" }]} />
      </Field>
    </>
  );
}

function ProductsEditor({ p, set, categories }: EditorProps<ProductsProps>) {
  return (
    <>
      <Field label="标题（可选）"><Input value={p.title} onChange={(e) => set("title", e.target.value)} placeholder="如：热门推荐" /></Field>
      <Field label="商品来源">
        <SimpleSelect value={String(p.category)} onChange={(v) => set("category", Number(v))}
          options={[{ value: "0", label: "全部商品" }, ...categories.map((c) => ({ value: String(c.id), label: `分类：${c.name}` }))]} />
      </Field>
      {p.category === 0 && <Toggle label="显示分类导航" checked={p.showCategories} onChange={(v) => set("showCategories", v)} />}
      {p.category === 0 && p.showCategories && (
        <Field label="分类导航样式">
          <Choice value={p.categoryStyle} onChange={(v) => set("categoryStyle", v)} options={[{ value: "pills", label: "胶囊" }, { value: "tabs", label: "下划线" }]} />
        </Field>
      )}
      <Toggle label="显示搜索框" checked={p.showSearch} onChange={(v) => set("showSearch", v)} />
      <Field label="最多显示（0 为不限）"><Input type="number" min={0} value={p.limit} onChange={(e) => set("limit", Math.max(0, Number(e.target.value)))} /></Field>
      <Field label="卡片样式">
        <Choice value={p.cardStyle} onChange={(v) => set("cardStyle", v)} options={[{ value: "card", label: "卡片" }, { value: "minimal", label: "简约" }, { value: "list", label: "列表" }]} />
      </Field>
      {p.cardStyle !== "list" && (
        <>
          <Field label="电脑端每行">
            <Choice value={p.columns} onChange={(v) => set("columns", v)} options={[2, 3, 4, 5].map((n) => ({ value: n as ProductsProps["columns"], label: `${n}` }))} />
          </Field>
          <Field label="手机端每行">
            <Choice value={p.mobileColumns} onChange={(v) => set("mobileColumns", v)} options={[{ value: 1, label: "1" }, { value: 2, label: "2" }]} />
          </Field>
          <Field label="图片比例">
            <Choice value={p.imageRatio} onChange={(v) => set("imageRatio", v)} options={[{ value: "1/1", label: "1:1" }, { value: "4/3", label: "4:3" }, { value: "16/9", label: "16:9" }]} />
          </Field>
        </>
      )}
    </>
  );
}

function ImagesEditor({ p, set }: EditorProps<ImagesProps>) {
  const update = (i: number, patch: Partial<ImagesProps["items"][number]>) => set("items", p.items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <>
      <Field label="每行">
        <Choice value={p.columns} onChange={(v) => set("columns", v)} options={[{ value: 1, label: "1 张" }, { value: 2, label: "2 张" }, { value: 3, label: "3 张" }]} />
      </Field>
      <Field label="比例">
        <Choice value={p.ratio} onChange={(v) => set("ratio", v)} options={[{ value: "21/9", label: "21:9" }, { value: "16/9", label: "16:9" }, { value: "4/3", label: "4:3" }, { value: "1/1", label: "1:1" }]} />
      </Field>
      {p.items.map((it, i) => (
        <div key={i} className="bg-muted/40 relative space-y-2 rounded-lg border p-3">
          <div className="flex items-center justify-between text-xs font-medium">
            图片 {i + 1}
            <Button size="icon" variant="ghost" className="size-6" disabled={p.items.length <= 1} onClick={() => set("items", p.items.filter((_, j) => j !== i))}><X /></Button>
          </div>
          <ImageInput value={it.image} onChange={(v) => update(i, { image: v })} />
          <Input value={it.link} placeholder="点击跳转链接（可选）" onChange={(e) => update(i, { link: e.target.value })} />
        </div>
      ))}
      {p.items.length < 6 && (
        <Button variant="outline" className="w-full" onClick={() => set("items", [...p.items, { image: "", link: "" }])}><Plus />添加图片</Button>
      )}
    </>
  );
}

function FeaturesEditor({ p, set }: EditorProps<FeaturesProps>) {
  const update = (i: number, patch: Partial<FeaturesProps["items"][number]>) => set("items", p.items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <>
      <Field label="标题（可选）"><Input value={p.title} onChange={(e) => set("title", e.target.value)} /></Field>
      <Field label="每行">
        <Choice value={p.columns} onChange={(v) => set("columns", v)} options={[{ value: 2, label: "2 个" }, { value: 3, label: "3 个" }, { value: 4, label: "4 个" }]} />
      </Field>
      {p.items.map((it, i) => (
        <div key={i} className="bg-muted/40 space-y-2 rounded-lg border p-3">
          <div className="flex items-center justify-between text-xs font-medium">
            卖点 {i + 1}
            <Button size="icon" variant="ghost" className="size-6" onClick={() => set("items", p.items.filter((_, j) => j !== i))}><X /></Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {Object.entries(FEATURE_ICONS).map(([k, Icon]) => (
              <button key={k} onClick={() => update(i, { icon: k })}
                className={cn("flex size-7 items-center justify-center rounded border", it.icon === k ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent")}>
                <Icon className="size-3.5" />
              </button>
            ))}
          </div>
          <Input value={it.title} placeholder="标题" onChange={(e) => update(i, { title: e.target.value })} />
          <Input value={it.desc} placeholder="描述" onChange={(e) => update(i, { desc: e.target.value })} />
        </div>
      ))}
      {p.items.length < 8 && (
        <Button variant="outline" className="w-full" onClick={() => set("items", [...p.items, { icon: "star", title: "新卖点", desc: "" }])}><Plus />添加卖点</Button>
      )}
    </>
  );
}

function RichTextEditor({ p, set }: EditorProps<RichTextProps>) {
  return (
    <>
      <Field label="内容（HTML）"><Textarea rows={10} className="font-mono text-xs" value={p.html} onChange={(e) => set("html", e.target.value)} /></Field>
      <Field label="对齐">
        <Choice value={p.align} onChange={(v) => set("align", v)} options={[{ value: "left", label: "居左" }, { value: "center", label: "居中" }]} />
      </Field>
      <Toggle label="卡片背景" checked={p.card} onChange={(v) => set("card", v)} />
    </>
  );
}

function SpacerEditor({ p, set }: EditorProps<SpacerProps>) {
  return (
    <Field label={`高度（${p.height}px）`}>
      <Slider min={0} max={200} step={4} value={[p.height]} onValueChange={([v]) => set("height", v)} />
    </Field>
  );
}

const HTML_TEMPLATES: { name: string; mode: HtmlProps["mode"]; html: string }[] = [
  {
    name: "悬浮客服按钮",
    mode: "inline",
    html: `<a href="https://t.me/your_name" target="_blank"
  style="position:fixed;right:20px;bottom:20px;z-index:50;display:flex;align-items:center;gap:6px;
  background:var(--primary);color:var(--primary-foreground);padding:12px 18px;border-radius:999px;
  box-shadow:0 8px 24px rgba(0,0,0,.18);text-decoration:none;font-size:14px">💬 联系客服</a>`,
  },
  {
    name: "活动倒计时",
    mode: "iframe",
    html: `<div style="padding:20px;border-radius:12px;background:linear-gradient(135deg,#f97316,#ef4444);color:#fff;text-align:center">
  <div style="font-size:14px;opacity:.9">限时活动 · 距结束还剩</div>
  <div id="cd" style="font-size:30px;font-weight:700;margin-top:6px;font-variant-numeric:tabular-nums">--</div>
</div>
<script>
  var end = new Date("2026-12-31T23:59:59+08:00").getTime();
  function tick() {
    var s = Math.max(0, Math.floor((end - Date.now()) / 1000));
    var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
    document.getElementById("cd").textContent = d + " 天 " + h + " 时 " + m + " 分 " + (s % 60) + " 秒";
  }
  tick(); setInterval(tick, 1000);
</script>`,
  },
  {
    name: "视频嵌入",
    mode: "inline",
    html: `<div style="aspect-ratio:16/9;border-radius:12px;overflow:hidden">
  <iframe src="https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&autoplay=0"
    style="width:100%;height:100%;border:0" allowfullscreen></iframe>
</div>`,
  },
  {
    name: "带样式的卡片",
    mode: "inline",
    html: `<style>
  .my-promo { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); }
  .my-promo div { padding:16px; border:1px solid var(--border); border-radius:var(--radius); background:var(--card); }
  .my-promo b { color: var(--primary); }
</style>
<div class="my-promo">
  <div><b>新人专享</b><p>首单立减 5 元</p></div>
  <div><b>批量优惠</b><p>满 10 件享 9 折</p></div>
</div>`,
  },
];

function HtmlEditor({ p, set, patch }: EditorProps<HtmlProps>) {
  return (
    <>
      <Field label="插入模板">
        <SimpleSelect value="" placeholder="选择模板（会覆盖当前代码）" onChange={(v) => {
          const t = HTML_TEMPLATES.find((x) => x.name === v);
          if (t) patch({ mode: t.mode, html: t.html });
        }} options={HTML_TEMPLATES.map((t) => ({ value: t.name, label: t.name }))} />
      </Field>
      <Field label="代码">
        <Textarea
          rows={14}
          spellCheck={false}
          className="font-mono text-xs leading-relaxed"
          value={p.html}
          onChange={(e) => set("html", e.target.value)}
          onKeyDown={(e) => {
            // Tab 键插入缩进
            if (e.key !== "Tab") return;
            e.preventDefault();
            const el = e.currentTarget;
            const { selectionStart: a, selectionEnd: b } = el;
            set("html", p.html.slice(0, a) + "  " + p.html.slice(b));
            requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
          }}
        />
      </Field>
      <Field label="运行方式">
        <Choice value={p.mode} onChange={(v) => set("mode", v)} options={[{ value: "inline", label: "嵌入页面" }, { value: "iframe", label: "沙箱隔离" }]} />
      </Field>
      <p className="text-muted-foreground text-xs leading-relaxed">
        {p.mode === "inline"
          ? "直接插入页面，可使用主题 CSS 变量（如 var(--primary)）和固定定位。<script> 只在发布后的前台运行，装修预览中不执行。"
          : "在隔离的 iframe 中运行，脚本在预览中也会执行，无法读取本站的 Cookie 与登录信息，适合嵌入第三方代码。"}
      </p>
      {p.mode === "iframe" && (
        <Field label="高度（px，0 为自适应）">
          <Input type="number" min={0} value={p.height} onChange={(e) => set("height", Math.max(0, Number(e.target.value)))} />
        </Field>
      )}
      <Toggle label="卡片背景" checked={p.card} onChange={(v) => set("card", v)} />
      {p.mode === "inline" && /<script[\s>]/i.test(p.html) && (
        <Alert>
          <AlertTriangle />
          <AlertDescription className="text-xs">嵌入模式的脚本拥有与本站相同的权限，请只粘贴可信来源的代码；第三方代码建议使用「沙箱隔离」。</AlertDescription>
        </Alert>
      )}
    </>
  );
}
