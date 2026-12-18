// 纯校验模块：zod schema（config.ts）、admin Function、lint 脚本三处共用。
// 不依赖 astro:content / Node API，可在 Cloudflare workerd 中运行。

export const CATEGORIES = [
  "机器学习",
  "深度学习",
  "LLM 应用",
  "Agent 框架",
  "Agent 工程",
  "强化学习",
  "工具与笔记",
  "具身智能",
  "GPU硬件基础"
] as const;

export const SERIES = [
  "langgraph",
  "pytorch",
  "ml-basics",
  "agent-dev",
  "skills",
  "harness",
  "nginx",
  "embodied-ai",
  "gpu"
] as const;

export const NOTE_SUBJECTS = ["机器学习", "深度学习", "系统", "工具", "数学", "其他"] as const;

export const LEVELS = ["beginner", "intermediate", "advanced"] as const;

export const COLLECTIONS = ["posts", "notes", "gated", "projects"] as const;
export type CollectionName = (typeof COLLECTIONS)[number];

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IMAGE_EXT = /\.(png|jpe?g|gif|svg|webp|avif)$/i;
const CONTENT_ROOTS = COLLECTIONS.map((c) => `src/content/${c}/`);

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

/** admin API 路径白名单：只允许四种集合的 mdx/图片 + public/covers 图片 */
export function isAllowedContentPath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("..") || path.includes("\\")) return false;
  const segs = path.split("/");
  if (segs.some((s) => !s || s.startsWith("_") || s.startsWith("."))) return false;
  if (path.startsWith("public/covers/")) return IMAGE_EXT.test(path);
  if (!CONTENT_ROOTS.some((r) => path.startsWith(r))) return false;
  return path.endsWith(".mdx") || IMAGE_EXT.test(path);
}

export function collectionOfPath(path: string): CollectionName | null {
  for (const c of COLLECTIONS) {
    if (path.startsWith(`src/content/${c}/`)) return c;
  }
  return null;
}

type FM = Record<string, any>;

/** 保存前校验，返回错误列表（空数组 = 通过）。规则与 config.ts zod schema 对齐。
 *  extra：本次保存拟新增的分类/系列（同 commit 扩枚举），校验时临时放行。 */
export function validateFrontmatter(
  collection: CollectionName,
  fm: FM,
  extra?: { categories?: readonly string[]; series?: readonly string[] }
): string[] {
  const errs: string[] = [];
  const cats = extra?.categories?.length ? [...CATEGORIES, ...extra.categories] : CATEGORIES;
  const series = extra?.series?.length ? [...SERIES, ...extra.series] : SERIES;
  if (typeof fm.title !== "string" || !fm.title.trim()) errs.push("title 必填且非空");
  if (collection !== "projects") {
    if (typeof fm.pubDate !== "string" || !DATE_RE.test(fm.pubDate)) errs.push("pubDate 必须是 YYYY-MM-DD");
  }
  if (fm.updatedDate !== undefined && !DATE_RE.test(String(fm.updatedDate))) errs.push("updatedDate 必须是 YYYY-MM-DD");
  if (fm.draft !== undefined && typeof fm.draft !== "boolean") errs.push("draft 必须是布尔值");
  if (collection === "posts") {
    if (!cats.includes(fm.category)) errs.push(`category 必须是枚举之一：${cats.join("/")}`);
    const hasSeries = fm.series !== undefined && fm.series !== "";
    const hasOrder = fm.seriesOrder !== undefined && fm.seriesOrder !== null;
    if (hasSeries !== hasOrder) errs.push("series 和 seriesOrder 必须同时存在或同时缺失");
    if (hasSeries && !series.includes(fm.series)) errs.push("series 不在枚举内");
    if (hasOrder && (!Number.isInteger(fm.seriesOrder) || fm.seriesOrder < 1)) errs.push("seriesOrder 必须是正整数");
    if (fm.level !== undefined && !LEVELS.includes(fm.level)) errs.push("level 不在枚举内");
  }
  if (collection === "notes" && !NOTE_SUBJECTS.includes(fm.subject)) {
    errs.push(`subject 必须是 6 个枚举之一：${NOTE_SUBJECTS.join("/")}`);
  }
  if (collection === "projects" && fm.links) {
    for (const k of ["demo", "github", "writeup"]) {
      const v = fm.links[k];
      if (v !== undefined && v !== "" && !/^https?:\/\/\S+$/.test(String(v))) errs.push(`links.${k} 必须是 URL`);
    }
  }
  return errs;
}

/** 系列内下一编号 = 当前最大 + 1（lint 保证连号，故等价于 length+1） */
export function nextSeriesOrder(orders: number[]): number {
  return orders.length ? Math.max(...orders) + 1 : 1;
}

