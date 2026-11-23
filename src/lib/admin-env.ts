// admin Functions 共享：从 Cloudflare env 组装 GitHubEnv。
import type { GitHubEnv } from "./github-api";

export interface AdminEnv {
  GITHUB_TOKEN: string;
  GITHUB_REPO?: string;
  GITHUB_REF?: string;
}

export function githubEnv(env: AdminEnv): GitHubEnv {
  if (!env.GITHUB_TOKEN) throw new Error("missing GITHUB_TOKEN");
  return {
    token: env.GITHUB_TOKEN,
    repo: env.GITHUB_REPO || "zhang-llmlab/zhang-llmlab-site",
    ref: env.GITHUB_REF || "main"
  };
}