# 在线博客编辑器（/admin）实现计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在站内增加密码保护的 `/admin` 写作后台，浏览器里新建/编辑/删除四种集合的文章，保存即原子 commit 到私仓触发现有 Cloudflare 自动部署。

**Architecture:** Astro 静态站不变；新增 `functions/admin/` Pages Functions 做认证与 GitHub Git Data API 代理；纯逻辑抽到 `src/lib/`（workerd / Node / 浏览器三端可跑）；编辑器为 Astro 页面 + 原生 TS + CodeMirror 6。设计 spec：`docs/superpowers/specs/2026-11-23-online-editor-design.md`。

**Tech Stack:** Astro 5、Cloudflare Pages Functions（workerd）、GitHub REST API、CodeMirror 6、markdown-it + markdown-it-texmath + KaTeX + highlight.js + mermaid（已有）。

**约定：**
- 每个 Task 结束跑对应验证命令，全绿才 commit。commit message 前缀遵循 PUBLISHING_GUIDE §4.3。
- 测试统一进 `scripts/test-lib.mjs`（esbuild 转译 src/lib 的纯 TS，无新测试依赖）。
- 所有新 lib 文件必须是**纯模块**：不 import `astro:content`、不用 Node 专属 API（fs/path），只用 Web 标准 API。
- 本地函数调试：`npm run build && npx wrangler pages dev dist`（端口 8788，读 `.dev.vars`）。

---

### Task 1: 纯校验模块 content-schema.ts

**Files:**
- Create: `src/lib/content-schema.ts`
- Modify: `src/content/config.ts`（删本地枚举，改 import）
- Test: `scripts/test-lib.mjs`（追加）

**Step 1: 在 test-lib.mjs 的 entry 里追加导出并写失败测试**

entry 模板字符串中追加一行：

```js
export * as contentSchema from ${JSON.stringify(join(libDir, "content-schema.ts"))};
```

解构处追加 `contentSchema`。文件末尾 `console.log(\`\n${passed} passed\`)` 之前追加：

```js
console.log("contentSchema");
await test("枚举与 config.ts 一致", () => {
  assert.equal(contentSchema.CATEGORIES.length, 8);
  assert.equal(contentSchema.SERIES.length, 8);
  assert.equal(contentSchema.NOTE_SUBJECTS.length, 6);
  assert.ok(contentSchema.SERIES.includes("embodied-ai"));
});
await test("isAllowedContentPath 白名单", () => {
  const ok = contentSchema.isAllowedContentPath;
  assert.equal(ok("src/content/posts/ml-basics/10-foo.mdx"), true);
  assert.equal(ok("src/content/notes/foo.mdx"), true);
  assert.equal(ok("src/content/posts/ml-basics/10-foo/a.png"), true);
  assert.equal(ok("public/covers/x.jpg"), true);
  assert.equal(ok(".github/workflows/deploy.yml"), false);
  assert.equal(ok("src/content/config.ts"), false);
  assert.equal(ok("src/content/posts/../config.ts"), false);
  assert.equal(ok("src/content/posts/_drafts/x.mdx"), false);
  assert.equal(ok("public/covers/x.exe"), false);
  assert.equal(ok("/etc/passwd"), false);
});
await test("validateFrontmatter posts", () => {
  const base = { title: "T", pubDate: "2026-11-23", category: "机器学习" };
  assert.deepEqual(contentSchema.validateFrontmatter("posts", base), []);
  assert.ok(contentSchema.validateFrontmatter("posts", { ...base, category: "不存在" }).length > 0);
  assert.ok(contentSchema.validateFrontmatter("posts", { ...base, series: "pytorch" }).length > 0); // 缺 seriesOrder
  assert.ok(contentSchema.validateFrontmatter("posts", { ...base, series: "pytorch", seriesOrder: 3 }).length === 0);
  assert.ok(contentSchema.validateFrontmatter("posts", { ...base, pubDate: "2026/11/23" }).length > 0);
  assert.ok(contentSchema.validateFrontmatter("posts", { ...base, title: "" }).length > 0);
});
await test("validateFrontmatter notes/gated/projects", () => {
  assert.deepEqual(contentSchema.validateFrontmatter("notes", { title: "T", pubDate: "2026-11-23", subject: "工具" }), []);
  assert.ok(contentSchema.validateFrontmatter("notes", { title: "T", pubDate: "2026-11-23", subject: "语言学" }).length > 0);
  assert.deepEqual(contentSchema.validateFrontmatter("gated", { title: "T", pubDate: "2026-11-23" }), []);
  assert.deepEqual(contentSchema.validateFrontmatter("projects", { title: "T" }), []);
  assert.ok(contentSchema.validateFrontmatter("projects", { title: "T", links: { github: "not-url" } }).length > 0);
});
await test("nextSeriesOrder / buildContentPath", () => {
  assert.equal(contentSchema.nextSeriesOrder([]), 1);
  assert.equal(contentSchema.nextSeriesOrder([1, 2, 3]), 4);
  assert.equal(contentSchema.buildContentPath("posts", { series: "pytorch", seriesOrder: 5, slug: "foo-bar" }), "src/content/posts/pytorch/05-foo-bar.mdx");
  assert.equal(contentSchema.buildContentPath("posts", { slug: "foo" }), "src/content/posts/misc/foo.mdx");
  assert.equal(contentSchema.buildContentPath("notes", { slug: "foo" }), "src/content/notes/foo.mdx");
  assert.equal(contentSchema.isValidSlug("foo-bar"), true);
  assert.equal(contentSchema.isValidSlug("Foo_bar"), false);
  assert.equal(contentSchema.isValidSlug("中文"), false);
});
```

**Step 2: 跑测试确认失败**

Run: `node scripts/test-lib.mjs`
Expected: FAIL（content-schema.ts 不存在，esbuild 报错）

**Step 3: 实现 src/lib/content-schema.ts**

