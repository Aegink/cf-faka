import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import { PREVIEW_MSG, PREVIEW_READY, PREVIEW_SCROLL } from "./theme";

export interface SiteInfo {
  site: Record<string, string>;
  channels: { id: number; name: string; driver: string }[];
}

interface SiteCtx {
  info: SiteInfo | null;
  reload: () => void;
  /** 是否处于后台装修预览中 */
  preview: boolean;
  /** 预览中被选中的组件 */
  selectedId: string | null;
}

const Ctx = createContext<SiteCtx>({ info: null, reload: () => {}, preview: false, selectedId: null });

export function SiteProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SiteInfo | null>(null);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const load = () =>
    api<SiteInfo>("/api/site")
      .then((d) => {
        setInfo(d);
        document.title = d.site.site_name || "发卡商城";
      })
      .catch(() => setInfo({ site: { site_name: "发卡商城" }, channels: [] }));

  useEffect(() => {
    load();
  }, []);

  // 装修预览：嵌在后台 iframe 中时，接收未保存的草稿配置
  useEffect(() => {
    if (window.parent === window) return;
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== location.origin) return;
      if (e.data?.type === PREVIEW_MSG) {
        setDraft(e.data.site);
        setSelectedId(e.data.selectedId ?? null);
      } else if (e.data?.type === PREVIEW_SCROLL) {
        window.scrollBy({ top: e.data.dy });
      }
    };
    window.addEventListener("message", onMsg);
    window.parent.postMessage({ type: PREVIEW_READY }, location.origin);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const merged = info && draft ? { ...info, site: { ...info.site, ...draft } } : info;
  return <Ctx.Provider value={{ info: merged, reload: load, preview: !!draft, selectedId }}>{children}</Ctx.Provider>;
}

export const useSite = () => useContext(Ctx);
