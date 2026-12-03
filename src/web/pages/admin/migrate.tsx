import { useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Database, FileUp, Loader2, Play, PlugZap, Square } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Field, PageHeader } from "@/components/common";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { openSqliteFile } from "@/lib/sqlite-reader";
import { preview as dnPreview, runStep, STEPS as DN_STEPS, type Reader } from "../../../shared/dujiaonext";

const SOURCES = [
  { id: "dujiaoka", name: "独角数卡", desc: "dujiaoka v2.x（Laravel）", prefix: "" },
  { id: "acgfaka", name: "异次元发卡", desc: "acg-faka / 异次元店铺", prefix: "acg_" },
  { id: "dujiaonext", name: "Dujiao-Next", desc: "独角数卡 Next（Go 版）", prefix: "" },
] as const;
type SourceId = (typeof SOURCES)[number]["id"];

const STEP_LABELS: Record<string, string> = { prepare: "准备", categories: "商品分类", products: "商品", cards: "卡密", coupons: "优惠券", orders: "订单", payments: "支付通道" };

export default function MigratePage() {
  const [source, setSource] = useState<SourceId>("dujiaoka");
  // Dujiao-Next：sqlite（上传数据库文件，浏览器内解析）或 postgres（服务端直连）
  const [dnMode, setDnMode] = useState<"sqlite" | "postgres">("sqlite");
  const [dbFile, setDbFile] = useState<{ name: string; reader: Reader; close: () => void } | null>(null);
  const [opening, setOpening] = useState(false);
  const localMode = source === "dujiaonext" && dnMode === "sqlite";
  const [conn, setConn] = useState({ host: "", port: "3306", user: "", password: "", database: "", prefix: "", ssl: false, allowPublicKeyRetrieval: false });
  const [options, setOptions] = useState({ orders: true, payments: true, soldCards: false, imageBase: "", downloadImages: false });
  const [preview, setPreview] = useState<{ label: string; count: number | null }[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [done, setDone] = useState(false);
  const stopRef = useRef(false);

  const supportsPayments = source !== "acgfaka";
  const steps = ["prepare", "categories", "products", "cards", "coupons", ...(options.orders ? ["orders"] : []), ...(supportsPayments && options.payments ? ["payments"] : [])];
  const progress = done ? 100 : current ? (steps.indexOf(current) / steps.length) * 100 : 0;
  const body = () => ({ source, conn: { ...conn, port: Number(conn.port) || (source === "dujiaonext" ? 5432 : 3306) }, options });

  const openFile = async (file: File) => {
    setOpening(true);
    try {
      dbFile?.close();
      const { reader, close } = await openSqliteFile(file);
      const tables = await dnPreview(reader);
      if (tables.every((t) => t.count === null)) {
        close();
        throw new Error("文件中没有找到 Dujiao-Next 的数据表");
      }
      setDbFile({ name: file.name, reader, close });
      setPreview(tables);
      toast.success("数据库已读取");
    } catch (e: any) {
      setDbFile(null);
      setPreview(null);
      toast.error(e.message);
    } finally {
      setOpening(false);
    }
  };

  /** 本地文件模式：浏览器读取并转换，分批提交给服务器 */
  const runLocal = async (reader: Reader) => {
    const withRetry = async <T,>(fn: () => Promise<T>) => {
      for (let i = 1; ; i++) {
        try {
          return await fn();
        } catch (e: any) {
          if (i > 3) throw e;
          setLogs((l) => [...l, `出错，第 ${i} 次重试：${e.message}`]);
          await new Promise((r) => setTimeout(r, 1500 * i));
        }
      }
    };
    setCurrent("prepare");
    await withRetry(() => api("/api/admin/migrate/import", { json: { step: "prepare", options } }));
    setLogs((l) => [...l, "已清空现有商品数据"]);
    const stepDefs = DN_STEPS.filter((d) => (d.key !== "orders" || options.orders) && (d.key !== "payments" || options.payments));
    for (const d of stepDefs) {
      setCurrent(d.key);
      let cursor = 0;
      while (!stopRef.current) {
        const r = await runStep(reader, d.key, cursor, d.batch, { imageBase: options.imageBase, soldCards: options.soldCards });
        const res = await withRetry(() => api<{ written: number }>("/api/admin/migrate/import", { json: { step: d.key, records: r.records, options } }));
        setLogs((l) => [...l.slice(-300), `${d.label}：已处理到 #${r.lastId}，本批写入 ${res.written} 条`]);
        if (r.read < d.batch) break;
        cursor = r.lastId;
      }
      if (stopRef.current) return;
    }
    setDone(true);
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await api<{ tables: { label: string; count: number | null }[] }>("/api/admin/migrate/test", { json: body() });
      setPreview(r.tables);
      toast.success("连接成功");
    } catch (e: any) {
      setPreview(null);
      toast.error(e.message);
    } finally {
      setTesting(false);
    }
  };

  const run = async () => {
    setRunning(true);
    setDone(false);
    setLogs([]);
    stopRef.current = false;
    let step: string | undefined = "prepare";
    let cursor = 0;
    let retries = 0;
    try {
      if (localMode) {
        if (!dbFile) throw new Error("请先选择数据库文件");
        await runLocal(dbFile.reader);
        step = undefined;
      }
      while (step && !stopRef.current) {
        setCurrent(step);
        try {
          const r: any = await api("/api/admin/migrate/run", { json: { ...body(), step, cursor } });
          retries = 0;
          setLogs((l) => [...l.slice(-300), r.message]);
          if (r.done || !r.next) {
            step = undefined;
            setDone(true);
            break;
          }
          step = r.next.step;
          cursor = r.next.cursor;
        } catch (e: any) {
          if (++retries > 3) throw e;
          setLogs((l) => [...l, `出错，第 ${retries} 次重试：${e.message}`]);
          await new Promise((r) => setTimeout(r, 1500 * retries));
        }
      }
      if (stopRef.current) setLogs((l) => [...l, "已手动停止"]);
      else toast.success("迁移完成");
    } catch (e: any) {
      setLogs((l) => [...l, `迁移失败：${e.message}`]);
      toast.error(e.message);
    } finally {
      setRunning(false);
    }
  };

  const src = SOURCES.find((s) => s.id === source)!;

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title="数据迁移" desc="从独角数卡、异次元发卡、Dujiao-Next 一键迁移商品、分类、卡密、优惠券、订单与支付配置" />

      <div className="grid gap-4 sm:grid-cols-3">
        {SOURCES.map((s) => (
          <button key={s.id} disabled={running}
            onClick={() => {
              setSource(s.id);
              setConn((c) => ({ ...c, prefix: s.prefix, port: s.id === "dujiaonext" ? "5432" : "3306" }));
              setPreview(s.id === "dujiaonext" && dnMode === "sqlite" && dbFile ? preview : null);
            }}
            className={cn("flex items-center gap-4 rounded-xl border p-4 text-left transition-colors", source === s.id ? "border-primary bg-primary/5 ring-primary ring-1" : "hover:bg-accent")}>
            <Database className="size-8 shrink-0" />
            <div><div className="font-medium">{s.name}</div><div className="text-muted-foreground text-sm">{s.desc}</div></div>
          </button>
        ))}
      </div>

      {source === "dujiaonext" && (
        <div className="flex gap-2">
          {([["sqlite", "SQLite 数据库文件（默认）"], ["postgres", "PostgreSQL"]] as const).map(([k, label]) => (
            <Button key={k} variant={dnMode === k ? "default" : "outline"} size="sm" disabled={running} onClick={() => { setDnMode(k); setPreview(k === "sqlite" && dbFile ? preview : null); }}>{label}</Button>
          ))}
        </div>
      )}

      {localMode ? (
        <Card>
          <CardHeader>
            <CardTitle>选择 Dujiao-Next 数据库文件</CardTitle>
            <CardDescription>
              默认位于 Dujiao-Next 目录下的 <code>db/dujiao.db</code>。文件只在浏览器本地读取，不会上传原始文件。
              建议先停止 Dujiao-Next 服务再复制文件，以确保最新数据已写入（WAL 模式下未合并的数据在 <code>dujiao.db-wal</code> 中）。
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <label className={cn("hover:bg-accent flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-8 text-sm", running && "pointer-events-none opacity-60")}>
              {opening ? <Loader2 className="size-8 animate-spin" /> : <FileUp className="text-muted-foreground size-8" />}
              {dbFile ? <span>已选择：<b>{dbFile.name}</b>（点击更换）</span> : <span>点击选择 dujiao.db 文件</span>}
              <input type="file" accept=".db,.sqlite,.sqlite3,application/octet-stream" hidden onChange={(e) => e.target.files?.[0] && openFile(e.target.files[0])} />
            </label>
          {preview && (
            <div className="grid grid-cols-3 gap-2 sm:col-span-3 sm:grid-cols-6">
              {preview.map((t) => (
                <div key={t.label} className="bg-muted/50 rounded-lg border p-3 text-center">
                  <div className="text-lg font-semibold">{t.count ?? "-"}</div>
                  <div className="text-muted-foreground text-xs">{t.label}</div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      ) : (
      <Card>
        <CardHeader>
          <CardTitle>{src.name} 数据库（{source === "dujiaonext" ? "PostgreSQL" : "MySQL"}）</CardTitle>
          <CardDescription>数据库需允许本系统所在服务器远程连接（Cloudflare Workers 出口 IP 不固定，建议临时开放或使用只读账号）</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field label="主机" className="sm:col-span-2"><Input value={conn.host} onChange={(e) => setConn({ ...conn, host: e.target.value })} placeholder="1.2.3.4 或 db.example.com" /></Field>
          <Field label="端口"><Input value={conn.port} onChange={(e) => setConn({ ...conn, port: e.target.value })} /></Field>
          <Field label="用户名"><Input value={conn.user} onChange={(e) => setConn({ ...conn, user: e.target.value })} /></Field>
          <Field label="密码"><Input type="password" value={conn.password} onChange={(e) => setConn({ ...conn, password: e.target.value })} /></Field>
          <Field label="数据库名"><Input value={conn.database} onChange={(e) => setConn({ ...conn, database: e.target.value })} /></Field>
          {source !== "dujiaonext" && (
            <Field label="表前缀" hint={`默认：${src.prefix || "（空）"}`}><Input value={conn.prefix} onChange={(e) => setConn({ ...conn, prefix: e.target.value })} /></Field>
          )}
          <div className="grid gap-2 self-end pb-1 text-sm">
            <label className="flex items-center gap-2"><Checkbox checked={conn.ssl} onCheckedChange={(v) => setConn({ ...conn, ssl: !!v })} />使用 SSL 连接</label>
            {source !== "dujiaonext" && <label className="flex items-center gap-2" title="MySQL 8 默认认证方式在非 SSL 连接下需要此选项"><Checkbox checked={conn.allowPublicKeyRetrieval} onCheckedChange={(v) => setConn({ ...conn, allowPublicKeyRetrieval: !!v })} />允许获取服务器公钥（MySQL 8）</label>}
          </div>
          <div className="flex items-end sm:col-span-3">
            <Button variant="outline" onClick={test} disabled={testing || running}>{testing ? <Loader2 className="animate-spin" /> : <PlugZap />}测试连接</Button>
          </div>
          {preview && (
            <div className="grid grid-cols-3 gap-2 sm:col-span-3 sm:grid-cols-6">
              {preview.map((t) => (
                <div key={t.label} className="bg-muted/50 rounded-lg border p-3 text-center">
                  <div className="text-lg font-semibold">{t.count ?? "-"}</div>
                  <div className="text-muted-foreground text-xs">{t.label}</div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      )}

      <Card>
        <CardHeader><CardTitle>迁移选项</CardTitle></CardHeader>
        <CardContent className="grid gap-4">
          <Field label="旧站点地址" hint="用于补全商品图片的相对路径，例如 https://old-shop.example.com"><Input value={options.imageBase} onChange={(e) => setOptions({ ...options, imageBase: e.target.value })} /></Field>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <label className="flex items-center gap-2"><Checkbox checked={options.downloadImages} onCheckedChange={(v) => setOptions({ ...options, downloadImages: !!v })} />下载商品图片到本系统（旧站关闭后仍可显示）</label>
            <label className="flex items-center gap-2"><Checkbox checked={options.orders} onCheckedChange={(v) => setOptions({ ...options, orders: !!v })} />迁移历史订单（买家可继续查询）</label>
            <label className="flex items-center gap-2"><Checkbox checked={options.soldCards} onCheckedChange={(v) => setOptions({ ...options, soldCards: !!v })} />同时迁移已售出的卡密</label>
            {supportsPayments && (
              <label className="flex items-center gap-2"><Checkbox checked={options.payments} onCheckedChange={(v) => setOptions({ ...options, payments: !!v })} />迁移支付配置（易支付 / 支付宝当面付 / Epusdt，导入后默认停用）</label>
            )}
          </div>
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>注意</AlertTitle>
            <AlertDescription>迁移会清空本系统现有的分类、商品、卡密、优惠券{options.orders ? "和订单" : ""}，并保留原系统的商品 ID。迁移完成前请勿关闭本页面。
              {source === "dujiaonext" && " Dujiao-Next 的多规格商品会按规格拆分为多个商品；买家查询密码为单向加密，无法迁移，买家可凭邮箱查询历史订单。"}</AlertDescription>
          </Alert>
          <div className="flex gap-2">
            <Button onClick={run} disabled={running || (localMode ? !dbFile : !conn.host || !conn.database)}>{running ? <Loader2 className="animate-spin" /> : <Play />}开始迁移</Button>
            {running && <Button variant="outline" onClick={() => (stopRef.current = true)}><Square />停止</Button>}
          </div>
        </CardContent>
      </Card>

      {(running || logs.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {done ? <CheckCircle2 className="size-5 text-green-600" /> : running && <Loader2 className="size-5 animate-spin" />}
              {done ? "迁移完成" : `正在迁移：${STEP_LABELS[current] || current}`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress value={progress} />
            <div className="bg-muted/50 h-56 overflow-y-auto rounded-md border p-3 font-mono text-xs leading-relaxed">
              {logs.map((l, i) => <div key={i}>{l}</div>)}
            </div>
            {done && <p className="text-muted-foreground text-sm">请到「支付通道」核对并启用迁移过来的支付配置，并在支付平台将回调地址更新为新地址。</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