```ts
// 纯校验模块：zod schema（config.ts）、admin Function、lint 脚本三处共用。
// 不依赖 astro:content / Node API，可在 Cloudflare workerd 中运行。

export const CATEGORIES = [
  "机器学习", "深度学习", "LLM 应用", "Agent 框架",
  "Agent 工程", "强化学习", "工具与笔记", "具身智能"
] as const;

export const SERIES = [
  "langgraph", "pytorch", "ml-basics", "agent-dev",
  "skills", "harness", "nginx", "embodied-ai"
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
```

**Step 4: config.ts 改用共享枚举**

删除 config.ts 顶部 `CATEGORIES`、`SERIES` 两个本地 const 和中部 `NOTE_SUBJECTS` const，改为：

```ts
import { defineCollection, z } from "astro:content";
import { CATEGORIES, SERIES, NOTE_SUBJECTS } from "../lib/content-schema";
```

其余 zod schema 一字不动。

**Step 5: 三绿验证**

Run: `node scripts/test-lib.mjs && node scripts/lint-content.mjs && npm run build`
Expected: 全部 PASS，build 末尾 `Index isolation OK.`

**Step 6: Commit**

```bash
git add src/lib/content-schema.ts src/content/config.ts scripts/test-lib.mjs
git commit -m "feat: 抽取 content-schema 纯校验模块，config.ts 复用枚举"
```

---

### Task 2: 抽取 mermaid-config.ts

**Files:**
- Create: `src/lib/mermaid-config.ts`
- Modify: `src/components/MermaidRuntime.astro:14-27`

**Step 1: 新建 src/lib/mermaid-config.ts**

把 MermaidRuntime.astro 中 `mermaid.initialize({...})` 的整个对象原样搬过来：

```ts
// 线上 MermaidRuntime 与 /admin 编辑器预览共用的 mermaid 初始化配置。
import type { MermaidConfig } from "mermaid";

export const MERMAID_CONFIG: MermaidConfig = {
  startOnLoad: false,
  theme: "dark",
  securityLevel: "loose",
  fontFamily: "inherit",
  themeVariables: {
    primaryColor: "#2a2620",
    primaryTextColor: "#f2f0ec",
    primaryBorderColor: "#c9a962",
    lineColor: "#a8a5a0",
    secondaryColor: "#1c1b20",
    tertiaryColor: "#121318"
  }
};
```

**Step 2: MermaidRuntime.astro 改为 import**

`<script>` 顶部加 `import { MERMAID_CONFIG } from "../lib/mermaid-config";`，`mermaid.initialize({...})` 整段替换为 `mermaid.initialize(MERMAID_CONFIG);`。其余逻辑不动。

**Step 3: 验证**

Run: `npm run build`
Expected: PASS。再 `npm run dev` 打开任一带 mermaid 的文章（如 gated/projects 之外含 ```mermaid 的 post），图正常渲染。

**Step 4: Commit**

```bash
git add src/lib/mermaid-config.ts src/components/MermaidRuntime.astro
git commit -m "feat: 抽取 mermaid 共享配置，供编辑器预览复用"
```

---

### Task 3: frontmatter 解析/序列化模块

**Files:**
- Create: `src/lib/frontmatter.ts`
- Test: `scripts/test-lib.mjs`（追加）

**Step 1: 写失败测试**

entry 追加 `export * as frontmatter from ...frontmatter.ts`，解构追加 `frontmatter`。测试：

```js
console.log("frontmatter");
await test("parse：标量/数组/嵌套/布尔/数字", () => {
  const src = `---\ntitle: "你好"\npubDate: 2026-11-23\nseriesOrder: 5\ndraft: true\ntags: ["a", "b"]\nlinks:\n  github: "https://x.com/y"\n---\n\n正文 here`;
  const r = frontmatter.parseFrontmatter(src);
  assert.equal(r.data.title, "你好");
  assert.equal(r.data.pubDate, "2026-11-23");
  assert.equal(r.data.seriesOrder, 5);
  assert.equal(r.data.draft, true);
  assert.deepEqual(r.data.tags, ["a", "b"]);
  assert.deepEqual(r.data.links, { github: "https://x.com/y" });
  assert.equal(r.body.trim(), "正文 here");
});
await test("parse：无 frontmatter 返回 null", () => {
  assert.equal(frontmatter.parseFrontmatter("没有 fm"), null);
});
await test("stringify：日期裸值、字符串加引号、数组内联", () => {
  const out = frontmatter.stringifyFrontmatter("posts", {
    title: '含"引号"', pubDate: "2026-11-23", seriesOrder: 5, draft: false, tags: ["a", "b"]
  });
  assert.ok(out.startsWith("---\n"));
  assert.ok(out.includes("pubDate: 2026-11-23"));
  assert.ok(out.includes("seriesOrder: 5"));
  assert.ok(out.includes("draft: false"));
  assert.ok(out.includes('tags: ["a", "b"]'));
  assert.ok(out.includes('\\"引号\\"'));
});
await test("round-trip：parse(stringify(x)) 深度相等", () => {
  const fm = { title: "T", pubDate: "2026-11-23", category: "机器学习", series: "pytorch", seriesOrder: 5, tags: ["x"], draft: false };
  const mdx = frontmatter.stringifyFrontmatter("posts", fm) + "\n\nbody";
  const back = frontmatter.parseFrontmatter(mdx);
  assert.deepEqual(back.data, fm);
});
await test("stringify：projects links 嵌套缩进", () => {
  const out = frontmatter.stringifyFrontmatter("projects", { title: "P", links: { github: "https://g.com/x" } });
  assert.ok(out.includes("links:\n  github: \"https://g.com/x\""));
});
```

**Step 2: 跑测试确认失败** — `node scripts/test-lib.mjs` → FAIL（模块不存在）

**Step 3: 实现 src/lib/frontmatter.ts**

```ts
// MDX frontmatter 的解析与序列化（支持本站 schema 用到的 YAML 子集）：
// 标量、内联数组、块数组（- item）、一层嵌套对象（links）。纯模块，三端可跑。

export type FM = Record<string, any>;

