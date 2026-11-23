import { listTree, getFile } from "../../../src/lib/github-api";
import { parseFrontmatter } from "../../../src/lib/frontmatter";
import { collectionOfPath } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

export const onRequestGet: PagesFunction<AdminEnv> = async ({ env }) => {
  try {
    const gh = githubEnv(env);
    const tree = await listTree(gh);
    const mdxs = tree.filter(
      (t) =>
        t.type === "blob" &&
        t.path.endsWith(".mdx") &&
        collectionOfPath(t.path) &&
        !t.path.split("/").some((s) => s.startsWith("_") || s.startsWith("."))
    );
    // 并发上限 8，避免一次性打满 GitHub API
    const items: any[] = [];
    for (let i = 0; i < mdxs.length; i += 8) {
      const batch = await Promise.all(
        mdxs.slice(i, i + 8).map(async (t) => {
          try {
            const f = await getFile(gh, t.path);
            const fm = parseFrontmatter(f.content)?.data ?? {};
            return {
              path: t.path,
              sha: f.sha,
              collection: collectionOfPath(t.path),
              title: fm.title ?? t.path,
              series: fm.series ?? null,
              seriesOrder: fm.seriesOrder ?? null,
              draft: fm.draft === true
            };
          } catch {
            return {
              path: t.path,
              sha: t.sha,
              collection: collectionOfPath(t.path),
              title: t.path,
              series: null,
              seriesOrder: null,
              draft: false
            };
          }
        })
      );
      items.push(...batch);
    }
    return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    const hint =
      err.status === 404
        ? "；404 = token 看不见该仓库/分支：请检查 PAT 的 Repository access 包含 zhang-llmlab-site 且 Contents 有读权限"
        : "";
    return Response.json({ error: err.message + hint }, { status: 502 });
  }
};