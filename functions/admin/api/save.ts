import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { parseFrontmatter, stringifyFrontmatter } from "../../../src/lib/frontmatter";
import {
  isAllowedContentPath,
  collectionOfPath,
  validateFrontmatter,
  taxonomyAdditions,
  extendEnumSource,
  isValidSlug,
  planSeriesMaintenance,
  extendSeriesMetaSource
} from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}

export const onRequestPost: PagesFunction<AdminEnv> = async ({ env, request }) => {
  let payload: any;
  try {
    payload = await request.json();
  } catch {
    return jsonError("invalid JSON", 400);
  }
  const { path, frontmatter, body, images = [], baseSha, seriesMeta } = payload ?? {};

  if (typeof path !== "string" || !isAllowedContentPath(path) || !path.endsWith(".mdx")) {
    return jsonError("path not allowed", 400);
  }
  const collection = collectionOfPath(path)!;
  const fm = frontmatter ?? {};
  // 新分类/新系列：校验临时放行，保存时同 commit 扩枚举
  const adds = collection === "posts" ? taxonomyAdditions(fm) : { categories: [], series: [] };
  for (const s of adds.series) {
    if (!isValidSlug(s)) return jsonError(`新系列必须是英文 kebab-case：${s}`, 400);
  }
  for (const c of adds.categories) {
    if (c.length > 20) return jsonError(`新分类过长（≤20 字）：${c}`, 400);
  }
  // 新系列显示标题（可选）：随保存同 commit 写入 series-meta.ts
  const seriesDisplayTitle = typeof seriesMeta?.title === "string" ? seriesMeta.title.trim() : "";
  if (seriesDisplayTitle.length > 40) return jsonError("系列显示标题过长（≤40 字）", 400);
  const seriesDisplayDesc =
    typeof seriesMeta?.description === "string" ? seriesMeta.description.trim() : "";
  if (seriesDisplayDesc.length > 200) return jsonError("系列描述过长（≤200 字）", 400);
  for (const img of images) {
    if (!isAllowedContentPath(img.path) || img.path.endsWith(".mdx") || typeof img.base64 !== "string") {
      return jsonError(`image path not allowed: ${img.path}`, 400);
    }
  }
  if (typeof body !== "string") return jsonError("body must be string", 400);

  const seriesFixups: FileChange[] = [];
  try {
    const gh = githubEnv(env);
    // 并发冲突：编辑已有文章时校验基线 sha
    let oldFm: Record<string, any> = {};
    if (baseSha) {
      const current = await getFile(gh, path).catch(() => null);
      if (current && current.sha !== baseSha) {
        return jsonError("文章已被外部修改（本地 git 或另一会话），请刷新加载最新版", 409);
      }
      if (current) oldFm = parseFrontmatter(current.content)?.data ?? {};
    }
    // 新建文章：路径已存在则拒绝覆盖（自动 slug 可能撞车）
    if (!baseSha) {
      const tree0 = await listTree(gh);
      if (tree0.some((t) => t.path === path)) {
        return jsonError(`路径已存在：${path}；请改 slug 或从列表进入编辑`, 409);
      }
    }
    // 图片引用预检：正文相对引用必须存在于本次上传或仓库 tree
    const refs = [...body.matchAll(/!\[[^\]]*\]\((\.\/[^)]+)\)/g)].map((m) => m[1]);
    const dir = path.slice(0, path.lastIndexOf("/") + 1);
    const uploaded = new Set(images.map((i: any) => i.path));
    if (refs.length) {
      const tree = await listTree(gh);
      const existing = new Set(tree.map((t) => t.path));
      for (const ref of refs) {
        const abs = dir + ref.slice(2);
        if (!uploaded.has(abs) && !existing.has(abs)) {
          return jsonError(`内文图片不存在：${ref}`, 400);
        }
      }
    }
    // posts 系列编号自动维护（纯逻辑见 planSeriesMaintenance）：
    // 编辑旧文新增/切换系列自动取号；离开原系列时同 commit 重新连号
    if (collection === "posts") {
      const oldSeries = typeof oldFm.series === "string" && oldFm.series ? oldFm.series : null;
      const newSeries = typeof fm.series === "string" && fm.series ? fm.series : null;
      const mayNeedScan =
        (!!newSeries && (fm.seriesOrder == null || (!!baseSha && newSeries !== oldSeries))) ||
        (!!oldSeries && oldSeries !== newSeries);
      if (mayNeedScan) {
        const tree = await listTree(gh);
        const postPaths = tree.filter(
          (t) =>
            t.type === "blob" &&
            t.path.endsWith(".mdx") &&
            t.path.startsWith("src/content/posts/") &&
            t.path !== path &&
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
        const plan = planSeriesMaintenance(oldFm, fm, !baseSha, entries);
        if (plan.assignOrder != null) fm.seriesOrder = plan.assignOrder;
        for (const r of plan.renumber) {
          const e = entries.find((x) => x.path === r.path)!;
          e.fm.seriesOrder = r.order;
          seriesFixups.push({
            path: e.path,
            content: stringifyFrontmatter("posts", e.fm) + "\n\n" + e.body.replace(/^\n+/, "") + "\n"
          });
        }
      }
    }
    const errs = validateFrontmatter(collection, fm, adds);
    if (errs.length) {
      return Response.json({ error: "validation", fields: errs }, { status: 400 });
    }
    const mdx = stringifyFrontmatter(collection, fm) + "\n\n" + body.replace(/^\n+/, "") + "\n";
    const changes: FileChange[] = [
      { path, content: mdx },
      ...images.map((i: any) => ({ path: i.path, base64: i.base64 })),
      ...seriesFixups
    ];
    // 新分类/系列写入 content-schema.ts 枚举，与文章同一次原子 commit
    if (adds.categories.length || adds.series.length) {
      const schemaPath = "src/lib/content-schema.ts";
      let src = (await getFile(gh, schemaPath)).content;
      for (const [name, vals] of [
        ["CATEGORIES", adds.categories],
        ["SERIES", adds.series]
      ] as const) {
        if (!vals.length) continue;
        const next = extendEnumSource(src, name, vals);
        if (next === null) {
          return jsonError("枚举源码结构已变化，无法自动扩展；请先在本地添加新分类/系列", 502);
        }
        src = next;
      }
      changes.push({ path: schemaPath, content: src });
    }
    // 系列中文显示标题：写入 series-meta.ts（已存在的系列跳过，不覆盖人工维护）
    if (collection === "posts" && fm.series && seriesDisplayTitle) {
      const metaPath = "src/lib/series-meta.ts";
      const metaSrc = (await getFile(gh, metaPath)).content;
      const nextMeta = extendSeriesMetaSource(metaSrc, fm.series, {
        title: seriesDisplayTitle,
        description: seriesDisplayDesc || undefined
      });
      if (nextMeta === null) {
        return jsonError("series-meta.ts 结构已变化，无法自动写入显示标题；请先在本地添加", 502);
      }
      if (nextMeta !== metaSrc) changes.push({ path: metaPath, content: nextMeta });
    }
    const action = fm.draft ? "draft" : "post";
    const newTax = [...adds.categories, ...adds.series];
    const taxNote = newTax.length ? ` [+taxonomy: ${newTax.join(", ")}]` : "";
    const { commitSha } = await commitFiles(gh, `${action}(admin): ${fm.title}${taxNote}`, changes);
    return Response.json({ commitSha }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    if (err.code === "conflict") return jsonError("仓库已被外部更新，请重试保存", 409);
    return jsonError(err.message, 502);
  }
};