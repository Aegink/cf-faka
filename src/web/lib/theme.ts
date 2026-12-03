import { newBlock, type Block } from "./blocks";

export interface Theme {
  /** 主色，空为默认（黑白） */
  primary: string;
  /** 圆角 rem */
  radius: number;
  mode: "light" | "dark" | "auto";
  showStock: boolean;
  showSales: boolean;
  showBadge: boolean;
  priceColor: "red" | "primary";
  customCss: string;
  /** 首页组件 */
  blocks: Block[];
}

export const DEFAULT_THEME: Theme = {
  primary: "",
  radius: 0.625,
  mode: "light",
  showStock: true,
  showSales: false,
  showBadge: true,
  priceColor: "red",
  customCss: "",
  blocks: [],
};

export function defaultBlocks(): Block[] {
  return [newBlock("hero"), newBlock("notice"), newBlock("products")];
}

/** 旧版（无组件）装修配置转换为组件 */
function legacyBlocks(o: Record<string, any>): Block[] {
  const [hero, notice, products] = defaultBlocks();
  Object.assign(hero.props, {
    style: o.heroStyle ?? "gradient", image: o.heroImage ?? "", align: o.heroAlign ?? "left", size: o.heroSize ?? "md",
  });
  hero.hidden = o.heroEnabled === false;
  notice.props.style = o.noticeStyle ?? "card";
  Object.assign(products.props, {
    showSearch: o.showSearch ?? true, categoryStyle: o.categoryStyle ?? "pills", cardStyle: o.cardStyle ?? "card",
    columns: o.columns ?? 4, mobileColumns: o.mobileColumns ?? 2, imageRatio: o.imageRatio ?? "4/3",
  });
  return [hero, notice, products];
}

export const COLOR_PRESETS = [
  { name: "经典黑", value: "" },
  { name: "海蓝", value: "#2563eb" },
  { name: "靛紫", value: "#7c3aed" },
  { name: "翠绿", value: "#16a34a" },
  { name: "活力橙", value: "#ea580c" },
  { name: "中国红", value: "#dc2626" },
  { name: "樱粉", value: "#db2777" },
  { name: "青碧", value: "#0891b2" },
];

export function parseTheme(raw?: string | Partial<Theme> | null): Theme {
  let obj: Record<string, any> = {};
  try {
    obj = (typeof raw === "string" ? JSON.parse(raw || "{}") : raw) || {};
  } catch {}
  const blocks = Array.isArray(obj.blocks) ? obj.blocks : legacyBlocks(obj);
  const t = { ...DEFAULT_THEME, blocks } as Theme;
  for (const k of Object.keys(DEFAULT_THEME) as (keyof Theme)[]) if (k !== "blocks" && obj[k] !== undefined) (t as any)[k] = obj[k];
  return t;
}

function readableOn(hex: string) {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#ffffff";
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return l > 0.45 ? "#111111" : "#ffffff";
}

const VARS = ["--primary", "--primary-foreground", "--ring", "--radius"];
const STYLE_ID = "faka-custom-css";

/** 将主题应用到页面，返回还原函数 */
export function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (/^#[0-9a-f]{6}$/i.test(t.primary)) {
    root.style.setProperty("--primary", t.primary);
    root.style.setProperty("--primary-foreground", readableOn(t.primary));
    root.style.setProperty("--ring", t.primary);
  } else {
    ["--primary", "--primary-foreground", "--ring"].forEach((v) => root.style.removeProperty(v));
  }
  root.style.setProperty("--radius", `${t.radius}rem`);

  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const setDark = () => root.classList.toggle("dark", t.mode === "dark" || (t.mode === "auto" && media.matches));
  setDark();
  if (t.mode === "auto") media.addEventListener("change", setDark);

  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = t.customCss || "";

  return () => {
    media.removeEventListener("change", setDark);
    VARS.forEach((v) => root.style.removeProperty(v));
    root.classList.remove("dark");
    document.getElementById(STYLE_ID)?.remove();
  };
}

/** 预览通信协议 */
export const PREVIEW_MSG = "faka:preview";
export const PREVIEW_READY = "faka:preview-ready";
/** iframe -> 后台：点击选中组件 */
export const PREVIEW_SELECT = "faka:preview-select";
/** iframe -> 后台：各组件在视口中的位置，用于拖拽放置 */
export const PREVIEW_LAYOUT = "faka:preview-layout";
/** 后台 -> iframe：拖拽时滚动 */
export const PREVIEW_SCROLL = "faka:preview-scroll";
export const isPreviewFrame = () => window.parent !== window && new URLSearchParams(location.search).has("__preview");
