// 专题管理 API：GET 列表（含文章数），POST 增/删/改/改名。
// 所有变更（枚举 + SERIES_META + 受影响文章）在同一次原子 commit 提交。
import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { parseFrontmatter, stringifyFrontmatter } from "../../../src/lib/frontmatter";
import {
  isValidSlug,
  parseEnumSource,
  rewriteEnumSource,
  parseSeriesMetaSource,
  rewriteSeriesMetaSource
} from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

const SCHEMA_PATH = "src/lib/content-schema.ts";
const META_PATH = "src/lib/series-meta.ts";

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}

/** 扫描 posts  frontmatter（batch 8），返回 path/fm/body */
async function scanPosts(gh: ReturnType<typeof githubEnv>) {
  const tree = await listTree(gh);
  const postPaths = tree.filter(
    (t) =>
      t.type === "blob" &&
      t.path.endsWith(".mdx") &&
      t.path.startsWith("src/content/posts/") &&
      !t.path.split("/").some((s) => s.startsWith("_") || s.startsWith("."))
  );
  const entries: { path: string; fm: Record<string, any>; body: string }[] = [];
  for (let i = 0; i < postPaths.length; i += 8) {
    const batch = await Promise.all(
      postPaths.slice(i, i + 8).map(async (t) => {
        const f = await getFile(gh, t.path);
        const parsed = parseFrontmatter(f.content);
        return { path: t.path, fm: parsed?.data ?? {}, body: parsed?.body ?? "" };
      })
    );
    entries.push(...batch);
  }
  return entries;
}

export const onRequestGet: PagesFunction<AdminEnv> = async ({ env }) => {
  try {
    const gh = githubEnv(env);
    const schemaSrc = (await getFile(gh, SCHEMA_PATH)).content;
    const metaSrc = (await getFile(gh, META_PATH)).content;
    const enumVals = parseEnumSource(schemaSrc, "SERIES");
    const metaEntries = parseSeriesMetaSource(metaSrc);
    if (enumVals === null || metaEntries === null) {
      return jsonError("枚举/series-meta 源码结构已变化，无法解析；请在本地维护", 502);
    }
    const posts = await scanPosts(gh);
    const counts = new Map<string, number>();
    for (const p of posts) {
      if (typeof p.fm.series === "string" && p.fm.series) {
        counts.set(p.fm.series, (counts.get(p.fm.series) ?? 0) + 1);
      }
    }
    const metaBySlug = new Map(metaEntries.map((e) => [e.slug, e]));
    const slugs = [...enumVals, ...metaEntries.map((e) => e.slug).filter((s) => !enumVals.includes(s))];
    const series = slugs.map((slug) => ({
      slug,
      title: metaBySlug.get(slug)?.title ?? "",
      description: metaBySlug.get(slug)?.description ?? "",
      count: counts.get(slug) ?? 0
    }));
    return Response.json({ series }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return jsonError(err.message, 502);
  }
};

export const onRequestPost: PagesFunction<AdminEnv> = async ({ env, request }) => {
  let payload: any;
  try {
    payload = await request.json();
  } catch {
    return jsonError("invalid JSON", 400);
  }
  const { action, slug, newSlug } = payload ?? {};
  const title = typeof payload?.title === "string" ? payload.title.trim() : "";
  const description = typeof payload?.description === "string" ? payload.description.trim() : "";
  if (!["create", "update", "delete"].includes(action)) return jsonError("unknown action", 400);
  if (typeof slug !== "string" || !isValidSlug(slug)) return jsonError("slug 必须是英文 kebab-case", 400);
  if (title.length > 40) return jsonError("系列显示标题过长（≤40 字）", 400);
  if (description.length > 200) return jsonError("系列描述过长（≤200 字）", 400);
  if (action === "create" && !title) return jsonError("新建专题请填写中文显示标题", 400);
  const renaming = action === "update" && typeof newSlug === "string" && newSlug.trim() && newSlug.trim() !== slug;
  const target = renaming ? newSlug.trim() : slug;
  if (renaming && !isValidSlug(target)) return jsonError("新 slug 必须是英文 kebab-case", 400);

  try {
    const gh = githubEnv(env);
    const schemaSrc = (await getFile(gh, SCHEMA_PATH)).content;
    const metaSrc = (await getFile(gh, META_PATH)).content;
    const enumVals = parseEnumSource(schemaSrc, "SERIES");
    let metaEntries = parseSeriesMetaSource(metaSrc);
    if (enumVals === null || metaEntries === null) {
      return jsonError("枚举/series-meta 源码结构已变化，无法自动修改；请在本地维护", 502);
    }
    const inEnum = enumVals.includes(slug);
    const changes: FileChange[] = [];
    const posts = await scanPosts(gh);
    const usedCount = posts.filter((p) => p.fm.series === slug).length;

    if (action === "create") {
      if (inEnum || metaEntries.some((e) => e.slug === slug)) {
        return jsonError(`专题已存在：${slug}`, 409);
      }
      enumVals.push(slug);
      metaEntries.push({ slug, title, description: description || undefined });
    } else if (action === "delete") {
      if (!inEnum && !metaEntries.some((e) => e.slug === slug)) {
        return jsonError(`专题不存在：${slug}`, 404);
      }
      if (usedCount > 0) {
        return jsonError(`该专题下仍有 ${usedCount} 篇文章，请先将文章移出或删除后再删除专题`, 409);
      }
      enumVals.splice(enumVals.indexOf(slug), 1);
      metaEntries = metaEntries.filter((e) => e.slug !== slug);
    } else {
      // update：改标题/描述，可选改名（同步迁移该专题下所有文章）
      if (!inEnum) return jsonError(`专题不存在：${slug}`, 404);
      if (renaming) {
        if (enumVals.includes(target) || metaEntries.some((e) => e.slug === target)) {
          return jsonError(`新 slug 已被占用：${target}`, 409);
        }
        enumVals[enumVals.indexOf(slug)] = target;
        for (const p of posts) {
          if (p.fm.series !== slug) continue;
          p.fm.series = target;
          changes.push({
            path: p.path,
            content: stringifyFrontmatter("posts", p.fm) + "\n\n" + p.body.replace(/^\n+/, "") + "\n"
          });
        }
        const entry = metaEntries.find((e) => e.slug === slug);
        if (entry) entry.slug = target;
      }
      const entry = metaEntries.find((e) => e.slug === target);
      if (entry) {
        if (title) entry.title = title;
        if (typeof payload?.description === "string") entry.description = description || undefined;
      } else if (title) {
        metaEntries.push({ slug: target, title, description: description || undefined });
      }
    }

    const nextSchema = rewriteEnumSource(schemaSrc, "SERIES", enumVals);
    const nextMeta = rewriteSeriesMetaSource(metaSrc, metaEntries);
    if (nextSchema === null || nextMeta === null) {
      return jsonError("源码结构已变化，无法自动修改；请在本地维护", 502);
    }
    if (nextSchema !== schemaSrc) changes.push({ path: SCHEMA_PATH, content: nextSchema });
    if (nextMeta !== metaSrc) changes.push({ path: META_PATH, content: nextMeta });
    if (!changes.length) return jsonError("没有需要提交的变更", 400);
    const label = renaming ? `${slug} → ${target}` : slug;
    const { commitSha } = await commitFiles(gh, `admin(series): ${action} ${label}`, changes);
    return Response.json({ commitSha }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    if (err.code === "conflict") return jsonError("仓库已被外部更新，请重试", 409);
    return jsonError(err.message, 502);
  }
};