import { getFile } from "../../../src/lib/github-api";
import { isAllowedContentPath } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  avif: "image/avif"
};

export const onRequestGet: PagesFunction<AdminEnv> = async ({ env, request }) => {
  const path = new URL(request.url).searchParams.get("path") ?? "";
  if (!isAllowedContentPath(path)) {
    return Response.json({ error: "path not allowed" }, { status: 400 });
  }
  try {
    const gh = githubEnv(env);
    if (path.endsWith(".mdx")) {
      const f = await getFile(gh, path);
      return Response.json(
        { path, content: f.content, sha: f.sha },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    // 图片：contents API raw 模式直接取二进制
    const res = await fetch(
      `https://api.github.com/repos/${gh.repo}/contents/${path}?ref=${gh.ref}`,
      {
        headers: {
          Authorization: `Bearer ${gh.token}`,
          Accept: "application/vnd.github.raw",
          "User-Agent": "zhang-llmlab-admin"
        }
      }
    );
    if (!res.ok) {
      return Response.json({ error: `upstream ${res.status}` }, { status: res.status });
    }
    const ext = path.split(".").pop()!.toLowerCase();
    return new Response(res.body, {
      headers: {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Cache-Control": "private, max-age=300"
      }
    });
  } catch (err: any) {
    return Response.json({ error: err.message }, { status: 502 });
  }
};