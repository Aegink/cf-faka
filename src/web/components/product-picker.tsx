import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface PickerProduct {
  id: number;
  name: string;
  category_name?: string;
}

/**
 * 商品选择：不选 = 全部商品；可选择单个或多个商品
 */
export function ProductPicker({ products, value, onChange }: { products: PickerProduct[]; value: number[]; onChange: (ids: number[]) => void }) {
  const [mode, setMode] = useState<"all" | "some">(value.length ? "some" : "all");
  const [kw, setKw] = useState("");
  const list = useMemo(() => products.filter((p) => !kw || p.name.includes(kw) || (p.category_name || "").includes(kw)), [products, kw]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const toggle = (id: number, on: boolean) => onChange(on ? [...value, id] : value.filter((x) => x !== id));

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {([["all", "全部商品"], ["some", "指定商品"]] as const).map(([m, label]) => (
          <button key={m} type="button" onClick={() => { setMode(m); if (m === "all") onChange([]); }}
            className={cn("rounded-md border px-3 py-1.5 text-sm transition-colors", mode === m ? "border-primary bg-primary/5 ring-primary ring-1" : "hover:bg-accent")}>
            {label}
          </button>
        ))}
      </div>
      {mode === "some" && (
        <div className="rounded-md border">
          {value.length > 0 && (
            <div className="flex flex-wrap gap-1 border-b p-2">
              {value.map((id) => (
                <Badge key={id} variant="secondary" className="gap-1 pr-1">
                  {byId.get(id)?.name || `#${id}`}
                  <button type="button" className="hover:bg-muted-foreground/20 rounded" onClick={() => toggle(id, false)}><X className="size-3" /></button>
                </Badge>
              ))}
            </div>
          )}
          <div className="relative border-b">
            <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input className="h-8 border-0 pl-8 shadow-none focus-visible:ring-0" placeholder="搜索商品" value={kw} onChange={(e) => setKw(e.target.value)} />
          </div>
          <div className="max-h-48 overflow-y-auto p-1">
            {list.map((p) => (
              <label key={p.id} className="hover:bg-accent flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm">
                <Checkbox checked={value.includes(p.id)} onCheckedChange={(v) => toggle(p.id, !!v)} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.category_name && <span className="text-muted-foreground shrink-0 text-xs">{p.category_name}</span>}
              </label>
            ))}
            {!list.length && <p className="text-muted-foreground py-4 text-center text-xs">没有匹配的商品</p>}
          </div>
          <p className="text-muted-foreground border-t px-2 py-1.5 text-xs">已选 {value.length} 个{value.length === 0 && "（未选择时等同于全部商品）"}</p>
        </div>
      )}
    </div>
  );
}