/** posts 系列编号维护计划（纯函数，save.ts 调用）：
 *  - 填了 series 但缺 seriesOrder（编辑旧文新增系列）→ 分配该系列最大编号+1
 *  - 编辑时切换系列 → 在新系列重新取号
 *  - 离开原系列（清空/切换）→ 原系列剩余文章重新连号（lint 要求 1..N）
 *  posts 为仓库中其他 posts 文章（不含本文）的 frontmatter。 */
export function planSeriesMaintenance(
  oldFm: FM,
  fm: FM,
  isNew: boolean,
  posts: { path: string; fm: FM }[]
): { assignOrder: number | null; renumber: { path: string; order: number }[] } {
  const oldSeries = typeof oldFm.series === "string" && oldFm.series ? oldFm.series : null;
  const newSeries = typeof fm.series === "string" && fm.series ? fm.series : null;
  const needAssign = !!newSeries && (fm.seriesOrder == null || (!isNew && newSeries !== oldSeries));
  const leftOld = !!oldSeries && oldSeries !== newSeries;
  let assignOrder: number | null = null;
  const renumber: { path: string; order: number }[] = [];
  if (needAssign) {
    const orders = posts
      .filter((e) => e.fm.series === newSeries && Number.isInteger(e.fm.seriesOrder))
      .map((e) => e.fm.seriesOrder);
    assignOrder = nextSeriesOrder(orders);
  }
  if (leftOld) {
    const remaining = posts
      .filter((e) => e.fm.series === oldSeries && Number.isInteger(e.fm.seriesOrder))
      .sort((a, b) => a.fm.seriesOrder - b.fm.seriesOrder);
    remaining.forEach((e, i) => {
      if (e.fm.seriesOrder !== i + 1) renumber.push({ path: e.path, order: i + 1 });
    });
  }
  return { assignOrder, renumber };
}

export function buildContentPath(
  collection: CollectionName,
  opts: { slug: string; series?: string; seriesOrder?: number }
): string {
  if (collection === "posts" && opts.series) {
    const nn = String(opts.seriesOrder).padStart(2, "0");
    return `src/content/posts/${opts.series}/${nn}-${opts.slug}.mdx`;
  }
  if (collection === "posts") return `src/content/posts/misc/${opts.slug}.mdx`;
  return `src/content/${collection}/${opts.slug}.mdx`;
}

/** 图片仓库路径 → 相对 mdx 的引用（./<文章同名子目录>/<file>） */
export function relativeImageRef(mdxPath: string, imagePath: string): string {
  const dir = mdxPath.slice(0, mdxPath.lastIndexOf("/") + 1);
  return "./" + imagePath.slice(dir.length);
}

/** 标题 → slug 建议：取英文/数字词 kebab 拼接；纯中文标题回退 <collection>-<日期>-<随机> */
export function suggestSlug(title: string, collection: string, ymd: string, rand: string): string {
  const words = (title.toLowerCase().match(/[a-z0-9]+/g) ?? []).slice(0, 6);
  const base = words.join("-").slice(0, 60).replace(/-+$/, "");
  if (base.length >= 3) return base;
  return `${collection}-${ymd}-${rand}`;
}

/** fm 中超出枚举的值（新分类/新系列），供保存时同 commit 扩枚举 */
export function taxonomyAdditions(fm: FM): { categories: string[]; series: string[] } {
  const categories =
    typeof fm.category === "string" && fm.category.trim() && !CATEGORIES.includes(fm.category)
      ? [fm.category]
      : [];
  const series =
    typeof fm.series === "string" && fm.series.trim() && !SERIES.includes(fm.series) ? [fm.series] : [];
  return { categories, series };
}

