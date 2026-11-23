// GitHub REST API 封装（admin Functions 用）。只用 fetch/Web API，workerd 可跑。
// 提交走 Git Data API：blobs → tree → commit → ref，多文件一次原子 commit。

export interface GitHubEnv {
  token: string;
  repo: string; // "owner/name"
  ref?: string; // 分支名，默认 main（E2E 可指到测试分支）
}

export interface FileChange {
  path: string;
  content?: string; // utf8 文本（mdx）
  base64?: string; // 二进制（图片）
  delete?: boolean;
}

const API = "https://api.github.com";

export function utf8ToBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function base64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function buildTreeEntries(changes: { path: string; sha?: string; delete?: boolean }[]) {
  return changes.map((c) => ({
    path: c.path,
    mode: "100644" as const,
    type: "blob" as const,
    sha: c.delete ? null : c.sha!
  }));
}

function branch(env: GitHubEnv): string {
  return env.ref || "main";
}

async function gh(env: GitHubEnv, path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "zhang-llmlab-admin",
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err: any = new Error(`GitHub API ${res.status}: ${text.slice(0, 300)}`);
    err.status = res.status;
    if (res.status === 422 && text.includes("fast forward")) err.code = "conflict";
    throw err;
  }
  return res.json();
}

export async function getHead(env: GitHubEnv): Promise<{ commitSha: string; treeSha: string }> {
  const ref = await gh(env, `/repos/${env.repo}/git/ref/heads/${branch(env)}`);
  const commit = await gh(env, `/repos/${env.repo}/git/commits/${ref.object.sha}`);
  return { commitSha: ref.object.sha, treeSha: commit.tree.sha };
}

export async function listTree(env: GitHubEnv): Promise<{ path: string; sha: string; type: string }[]> {
  const head = await getHead(env);
  const tree = await gh(env, `/repos/${env.repo}/git/trees/${head.treeSha}?recursive=1`);
  return tree.tree;
}

/** 取文件内容 + blob sha（contents API，sha 用于并发冲突检测） */
export async function getFile(env: GitHubEnv, path: string): Promise<{ content: string; sha: string }> {
  const data = await gh(env, `/repos/${env.repo}/contents/${path}?ref=${branch(env)}`);
  return { content: base64ToUtf8(data.content), sha: data.sha };
}

/** 多文件原子提交。ref 更新非 fast-forward 时抛 err.code === "conflict"。 */
export async function commitFiles(
  env: GitHubEnv,
  message: string,
  changes: FileChange[]
): Promise<{ commitSha: string }> {
  const head = await getHead(env);
  const withSha: { path: string; sha?: string; delete?: boolean }[] = [];
  for (const c of changes) {
    if (c.delete) {
      withSha.push({ path: c.path, delete: true });
      continue;
    }
    const b64 = c.base64 ?? utf8ToBase64(c.content ?? "");
    const blob = await gh(env, `/repos/${env.repo}/git/blobs`, {
      method: "POST",
      body: JSON.stringify({ content: b64, encoding: "base64" })
    });
    withSha.push({ path: c.path, sha: blob.sha });
  }
  const tree = await gh(env, `/repos/${env.repo}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ base_tree: head.treeSha, tree: buildTreeEntries(withSha) })
  });
  const commit = await gh(env, `/repos/${env.repo}/git/commits`, {
    method: "POST",
    body: JSON.stringify({ message, tree: tree.sha, parents: [head.commitSha] })
  });
  await gh(env, `/repos/${env.repo}/git/refs/heads/${branch(env)}`, {
    method: "PATCH",
    body: JSON.stringify({ sha: commit.sha, force: false })
  });
  return { commitSha: commit.sha };
}