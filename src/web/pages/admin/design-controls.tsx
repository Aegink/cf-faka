import type { ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/** 单选按钮组 */
export function Choice<T extends string | number>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  return (
    <ToggleGroup type="single" variant="outline" className="w-full" value={String(value)}
      onValueChange={(v) => v && onChange(options.find((o) => String(o.value) === v)!.value)}>
      {options.map((o) => (
        <ToggleGroupItem key={String(o.value)} value={String(o.value)} className="flex-1 px-1 text-xs">{o.label}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      {label}
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}
