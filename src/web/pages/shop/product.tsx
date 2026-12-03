import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { Loader2, Minus, Package, Plus, TicketPercent } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, Field } from "@/components/common";
import { Turnstile, type TurnstileHandle } from "@/components/turnstile";
import { api, rememberOrder, yuan } from "@/lib/api";
import { useSite } from "@/lib/site";
import { parseTheme } from "@/lib/theme";
import { useAsync } from "@/lib/use-async";
import { cn } from "@/lib/utils";

interface Product {
  id: number; name: string; summary: string; description: string; cover: string; price: number; original_price: number;
  delivery_type: string; stock: number; min_qty: number; max_qty: number; buy_prompt: string; input_label: string; sales: number;
  wholesale: { qty: number; price: number }[];
  options: ProductOption[];
  addons: ProductOption[];
}
interface ProductOption { id: number; name: string; price: number; stock: number; delivery_type: string }

export default function ProductPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { info } = useSite();
  const priceCls = parseTheme(info?.site.theme).priceColor === "primary" ? "text-primary" : "text-red-600";
  const { data: p, loading, error } = useAsync(() => api<Product>(`/api/products/${id}`), [id]);
  const [qty, setQty] = useState(1);
  const [contact, setContact] = useState(() => localStorage.getItem("faka_contact") || "");
  const [password, setPassword] = useState("");
  const [input, setInput] = useState("");
  const [coupon, setCoupon] = useState("");
  const [couponInfo, setCouponInfo] = useState<{ type: string; value: number } | null>(null);
  const [channel, setChannel] = useState<number | null>(null);
  const [optionId, setOptionId] = useState<number | null>(null);
  const [addonIds, setAddonIds] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [captcha, setCaptcha] = useState("");
  const captchaRef = useRef<TurnstileHandle>(null);
  const needCaptcha = info?.site.turnstile_enabled === "1" && !!info.site.turnstile_site_key;

  useEffect(() => {
    if (!p) return;
    setQty(Math.max(1, p.min_qty));
    // 默认选中第一个有货的规格
    setOptionId(p.options?.find((o) => o.stock > 0)?.id ?? null);
  }, [p]);
  useEffect(() => {
    if (info?.channels.length && channel === null) setChannel(info.channels[0].id);
  }, [info, channel]);

  const option = p?.options?.find((o) => o.id === optionId) || null;
  const addons = p?.addons?.filter((a) => addonIds.includes(a.id)) || [];
  const hasOptions = !!p?.options?.length;
  const stock = p ? Math.min(hasOptions ? (option?.stock ?? 0) : p.stock, ...addons.map((a) => a.stock)) : 0;
  const maxQty = p ? Math.min(p.max_qty > 0 ? p.max_qty : Infinity, stock) : 1;
  const unit = useMemo(() => {
    if (!p) return 0;
    let u = p.price;
    if (option) u = option.price;
    else for (const w of p.wholesale) if (qty >= w.qty) u = w.price;
    return u + addons.reduce((sum, a) => sum + a.price, 0);
  }, [p, qty, option, addons]);
  const subtotal = unit * qty;
  const discount = couponInfo ? Math.min(subtotal, couponInfo.type === "percent" ? Math.floor((subtotal * couponInfo.value) / 100) : couponInfo.value) : 0;
  const total = subtotal - discount;
  const emailMode = info?.site.contact_type !== "any";

  if (loading) return <Skeleton className="h-96 rounded-xl" />;
  if (error || !p) return <Empty>{error || "商品不存在"}</Empty>;

  const checkCoupon = async () => {
    if (!coupon.trim()) return;
    try {
      const r = await api<{ type: string; value: number }>("/api/coupons/check", { json: { code: coupon.trim(), product_id: p.id } });
      setCouponInfo(r);
      toast.success("优惠码可用");
    } catch (e: any) {
      setCouponInfo(null);
      toast.error(e.message);
    }
  };

  const submit = async () => {
    if (!contact.trim()) return toast.error(emailMode ? "请填写邮箱" : "请填写联系方式");
    if (hasOptions && !option) return toast.error("请选择规格");
    if (p.input_label && !input.trim()) return toast.error(`请填写${p.input_label}`);
    if (total > 0 && !channel) return toast.error("请选择支付方式");
    if (needCaptcha && !captcha) return toast.error("请先完成人机验证");
    setSubmitting(true);
    try {
      localStorage.setItem("faka_contact", contact.trim());
      const r = await api<{ order_no: string; token: string }>("/api/orders", {
        json: {
          product_id: p.id, quantity: qty, contact: contact.trim(), query_password: password, buyer_input: input,
          coupon: couponInfo ? coupon.trim() : "", channel_id: channel, turnstile_token: captcha,
          option_id: option?.id, addon_ids: addons.map((a) => a.id),
        },
      });
      rememberOrder(r.order_no, r.token);
      navigate(`/order/${r.order_no}?token=${r.token}&autopay=1`);
    } catch (e: any) {
      toast.error(e.message);
      // 验证 token 只能使用一次，下单失败后需重新验证
      captchaRef.current?.reset();
    } finally {
      setSubmitting(false);
    }
  };

  const soldOut = p.stock <= 0 || (hasOptions && !!option && option.stock <= 0);

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-3">
        <Card className="overflow-hidden py-0">
          <div className="bg-muted aspect-video">
            {p.cover ? <img src={p.cover} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} className="size-full object-cover" /> : (
              <div className="flex size-full items-center justify-center"><Package className="text-muted-foreground size-14" /></div>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader><CardTitle>商品详情</CardTitle></CardHeader>
          <CardContent>
            {p.description ? <div className="prose-content text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: p.description }} /> : <p className="text-muted-foreground text-sm">暂无介绍</p>}
          </CardContent>
        </Card>
      </div>

      <div className="lg:col-span-2">
        <Card className="lg:sticky lg:top-20">
          <CardHeader className="gap-3">
            <div className="flex flex-wrap gap-2">
              <Badge variant="secondary">{p.delivery_type === "manual" ? "人工发货" : "自动发货"}</Badge>
              <Badge variant="outline">{stock <= 0 ? "已售罄" : stock >= 999999 ? "库存充足" : `库存 ${stock}`}</Badge>
              {p.sales > 0 && <Badge variant="outline">已售 {p.sales}</Badge>}
            </div>
            <CardTitle className="text-xl leading-snug">{p.name}</CardTitle>
            {p.summary && <p className="text-muted-foreground text-sm">{p.summary}</p>}
            <div className="flex items-baseline gap-2">
              <span className={cn("text-3xl font-bold", priceCls)}>{yuan(unit)}</span>
              {!hasOptions && p.original_price > p.price && <span className="text-muted-foreground line-through">{yuan(p.original_price)}</span>}
            </div>
            {p.wholesale.length > 0 && !option && (
              <div className="flex flex-wrap gap-2">
                {p.wholesale.map((w) => (
                  <Badge key={w.qty} variant={qty >= w.qty ? "default" : "outline"}>
                    满 {w.qty} 件 {yuan(w.price)}/件
                  </Badge>
                ))}
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {p.buy_prompt && (
              <Alert>
                <AlertDescription className="prose-content" dangerouslySetInnerHTML={{ __html: p.buy_prompt }} />
              </Alert>
            )}
            {hasOptions && (
              <Field label="规格">
                <div className="grid grid-cols-2 gap-2">
                  {p.options.map((o) => {
                    const out = o.stock <= 0;
                    return (
                      <button key={o.id} type="button" disabled={out} onClick={() => setOptionId(o.id)}
                        className={cn("flex flex-col items-start rounded-md border px-3 py-2 text-left text-sm transition-colors",
                          optionId === o.id ? "border-primary bg-primary/5 ring-primary ring-1" : "hover:bg-accent", out && "cursor-not-allowed opacity-50")}>
                        <span className="font-medium">{o.name}</span>
                        <span className="text-muted-foreground text-xs">{yuan(o.price)} · {out ? "已售罄" : o.stock >= 999999 ? "有货" : `库存 ${o.stock}`}</span>
                      </button>
                    );
                  })}
                </div>
              </Field>
            )}
            {p.addons?.length > 0 && (
              <Field label="附加项（可多选）">
                <div className="grid gap-2">
                  {p.addons.map((a) => {
                    const out = a.stock <= 0;
                    const on = addonIds.includes(a.id);
                    return (
                      <label key={a.id} className={cn("flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm", on && "border-primary bg-primary/5", out && "cursor-not-allowed opacity-50")}>
                        <Checkbox disabled={out} checked={on} onCheckedChange={(v) => setAddonIds((ids) => (v ? [...ids, a.id] : ids.filter((x) => x !== a.id)))} />
                        <span className="flex-1">{a.name}</span>
                        <span className="text-muted-foreground">{out ? "已售罄" : `+${yuan(a.price)}`}</span>
                      </label>
                    );
                  })}
                </div>
              </Field>
            )}
            <Field label="购买数量">
              <div className="flex items-center gap-2">
                <Button size="icon" variant="outline" disabled={qty <= Math.max(1, p.min_qty)} onClick={() => setQty((q) => q - 1)}><Minus /></Button>
                <Input
                  className="w-24 text-center"
                  value={qty}
                  onChange={(e) => {
                    const n = parseInt(e.target.value.replace(/\D/g, "") || "1", 10);
                    setQty(Math.max(1, Math.min(n, isFinite(maxQty) ? Math.max(maxQty, 1) : n)));
                  }}
                />
                <Button size="icon" variant="outline" disabled={qty >= maxQty} onClick={() => setQty((q) => q + 1)}><Plus /></Button>
                {p.max_qty > 0 && <span className="text-muted-foreground text-xs">限购 {p.max_qty} 件</span>}
              </div>
            </Field>
            <Field label={emailMode ? "邮箱" : "联系方式"} hint={emailMode ? "卡密将发送到该邮箱，也可用于查询订单" : "用于查询订单"}>
              <Input type={emailMode ? "email" : "text"} value={contact} onChange={(e) => setContact(e.target.value)} placeholder={emailMode ? "you@example.com" : "邮箱 / QQ / 手机号"} />
            </Field>
            {p.input_label && (
              <Field label={p.input_label}>
                <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder={`请填写${p.input_label}`} />
              </Field>
            )}
            <Field label="查询密码（可选）" hint="设置后，凭联系方式查询订单时需要输入此密码">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label="优惠码（可选）">
              <div className="flex gap-2">
                <Input value={coupon} onChange={(e) => { setCoupon(e.target.value); setCouponInfo(null); }} placeholder="输入优惠码" />
                <Button variant="outline" onClick={checkCoupon}><TicketPercent />使用</Button>
              </div>
            </Field>
            {total > 0 && (
              <Field label="支付方式">
                {info?.channels.length ? (
                  <div className="grid grid-cols-2 gap-2">
                    {info.channels.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => setChannel(c.id)}
                        className={cn("rounded-md border px-3 py-2 text-sm transition-colors", channel === c.id ? "border-primary bg-primary/5 ring-primary ring-1" : "hover:bg-accent")}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">暂无可用的支付方式</p>
                )}
              </Field>
            )}
            <Separator />
            <div className="space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">小计</span><span>{yuan(subtotal)}</span></div>
              {discount > 0 && <div className="flex justify-between"><span className="text-muted-foreground">优惠</span><span className="text-green-600">-{yuan(discount)}</span></div>}
              <div className="flex justify-between pt-1 text-base font-semibold"><span>应付</span><span className={priceCls}>{yuan(total)}</span></div>
            </div>
            {needCaptcha && !soldOut && (
              <Turnstile ref={captchaRef} siteKey={info!.site.turnstile_site_key} onToken={setCaptcha} onError={(m) => toast.error(m)} />
            )}
            <Button className="w-full" size="lg" disabled={soldOut || submitting || (needCaptcha && !captcha)} onClick={submit}>
              {submitting && <Loader2 className="animate-spin" />}
              {soldOut ? "已售罄" : "立即购买"}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
