import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowLeft, Check, Copy, ExternalLink, Eye, EyeOff, GripVertical, Laptop, Loader2, Palette, Redo2, RotateCcw, Save, Smartphone, Tablet, Trash2, Undo2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Confirm } from "@/components/confirm";
import { Field, ImageInput, SimpleSelect } from "@/components/common";
import { api } from "@/lib/api";
import { BLOCKS, blockMeta, newBlock, type Block, type BlockType } from "@/lib/blocks";
import { useSite } from "@/lib/site";
import {
  COLOR_PRESETS, DEFAULT_THEME, defaultBlocks, parseTheme, PREVIEW_LAYOUT, PREVIEW_MSG, PREVIEW_READY, PREVIEW_SCROLL, PREVIEW_SELECT, type Theme,
} from "@/lib/theme";
import { cn } from "@/lib/utils";
import { BlockEditor } from "./block-editors";
import { Choice, Toggle } from "./design-controls";

const CONTENT_KEYS = ["site_name", "site_description", "logo", "site_notice", "site_footer"] as const;
type Content = Record<(typeof CONTENT_KEYS)[number], string>;
interface Doc { content: Content; theme: Theme }

const DEVICES = {
  desktop: { width: "100%", icon: Laptop, label: "电脑" },
  tablet: { width: "820px", icon: Tablet, label: "平板" },
  mobile: { width: "390px", icon: Smartphone, label: "手机" },
} as const;

type DragItem = { kind: "palette"; type: BlockType } | { kind: "block"; id: string };
type DropHint = { where: "list"; index: number } | { where: "preview"; index: number; lineY: number };
type Rect = { id: string; top: number; bottom: number };

const isTyping = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
};

/* -------------------------------- 组件库 -------------------------------- */

function PaletteTile({ type, onAdd }: { type: BlockType; onAdd: () => void }) {
  const meta = blockMeta(type)!;
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: `palette:${type}`, data: { kind: "palette", type } satisfies DragItem });
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={onAdd}
      title={`${meta.desc}（拖拽到页面，或点击添加到末尾）`}
      className={cn("hover:border-primary/50 hover:bg-accent flex cursor-grab flex-col items-center gap-1.5 rounded-lg border p-2.5 text-xs transition-colors active:cursor-grabbing", isDragging && "opacity-40")}
    >
      <meta.icon className="text-muted-foreground size-5" />
      {meta.label}
    </button>
  );
}

/* ------------------------------- 页面结构 ------------------------------- */

function LayerItem({ block, selected, onSelect, onToggle, onDuplicate, onRemove }: {
  block: Block; selected: boolean; onSelect: () => void; onToggle: () => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const meta = blockMeta(block.type)!;
  const { setNodeRef, listeners, attributes, transform, transition, isDragging } = useSortable({ id: block.id, data: { kind: "block", id: block.id } satisfies DragItem });
  const title = (block.props.title as string) || "";
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onClick={onSelect}
      className={cn(
        "group bg-background flex cursor-pointer items-center gap-1 rounded-md border py-1.5 pr-1 pl-0.5 text-sm",
        selected ? "border-primary ring-primary ring-1" : "hover:border-primary/40",
        isDragging && "z-10 opacity-50",
        block.hidden && "text-muted-foreground",
      )}
    >
      <span {...listeners} {...attributes} className="text-muted-foreground hover:text-foreground cursor-grab touch-none p-1 active:cursor-grabbing" onClick={(e) => e.stopPropagation()}>
        <GripVertical className="size-4" />
      </span>
      <meta.icon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{meta.label}{title && <span className="text-muted-foreground"> · {title}</span>}</span>
      <div className="flex opacity-0 transition-opacity group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
        <Button size="icon" variant="ghost" className="size-6" title={block.hidden ? "显示" : "隐藏"} onClick={onToggle}>{block.hidden ? <EyeOff /> : <Eye />}</Button>
        <Button size="icon" variant="ghost" className="size-6" title="复制" onClick={onDuplicate}><Copy /></Button>
        <Button size="icon" variant="ghost" className="size-6" title="删除" onClick={onRemove}><Trash2 /></Button>
      </div>
    </div>
  );
}