/** 向 content-schema.ts 源码的枚举数组插入新值；结构不匹配返回 null（拒绝自动改）。重复值跳过。 */
export function extendEnumSource(
  src: string,
  name: "CATEGORIES" | "SERIES",
  values: string[]
): string | null {
  const re = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const;`);
  const m = src.match(re);
  if (!m) return null;
  const add = values.filter((v) => v && !m[1].includes(JSON.stringify(v)));
  if (!add.length) return src;
  const body =
    m[1].replace(/\s+$/, "") + ",\n" + add.map((v) => `  ${JSON.stringify(v)}`).join(",\n") + "\n";
  return (
    src.slice(0, m.index!) +
    `export const ${name} = [` +
    body +
    "] as const;" +
    src.slice(m.index! + m[0].length)
  );
}

/** 向 series-meta.ts 的 SERIES_META 插入新系列显示标题；结构不匹配返回 null（拒绝自动改）。
 *  已存在的系列跳过（不覆盖人工维护的标题/描述）。 */
export function extendSeriesMetaSource(
  src: string,
  slug: string,
  meta: { title: string; description?: string }
): string | null {
  const re = /export const SERIES_META: Record<string, SeriesMetaEntry> = \{([\s\S]*?)\n\};/;
  const m = src.match(re);
  if (!m) return null;
  const keyRe = new RegExp(`(^|\\n)\\s*(?:${JSON.stringify(slug)}|${slug})\\s*:`);
  if (keyRe.test(m[1])) return src;
  const desc = meta.description?.trim();
  const entry =
    `  ${JSON.stringify(slug)}: {\n    title: ${JSON.stringify(meta.title)}` +
    (desc ? `,\n    description: ${JSON.stringify(desc)}` : "") +
    "\n  }";
  const body = m[1].replace(/\s+$/, "") + ",\n" + entry + "\n";
  return (
    src.slice(0, m.index!) +
    "export const SERIES_META: Record<string, SeriesMetaEntry> = {" +
    body +
    "};" +
    src.slice(m.index! + m[0].length)
  );
}

/** 解析枚举数组源码为值列表；结构不匹配返回 null。 */
export function parseEnumSource(src: string, name: "CATEGORIES" | "SERIES"): string[] | null {
  const m = src.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const;`));
  if (!m) return null;
  const vals: string[] = [];
  for (const item of m[1].split(",")) {
    const t = item.trim();
    if (!t) continue;
    if (!/^"(?:[^"\\]|\\.)*"$/.test(t)) return null;
    vals.push(JSON.parse(t));
  }
  return vals;
}

/** 以给定值列表重写枚举数组（增/删/改名共用）；结构不匹配返回 null。 */
export function rewriteEnumSource(
  src: string,
  name: "CATEGORIES" | "SERIES",
  values: string[]
): string | null {
  const re = new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const;`);
  const m = src.match(re);
  if (!m) return null;
  const body = values.map((v) => `  ${JSON.stringify(v)}`).join(",\n") + "\n";
  return (
    src.slice(0, m.index!) +
    `export const ${name} = [` +
    body +
    "] as const;" +
    src.slice(m.index! + m[0].length)
  );
}

export interface SeriesMetaLike {
  slug: string;
  title: string;
  description?: string;
}

/** 解析 SERIES_META 对象源码为条目列表；任何条目格式漂移返回 null（拒绝自动改）。 */
export function parseSeriesMetaSource(src: string): SeriesMetaLike[] | null {
  const m = src.match(/export const SERIES_META: Record<string, SeriesMetaEntry> = \{([\s\S]*?)\n\};/);
  if (!m) return null;
  const body = m[1];
  const entries: SeriesMetaLike[] = [];
  const re = new RegExp(
    "(?:^|\\n)  (?:\"([a-z0-9-]+)\"|([a-z0-9-]+)): \\{\\n([\\s\\S]*?)\\n  \\}(,?)(?=\\n|$)",
    "g"
  );
  let last = 0;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(body))) {
    if (body.slice(last, mm.index).trim()) return null;
    const inner = mm[3];
    const t = inner.match(/^    title: (".*"),?$/m);
    const d = inner.match(/^    description: (".*"),?$/m);
    const lines = inner.split("\n").filter((l) => l.trim());
    if (!t || lines.length !== (d ? 2 : 1)) return null;
    entries.push({
      slug: mm[1] ?? mm[2],
      title: JSON.parse(t[1]),
      description: d ? JSON.parse(d[1]) : undefined
    });
    last = re.lastIndex;
  }
  if (body.slice(last).trim()) return null;
  return entries;
}

/** 以给定条目列表重写 SERIES_META 对象（增/删/改/改名共用）；结构不匹配返回 null。 */
export function rewriteSeriesMetaSource(src: string, entries: SeriesMetaLike[]): string | null {
  const re = /export const SERIES_META: Record<string, SeriesMetaEntry> = \{[\s\S]*?\n\};/;
  const m = src.match(re);
  if (!m) return null;
  const body = entries
    .map(
      (e) =>
        `  ${JSON.stringify(e.slug)}: {\n    title: ${JSON.stringify(e.title)}` +
        (e.description ? `,\n    description: ${JSON.stringify(e.description)}` : "") +
        "\n  }"
    )
    .join(",\n");
  return (
    src.slice(0, m.index!) +
    "export const SERIES_META: Record<string, SeriesMetaEntry> = {\n" +
    body +
    "\n};" +
    src.slice(m.index! + m[0].length)
  );
}