import { useMemo } from "react";
import { PageBlocks, type Catalog } from "@/components/blocks";
import { api } from "@/lib/api";
import { useSite } from "@/lib/site";
import { parseTheme } from "@/lib/theme";
import { useAsync } from "@/lib/use-async";

export default function HomePage() {
  const { info } = useSite();
  const theme = useMemo(() => parseTheme(info?.site.theme), [info?.site.theme]);
  const { data, loading } = useAsync(() => api<Catalog>("/api/catalog"));
  if (!info) return null;
  return <PageBlocks blocks={theme.blocks} theme={theme} catalog={data} loading={loading} />;
}
