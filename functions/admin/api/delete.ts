import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { parseFrontmatter, stringifyFrontmatter } from "../../../src/lib/frontmatter";
import { isAllowedContentPath, collectionOfPath, planSeriesMaintenance } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

export const onRequestPost: PagesFunction<AdminEnv> = async ({ env, request }) => {
  let payload: any;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const { path, baseSha } = payload ?? {};
  if (typeof path !== "string" || !isAllowedContentPath(path) || !path.endsWith(".mdx")) {
    return Response.json({ error: "path not allowed" }, { status: 400 });
  }
  try {
    const gh = githubEnv(env);
    const current = await getFile(gh, path).catch(() => null);
    if (!current) return Response.json({ error: "文件不存在" }, { status: 404 });
    if (baseSha && current.sha !== baseSha) {
      return Response.json({ error: "文章已被外部修改，请刷新后再删" }, { status: 409 });
    }
    // 文章同名子目录里的图片一并删除
    const imgDir = path.replace(/\.mdx$/, "") + "/";
    const tree = await listTree(gh);
    const changes: FileChange[] = [
      { path, delete: true },
      ...tree
        .filter((t) => t.type === "blob" && t.path.startsWith(imgDir))
        .map((t) => ({ path: t.path, delete: true }))
    ];
    // 删除系列中的文章后，原系列剩余文章同 commit 重新连号（lint 要求 1..N）
    const oldFm = parseFrontmatter(current.content)?.data ?? {};
    if (collectionOfPath(path) === "posts" && oldFm.series) {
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
      const plan = planSeriesMaintenance(oldFm, {}, false, entries);
      for (const r of plan.renumber) {
        const e = entries.find((x) => x.path === r.path)!;
        e.fm.seriesOrder = r.order;
        changes.push({
          path: e.path,
          content: stringifyFrontmatter("posts", e.fm) + "\n\n" + e.body.replace(/^\n+/, "") + "\n"
        });
      }
    }
    const { commitSha } = await commitFiles(gh, `delete(admin): ${path}`, changes);
    return Response.json({ commitSha });
  } catch (err: any) {
    if (err.code === "conflict") return Response.json({ error: "仓库已被外部更新，请重试" }, { status: 409 });
    return Response.json({ error: err.message }, { status: 502 });
  }
};