const FM_RE = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function parseScalar(raw: string): any {
  const v = raw.trim();
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; // 日期保持字符串
  return v.replace(/^["']|["']$/g, "");
}

function parseInlineArray(v: string): string[] {
  return v.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
}

export function parseFrontmatter(src: string): { data: FM; body: string } | null {
  const m = src.match(FM_RE);
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  const data: FM = {};
  let i = 0;
  while (i < lines.length) {
    const kv = lines[i].match(/^(\w+):\s*(.*)$/);
    if (!kv) { i++; continue; }
    const [, key, rest] = kv;
    if (rest === "") {
      // 嵌套对象或块数组：收集后续缩进行
      const nested: FM = {};
      const arr: string[] = [];
      let j = i + 1;
      for (; j < lines.length && /^\s+\S/.test(lines[j]); j++) {
        const line = lines[j].trim();
        if (line.startsWith("- ")) arr.push(parseScalar(line.slice(2)));
        else {
          const nk = line.match(/^(\w+):\s*(.*)$/);
          if (nk) nested[nk[1]] = parseScalar(nk[2]);
        }
      }
      data[key] = arr.length ? arr : nested;
      i = j;
    } else {
      data[key] = rest.startsWith("[") ? parseInlineArray(rest) : parseScalar(rest);
      i++;
    }
  }
  return { data, body: src.slice(m[0].length) };
}

const FIELD_ORDER: Record<string, string[]> = {
  posts: ["title", "description", "pubDate", "updatedDate", "category", "series", "seriesOrder", "tags", "keywords", "level", "audience", "toc", "cover", "draft"],
  notes: ["title", "description", "pubDate", "subject", "tags", "draft"],
  gated: ["title", "description", "pubDate", "tags", "draft"],
  projects: ["title", "description", "role", "stack", "period", "links", "cover", "highlights", "tags", "category", "draft"]
};

function serializeValue(v: any): string {
  if (typeof v === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v; // 日期裸值
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x) => JSON.stringify(String(x))).join(", ")}]`;
  return String(v); // number / boolean
}

export function stringifyFrontmatter(collection: string, fm: FM): string {
  const order = FIELD_ORDER[collection] ?? [];
  const keys = [...order.filter((k) => fm[k] !== undefined), ...Object.keys(fm).filter((k) => !order.includes(k) && fm[k] !== undefined)];
  const lines: string[] = ["---"];
  for (const k of keys) {
    const v = fm[k];
    if (v && typeof v === "object" && !Array.isArray(v)) {
      lines.push(`${k}:`);
      for (const [nk, nv] of Object.entries(v)) {
        if (nv !== undefined && nv !== "") lines.push(`  ${nk}: ${serializeValue(nv)}`);
      }
    } else {
      lines.push(`${k}: ${serializeValue(v)}`);
    }
  }
  lines.push("---");
  return lines.join("\n");
}
```

**Step 4: 跑测试** — `node scripts/test-lib.mjs` → 全 PASS

**Step 5: Commit**

```bash
git add src/lib/frontmatter.ts scripts/test-lib.mjs
git commit -m "feat: frontmatter 解析/序列化纯模块（admin 保存用）"
```

---

### Task 4: GitHub Git Data API 封装

**Files:**
- Create: `src/lib/github-api.ts`
- Test: `scripts/test-lib.mjs`（追加）

**Step 1: 写失败测试**（只测纯函数与 mock fetch 的 commit 流程）

entry 追加 `export * as githubApi from ...github-api.ts`。测试：

```js
console.log("githubApi");
await test("utf8/base64 往返（含中文）", () => {
  const s = "你好 mermaid 🎉";
  assert.equal(githubApi.base64ToUtf8(githubApi.utf8ToBase64(s)), s);
});
await test("buildTreeEntries：新增/删除混合", () => {
  const entries = githubApi.buildTreeEntries(
    [{ path: "a.mdx", sha: "blob1" }, { path: "img/x.png", sha: "blob2" }, { path: "old.mdx", delete: true }],
  );
  assert.deepEqual(entries[0], { path: "a.mdx", mode: "100644", type: "blob", sha: "blob1" });
  assert.deepEqual(entries[2], { path: "old.mdx", mode: "100644", type: "blob", sha: null });
});
await test("commitFiles：fast-forward 冲突抛 conflict", async () => {
  const env = { token: "t", repo: "o/r", ref: "main" };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/git/ref/")) return Response.json({ object: { sha: "head1" } });
    if (u.endsWith("/git/commits/head1")) return Response.json({ tree: { sha: "tree1" } });
    if (u.endsWith("/git/blobs")) return Response.json({ sha: "blobN" });
    if (u.endsWith("/git/trees")) return Response.json({ sha: "tree2" });
    if (u.endsWith("/git/commits") && init?.method === "POST") return Response.json({ sha: "commit2" });
    if (u.includes("/git/refs/")) return Response.json({ message: "Update is not a fast forward" }, { status: 422 });
    throw new Error("unexpected " + u);
  };
  try {
    await assert.rejects(
      githubApi.commitFiles(env, "msg", [{ path: "a.mdx", content: "x" }]),
      (e) => e.code === "conflict"
    );
  } finally { globalThis.fetch = origFetch; }
});
```

**Step 2: 跑测试确认失败** — `node scripts/test-lib.mjs` → FAIL

**Step 3: 实现 src/lib/github-api.ts**

```ts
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
export async function commitFiles(env: GitHubEnv, message: string, changes: FileChange[]): Promise<{ commitSha: string }> {
  const head = await getHead(env);
  const withSha: { path: string; sha?: string; delete?: boolean }[] = [];
  for (const c of changes) {
    if (c.delete) { withSha.push({ path: c.path, delete: true }); continue; }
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
```

**Step 4: 跑测试** — `node scripts/test-lib.mjs` → 全 PASS

**Step 5: Commit**

```bash
git add src/lib/github-api.ts scripts/test-lib.mjs
git commit -m "feat: GitHub Git Data API 封装（原子多文件提交 + 冲突检测）"
```

---

### Task 5: admin 认证 middleware + 占位页

