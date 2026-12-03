import { useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Confirm } from "@/components/confirm";
import { Empty, Field, PageHeader } from "@/components/common";
import { api } from "@/lib/api";
import { useAsync } from "@/lib/use-async";

interface Category { id?: number; name: string; icon: string; sort: number; enabled: number | boolean; product_count?: number }

export default function CategoriesPage() {
  const { data, reload } = useAsync(() => api<Category[]>("/api/admin/categories"));
  const [edit, setEdit] = useState<Category | null>(null);

  const save = async () => {
    try {
      await api("/api/admin/categories", { json: edit });
      toast.success("已保存");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  return (
    <div>
      <PageHeader title="商品分类" desc="排序数字越大越靠前" actions={<Button onClick={() => setEdit({ name: "", icon: "", sort: 0, enabled: 1 })}><Plus />新建分类</Button>} />
      <Card className="py-0">
        <Table>
          <TableHeader><TableRow><TableHead>ID</TableHead><TableHead>名称</TableHead><TableHead>商品数</TableHead><TableHead>排序</TableHead><TableHead>状态</TableHead><TableHead className="text-right">操作</TableHead></TableRow></TableHeader>
          <TableBody>
            {data?.map((c) => (
              <TableRow key={c.id}>
                <TableCell>{c.id}</TableCell>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell>{c.product_count}</TableCell>
                <TableCell>{c.sort}</TableCell>
                <TableCell>{c.enabled ? <Badge>启用</Badge> : <Badge variant="outline">停用</Badge>}</TableCell>
                <TableCell className="text-right">
                  <Button size="icon" variant="ghost" onClick={() => setEdit({ ...c })}><Pencil /></Button>
                  <Confirm title="删除该分类？" onConfirm={async () => { await api(`/api/admin/categories/${c.id}`, { method: "DELETE" }); reload(); }}>
                    <Button size="icon" variant="ghost"><Trash2 /></Button>
                  </Confirm>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {data?.length === 0 && <Empty />}
      </Card>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{edit?.id ? "编辑分类" : "新建分类"}</DialogTitle></DialogHeader>
          {edit && (
            <div className="grid gap-4">
              <Field label="名称"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="排序"><Input type="number" value={edit.sort} onChange={(e) => setEdit({ ...edit, sort: Number(e.target.value) })} /></Field>
              <div className="flex items-center gap-3"><Switch checked={!!edit.enabled} onCheckedChange={(v) => setEdit({ ...edit, enabled: v })} />启用</div>
            </div>
          )}
          <DialogFooter><Button onClick={save}>保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
