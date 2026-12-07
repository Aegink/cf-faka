import { acgFakaPlugin } from "./plugins/acg-faka";
import { cfFakaPlugin } from "./plugins/cf-faka";
import { dujiaoNextPlugin } from "./plugins/dujiao-next";
import type { PluginContext, UpstreamAdapter, UpstreamPlugin } from "./types";

/**
 * 已安装的货源插件。新增插件：在 plugins/ 下新建文件，导出一个 UpstreamPlugin，然后加到这里。
 */
export const PLUGINS: UpstreamPlugin[] = [dujiaoNextPlugin, acgFakaPlugin, cfFakaPlugin];

export function getPlugin(id: string) {
  return PLUGINS.find((p) => p.id === id) || null;
}

/** 给后台展示用的插件信息（不含函数） */
export function pluginList() {
  return PLUGINS.map(({ create, callback, ...meta }) => ({ ...meta, features: { ...meta.features, callback: !!callback } }));
}

/** 按插件声明的字段校验并清理配置 */
export function cleanConfig(plugin: UpstreamPlugin, input: Record<string, unknown> = {}) {
  const out: Record<string, string> = {};
  for (const f of plugin.fields) {
    let v = String(input[f.key] ?? f.default ?? "").trim();
    if (f.required && !v) throw new Error(`请填写${f.label}`);
    if (f.type === "select" && v && f.options && !f.options.some((o) => o.value === v)) throw new Error(`${f.label}的值无效`);
    if (f.type === "number" && v && !isFinite(Number(v))) throw new Error(`${f.label}必须是数字`);
    out[f.key] = v.slice(0, 10_000);
  }
  return out;
}

export function pluginContext(source: { base_url: string; credentials: string }): PluginContext {
  return { baseUrl: source.base_url.replace(/\/+$/, ""), config: JSON.parse(source.credentials || "{}") };
}

export function adapterFor(source: { type: string; base_url: string; credentials: string }): UpstreamAdapter {
  const plugin = getPlugin(source.type);
  if (!plugin) throw new Error(`货源插件「${source.type}」未安装`);
  return plugin.create(pluginContext(source));
}
