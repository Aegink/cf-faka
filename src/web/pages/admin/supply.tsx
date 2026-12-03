import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, KeyRound, ListOrdered, Loader2, Package, Pencil, Plus, Search, Trash2, Wallet } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/components/confirm";
import { CopyButton, Empty, Field, PageHeader, Pager } from "@/components/common";
import { api, fmtTime, toCents, toYuanInput, yuan } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";

interface Client {
  id: number; name: string; contact: string; remark: string; balance: number; discount: number; all_products: number;
  ip_whitelist: string; api_key_hint: string; enabled: number; last_used_at: number | null; created_at: number;
  product_count: number; order_count: number; order_amount: number;
}
type ClientForm = Pick<Client, "name" | "contact" | "remark" | "discount" | "ip_whitelist"> & { id?: number; all_products: boolean; enabled: boolean };

const discountText = (d: number) => (d >= 100 ? "原价" : `${d % 10 === 0 ? d / 10 : (d / 10).toFixed(1)} 折`);

export default function SupplyPage() {
  const { data: clients, reload } = useAsync(() => api<Client[]>("/api/admin/supply/clients"));
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [edit, setEdit] = useState<ClientForm | null>(null);
  const [revealKey, setRevealKey] = useState<{ name: string; key: string } | null>(null);
  const [balanceOf, setBalanceOf] = useState<Client | null>(null);
  const [productsOf, setProductsOf] = useState<Client | null>(null);
  const [ledgerOf, setLedgerOf] = useState<Client | null>(null);

  useEffect(() => {
    api<Record<string, string>>("/api/admin/settings").then((s) => setEnabled(s.supply_api_enabled === "1"));
  }, []);

  const toggleApi = async (v: boolean) => {
    try {
      await api("/api/admin/settings", { json: { supply_api_enabled: v ? "1" : "0" } });
      setEnabled(v);
      toast.success(v ? "供货 API 已开启" : "供货 API 已关闭");
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const save = async () => {
    if (!edit) return;
    try {
      const r = await api<{ api_key?: string }>("/api/admin/supply/clients", { json: edit });
      if (r.api_key) setRevealKey({ name: edit.name, key: r.api_key });
      toast.success("已保存");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div>
      <PageHeader
        title="供货管理"
        desc="下游客户通过 API 用预存余额采购商品，下单即扣款并自动发卡"
        actions={
          <>
            <label className="bg-background flex items-center gap-2 rounded-md border px-3 text-sm">
              {enabled === null ? <Loader2 className="size-4 animate-spin" /> : <Switch checked={enabled} onCheckedChange={toggleApi} />}
              供货 API
            </label>
            <Button onClick={() => setEdit({ name: "", contact: "", remark: "", discount: 90, ip_whitelist: "", all_products: false, enabled: true })}>
              <Plus />新增客户
            </Button>
          </>
        }
      />
      {enabled === false && (
        <Alert className="mb-4">
          <AlertTriangle />
          <AlertDescription>供货 API 当前处于关闭状态，所有客户的 API 请求都会被拒绝。打开右上角的开关后生效。</AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="clients">
        <TabsList>
          <TabsTrigger value="clients">供货客户</TabsTrigger>
          <TabsTrigger value="docs">API 文档</TabsTrigger>
        </TabsList>
        <TabsContent value="clients">
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>客户</TableHead><TableHead>余额</TableHead><TableHead>供货价</TableHead><TableHead>供货商品</TableHead>
                  <TableHead>采购</TableHead><TableHead>API Key</TableHead><TableHead>最近调用</TableHead><TableHead>状态</TableHead>
                  <TableHead className="text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {clients?.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <div className="font-medium">{c.name}</div>
                      {c.contact && <div className="text-muted-foreground text-xs">{c.contact}</div>}
                    </TableCell>
                    <TableCell className="font-medium tabular-nums">{yuan(c.balance)}</TableCell>
                    <TableCell>{discountText(c.discount)}</TableCell>
                    <TableCell>{c.all_products ? <Badge variant="secondary">全部商品</Badge> : `${c.product_count} 个`}</TableCell>
                    <TableCell className="text-xs">{c.order_count} 单 / {yuan(c.order_amount)}</TableCell>
                    <TableCell className="font-mono text-xs">{c.api_key_hint}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{fmtTime(c.last_used_at)}</TableCell>
                    <TableCell>{c.enabled ? <Badge>启用</Badge> : <Badge variant="outline">停用</Badge>}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button size="icon" variant="ghost" title="余额" onClick={() => setBalanceOf(c)}><Wallet /></Button>
                      <Button size="icon" variant="ghost" title="商品与价格" onClick={() => setProductsOf(c)}><Package /></Button>
                      <Button size="icon" variant="ghost" title="余额流水" onClick={() => setLedgerOf(c)}><ListOrdered /></Button>
                      <Button size="icon" variant="ghost" title="编辑" onClick={() => setEdit({ ...c, all_products: !!c.all_products, enabled: !!c.enabled })}><Pencil /></Button>
                      <Confirm title={`重置「${c.name}」的 API Key？`} description="旧密钥将立即失效，客户需要更换为新密钥。" onConfirm={async () => {
                        const r = await api<{ api_key: string }>(`/api/admin/supply/clients/${c.id}/reset-key`, { method: "POST" });
                        setRevealKey({ name: c.name, key: r.api_key });
                        reload();
                      }}>
                        <Button size="icon" variant="ghost" title="重置 API Key"><KeyRound /></Button>
                      </Confirm>
                      <Confirm title={`删除客户「${c.name}」？`} description={c.balance > 0 ? `该客户还有 ${yuan(c.balance)} 余额，删除后无法恢复。历史订单会保留。` : "历史订单会保留。"}
                        onConfirm={async () => { await api(`/api/admin/supply/clients/${c.id}`, { method: "DELETE" }); reload(); }}>
                        <Button size="icon" variant="ghost" title="删除"><Trash2 /></Button>
                      </Confirm>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {clients?.length === 0 && <Empty>还没有供货客户</Empty>}
          </Card>
        </TabsContent>
        <TabsContent value="docs"><ApiDocs /></TabsContent>
      </Tabs>

      {/* 新增 / 编辑客户 */}
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "编辑客户" : "新增客户"}</DialogTitle>
            {!edit?.id && <DialogDescription>保存后会生成 API Key，仅显示一次，请及时交给客户。</DialogDescription>}
          </DialogHeader>
          {edit && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="名称"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="联系方式"><Input value={edit.contact} onChange={(e) => setEdit({ ...edit, contact: e.target.value })} placeholder="Telegram / QQ / 邮箱" /></Field>
              <Field label="默认供货折扣（%）" hint={`按零售价的百分比计算，当前为 ${discountText(edit.discount || 100)}。可在「商品与价格」里给单个商品设置固定价格。`} className="sm:col-span-2">
                <Input type="number" min={1} max={100} value={edit.discount} onChange={(e) => setEdit({ ...edit, discount: Number(e.target.value) })} />
              </Field>
              <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm sm:col-span-2">
                <div>
                  <div className="font-medium">开放全部商品</div>
                  <div className="text-muted-foreground text-xs">关闭时只能采购「商品与价格」里勾选的商品</div>
                </div>
                <Switch checked={edit.all_products} onCheckedChange={(v) => setEdit({ ...edit, all_products: v })} />
              </div>
              <Field label="IP 白名单（可选）" hint="多个用逗号或换行分隔，留空不限制" className="sm:col-span-2">
                <Textarea rows={2} className="font-mono text-xs" value={edit.ip_whitelist} onChange={(e) => setEdit({ ...edit, ip_whitelist: e.target.value })} placeholder="203.0.113.10, 198.51.100.0" />
              </Field>
              <Field label="备注" className="sm:col-span-2"><Input value={edit.remark} onChange={(e) => setEdit({ ...edit, remark: e.target.value })} /></Field>
              <div className="flex items-center gap-3 text-sm"><Switch checked={edit.enabled} onCheckedChange={(v) => setEdit({ ...edit, enabled: v })} />启用</div>
            </div>
          )}
          <DialogFooter><Button onClick={save}>保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 显示一次的 API Key */}
      <Dialog open={!!revealKey} onOpenChange={(o) => !o && setRevealKey(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>「{revealKey?.name}」的 API Key</DialogTitle>
            <DialogDescription>密钥只显示这一次，系统只保存它的哈希值。关闭后无法再查看，丢失只能重置。</DialogDescription>
          </DialogHeader>
          <div className="bg-muted flex items-center gap-2 rounded-md border p-3">
            <code className="min-w-0 flex-1 font-mono text-sm break-all">{revealKey?.key}</code>
            {revealKey && <CopyButton text={revealKey.key} />}
          </div>
          <DialogFooter><Button onClick={() => setRevealKey(null)}>我已保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {balanceOf && <BalanceDialog client={balanceOf} onClose={(changed) => { setBalanceOf(null); if (changed) reload(); }} />}
      {productsOf && <ProductsDialog client={productsOf} onClose={(changed) => { setProductsOf(null); if (changed) reload(); }} />}
      {ledgerOf && <LedgerDialog client={ledgerOf} onClose={() => setLedgerOf(null)} />}
    </div>
  );
}

/* ------------------------------ 余额调整 ------------------------------ */

function BalanceDialog({ client, onClose }: { client: Client; onClose: (changed: boolean) => void }) {
  const [mode, setMode] = useState<"recharge" | "deduct">("recharge");
  const [amount, setAmount] = useState("");
  const [remark, setRemark] = useState("");
  const [saving, setSaving] = useState(false);
  const cents = toCents(amount);

  const submit = async () => {
    if (cents <= 0) return toast.error("请输入金额");
    setSaving(true);
    try {
      const r = await api<{ balance: number }>(`/api/admin/supply/clients/${client.id}/balance`, { json: { amount: mode === "recharge" ? cents : -cents, remark } });
      toast.success(`操作成功，当前余额 ${yuan(r.balance)}`);
      onClose(true);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>调整余额 · {client.name}</DialogTitle>
          <DialogDescription>当前余额 <b className="text-foreground">{yuan(client.balance)}</b>，每次调整都会记入余额流水。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-2">
            {(["recharge", "deduct"] as const).map((m) => (
              <Button key={m} variant={mode === m ? "default" : "outline"} onClick={() => setMode(m)}>{m === "recharge" ? "充值" : "扣除"}</Button>
            ))}
          </div>
          <Field label="金额（元）" hint={cents > 0 ? `调整后余额：${yuan(client.balance + (mode === "recharge" ? cents : -cents))}` : undefined}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </Field>
          <Field label="备注"><Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="如：线下转账 2026-12-01" /></Field>
        </div>
        <DialogFooter><Button onClick={submit} disabled={saving}>{saving && <Loader2 className="animate-spin" />}确认{mode === "recharge" ? "充值" : "扣除"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------ 供货商品与价格 ------------------------------ */

interface SupplyItem { id: number; name: string; price: number; enabled: number; delivery_type: string; category_name: string; allowed: boolean; override_price: number; supply_price: number }

function ProductsDialog({ client, onClose }: { client: Client; onClose: (changed: boolean) => void }) {
  const { data } = useAsync(() => api<{ discount: number; all_products: number; items: SupplyItem[] }>(`/api/admin/supply/clients/${client.id}/products`), [client.id]);
  const [rows, setRows] = useState<(SupplyItem & { priceInput: string })[] | null>(null);
  const [kw, setKw] = useState("");
  const [saving, setSaving] = useState(false);
  const allProducts = !!data?.all_products;

  useEffect(() => {
    if (data) setRows(data.items.map((x) => ({ ...x, priceInput: x.override_price ? toYuanInput(x.override_price) : "" })));
  }, [data]);

  const visible = useMemo(() => (rows || []).filter((r) => !kw || r.name.includes(kw) || (r.category_name || "").includes(kw)), [rows, kw]);
  const update = (id: number, patch: Partial<SupplyItem & { priceInput: string }>) => setRows((rs) => rs!.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const priceOf = (r: SupplyItem & { priceInput: string }) => (toCents(r.priceInput) > 0 ? toCents(r.priceInput) : Math.round((r.price * (data?.discount ?? 100)) / 100));

  const save = async () => {
    setSaving(true);
    try {
      // 开放全部商品时，只需要保存单独定价的商品
      const items = rows!.filter((r) => (allProducts ? toCents(r.priceInput) > 0 : r.allowed)).map((r) => ({ product_id: r.id, price: toCents(r.priceInput) }));
      await api(`/api/admin/supply/clients/${client.id}/products`, { method: "PUT", json: { items } });
      toast.success("已保存");
      onClose(true);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const checkedCount = rows?.filter((r) => r.allowed).length ?? 0;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>供货商品与价格 · {client.name}</DialogTitle>
          <DialogDescription>
            默认供货价 = 零售价 × {data?.discount ?? client.discount}%（{discountText(data?.discount ?? client.discount)}）。填写「固定供货价」可覆盖单个商品的价格。
            {allProducts ? " 该客户已开放全部商品，无需勾选。" : ` 已选 ${checkedCount} 个商品。`}
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input className="pl-9" placeholder="搜索商品或分类" value={kw} onChange={(e) => setKw(e.target.value)} />
        </div>
        {!rows ? <Loader2 className="mx-auto my-8 animate-spin" /> : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  {!allProducts && (
                    <Checkbox checked={visible.length > 0 && visible.every((r) => r.allowed)}
                      onCheckedChange={(v) => setRows((rs) => rs!.map((r) => (visible.some((x) => x.id === r.id) ? { ...r, allowed: !!v } : r)))} />
                  )}
                </TableHead>
                <TableHead>商品</TableHead><TableHead>零售价</TableHead><TableHead className="w-36">固定供货价（元）</TableHead><TableHead>实际供货价</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => {
                const active = allProducts || r.allowed;
                const p = priceOf(r);
                return (
                  <TableRow key={r.id} className={cn(!active && "opacity-50")}>
                    <TableCell><Checkbox disabled={allProducts} checked={active} onCheckedChange={(v) => update(r.id, { allowed: !!v })} /></TableCell>
                    <TableCell>
                      <div className="font-medium">{r.name}</div>
                      <div className="text-muted-foreground text-xs">{r.category_name}{!r.enabled && " · 已下架"}{r.delivery_type === "manual" && " · 人工发货"}</div>
                    </TableCell>
                    <TableCell className="tabular-nums">{yuan(r.price)}</TableCell>
                    <TableCell><Input inputMode="decimal" className="h-8" placeholder="按折扣" value={r.priceInput} onChange={(e) => update(r.id, { priceInput: e.target.value })} /></TableCell>
                    <TableCell className={cn("font-medium tabular-nums", p > r.price && "text-amber-600")}>
                      {yuan(p)}{p > r.price && <span className="ml-1 text-xs">高于零售价</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <DialogFooter><Button onClick={save} disabled={!rows || saving}>{saving && <Loader2 className="animate-spin" />}保存</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------ 余额流水 ------------------------------ */

const LEDGER_TYPE: Record<string, string> = { recharge: "充值", deduct: "扣除", order: "采购", refund: "退款" };

function LedgerDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const { data } = useAsync(() => api<{ rows: any[]; total: number }>(`/api/admin/supply/clients/${client.id}/ledger?page=${page}`), [client.id, page]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>余额流水 · {client.name}</DialogTitle>
          <DialogDescription>当前余额 {yuan(client.balance)}</DialogDescription>
        </DialogHeader>
        <Table>
          <TableHeader><TableRow><TableHead>时间</TableHead><TableHead>类型</TableHead><TableHead className="text-right">金额</TableHead><TableHead className="text-right">余额</TableHead><TableHead>订单 / 备注</TableHead></TableRow></TableHeader>
          <TableBody>
            {data?.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="text-xs whitespace-nowrap">{fmtTime(r.created_at)}</TableCell>
                <TableCell><Badge variant={r.type === "order" ? "outline" : "secondary"}>{LEDGER_TYPE[r.type] || r.type}</Badge></TableCell>
                <TableCell className={cn("text-right font-medium tabular-nums", r.amount > 0 ? "text-green-600" : "text-red-600")}>{r.amount > 0 ? "+" : ""}{yuan(r.amount).replace("¥-", "-¥")}</TableCell>
                <TableCell className="text-right tabular-nums">{yuan(r.balance_after)}</TableCell>
                <TableCell className="max-w-64 text-xs">
                  {r.order_no && <div className="font-mono">{r.order_no}</div>}
                  <div className="text-muted-foreground truncate">{r.remark}</div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data?.rows.length === 0 && <Empty>暂无流水</Empty>}
        {data && data.total > 20 && <Pager page={page} size={20} total={data.total} onChange={setPage} />}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------ API 文档 ------------------------------ */

function Code({ children }: { children: string }) {
  return (
    <div className="relative">
      <pre className="bg-muted overflow-x-auto rounded-md border p-3 pr-20 font-mono text-xs leading-relaxed">{children}</pre>
      <CopyButton text={children} label="" className="absolute top-2 right-2" />
    </div>
  );
}

function ApiDocs() {
  const base = `${location.origin}/api/supply/v1`;
  const endpoints = [
    ["GET", "/balance", "查询余额与折扣"],
    ["GET", "/products", "可采购的商品列表（含供货价、库存）"],
    ["GET", "/products/{id}", "商品详情"],
    ["POST", "/orders", "下单：从余额扣款，自动发货商品直接返回卡密"],
    ["GET", "/orders/{order_no}", "按本站订单号查询"],
    ["GET", "/orders?out_trade_no=xxx", "按你的订单号查询"],
    ["GET", "/orders?page=1&size=20", "订单列表"],
  ];
  const errors = [
    ["401", "unauthorized", "缺少或错误的 API Key"],
    ["403", "api_disabled / client_disabled / ip_not_allowed", "API 未开启、账号停用、IP 不在白名单"],
    ["404", "product_unavailable / order_not_found", "商品未对你开放或已下架 / 订单不存在"],
    ["400", "invalid_quantity / missing_buyer_input", "数量不合法 / 该商品需要填写 buyer_input"],
    ["402", "insufficient_balance", "余额不足"],
    ["409", "out_of_stock", "库存不足"],
  ];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>接入说明</CardTitle>
          <CardDescription>把这一页发给你的供货客户即可</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="grid gap-2 sm:grid-cols-[7rem_1fr]">
            <span className="text-muted-foreground">接口地址</span><code className="font-mono">{base}</code>
            <span className="text-muted-foreground">认证</span><span>请求头 <code>Authorization: Bearer &lt;API Key&gt;</code>，或 <code>X-Api-Key: &lt;API Key&gt;</code></span>
            <span className="text-muted-foreground">金额单位</span><span>全部为<b>分</b>（整数），如 8820 表示 ¥88.20</span>
            <span className="text-muted-foreground">返回格式</span><span>成功 <code>{`{"ok": true, "data": ...}`}</code>；失败 <code>{`{"ok": false, "error": {"code", "message"}}`}</code> 并返回对应 HTTP 状态码</span>
          </div>
          <Table>
            <TableHeader><TableRow><TableHead className="w-20">方法</TableHead><TableHead>路径</TableHead><TableHead>说明</TableHead></TableRow></TableHeader>
            <TableBody>
              {endpoints.map(([m, p, d]) => (
                <TableRow key={p}><TableCell><Badge variant={m === "POST" ? "default" : "secondary"}>{m}</Badge></TableCell><TableCell className="font-mono text-xs">{p}</TableCell><TableCell>{d}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>下单示例</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <Code>{`curl -X POST ${base}/orders \\
  -H "Authorization: Bearer fk_你的密钥" \\
  -H "Content-Type: application/json" \\
  -d '{"product_id": 1, "quantity": 2, "out_trade_no": "YOUR-ORDER-10001"}'`}</Code>
          <p className="text-muted-foreground">请求参数：<code>product_id</code>、<code>quantity</code>（1-500）必填；<code>out_trade_no</code> 为你自己的订单号（强烈建议传，用于防止重复扣款）；商品要求附加信息时需传 <code>buyer_input</code>。</p>
          <Code>{`{
  "ok": true,
  "data": {
    "order_no": "2612031456545717309671",
    "out_trade_no": "YOUR-ORDER-10001",
    "product_id": 1,
    "product_name": "游戏点卡 100 元",
    "quantity": 2,
    "unit_price": 8820,
    "total": 17640,
    "status": "delivered",
    "cards": ["GAME-XXXX-XXXX-0001", "GAME-XXXX-XXXX-0002"],
    "duplicated": false,
    "balance": 32360
  }
}`}</Code>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5">
            <li><code>status</code>：<code>delivered</code> 已发货（<code>cards</code> 为卡密）；<code>paid</code> 已扣款、等待人工发货，请稍后用订单查询接口获取；<code>failed</code> 失败（已自动退回余额）。</li>
            <li>同一个 <code>out_trade_no</code> 重复请求不会重复扣款，会返回原订单并带 <code>duplicated: true</code>。网络超时后可以放心用同一个订单号重试。</li>
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>错误码</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead className="w-16">HTTP</TableHead><TableHead>code</TableHead><TableHead>含义</TableHead></TableRow></TableHeader>
            <TableBody>{errors.map(([h, c, d]) => <TableRow key={c}><TableCell>{h}</TableCell><TableCell className="font-mono text-xs">{c}</TableCell><TableCell>{d}</TableCell></TableRow>)}</TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
