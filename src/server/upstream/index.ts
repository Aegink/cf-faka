import { acgFakaAdapter } from "./acgfaka";
import { cfFakaAdapter } from "./cffaka";
import { dujiaoNextAdapter } from "./dujiaonext";
import type { UpstreamAdapter } from "./types";

export const SOURCE_TYPES = {
  dujiaonext: {
    name: "Dujiao-Next",
    help: "在上游用户中心「API」申请对接权限，审核通过后生成密钥。采购从你在上游的钱包余额扣款。",
    fields: [
      { key: "api_key", label: "API Key", required: true },
      { key: "api_secret", label: "API Secret", required: true, secret: true },
    ],
  },
  acgfaka: {
    name: "异次元发卡",
    help: "在上游注册账号，用户中心可以看到「商户 ID」和「商户密钥」。采购从你在上游的账户余额扣款。",
    fields: [
      { key: "app_id", label: "商户 ID", required: true },
      { key: "app_key", label: "商户密钥", required: true, secret: true },
    ],
  },
  cffaka: {
    name: "CF-Faka",
    help: "上游 CF-Faka 站点在「供货管理」中为你创建客户后提供的 API Key。",
    fields: [{ key: "api_key", label: "API Key", required: true, secret: true }],
  },
} as const;
export type SourceType = keyof typeof SOURCE_TYPES;

export function adapterFor(source: { type: string; base_url: string; credentials: string }): UpstreamAdapter {
  const cred = JSON.parse(source.credentials || "{}");
  if (source.type === "dujiaonext") return dujiaoNextAdapter(source.base_url, cred);
  if (source.type === "acgfaka") return acgFakaAdapter(source.base_url, cred);
  if (source.type === "cffaka") return cfFakaAdapter(source.base_url, cred);
  throw new Error("未知的货源类型");
}
