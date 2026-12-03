import { Code2, Image, LayoutGrid, Megaphone, MoveVertical, PanelTop, Sparkles, Type, type LucideIcon } from "lucide-react";

export type BlockType = "hero" | "notice" | "products" | "images" | "richtext" | "features" | "html" | "spacer";

export interface Block<P = Record<string, any>> {
  id: string;
  type: BlockType;
  hidden?: boolean;
  props: P;
}

export interface HeroProps {
  title: string; subtitle: string; style: "gradient" | "solid" | "image"; image: string;
  align: "left" | "center"; size: "sm" | "md" | "lg"; buttonText: string; buttonLink: string;
}
export interface NoticeProps { content: string; style: "card" | "banner" }
export interface ProductsProps {
  title: string; category: number; showCategories: boolean; categoryStyle: "pills" | "tabs"; showSearch: boolean;
  cardStyle: "card" | "minimal" | "list"; columns: 2 | 3 | 4 | 5; mobileColumns: 1 | 2; imageRatio: "1/1" | "4/3" | "16/9"; limit: number;
}
export interface ImagesProps { items: { image: string; link: string }[]; columns: 1 | 2 | 3; ratio: "21/9" | "16/9" | "4/3" | "1/1" }
export interface RichTextProps { html: string; align: "left" | "center"; card: boolean }
export interface FeaturesProps { title: string; columns: 2 | 3 | 4; items: { icon: string; title: string; desc: string }[] }
export interface SpacerProps { height: number }
export interface HtmlProps {
  html: string;
  /** inline：直接插入页面（脚本仅在前台运行）；iframe：沙箱隔离 */
  mode: "inline" | "iframe";
  /** iframe 高度，0 为自适应 */
  height: number;
  card: boolean;
}

interface BlockMeta {
  type: BlockType;
  label: string;
  desc: string;
  icon: LucideIcon;
  defaults: () => Record<string, any>;
}

export const BLOCKS: BlockMeta[] = [
  {
    type: "hero", label: "横幅", desc: "大标题与背景", icon: PanelTop,
    defaults: (): HeroProps => ({ title: "", subtitle: "", style: "gradient", image: "", align: "left", size: "md", buttonText: "", buttonLink: "" }),
  },
  { type: "notice", label: "公告", desc: "店铺通知", icon: Megaphone, defaults: (): NoticeProps => ({ content: "", style: "card" }) },
  {
    type: "products", label: "商品列表", desc: "分类筛选与商品", icon: LayoutGrid,
    defaults: (): ProductsProps => ({
      title: "", category: 0, showCategories: true, categoryStyle: "pills", showSearch: true,
      cardStyle: "card", columns: 4, mobileColumns: 2, imageRatio: "4/3", limit: 0,
    }),
  },
  { type: "images", label: "图片广告", desc: "单图或多图", icon: Image, defaults: (): ImagesProps => ({ items: [{ image: "", link: "" }], columns: 1, ratio: "21/9" }) },
  {
    type: "features", label: "服务保障", desc: "图标 + 卖点", icon: Sparkles,
    defaults: (): FeaturesProps => ({
      title: "",
      columns: 3,
      items: [
        { icon: "zap", title: "自动发货", desc: "付款后秒发卡密" },
        { icon: "shield", title: "安全支付", desc: "多种支付方式" },
        { icon: "headphones", title: "售后无忧", desc: "问题随时联系" },
      ],
    }),
  },
  { type: "richtext", label: "图文", desc: "自定义 HTML 内容", icon: Type, defaults: (): RichTextProps => ({ html: "<h2>标题</h2><p>在这里输入内容</p>", align: "left", card: true }) },
  {
    type: "html", label: "HTML", desc: "自定义代码，可含样式与脚本", icon: Code2,
    defaults: (): HtmlProps => ({ html: '<div style="padding:24px;text-align:center">在这里编写 HTML</div>', mode: "inline", height: 0, card: false }),
  },
  { type: "spacer", label: "间距", desc: "空白分隔", icon: MoveVertical, defaults: (): SpacerProps => ({ height: 32 }) },
];

export const blockMeta = (t: string) => BLOCKS.find((b) => b.type === t);

export function newBlock(type: BlockType): Block {
  return { id: Math.random().toString(36).slice(2, 10), type, props: blockMeta(type)!.defaults() };
}