**Files:**
- Create: `functions/admin/_middleware.ts`
- Create: `src/pages/admin/index.astro`（占位，Task 6 替换为列表页）
- Modify: `astro.config.mjs:13`（sitemap filter 加 `/admin/`）

**Step 1: 实现 functions/admin/_middleware.ts**

仿照 `functions/gated/_middleware.ts`，差异：cookie 名 `admin_auth`、`Path=/admin`、env 用 `ADMIN_PASSWORD`/`ADMIN_SIGNING_KEY`、**API 路径未登录返回 401 JSON 而非 HTML 表单**、API 路径的 POST 不当作登录尝试：

```ts
import { parseCookie, createToken, verifyToken, renderLoginForm } from "../../src/lib/gated-auth";

interface Env {
  ADMIN_PASSWORD: string;
  ADMIN_SIGNING_KEY: string;
}

const COOKIE_NAME = "admin_auth";
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 天（写作后台比 gated 短）

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const isApi = url.pathname.startsWith("/admin/api");

  if (!env.ADMIN_PASSWORD || !env.ADMIN_SIGNING_KEY) {
    return new Response("Admin area is misconfigured (missing secrets).", { status: 500 });
  }

  const cookieHeader = request.headers.get("Cookie") ?? "";
  const token = parseCookie(cookieHeader, COOKIE_NAME);
  if (token && (await verifyToken(token, env.ADMIN_SIGNING_KEY, MAX_AGE_SECONDS))) {
    return next();
  }

  if (isApi) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  if (request.method === "POST") {
    const form = await request.formData();
    const password = String(form.get("password") ?? "");
    if (password && password === env.ADMIN_PASSWORD) {
      const newToken = await createToken(env.ADMIN_SIGNING_KEY);
      return new Response(null, {
        status: 303,
        headers: {
          Location: url.pathname,
          "Set-Cookie": `${COOKIE_NAME}=${newToken}; HttpOnly; Secure; SameSite=Strict; Path=/admin; Max-Age=${MAX_AGE_SECONDS}`,
          "Cache-Control": "no-store"
        }
      });
    }
    return new Response(renderLoginForm(url.pathname, "密码错误"), {
      status: 401,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
    });
  }

  return new Response(renderLoginForm(url.pathname), {
    status: 401,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  });
};
```

**Step 2: 占位页 src/pages/admin/index.astro**

```astro
---
import BaseLayout from "../../layouts/BaseLayout.astro";
---
<BaseLayout title="写作后台" noindex fullWidth>
  <main style="padding:2rem 0">
    <h1>写作后台</h1>
    <p>文章列表加载中…（Task 6 实现）</p>
  </main>
</BaseLayout>
```

`noindex` 已让 BaseLayout 输出 `noindex,nofollow` meta + body `data-pagefind-ignore`。

**Step 3: astro.config.mjs sitemap filter**

```js
filter: (page) => !page.includes("/projects/") && !page.includes("/gated/") && !page.includes("/admin/")
```

**Step 4: 本地验证认证**

`.dev.vars` 追加（若文件不存在则创建，已在 .gitignore）：

```
ADMIN_PASSWORD=test-admin-pw
ADMIN_SIGNING_KEY=<openssl rand -base64 32 生成>
```

Run:
```bash
npm run build
npx wrangler pages dev dist --compatibility-date=2024-05-01 &
curl -sI http://localhost:8788/admin/ | head -1          # 期望 401
curl -s http://localhost:8788/admin/api/list | head -1    # 期望 {"error":"unauthorized"}
curl -si -X POST -d "password=test-admin-pw" http://localhost:8788/admin/ | head -1  # 期望 303
```

Expected: 401 / 401 JSON / 303。验证后 kill wrangler。

**Step 5: Commit**

```bash
git add functions/admin/_middleware.ts src/pages/admin/index.astro astro.config.mjs
git commit -m "feat: /admin 认证 middleware（独立密码 + API 401 JSON）"
```

---

### Task 6: list / file API + 文章列表页

**Files:**
- Create: `functions/admin/api/list.ts`
- Create: `functions/admin/api/file.ts`
- Create: `src/lib/admin-env.ts`（Functions 共享 env 读取）
- Modify: `src/pages/admin/index.astro`（替换占位为完整列表页）

**Step 1: src/lib/admin-env.ts**

```ts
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
```

**Step 2: functions/admin/api/list.ts**

```ts
import { listTree, getFile } from "../../../src/lib/github-api";
import { parseFrontmatter } from "../../../src/lib/frontmatter";
import { collectionOfPath } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

export const onRequestGet: PagesFunction<AdminEnv> = async ({ env }) => {
  try {
    const gh = githubEnv(env);
    const tree = await listTree(gh);
    const mdxs = tree.filter(
      (t) => t.type === "blob" && t.path.endsWith(".mdx") && collectionOfPath(t.path) &&
        !t.path.split("/").some((s) => s.startsWith("_") || s.startsWith("."))
    );
    // 并发上限 8，避免一次性打满 GitHub API
    const items: any[] = [];
    for (let i = 0; i < mdxs.length; i += 8) {
      const batch = await Promise.all(mdxs.slice(i, i + 8).map(async (t) => {
        try {
          const f = await getFile(gh, t.path);
          const fm = parseFrontmatter(f.content)?.data ?? {};
          return { path: t.path, sha: f.sha, collection: collectionOfPath(t.path), title: fm.title ?? t.path, series: fm.series ?? null, draft: fm.draft === true };
        } catch {
          return { path: t.path, sha: t.sha, collection: collectionOfPath(t.path), title: t.path, series: null, draft: false };
        }
      }));
      items.push(...batch);
    }
    return Response.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    return Response.json({ error: err.message }, { status: 502 });
  }
};
```

**Step 3: functions/admin/api/file.ts**

