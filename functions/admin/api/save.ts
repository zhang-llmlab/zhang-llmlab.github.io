import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { stringifyFrontmatter } from "../../../src/lib/frontmatter";
import {
  isAllowedContentPath,
  collectionOfPath,
  validateFrontmatter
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
  const { path, frontmatter, body, images = [], baseSha } = payload ?? {};

  if (typeof path !== "string" || !isAllowedContentPath(path) || !path.endsWith(".mdx")) {
    return jsonError("path not allowed", 400);
  }
  const collection = collectionOfPath(path)!;
  const errs = validateFrontmatter(collection, frontmatter ?? {});
  if (errs.length) {
    return Response.json({ error: "validation", fields: errs }, { status: 400 });
  }
  for (const img of images) {
    if (!isAllowedContentPath(img.path) || img.path.endsWith(".mdx") || typeof img.base64 !== "string") {
      return jsonError(`image path not allowed: ${img.path}`, 400);
    }
  }
  if (typeof body !== "string") return jsonError("body must be string", 400);

  try {
    const gh = githubEnv(env);
    // 并发冲突：编辑已有文章时校验基线 sha
    if (baseSha) {
      const current = await getFile(gh, path).catch(() => null);
      if (current && current.sha !== baseSha) {
        return jsonError("文章已被外部修改（本地 git 或另一会话），请刷新加载最新版", 409);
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
    const mdx = stringifyFrontmatter(collection, frontmatter) + "\n\n" + body.replace(/^\n+/, "") + "\n";
    const changes: FileChange[] = [
      { path, content: mdx },
      ...images.map((i: any) => ({ path: i.path, base64: i.base64 }))
    ];
    const action = frontmatter.draft ? "draft" : "post";
    const { commitSha } = await commitFiles(gh, `${action}(admin): ${frontmatter.title}`, changes);
    return Response.json({ commitSha }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    if (err.code === "conflict") return jsonError("仓库已被外部更新，请重试保存", 409);
    return jsonError(err.message, 502);
  }
};