function LayerList({ children, hint, active }: { children: React.ReactNode; hint: boolean; active: boolean }) {
  const { setNodeRef } = useDroppable({ id: "list" });
  return (
    <div ref={setNodeRef} className={cn("min-h-24 space-y-1.5 rounded-lg p-1 transition-colors", active && "bg-primary/5", hint && "ring-primary/40 ring-1 ring-dashed")}>
      {children}
    </div>
  );
}

function InsertLine() {
  return <div className="bg-primary my-0.5 h-0.5 rounded-full shadow-[0_0_0_2px] shadow-primary/20" />;
}

/* --------------------------------- 预览 --------------------------------- */

function PreviewDrop({ disabled, children }: { disabled: boolean; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "preview", disabled });
  return (
    <div ref={setNodeRef} className={cn("relative size-full", isOver && "ring-primary/50 ring-2")}>
      {children}
    </div>
  );
}

/* --------------------------------- 页面 --------------------------------- */

export default function DesignPage() {
  const { reload: reloadSite } = useSite();
  const frame = useRef<HTMLIFrameElement>(null);
  const [saved, setSaved] = useState<Doc | null>(null);
  const [doc, setDocState] = useState<Doc | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [device, setDevice] = useState<keyof typeof DEVICES>("desktop");
  const [page, setPage] = useState("/");
  const [pages, setPages] = useState<{ value: string; label: string }[]>([{ value: "/", label: "首页" }, { value: "/query", label: "订单查询" }]);
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [drag, setDrag] = useState<DragItem | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);
  const rects = useRef<Rect[]>([]);
  const history = useRef<{ past: Doc[]; future: Doc[]; last: number }>({ past: [], future: [], last: 0 });
  const [, forceHistory] = useState(0);

  useEffect(() => {
    api<Record<string, string>>("/api/admin/settings").then((s) => {
      const content = Object.fromEntries(CONTENT_KEYS.map((k) => [k, s[k] || ""])) as Content;
      const d = { content, theme: parseTheme(s.theme) };
      setDocState(d);
      setSaved(d);
    });
    api<{ id: number; name: string }[]>("/api/admin/products").then((ps) => {
      if (ps[0]) setPages((p) => [p[0], { value: `/product/${ps[0].id}`, label: `商品页（${ps[0].name}）` }, ...p.slice(1)]);
    });
    api<{ id: number; name: string }[]>("/api/admin/categories").then(setCategories);
  }, []);

  /** 修改文档并记录历史（连续输入 500ms 内合并为一步） */
  const setDoc = useCallback((fn: (d: Doc) => Doc) => {
    setDocState((d) => {
      if (!d) return d;
      const next = fn(d);
      const h = history.current;
      if (Date.now() - h.last > 500) {
        h.past = [...h.past.slice(-49), d];
        h.future = [];
      }
      h.last = Date.now();
      forceHistory((x) => x + 1);
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    const h = history.current;
    setDocState((d) => {
      const prev = h.past.pop();
      if (!prev || !d) return d;
      h.future.push(d);
      h.last = 0;
      return prev;
    });
    forceHistory((x) => x + 1);
  }, []);
  const redo = useCallback(() => {
    const h = history.current;
    setDocState((d) => {
      const next = h.future.pop();
      if (!next || !d) return d;
      h.past.push(d);
      h.last = 0;
      return next;
    });
    forceHistory((x) => x + 1);
  }, []);

  const theme = doc?.theme;
  const blocks = theme?.blocks ?? [];
  const setTheme = <K extends keyof Theme>(k: K, v: Theme[K]) => setDoc((d) => ({ ...d, theme: { ...d.theme, [k]: v } }));
  const setContent = (k: keyof Content, v: string) => setDoc((d) => ({ ...d, content: { ...d.content, [k]: v } }));
  const setBlocks = (fn: (b: Block[]) => Block[]) => setDoc((d) => ({ ...d, theme: { ...d.theme, blocks: fn(d.theme.blocks) } }));

  const addBlock = (type: BlockType, index?: number) => {
    const b = newBlock(type);
    setBlocks((bs) => {
      const arr = [...bs];
      arr.splice(index ?? arr.length, 0, b);
      return arr;
    });
    setSelected(b.id);
  };
  const moveTo = (id: string, index: number) =>
    setBlocks((bs) => {
      const from = bs.findIndex((b) => b.id === id);
      if (from < 0) return bs;
      const arr = [...bs];
      const [b] = arr.splice(from, 1);
      arr.splice(from < index ? index - 1 : index, 0, b);
      return arr;
    });
  const removeBlock = (id: string) => {
    setBlocks((bs) => bs.filter((b) => b.id !== id));
    setSelected((s) => (s === id ? null : s));
  };
  const duplicate = (id: string) => {
    const copy = { ...structuredClone(blocks.find((b) => b.id === id)!), id: newBlock("spacer").id };
    setBlocks((bs) => {
      const i = bs.findIndex((b) => b.id === id);
      return [...bs.slice(0, i + 1), copy, ...bs.slice(i + 1)];
    });
    setSelected(copy.id);
  };
  const patchBlock = (id: string, patch: Partial<Block>) => setBlocks((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch } : b)));

  /* ---------------- 与预览 iframe 通信 ---------------- */

  const draft = useMemo(() => (doc ? { ...doc.content, theme: JSON.stringify(doc.theme) } : null), [doc]);
  const push = useCallback(() => {
    if (draft) frame.current?.contentWindow?.postMessage({ type: PREVIEW_MSG, site: draft, selectedId: selected }, location.origin);
  }, [draft, selected]);
  useEffect(push, [push]);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === PREVIEW_READY) push();
      else if (e.data?.type === PREVIEW_SELECT) setSelected(e.data.id);
      else if (e.data?.type === PREVIEW_LAYOUT) rects.current = e.data.rects;
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [push]);
  useEffect(() => {
    rects.current = [];
  }, [page]);

  /* ---------------- 快捷键 ---------------- */

  const dirty = !!saved && !!doc && JSON.stringify(saved) !== JSON.stringify(doc);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping()) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        removeBlock(selected);
      } else if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  /* ---------------- 拖拽 ---------------- */

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // 指针在预览区时只认预览区；在结构列表内按最近的条目计算
  const collision: CollisionDetection = (args) => {
    const within = pointerWithin(args);
    const prev = within.find((c) => c.id === "preview");
    if (prev) return [prev];
    if (!within.length) return [];
    return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.id !== "preview") });
  };

  const pointerY = (e: DragMoveEvent | DragEndEvent) => {
    const a = e.activatorEvent as PointerEvent | KeyboardEvent;
    return ("clientY" in a ? a.clientY : 0) + e.delta.y;
  };

  const computeHint = (e: DragMoveEvent | DragEndEvent): DropHint | null => {
    const over = e.over;
    if (!over) return null;
    const y = pointerY(e);
    if (over.id === "preview") {
      const fr = frame.current?.getBoundingClientRect();
      if (!fr) return null;
      const yy = y - fr.top;
      const rs = rects.current;
      const i = rs.findIndex((r) => yy < (r.top + r.bottom) / 2);
      const index = i === -1 ? blocks.length : blocks.findIndex((b) => b.id === rs[i].id);
      const lineY = !rs.length ? 24 : i === -1 ? rs[rs.length - 1].bottom + 12 : rs[i].top - 12;
      // 靠近边缘时滚动预览
      if (yy < 60) frame.current?.contentWindow?.postMessage({ type: PREVIEW_SCROLL, dy: -30 }, location.origin);
      else if (yy > fr.height - 60) frame.current?.contentWindow?.postMessage({ type: PREVIEW_SCROLL, dy: 30 }, location.origin);
      return { where: "preview", index: index < 0 ? blocks.length : index, lineY: Math.min(Math.max(lineY, 4), fr.height - 4) };
    }
    if (over.id === "list") return { where: "list", index: blocks.length };
    const i = blocks.findIndex((b) => b.id === over.id);
    if (i < 0) return null;
    return { where: "list", index: y > over.rect.top + over.rect.height / 2 ? i + 1 : i };
  };

  const onDragStart = (e: DragStartEvent) => setDrag(e.active.data.current as DragItem);
  const onDragMove = (e: DragMoveEvent) => setHint(computeHint(e));
  const onDragEnd = (e: DragEndEvent) => {
    const item = e.active.data.current as DragItem;
    const h = computeHint(e);
    if (item.kind === "palette") {
      if (h) addBlock(item.type, h.index);
    } else if (h?.where === "preview") {
      moveTo(item.id, h.index);
    } else if (e.over && e.over.id !== item.id) {
      const from = blocks.findIndex((b) => b.id === item.id);
      const to = e.over.id === "list" ? blocks.length - 1 : blocks.findIndex((b) => b.id === e.over!.id);
      if (from >= 0 && to >= 0) setBlocks((bs) => arrayMove(bs, from, to));
    }
    setDrag(null);
    setHint(null);
  };

  if (!doc || !theme) return null;

  const save = async () => {
    setSaving(true);
    try {
      await api("/api/admin/settings", { json: draft });
      setSaved(doc);
      reloadSite();
      toast.success("装修已发布");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const selectedBlock = blocks.find((b) => b.id === selected) || null;
  const dragMeta = drag?.kind === "palette" ? blockMeta(drag.type) : drag ? blockMeta(blocks.find((b) => b.id === drag.id)?.type || "") : null;
  const paletteHintIndex = drag?.kind === "palette" && hint?.where === "list" ? hint.index : -1;

  return (
    <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd}
      onDragCancel={() => { setDrag(null); setHint(null); }}>
      <div className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col md:-m-6">
        {/* 顶栏 */}
        <div className="bg-background flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <div className="flex items-center gap-2">
            <h1 className="font-semibold">商城装修</h1>
            {dirty && <Badge variant="secondary">未发布</Badge>}
          </div>
          <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" title="撤销 (⌘Z)" disabled={!history.current.past.length} onClick={undo}><Undo2 /></Button>
            <Button size="icon" variant="ghost" title="重做 (⇧⌘Z)" disabled={!history.current.future.length} onClick={redo}><Redo2 /></Button>
            <Button size="sm" variant="ghost" disabled={!dirty} onClick={() => saved && setDoc(() => saved)}><RotateCcw />放弃修改</Button>
            <Button size="sm" onClick={save} disabled={!dirty || saving}>{saving ? <Loader2 className="animate-spin" /> : <Save />}发布</Button>
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[264px_1fr_300px] lg:overflow-hidden">
          {/* 左：组件库 + 页面结构 */}
          <aside className="bg-background space-y-5 overflow-y-auto border-r p-4">
            <div>
              <h2 className="text-muted-foreground mb-2 text-xs font-medium">组件库 · 拖到页面中</h2>
              <div className="grid grid-cols-3 gap-2">
                {BLOCKS.map((b) => <PaletteTile key={b.type} type={b.type} onAdd={() => addBlock(b.type)} />)}
              </div>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-muted-foreground text-xs font-medium">首页结构 · 拖动排序</h2>
                <Confirm title="恢复默认的首页组件？" onConfirm={() => setBlocks(() => defaultBlocks())}>
                  <button className="text-muted-foreground hover:text-foreground text-xs">恢复默认</button>
                </Confirm>
              </div>
              <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                <LayerList hint={drag?.kind === "palette"} active={paletteHintIndex >= 0}>
                  {blocks.map((b, i) => (
                    <div key={b.id}>
                      {paletteHintIndex === i && <InsertLine />}
                      <LayerItem block={b} selected={selected === b.id} onSelect={() => setSelected(b.id)} onToggle={() => patchBlock(b.id, { hidden: !b.hidden })}
                        onDuplicate={() => duplicate(b.id)} onRemove={() => removeBlock(b.id)} />
                    </div>
                  ))}
                  {paletteHintIndex === blocks.length && <InsertLine />}
                  {!blocks.length && <p className="text-muted-foreground py-6 text-center text-xs">把组件拖到这里</p>}
                </LayerList>
              </SortableContext>
            </div>
          </aside>

          {/* 中：实时预览 */}
          <section className="bg-muted/40 flex min-h-[640px] min-w-0 flex-col lg:min-h-0">
            <div className="bg-background flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
              <SimpleSelect className="w-52" value={page} onChange={setPage} options={pages} />
              <div className="flex items-center gap-2">
                <ToggleGroup type="single" variant="outline" size="sm" value={device} onValueChange={(v) => v && setDevice(v as keyof typeof DEVICES)}>
                  {Object.entries(DEVICES).map(([k, d]) => <ToggleGroupItem key={k} value={k} title={d.label}><d.icon /></ToggleGroupItem>)}
                </ToggleGroup>
                <Button size="sm" variant="ghost" asChild title="新窗口打开（已发布版本）"><a href={page} target="_blank"><ExternalLink /></a></Button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 justify-center overflow-auto p-4">
              <Card className="h-full overflow-hidden p-0 transition-[width] duration-300" style={{ width: DEVICES[device].width, maxWidth: "100%" }}>
                <PreviewDrop disabled={page !== "/"}>
                  <iframe key={page} ref={frame} src={`${page}?__preview=1`} title="预览" onLoad={push}
                    className="size-full min-h-[480px] border-0" style={{ pointerEvents: drag ? "none" : undefined }} />
                  {hint?.where === "preview" && (
                    <div className="pointer-events-none absolute inset-x-3 z-10" style={{ top: hint.lineY }}>
                      <div className="bg-primary h-1 rounded-full shadow-lg" />
                      <span className="bg-primary text-primary-foreground absolute -top-3 left-1/2 -translate-x-1/2 rounded px-2 py-0.5 text-xs">放在这里</span>
                    </div>
                  )}
                  {drag && page !== "/" && (
                    <div className="bg-background/70 text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center text-sm">切换到首页后可拖入组件</div>
                  )}
                </PreviewDrop>
              </Card>
            </div>
          </section>

          {/* 右：属性面板 */}
          <aside className="bg-background overflow-y-auto border-l">
            {selectedBlock ? (
              <div>
                <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Button size="icon" variant="ghost" className="size-7" onClick={() => setSelected(null)} title="返回全局风格"><ArrowLeft /></Button>
                    <span className="font-medium">{blockMeta(selectedBlock.type)?.label}</span>
                  </div>
                  <div className="flex">
                    <Button size="icon" variant="ghost" className="size-7" title={selectedBlock.hidden ? "显示" : "隐藏"} onClick={() => patchBlock(selectedBlock.id, { hidden: !selectedBlock.hidden })}>
                      {selectedBlock.hidden ? <EyeOff /> : <Eye />}
                    </Button>
                    <Button size="icon" variant="ghost" className="size-7" title="复制" onClick={() => duplicate(selectedBlock.id)}><Copy /></Button>
                    <Button size="icon" variant="ghost" className="size-7" title="删除" onClick={() => removeBlock(selectedBlock.id)}><Trash2 /></Button>
                  </div>
                </div>
                <div className="space-y-4 p-4">
                  <BlockEditor block={selectedBlock} categories={categories} onChange={(props) => patchBlock(selectedBlock.id, { props })} />
                </div>
              </div>
            ) : (
              <GlobalStyle doc={doc} setTheme={setTheme} setContent={setContent} />
            )}
          </aside>
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {dragMeta && (
          <div className="bg-background border-primary flex items-center gap-2 rounded-md border px-3 py-2 text-sm shadow-lg">
            <dragMeta.icon className="size-4" />{dragMeta.label}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

/* ------------------------------- 全局风格 ------------------------------- */

function GlobalStyle({ doc, setTheme, setContent }: {
  doc: Doc; setTheme: <K extends keyof Theme>(k: K, v: Theme[K]) => void; setContent: (k: keyof Content, v: string) => void;
}) {
  const { theme, content } = doc;
  return (
    <div>
      <div className="flex items-center gap-2 border-b px-4 py-3 font-medium"><Palette className="size-4" />全局风格</div>
      <div className="space-y-5 p-4">
        <p className="text-muted-foreground text-xs">在预览或左侧结构中点击组件可编辑该组件</p>
        <Field label="主题色">
          <div className="grid grid-cols-4 gap-1.5">
            {COLOR_PRESETS.map((c) => (
              <button key={c.name} onClick={() => setTheme("primary", c.value)} title={c.name}
                className={cn("flex flex-col items-center gap-1 rounded-md border p-1.5 text-[10px]", theme.primary === c.value ? "border-primary ring-primary ring-1" : "hover:bg-accent")}>
                <span className="flex size-5 items-center justify-center rounded-full" style={{ background: c.value || "#171717" }}>
                  {theme.primary === c.value && <Check className="size-3 text-white" />}
                </span>
                {c.name}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input type="color" className="h-9 w-12 cursor-pointer rounded border bg-transparent" value={theme.primary || "#171717"} onChange={(e) => setTheme("primary", e.target.value)} />
            <Input value={theme.primary} placeholder="#RRGGBB" onChange={(e) => setTheme("primary", e.target.value.trim())} />
          </div>
        </Field>
        <Field label="外观">
          <Choice value={theme.mode} onChange={(v) => setTheme("mode", v)} options={[{ value: "light", label: "浅色" }, { value: "dark", label: "深色" }, { value: "auto", label: "跟随系统" }]} />
        </Field>
        <Field label={`圆角（${theme.radius.toFixed(2)}rem）`}>
          <Slider min={0} max={1.25} step={0.125} value={[theme.radius]} onValueChange={([v]) => setTheme("radius", v)} />
        </Field>
        <Field label="价格颜色">
          <Choice value={theme.priceColor} onChange={(v) => setTheme("priceColor", v)} options={[{ value: "red", label: "醒目红" }, { value: "primary", label: "主题色" }]} />
        </Field>
        <div className="space-y-3">
          <Toggle label="商品显示库存" checked={theme.showStock} onChange={(v) => setTheme("showStock", v)} />
          <Toggle label="商品显示销量" checked={theme.showSales} onChange={(v) => setTheme("showSales", v)} />
          <Toggle label="显示发货方式角标" checked={theme.showBadge} onChange={(v) => setTheme("showBadge", v)} />
        </div>
        <Field label="站点名称"><Input value={content.site_name} onChange={(e) => setContent("site_name", e.target.value)} /></Field>
        <Field label="副标题"><Input value={content.site_description} onChange={(e) => setContent("site_description", e.target.value)} /></Field>
        <Field label="Logo"><ImageInput value={content.logo} onChange={(v) => setContent("logo", v)} /></Field>
        <Field label="默认公告（HTML）"><Textarea rows={3} value={content.site_notice} onChange={(e) => setContent("site_notice", e.target.value)} /></Field>
        <Field label="页脚（HTML）"><Textarea rows={2} value={content.site_footer} onChange={(e) => setContent("site_footer", e.target.value)} /></Field>
        <Field label="自定义 CSS" hint="仅作用于前台商城">
          <Textarea rows={6} className="font-mono text-xs" value={theme.customCss} placeholder={"body {\n  background: #f8fafc;\n}"} onChange={(e) => setTheme("customCss", e.target.value)} />
        </Field>
        <Button variant="outline" className="w-full" onClick={() => (Object.keys(DEFAULT_THEME) as (keyof Theme)[]).forEach((k) => k !== "blocks" && setTheme(k, DEFAULT_THEME[k]))}>
          <RotateCcw />恢复默认风格
        </Button>
      </div>
    </div>
  );
}