```ts
import { getFile } from "../../../src/lib/github-api";
import { isAllowedContentPath } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  svg: "image/svg+xml", webp: "image/webp", avif: "image/avif"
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
      return Response.json({ path, content: f.content, sha: f.sha }, { headers: { "Cache-Control": "no-store" } });
    }
    // 图片：contents API raw 模式直接取二进制
    const res = await fetch(`https://api.github.com/repos/${gh.repo}/contents/${path}?ref=${gh.ref}`, {
      headers: {
        Authorization: `Bearer ${gh.token}`,
        Accept: "application/vnd.github.raw",
        "User-Agent": "zhang-llmlab-admin"
      }
    });
    if (!res.ok) return Response.json({ error: `upstream ${res.status}` }, { status: res.status });
    const ext = path.split(".").pop()!.toLowerCase();
    return new Response(res.body, {
      headers: { "Content-Type": MIME[ext] ?? "application/octet-stream", "Cache-Control": "private, max-age=300" }
    });
  } catch (err: any) {
    return Response.json({ error: err.message }, { status: 502 });
  }
};
```

**Step 4: 列表页 src/pages/admin/index.astro**

BaseLayout（noindex fullWidth）+ 原生 TS。结构：

- 顶部：标题「写作后台」+ 四个「新建 posts / notes / gated / projects」按钮（跳 `/admin/edit?collection=<c>&new=1`）
- 筛选条：集合下拉（全部/posts/notes/gated/projects）+ 标题搜索框 + 「只看草稿」checkbox
- 表格：标题（链接到 `/admin/edit?path=<encodeURIComponent(path)>`）、集合、series、草稿标记
- `<script>`：fetch `/admin/api/list`；401 → `location.reload()`（middleware 会出登录表单）；渲染表格；筛选纯前端过滤

样式沿用站点 CSS 变量（`var(--bg)` 等，参考 global.css），不引 UI 框架。

**Step 5: 验证**

```bash
npm run build
node scripts/check-index-isolation.mjs   # /admin 不进索引（Task 11 加断言前先手动确认）
grep -c "/admin/" dist/sitemap-0.xml     # 期望 0
```

`.dev.vars` 加 `GITHUB_TOKEN=<fine-grained PAT>`、`GITHUB_REF=admin-e2e`（先在 GitHub 上从 main 建好 `admin-e2e` 分支），wrangler 起服务，浏览器登录后确认列表能拉出全部文章、图片代理能显示。

**Step 6: Commit**

```bash
git add functions/admin/api/list.ts functions/admin/api/file.ts src/lib/admin-env.ts src/pages/admin/index.astro
git commit -m "feat: /admin 文章列表页 + list/file API"
```

---

### Task 7: save / delete API

**Files:**
- Create: `functions/admin/api/save.ts`
- Create: `functions/admin/api/delete.ts`

**Step 1: functions/admin/api/save.ts**

请求体：`{ path, frontmatter, body, images?: [{path, base64}], baseSha?: string }`。
流程：白名单 → validateFrontmatter → baseSha 冲突检测 → 图片引用预检 → stringifyFrontmatter 拼 MDX → commitFiles。

```ts
import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { stringifyFrontmatter } from "../../../src/lib/frontmatter";
import { isAllowedContentPath, collectionOfPath, validateFrontmatter } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

function jsonError(error: string, status: number) {
  return Response.json({ error }, { status });
}

