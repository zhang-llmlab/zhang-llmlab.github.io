import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { isAllowedContentPath } from "../../../src/lib/content-schema";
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
    const { commitSha } = await commitFiles(gh, `delete(admin): ${path}`, changes);
    return Response.json({ commitSha });
  } catch (err: any) {
    if (err.code === "conflict") return Response.json({ error: "仓库已被外部更新，请重试" }, { status: 409 });
    return Response.json({ error: err.message }, { status: 502 });
  }
};