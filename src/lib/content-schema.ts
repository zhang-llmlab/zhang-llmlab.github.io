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
  "具身智能"
] as const;

export const SERIES = [
  "langgraph",
  "pytorch",
  "ml-basics",
  "agent-dev",
  "skills",
  "harness",
  "nginx",
  "embodied-ai"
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

/** 保存前校验，返回错误列表（空数组 = 通过）。规则与 config.ts zod schema 对齐。 */
export function validateFrontmatter(collection: CollectionName, fm: FM): string[] {
  const errs: string[] = [];
  if (typeof fm.title !== "string" || !fm.title.trim()) errs.push("title 必填且非空");
  if (collection !== "projects") {
    if (typeof fm.pubDate !== "string" || !DATE_RE.test(fm.pubDate)) errs.push("pubDate 必须是 YYYY-MM-DD");
  }
  if (fm.updatedDate !== undefined && !DATE_RE.test(String(fm.updatedDate))) errs.push("updatedDate 必须是 YYYY-MM-DD");
  if (fm.draft !== undefined && typeof fm.draft !== "boolean") errs.push("draft 必须是布尔值");
  if (collection === "posts") {
    if (!CATEGORIES.includes(fm.category)) errs.push(`category 必须是 8 个枚举之一：${CATEGORIES.join("/")}`);
    const hasSeries = fm.series !== undefined && fm.series !== "";
    const hasOrder = fm.seriesOrder !== undefined && fm.seriesOrder !== null;
    if (hasSeries !== hasOrder) errs.push("series 和 seriesOrder 必须同时存在或同时缺失");
    if (hasSeries && !SERIES.includes(fm.series)) errs.push("series 不在枚举内");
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