export const onRequestPost: PagesFunction<AdminEnv> = async ({ env, request }) => {
  let payload: any;
  try { payload = await request.json(); } catch { return jsonError("invalid JSON", 400); }
  const { path, frontmatter, body, images = [], baseSha } = payload ?? {};

  if (typeof path !== "string" || !isAllowedContentPath(path) || !path.endsWith(".mdx")) {
    return jsonError("path not allowed", 400);
  }
  const collection = collectionOfPath(path)!;
  const errs = validateFrontmatter(collection, frontmatter ?? {});
  if (errs.length) return Response.json({ error: "validation", fields: errs }, { status: 400 });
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
        const abs = (dir + ref.slice(2)).replace(/\/\.\//g, "/");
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
```

**Step 2: functions/admin/api/delete.ts**

请求体 `{ path, baseSha }`。校验白名单 + sha → listTree 找 `path 去 .mdx + "/"` 前缀的图片 → 一次 commit 全删：

```ts
import { commitFiles, getFile, listTree, type FileChange } from "../../../src/lib/github-api";
import { isAllowedContentPath } from "../../../src/lib/content-schema";
import { githubEnv, type AdminEnv } from "../../../src/lib/admin-env";

export const onRequestPost: PagesFunction<AdminEnv> = async ({ env, request }) => {
  let payload: any;
  try { payload = await request.json(); } catch { return Response.json({ error: "invalid JSON" }, { status: 400 }); }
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
    const imgDir = path.replace(/\.mdx$/, "") + "/";
    const tree = await listTree(gh);
    const changes: FileChange[] = [
      { path, delete: true },
      ...tree.filter((t) => t.type === "blob" && t.path.startsWith(imgDir)).map((t) => ({ path: t.path, delete: true }))
    ];
    const { commitSha } = await commitFiles(gh, `delete(admin): ${path}`, changes);
    return Response.json({ commitSha });
  } catch (err: any) {
    if (err.code === "conflict") return Response.json({ error: "仓库已被外部更新，请重试" }, { status: 409 });
    return Response.json({ error: err.message }, { status: 502 });
  }
};
```

**Step 3: 验证（wrangler + curl，指向 admin-e2e 分支）**

```bash
npm run build && npx wrangler pages dev dist --compatibility-date=2024-05-01 &
# 先登录拿 cookie（存 cookie jar），再：
curl -s -b cj -X POST http://localhost:8788/admin/api/save -H 'Content-Type: application/json' \
  -d '{"path":"src/content/notes/admin-e2e-test.mdx","frontmatter":{"title":"E2E 测试","pubDate":"2026-11-23","subject":"工具","draft":true},"body":"hello"}'
# 期望 {"commitSha":"..."}；GitHub admin-e2e 分支出现该文件
# 再带错误 category 的 posts 保存 → 期望 400 validation
# 再带旧 baseSha 保存 → 期望 409
# delete 该文件 → 期望 commitSha，分支上文件消失
```

**Step 4: Commit**

```bash
git add functions/admin/api/save.ts functions/admin/api/delete.ts
git commit -m "feat: /admin save/delete API（校验 + 冲突检测 + 原子提交）"
```---

### Task 8: 编辑器依赖 + 编辑页骨架与 frontmatter 表单

**Files:**
- Modify: `package.json`（新依赖）
- Create: `src/pages/admin/edit.astro`
- Create: `src/lib/admin/editor.ts`（客户端主模块，本 Task 先实现表单/加载/保存骨架）
- Create: `src/lib/admin/preview.ts`（Task 9 填充，先导出空实现占位）

**Step 1: 安装依赖**

```bash
npm install codemirror @codemirror/lang-markdown markdown-it markdown-it-texmath highlight.js
npm install -D @types/markdown-it
```

**Step 2: src/pages/admin/edit.astro**

BaseLayout（noindex fullWidth）。DOM 骨架（id 供 editor.ts 挂载）：

```astro
---
import BaseLayout from "../../layouts/BaseLayout.astro";
---
<BaseLayout title="编辑文章 | 写作后台" noindex fullWidth>
  <main class="admin-edit" data-pagefind-ignore>
    <header class="edit-bar">
      <a href="/admin/">← 返回列表</a>
      <span id="edit-status"></span>
      <div class="edit-actions">
        <button id="btn-draft" type="button">存草稿</button>
        <button id="btn-publish" type="button" class="primary">发布</button>
        <button id="btn-delete" type="button" class="danger" hidden>删除</button>
      </div>
    </header>
    <section id="fm-form" class="fm-form"></section>
    <div class="edit-split">
      <div id="cm-host" class="cm-host"></div>
      <div id="preview" class="content prose preview-pane"></div>
    </div>
  </main>
  <script>
    import { bootEditor } from "../../lib/admin/editor";
    bootEditor();
  </script>
</BaseLayout>
```

`<style>`：`.edit-split` 双栏 grid（1fr 1fr，gap 1rem，窄屏单栏）；`.cm-host` 高度 70vh overflow auto；`.preview-pane` 同高 overflow auto；按钮沿用站点配色变量。预览 pane 复用 `prose` class 以继承 prose.css 排版。

**Step 3: src/lib/admin/editor.ts —— 表单与状态骨架**

核心结构（完整实现，预览部分 Task 9 接入）：

```ts
// /admin/edit 客户端主模块。原生 TS，无框架。
import { EditorView, basicSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { CATEGORIES, SERIES, NOTE_SUBJECTS, LEVELS, isValidSlug, nextSeriesOrder, buildContentPath, type CollectionName } from "../content-schema";
import { parseFrontmatter } from "../frontmatter";
import { renderPreview } from "./preview";

interface StagedImage { path: string; base64: string; blobUrl: string; }

const state = {
  collection: "posts" as CollectionName,
  isNew: true,
  path: "",          // 编辑已有时的仓库路径（新建保存后回填）
  baseSha: "",       // 并发基线
  fm: {} as Record<string, any>,
  images: [] as StagedImage[],
  view: null as EditorView | null
};

// 表单字段描述：kind 决定控件类型
type Field = { key: string; label: string; kind: "text" | "textarea" | "date" | "select" | "tags" | "bool"; options?: readonly string[] };
const FORMS: Record<CollectionName, Field[]> = {
  posts: [
    { key: "title", label: "标题", kind: "text" },
    { key: "description", label: "摘要", kind: "textarea" },
    { key: "pubDate", label: "发布日期", kind: "date" },
    { key: "category", label: "分类", kind: "select", options: CATEGORIES },
    { key: "series", label: "系列", kind: "select", options: ["", ...SERIES] },
    { key: "tags", label: "标签（逗号分隔）", kind: "tags" },
    { key: "level", label: "难度", kind: "select", options: ["", ...LEVELS] },
    { key: "cover", label: "封面路径", kind: "text" }
  ],
  notes: [
    { key: "title", label: "标题", kind: "text" },
    { key: "description", label: "摘要", kind: "textarea" },
    { key: "pubDate", label: "发布日期", kind: "date" },
    { key: "subject", label: "主题", kind: "select", options: NOTE_SUBJECTS },
    { key: "tags", label: "标签（逗号分隔）", kind: "tags" }
  ],
  gated: [
    { key: "title", label: "标题", kind: "text" },
    { key: "description", label: "摘要", kind: "textarea" },
    { key: "pubDate", label: "发布日期", kind: "date" },
    { key: "tags", label: "标签（逗号分隔）", kind: "tags" }
  ],
  projects: [
    { key: "title", label: "项目名", kind: "text" },
    { key: "description", label: "摘要", kind: "textarea" },
    { key: "role", label: "角色", kind: "text" },
    { key: "stack", label: "技术栈（逗号分隔）", kind: "tags" },
    { key: "period", label: "时间跨度", kind: "text" },
    { key: "tags", label: "标签（逗号分隔）", kind: "tags" }
  ]
};
```

bootEditor() 流程：

1. 解析 query：`path` → 编辑模式（fetch `/admin/api/file?path=`，parseFrontmatter 填 state.fm + CodeMirror 正文，记录 baseSha，显示删除按钮）；`collection&new=1` → 新建模式（fm 预填 `pubDate = 今天 YYYY-MM-DD`、`draft: true`）。
2. 渲染表单：按 FORMS[state.collection] 生成控件；**新建模式额外渲染 slug 输入框**（实时 `isValidSlug` 校验红字）；编辑模式 slug 只读展示（从 path 提取）。
3. series 下拉变更时：fetch `/admin/api/list` 过滤同 series 的 seriesOrder → `nextSeriesOrder` 自动填 `state.fm.seriesOrder`（隐藏字段，展示为只读文本"自动编号 N"）；清空 series 时删除 seriesOrder。
4. 挂载 CodeMirror：`new EditorView({ doc: body, extensions: [basicSetup, markdown(), EditorView.updateListener.of(u => { if (u.docChanged) onDocChanged(); })], parent: #cm-host })`。
5. onDocChanged：300ms 防抖 → `renderPreview(view.state.doc.toString(), #preview, resolveImageUrl)`（Task 9）；同时镜像 localStorage（key `admin-draft:<path||collection+slug>`，存 `{fm, body}`）。
6. 保存（btn-draft / btn-publish）：
   - 收集表单 → state.fm；`draft = 按钮 === btn-draft`
   - 新建：校验 slug → `buildContentPath` 得 path；编辑：用 state.path
   - `POST /admin/api/save`，body `{path, frontmatter: state.fm, body, images: state.images.map(({path, base64}) => ({path, base64})), baseSha: state.baseSha || undefined}`
   - 成功：清空 state.images、更新 baseSha（响应后重新 GET file 拿新 sha）、status 显示「已提交 <sha 前 7 位>，约 2-3 分钟后线上生效」；新建成功转编辑模式（URL replaceState 带 path）
   - 400 validation → status 红字列出 fields；409 → 提示刷新；401 → location.reload()
7. 删除：confirm 二次确认 → `POST /admin/api/delete {path, baseSha}` → 成功跳 `/admin/`。
8. 启动时若 localStorage 有比服务端新的镜像，提示「检测到未保存的本地修改，是否恢复？」（confirm）。

**Step 4: src/lib/admin/preview.ts 占位**

```ts
export async function renderPreview(md: string, host: HTMLElement, resolveImage: (src: string) => string): Promise<void> {
  host.textContent = md; // Task 9 替换为完整渲染管线
}
```

**Step 5: 验证**

`npm run build` PASS；wrangler 起服务，浏览器走通：新建 notes → 填表单 → 存草稿 → GitHub admin-e2e 分支出现文件；编辑该文件 → 改标题 → 发布 → draft 变 false。

**Step 6: Commit**

```bash
git add package.json package-lock.json src/pages/admin/edit.astro src/lib/admin/editor.ts src/lib/admin/preview.ts
git commit -m "feat: /admin 编辑页骨架（动态表单 + CodeMirror + 保存/发布/删除）"
```

---

### Task 9: 预览管线（markdown-it + KaTeX + highlight.js + mermaid）

**Files:**
- Modify: `src/lib/admin/preview.ts`（替换占位）

**Step 1: 完整实现**

```ts
// 编辑器实时预览：markdown-it + texmath(KaTeX) + highlight.js + mermaid。
// mermaid 与线上 MermaidRuntime 同库同配置（MERMAID_CONFIG），渲染结果一致。
import MarkdownIt from "markdown-it";
import texmath from "markdown-it-texmath";
import katex from "katex";
import hljs from "highlight.js/lib/common";
import { MERMAID_CONFIG } from "../mermaid-config";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  highlight(code, lang) {
    if (lang === "mermaid") return ""; // mermaid 块不走 hljs
    if (lang && hljs.getLanguage(lang)) {
      try { return hljs.highlight(code, { language: lang }).value; } catch {}
    }
    return "";
  }
}).use(texmath, { engine: katex, delimiters: "dollars" });

let mermaidPromise: Promise<any> | null = null;
function getMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((m) => {
      m.default.initialize(MERMAID_CONFIG);
      return m.default;
    });
  }
  return mermaidPromise;
}

// 缓存：源码 → 渲染好的 SVG。只有源码变化的图才重绘。
const svgCache = new Map<string, string>();
let renderSeq = 0;

export async function renderPreview(mdSrc: string, host: HTMLElement, resolveImage: (src: string) => string): Promise<void> {
  const html = md.render(mdSrc);
  host.innerHTML = html;

  // 相对图片走 Function 代理 / 暂存 blob URL
  host.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("src") ?? "";
    if (src.startsWith("./")) img.src = resolveImage(src);
  });

  // mermaid：markdown-it 输出 <pre><code class="language-mermaid">
  const blocks = [...host.querySelectorAll("pre code.language-mermaid")];
  if (!blocks.length) return;
  const mermaid = await getMermaid();
  const seq = ++renderSeq;
  for (let i = 0; i < blocks.length; i++) {
    const code = blocks[i].textContent ?? "";
    const pre = blocks[i].parentElement!;
    const cached = svgCache.get(code);
    const figure = document.createElement("figure");
    figure.className = "mermaid-wrap";
    if (cached) {
      figure.innerHTML = cached;
    } else {
      try {
        const { svg } = await mermaid.render(`admin-mmd-${seq}-${i}`, code);
        svgCache.set(code, svg);
        figure.innerHTML = svg;
      } catch (err: any) {
        figure.innerHTML = `<div class="mermaid-err">mermaid 语法错误：${String(err?.message ?? err).replace(/</g, "&lt;")}</div><pre>${code.replace(/</g, "&lt;")}</pre>`;
      }
    }
    if (seq !== renderSeq) return; // 已有更新的渲染批次，丢弃本批
    pre.replaceWith(figure);
  }
}
```

注意：`markdown-it-texmath` 无官方类型，若 TS 报错在 `src/env.d.ts` 加 `declare module "markdown-it-texmath";`。katex CSS 已由 BaseLayout 引入。`.mermaid-err` 样式加进 edit.astro（红字提示框）。

**Step 2: 验证**

`npm run build` PASS；wrangler + 浏览器：编辑页输入含 ` ```python ` 代码块、`$E=mc^2$`、` ```mermaid flowchart TD; A-->B ` 的正文，右栏 300ms 内渲染出高亮/公式/流程图；故意写错 mermaid 语法 → 显示错误框且其余预览正常；连续打字不卡顿（同图源码未变不重绘）。

**Step 3: Commit**

```bash
git add src/lib/admin/preview.ts src/env.d.ts src/pages/admin/edit.astro
git commit -m "feat: 编辑器预览管线（代码高亮 + KaTeX + mermaid 增量渲染）"
```

---

### Task 10: 图片粘贴/拖拽暂存 + 预览图片解析

**Files:**
- Modify: `src/lib/admin/editor.ts`

**Step 1: 实现图片暂存**

在 editor.ts 追加：

```ts
// 粘贴/拖拽图片 → 暂存内存（base64 + blob URL），保存时随 MDX 原子 commit。
function imageDir(): string {
  // 文章同名子目录：src/content/posts/x/10-foo.mdx → src/content/posts/x/10-foo/
  const p = state.isNew ? currentNewPath() : state.path;
  return p.replace(/\.mdx$/, "") + "/";
}

async function stageImage(file: File): Promise<void> {
  const ext = (file.name.split(".").pop() || "png").toLowerCase();
  const name = `${Date.now()}.${ext}`;
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  const base64 = btoa(bin);
  const path = imageDir() + name;
  const blobUrl = URL.createObjectURL(file);
  state.images.push({ path, base64, blobUrl });
  // 在光标处插入相对引用
  const rel = `./${path.slice(path.lastIndexOf("/", path.lastIndexOf("/") - 1) + 1)}`;
  const insert = `![${file.name}](${rel})`;
  state.view!.dispatch(state.view!.state.replaceSelection(insert));
}
```

注意 rel 计算：图片与 mdx 同目录下的子目录，相对引用 = `./<文章文件名无扩展>/<name>`，即 `"./" + path.slice(dirOfMdx.length)`。实现时以 mdx 所在目录为基准截取，勿手拼字符串出错；补一个纯函数 `relativeImageRef(mdxPath, imagePath)` 放 editor.ts 顶部并在 test-lib.mjs 加 2 个用例（同 series 目录、notes 目录）。

事件绑定（bootEditor 内）：

```ts
const cmDom = state.view!.dom;
cmDom.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); files.forEach(stageImage); }
});
cmDom.addEventListener("drop", (e) => {
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); files.forEach(stageImage); }
});
cmDom.addEventListener("dragover", (e) => e.preventDefault());
```

**Step 2: resolveImageUrl**

传给 renderPreview 的解析函数：

```ts
function resolveImageUrl(src: string): string {
  const dir = (state.isNew ? currentNewPath() : state.path).replace(/[^/]+$/, "");
  const abs = dir + src.slice(2);
  const staged = state.images.find((i) => i.path === abs);
  if (staged) return staged.blobUrl;
  return `/admin/api/file?path=${encodeURIComponent(abs)}`;
}
```

**Step 3: 保存后清理**

save 成功回调里：`state.images.forEach(i => URL.revokeObjectURL(i.blobUrl)); state.images = [];`，然后重新 GET file 刷新 baseSha（此时图片已入库，预览改走代理）。

**Step 4: 验证**

wrangler + 浏览器：编辑页截图粘贴 → 右栏立即显示图（blob URL）→ 存草稿 → GitHub admin-e2e 分支出现 `notes/<slug>/<ts>.png` 与 mdx 同 commit；重新打开该文章 → 图片经代理正常显示。

**Step 5: Commit**

```bash
git add src/lib/admin/editor.ts scripts/test-lib.mjs
git commit -m "feat: 编辑器图片粘贴/拖拽暂存与原子提交"
```

---

### Task 11: 索引隔离断言 + 文档 + 全量回归

**Files:**
- Modify: `scripts/check-index-isolation.mjs:10`
- Modify: `PUBLISHING_GUIDE.md`（新增「在线写作」章节）

**Step 1: 隔离断言**

```js
const FORBIDDEN = ["/projects/", "/gated/", "/admin/"];
```

注意：`search-index.json` / rss / sitemap 里本就不该有 /admin/；pagefind 因 BaseLayout noindex 的 `data-pagefind-ignore` 不会收录。若断言失败，修页面而不是放宽断言。

**Step 2: 全量回归**

```bash
node scripts/test-lib.mjs && node scripts/lint-content.mjs && npm run build
```

Expected: 全绿 + `Index isolation OK.`

**Step 3: 端到端彩排（wrangler，admin-e2e 分支）**

完整走一遍：登录 → 列表 → 新建 posts（选 series，验证自动编号）→ 粘贴图 → 写 mermaid → 存草稿 → 发布 → 编辑改标题 → 删除。每步核对 GitHub 分支上的 commit 与文件。完成后删掉 admin-e2e 上的测试文件（可在线删除功能本身完成）。

**Step 4: PUBLISHING_GUIDE 新章节**

§12「在线写作（/admin）」：入口 URL、独立密码（ADMIN_PASSWORD，与 gated 不同）、保存即 commit + 2-3 分钟生效、构建额度提醒（每月 500 次，勿高频保存）、与本地 git 并行时的冲突提示处理、Cloudflare 需配置的 3 个加密变量（ADMIN_PASSWORD / ADMIN_SIGNING_KEY / GITHUB_TOKEN）及 fine-grained PAT 权限（单仓 Contents 读写）、本地调试需 `.dev.vars` 同名变量。

**Step 5: 上线 checklist（人工，push 后）**

1. GitHub 生成 fine-grained PAT（仅 zhang-llmlab-site，Contents: Read and write）
2. Cloudflare Dashboard → 项目 → Settings → Environment variables → Production 加密添加：`ADMIN_PASSWORD`、`ADMIN_SIGNING_KEY`（openssl rand -base64 32）、`GITHUB_TOKEN`；三个值备份进密码管理器
3. push → 部署完成后线上验证 `/admin/` 401 → 登录 → 列表 → 存一篇 draft 测试 → 删除
4. rotate 方式同 GATED_PASSWORD（改值 + Retry deployment）

**Step 6: Commit**

```bash
git add scripts/check-index-isolation.mjs PUBLISHING_GUIDE.md
git commit -m "feat: /admin 索引隔离断言 + 在线写作文档"
```

---

## 任务依赖图

```
Task 1 (content-schema) ─┬─→ Task 5 (middleware) ─→ Task 6 (list/file) ─→ Task 7 (save/delete)
Task 2 (mermaid-config) ─┤                                                    │
Task 3 (frontmatter) ────┤                                                    ▼
Task 4 (github-api) ─────┘                          Task 8 (编辑页) ─→ Task 9 (预览) ─→ Task 10 (图片) ─→ Task 11 (收尾)
```

Task 1-4 相互独立可并行；Task 5 起严格串行。每个 Task 独立可 push、可回滚。