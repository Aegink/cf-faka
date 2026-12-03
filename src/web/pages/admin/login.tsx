import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/common";
import { api, setAdminToken } from "@/lib/api";

export default function LoginPage() {
  const navigate = useNavigate();
  const [needSetup, setNeedSetup] = useState<boolean | null>(null);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<{ needSetup: boolean }>("/api/admin/setup-status").then((r) => setNeedSetup(r.needSetup)).catch(() => setNeedSetup(false));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needSetup && password !== confirm) return toast.error("两次输入的密码不一致");
    setLoading(true);
    try {
      const r = await api<{ token: string }>(needSetup ? "/api/admin/setup" : "/api/admin/login", { json: { username, password } });
      setAdminToken(r.token);
      navigate("/admin", { replace: true });
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-muted/30 flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <ShieldCheck className="mx-auto mb-2 size-10" />
          <CardTitle className="text-xl">{needSetup ? "初始化管理员" : "管理员登录"}</CardTitle>
          <CardDescription>{needSetup ? "首次使用，请创建管理员账号" : "登录到发卡系统后台"}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit}>
            <Field label="用户名"><Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" /></Field>
            <Field label="密码"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={needSetup ? "new-password" : "current-password"} /></Field>
            {needSetup && <Field label="确认密码"><Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></Field>}
            <Button className="w-full" disabled={loading || needSetup === null}>
              {loading && <Loader2 className="animate-spin" />}
              {needSetup ? "创建并登录" : "登录"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
