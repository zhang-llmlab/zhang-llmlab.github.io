# Tiered Content Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate the current public Astro/GitHub-Pages site into a Cloudflare-Pages-hosted site with three access tiers: public (posts + new notes), OTP-protected (作品集/projects), and shared-password-protected (gated). Reserve a paid tier without implementing it.

**Architecture:** Keep Astro static build. Add two content collections (`notes`, `gated`), add corresponding routes, harden search/RSS/sitemap/pagefind against leaking protected content, ship a Cloudflare Pages Function that gates `/gated/*` with a shared password, and finally migrate to a new private GitHub repo connected to Cloudflare Pages with Access-OTP on `/projects/*`.

**Tech Stack:** Astro 5, `astro:content` + zod, MDX, TypeScript, Cloudflare Pages, Cloudflare Pages Functions (Workers runtime), Cloudflare Access (Zero Trust free), `node --test` + `esbuild` for lightweight testing (existing pattern in `scripts/test-lib.mjs`).

**Design reference:** [docs/superpowers/specs/2026-07-27-tiered-content-site-design.md](../specs/2026-07-27-tiered-content-site-design.md)

## Global Constraints

- Zero new npm dependencies. Reuse `esbuild` (already transitively present) for TS tests, and Astro/pagefind's built-in APIs.
- Site copy is Chinese (zh-CN). Any user-visible strings written in this plan must be preserved verbatim.
- Node 20 in CI (matches current `.github/workflows/deploy.yml`), Node ≥19 required locally (`gated-auth` tests use `globalThis.crypto.subtle`, available since Node 19).
- Cloudflare Pages Function types: the `PagesFunction<Env>` type used in Task 5 is documentation-only — Cloudflare's build pipeline does not require `@cloudflare/workers-types` for the Function to run. If `astro check` complains during local dev, add a `/// <reference types="@cloudflare/workers-types" />` directive at the top of the file OR install `@cloudflare/workers-types` as a devDep (this is the one allowed dep exception).
- Do NOT create `src/content/columns/` or add a `tier` frontmatter field. Paid layer is reserved by omission per spec §9.
- Each task ends with a `git commit` using the repo's existing style (`feat:` / `chore:` / `docs:` prefix, imperative present tense, ≤72-char subject).
- Do NOT delete `src/content/projects/portfolio-site.mdx` — it becomes the first protected item.
- All new files use existing 2-space indent, double-quoted strings, and trailing-comma-none style visible in current source.

---

## File Structure

| Path | Action | Responsibility |
|---|---|---|
| `src/content/config.ts` | modify | Add `notes` + `gated` collection definitions |
| `src/content/notes/.gitkeep` | create | Placeholder so empty collection builds cleanly |
| `src/content/gated/.gitkeep` | create | Placeholder for gated collection |
| `src/pages/notes/index.astro` | create | Public notes list page |
| `src/pages/notes/[slug].astro` | create | Public notes detail page |
| `src/pages/gated/index.astro` | create | Gated list page (protected by Function) |
| `src/pages/gated/[slug].astro` | create | Gated detail page (protected by Function) |
| `src/layouts/BaseLayout.astro` | modify | Add optional `noindex` prop → `<meta name="robots">` |
| `src/layouts/PostLayout.astro` | modify | Pass through `noindex` to BaseLayout |
| `src/pages/projects/index.astro` | modify | Set `noindex`; wrap grid with `data-pagefind-ignore` |
| `src/pages/projects/[slug].astro` | modify | Pass `noindex` to PostLayout |
| `src/pages/search-index.json.ts` | modify | Remove `projects` entries; add `notes`; exclude `gated` |
| `src/pages/rss.xml.ts` | modify | Include `notes` alongside `posts`; explicitly exclude `projects`/`gated` |
| `astro.config.mjs` | modify | Configure sitemap `filter` to exclude `/projects/*` and `/gated/*` |
| `src/components/Nav.astro` | modify | Add 「笔记」 link; add lock icon on 「作品集」 |
| `src/lib/gated-auth.ts` | create | Pure helpers: cookie parse, HMAC token create/verify, form HTML render |
| `functions/gated/_middleware.ts` | create | Cloudflare Pages Function that gates `/gated/*` with shared password |
| `scripts/test-lib.mjs` | modify | Extend to also bundle & test `gated-auth.ts` |
| `scripts/test-gated-auth.mjs` | create | Dedicated test file if `test-lib.mjs` grows unwieldy (optional; folded into existing script if simple) |
| `docs/superpowers/plans/RUNBOOK-migration.md` | create | Operational checklist for the migration (Task 6) |

---

## Task 1: Add `notes` and `gated` collections + minimal seeds

**Files:**
- Modify: `src/content/config.ts`
- Create: `src/content/notes/.gitkeep`, `src/content/gated/.gitkeep`
- Create: `src/content/notes/hello-notes.mdx` (seed, marked `draft: true`), `src/content/gated/hello-gated.mdx` (seed, marked `draft: true`)

**Interfaces:**
- Consumes: existing `defineCollection`, `z` from `astro:content`
- Produces: exports `collections = { posts, projects, notes, gated }` — later tasks use `getCollection("notes")` and `getCollection("gated")`

**Notes schema fields (per spec §3):**

```typescript
title: string
description?: string
pubDate: Date
subject: enum(["机器学习", "深度学习", "系统", "工具", "数学", "其他"])  // 主题
tags: string[]  // default []
draft: boolean  // default false
```

**Gated schema fields (minimal):**

```typescript
title: string
description?: string
pubDate: Date
tags: string[]  // default []
draft: boolean  // default false
```

- [ ] **Step 1.1: Extend `src/content/config.ts`**

Add before the final `export const collections = ...` line:

```typescript
const NOTE_SUBJECTS = [
  "机器学习",
  "深度学习",
  "系统",
  "工具",
  "数学",
  "其他"
] as const;

const notes = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    pubDate: z.coerce.date(),
    subject: z.enum(NOTE_SUBJECTS),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false)
  })
});

const gated = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    description: z.string().optional(),
    pubDate: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false)
  })
});
```

Then change:
```typescript
export const collections = { posts, projects };
```
to:
```typescript
export const collections = { posts, projects, notes, gated };
```

- [ ] **Step 1.2: Create seed MDX files (both `draft: true` so lists stay empty)**

`src/content/notes/hello-notes.mdx`:
```mdx
---
title: "笔记体裁占位"
description: "占位笔记，用于验证 notes 集合能被 Astro 正确加载。请先删除或替换为真正的笔记。"
pubDate: 2026-07-27
subject: "其他"
draft: true
---

这是笔记集合的种子文件，`draft: true`，不会出现在列表页。
```

`src/content/gated/hello-gated.mdx`:
```mdx
---
title: "半公开内容占位"
description: "占位条目，用于验证 gated 集合能被 Astro 正确加载。"
pubDate: 2026-07-27
draft: true
---

这是 gated 集合的种子文件，`draft: true`。
```

Also add empty `.gitkeep` files at `src/content/notes/.gitkeep` and `src/content/gated/.gitkeep` (belt-and-suspenders; harmless if seed exists).

- [ ] **Step 1.3: Verify Astro build ingests new collections**

Run:
```bash
npm run build
```

Expected: build succeeds. Output should show `notes` and `gated` collections being registered (no schema errors).

- [ ] **Step 1.4: Commit**

```bash
git add src/content/config.ts src/content/notes src/content/gated
git commit -m "feat: add notes and gated content collections with seed placeholders"
```

---

## Task 2: Add `/notes/` routes

**Files:**
- Create: `src/pages/notes/index.astro`
- Create: `src/pages/notes/[slug].astro`

**Interfaces:**
- Consumes: `getCollection("notes")` from Task 1, `BaseLayout`, `PostLayout`
- Produces: URL routes `/notes/` and `/notes/[slug]/`

**Pattern reference:** mirror `src/pages/posts/index.astro` and `src/pages/posts/[...slug].astro`; use `[slug].astro` (single segment) matching `projects/[slug].astro`.

- [ ] **Step 2.1: Create list page**

`src/pages/notes/index.astro`:
```astro
---
import { getCollection } from "astro:content";
import BaseLayout from "../../layouts/BaseLayout.astro";

const notes = (await getCollection("notes"))
  .filter((item) => !item.data.draft)
  .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
---

<BaseLayout title="笔记 | zhang-llmlab" description={`共 ${notes.length} 篇学习笔记与基础知识整理。`}>
  <h1 class="page-title">笔记</h1>
  <p class="page-meta">
    <span class="stat-num">{notes.length}</span> 篇
  </p>

  <div class="notes-list">
    {notes.map((note) => (
      <a class="note-item" href={`/notes/${note.slug}/`}>
        <div class="note-item__title">{note.data.title}</div>
        <div class="note-item__meta">
          <span class="tag">{note.data.subject}</span>
          <time>{note.data.pubDate.toISOString().slice(0, 10)}</time>
        </div>
        {note.data.description && <p class="note-item__desc">{note.data.description}</p>}
      </a>
    ))}
    {notes.length === 0 && <p class="empty-state">还没有已发布的笔记。</p>}
  </div>
</BaseLayout>

<style>
  .page-meta {
    margin: 0 0 var(--sp-4);
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
    color: var(--ink-mute);
  }
  .stat-num {
    color: var(--accent);
  }
  .notes-list {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    margin-top: var(--sp-4);
  }
  .note-item {
    display: block;
    padding: var(--sp-3) 0;
    border-top: 1px solid var(--line);
    text-decoration: none;
    color: var(--ink);
  }
  .note-item:first-child {
    border-top: none;
  }
  .note-item__title {
    font-size: 1.05rem;
    font-weight: 600;
    margin-bottom: 0.35rem;
  }
  .note-item__meta {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    font-family: var(--font-mono);
    font-size: var(--fs-xs);
    color: var(--ink-mute);
    margin-bottom: 0.35rem;
  }
  .note-item__desc {
    margin: 0;
    color: var(--ink-soft);
    font-size: 0.94rem;
  }
  .empty-state {
    margin: var(--sp-6) 0;
    font-size: var(--fs-sm);
    color: var(--ink-mute);
    text-align: center;
  }
</style>
```

- [ ] **Step 2.2: Create detail page**

`src/pages/notes/[slug].astro`:
```astro
---
import { getCollection, render } from "astro:content";
import PostLayout from "../../layouts/PostLayout.astro";

export async function getStaticPaths() {
  const notes = (await getCollection("notes")).filter((item) => !item.data.draft);
  return notes.map((note) => ({
    params: { slug: note.slug },
    props: { note }
  }));
}

const { note } = Astro.props;
const { Content } = await render(note);
---

<PostLayout
  title={note.data.title}
  description={note.data.description}
  category={note.data.subject}
  tags={note.data.tags}
>
  <Content />
</PostLayout>
```

- [ ] **Step 2.3: Verify build + dev**

```bash
npm run build
```
Expected: succeeds. `dist/notes/` exists but contains only `index.html` (seed is draft).

Then:
```bash
npm run dev
```
Visit `http://localhost:4321/notes/`. Expected: empty state message shown.

Stop dev, temporarily edit `src/content/notes/hello-notes.mdx` to `draft: false`, rebuild:
```bash
npm run build
```
Expected: `dist/notes/hello-notes/index.html` exists. Revert `draft: true` before committing.

- [ ] **Step 2.4: Commit**

```bash
git add src/pages/notes
git commit -m "feat: add /notes route with list and detail pages"
```

---

## Task 3: Add `/gated/` routes

**Files:**
- Create: `src/pages/gated/index.astro`
- Create: `src/pages/gated/[slug].astro`

**Interfaces:**
- Consumes: `getCollection("gated")` from Task 1
- Produces: URL routes `/gated/` and `/gated/[slug]/` (both later gated by Function in Task 5)

- [ ] **Step 3.1: Create list page**

`src/pages/gated/index.astro`:
```astro
---
import { getCollection } from "astro:content";
import BaseLayout from "../../layouts/BaseLayout.astro";

const items = (await getCollection("gated"))
  .filter((item) => !item.data.draft)
  .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
---

<BaseLayout title="精选 | zhang-llmlab" description="需要密码访问的半公开内容。" noindex>
  <div data-pagefind-ignore>
    <h1 class="page-title">精选</h1>
    <p class="page-meta">此区域内容需要密码，进入后可完整阅读。</p>

    <div class="notes-list">
      {items.map((item) => (
        <a class="note-item" href={`/gated/${item.slug}/`}>
          <div class="note-item__title">{item.data.title}</div>
          {item.data.description && <p class="note-item__desc">{item.data.description}</p>}
        </a>
      ))}
      {items.length === 0 && <p class="empty-state">还没有已发布的内容。</p>}
    </div>
  </div>
</BaseLayout>

<style>
  .page-meta {
    margin: 0 0 var(--sp-4);
    font-family: var(--font-mono);
    font-size: var(--fs-sm);
    color: var(--ink-mute);
  }
  .notes-list {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    margin-top: var(--sp-4);
  }
  .note-item {
    display: block;
    padding: var(--sp-3) 0;
    border-top: 1px solid var(--line);
    text-decoration: none;
    color: var(--ink);
  }
  .note-item:first-child {
    border-top: none;
  }
  .note-item__title {
    font-size: 1.05rem;
    font-weight: 600;
    margin-bottom: 0.35rem;
  }
  .note-item__desc {
    margin: 0;
    color: var(--ink-soft);
    font-size: 0.94rem;
  }
  .empty-state {
    margin: var(--sp-6) 0;
    font-size: var(--fs-sm);
    color: var(--ink-mute);
    text-align: center;
  }
</style>
```

Note: `noindex` prop and `data-pagefind-ignore` are set here for defense-in-depth even before Task 4 wires them into the layout. If `BaseLayout` doesn't yet accept `noindex`, the prop is silently ignored — Task 4 will make it meaningful.

- [ ] **Step 3.2: Create detail page**

`src/pages/gated/[slug].astro`:
```astro
---
import { getCollection, render } from "astro:content";
import PostLayout from "../../layouts/PostLayout.astro";

export async function getStaticPaths() {
  const items = (await getCollection("gated")).filter((item) => !item.data.draft);
  return items.map((item) => ({
    params: { slug: item.slug },
    props: { item }
  }));
}

const { item } = Astro.props;
const { Content } = await render(item);
---

<PostLayout
  title={item.data.title}
  description={item.data.description}
  category="精选"
  tags={item.data.tags}
  noindex
>
  <div data-pagefind-ignore>
    <Content />
  </div>
</PostLayout>
```

- [ ] **Step 3.3: Verify build**

```bash
npm run build
```
Expected: succeeds, `dist/gated/index.html` exists.

- [ ] **Step 3.4: Commit**

```bash
git add src/pages/gated
git commit -m "feat: add /gated route with list and detail pages"
```

---

## Task 4: Index isolation (search, RSS, sitemap, pagefind, meta robots)

Everything that could leak protected content into a public index gets tightened in one pass, because they all serve the same goal (prevent projects/gated from being discoverable outside the gate).

**Files:**
- Modify: `src/layouts/BaseLayout.astro`
- Modify: `src/layouts/PostLayout.astro`
- Modify: `src/pages/projects/index.astro`
- Modify: `src/pages/projects/[slug].astro`
- Modify: `src/pages/search-index.json.ts`
- Modify: `src/pages/search.astro` (kind badge)
- Modify: `src/pages/rss.xml.ts`
- Modify: `astro.config.mjs`
- Create: `scripts/check-index-isolation.mjs`

**Interfaces:**
- `BaseLayout` gains optional `noindex?: boolean` (default false) → renders `<meta name="robots" content="noindex,nofollow">` in head
- `PostLayout` gains optional `noindex?: boolean` → forwards to BaseLayout
- `search-index.json.ts` output shape unchanged, but only contains posts + notes
- `rss.xml.ts` output shape unchanged, but combines posts + notes
- `astro.config.mjs` sitemap gets a `filter` predicate excluding `/projects/*` and `/gated/*`

- [ ] **Step 4.1: Add `noindex` prop to `BaseLayout.astro`**

In the `interface Props` block, add:
```typescript
  noindex?: boolean;
```

In the destructuring:
```typescript
const {
  title = SITE.title,
  description = SITE.description,
  fullWidth = false,
  noindex = false
} = Astro.props;
```

Inside `<head>`, right after the `<meta name="viewport" ...>` line, add:
```astro
{noindex && <meta name="robots" content="noindex,nofollow" />}
```

- [ ] **Step 4.2: Add `noindex` pass-through to `PostLayout.astro`**

Read `src/layouts/PostLayout.astro` first. Add `noindex?: boolean` to its Props interface, destructure with default `false`, and pass it to `<BaseLayout noindex={noindex} ...>`.

- [ ] **Step 4.3: Apply `noindex` + `data-pagefind-ignore` to projects pages**

`src/pages/projects/index.astro` — change the `<BaseLayout ...>` opening to include `noindex`:
```astro
<BaseLayout title="作品集 | zhang-llmlab" noindex>
```

Wrap the `<h1>` and `<div class="grid">` in a `<div data-pagefind-ignore>` block.

`src/pages/projects/[slug].astro` — add `noindex` to the PostLayout invocation and wrap `<Content />` in a `<div data-pagefind-ignore>`:
```astro
<PostLayout
  title={project.data.title}
  description={project.data.description}
  category={project.data.category}
  tags={project.data.tags}
  noindex
>
  <div data-pagefind-ignore>
    <Content />
  </div>
</PostLayout>
```

- [ ] **Step 4.4: Rewrite `src/pages/search-index.json.ts` to exclude projects & gated, include notes**

```typescript
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

/** 供搜索页离线/备用：标题、摘要、专题、关键词等，不做全文分词。
 *  只索引公开内容：posts 与 notes。作品集与 gated 严格排除。 */
export const GET: APIRoute = async () => {
  const posts = (await getCollection("posts")).filter((p) => !p.data.draft);
  const notes = (await getCollection("notes")).filter((n) => !n.data.draft);

  const items = [
    ...posts.map((p) => {
      const parts = [
        p.data.title,
        p.data.description ?? "",
        p.data.series ?? "",
        ...(p.data.keywords ?? []),
        ...(p.data.tags ?? [])
      ];
      return {
        kind: "post" as const,
        title: p.data.title,
        description: p.data.description ?? "",
        url: `/posts/${p.slug}`,
        haystack: parts.join("\n").toLowerCase()
      };
    }),
    ...notes.map((n) => {
      const parts = [
        n.data.title,
        n.data.description ?? "",
        n.data.subject,
        ...(n.data.tags ?? [])
      ];
      return {
        kind: "note" as const,
        title: n.data.title,
        description: n.data.description ?? "",
        url: `/notes/${n.slug}`,
        haystack: parts.join("\n").toLowerCase()
      };
    })
  ];

  return new Response(JSON.stringify({ items }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8"
    }
  });
};
```

Also update `src/pages/search.astro` — around line 144 it currently does:
```javascript
span.textContent = it.kind === "post" ? "文章" : "项目";
```
Replace with:
```javascript
span.textContent = it.kind === "post" ? "文章" : "笔记";
```
(Only `post` and `note` kinds remain after this task; the old `project` kind is gone.)

- [ ] **Step 4.5: Rewrite `src/pages/rss.xml.ts` to include notes**

```typescript
import rss from "@astrojs/rss";
import { getCollection } from "astro:content";
import { SITE } from "../site.config";

export async function GET(context: { site: URL }) {
  const posts = (await getCollection("posts"))
    .filter((item) => !item.data.draft)
    .map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.pubDate,
      link: `/posts/${post.slug}/`
    }));

  const notes = (await getCollection("notes"))
    .filter((item) => !item.data.draft)
    .map((note) => ({
      title: `[笔记] ${note.data.title}`,
      description: note.data.description,
      pubDate: note.data.pubDate,
      link: `/notes/${note.slug}/`
    }));

  const items = [...posts, ...notes].sort(
    (a, b) => b.pubDate.valueOf() - a.pubDate.valueOf()
  );

  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site,
    items,
    customData: `<language>zh-cn</language>`
  });
}
```

- [ ] **Step 4.6: Exclude protected paths from sitemap**

`astro.config.mjs` — change the `integrations` line to configure sitemap with a `filter`:
```javascript
integrations: [
  mdx(),
  sitemap({
    filter: (page) => !page.includes("/projects/") && !page.includes("/gated/")
  })
],
```

- [ ] **Step 4.7: Write isolation check script**

`scripts/check-index-isolation.mjs`:
```javascript
#!/usr/bin/env node
// Post-build sanity check: confirm that dist/ artifacts do not leak
// /projects/ or /gated/ URLs into public indices. Fails build if they do.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

const checks = [
  { file: "rss.xml", forbidden: ["/projects/", "/gated/"] },
  { file: "sitemap-0.xml", forbidden: ["/projects/", "/gated/"] },
  { file: "search-index.json", forbidden: ["/projects/", "/gated/"] }
];

let failed = false;
for (const { file, forbidden } of checks) {
  const path = join(distDir, file);
  if (!existsSync(path)) {
    console.warn(`[skip] ${file} not found`);
    continue;
  }
  const content = readFileSync(path, "utf8");
  for (const needle of forbidden) {
    if (content.includes(needle)) {
      console.error(`[FAIL] ${file} contains forbidden path: ${needle}`);
      failed = true;
    }
  }
  if (!failed) console.log(`[ok] ${file}`);
}

if (failed) {
  console.error("Index isolation check failed. Protected paths leaked into a public index.");
  process.exit(1);
}
console.log("Index isolation OK.");
```

Note: Astro's sitemap output filename depends on integration version — if `sitemap-0.xml` doesn't exist after build, adjust to the actual filename (grep `dist/*.xml`). If `sitemap-index.xml` + `sitemap-0.xml` pattern is used, check both.

- [ ] **Step 4.8: Wire the check into `npm run build` (or CI)**

Update `.github/workflows/deploy.yml` — after the `Build Astro and Pagefind index` step, add:
```yaml
      - name: Verify index isolation
        run: node scripts/check-index-isolation.mjs
```

Also add it locally by chaining in `package.json` scripts:
```json
"build": "astro build && pagefind --site dist --output-subdir pagefind && node scripts/check-index-isolation.mjs"
```

- [ ] **Step 4.9: Run full build and verify**

Add one non-draft note temporarily (`src/content/notes/hello-notes.mdx` → `draft: false`), then:
```bash
npm run build
```
Expected: build succeeds, `check-index-isolation.mjs` prints `Index isolation OK.`, RSS/sitemap/search-index contain notes but no projects/gated URLs.

Revert the draft flag before committing.

- [ ] **Step 4.10: Commit**

```bash
git add src/layouts src/pages/projects src/pages/search-index.json.ts src/pages/search.astro src/pages/rss.xml.ts astro.config.mjs scripts/check-index-isolation.mjs package.json .github/workflows/deploy.yml
git commit -m "feat: isolate projects and gated from search/rss/sitemap/pagefind"
```

---

## Task 5: Shared-password gate for `/gated/*` (Cloudflare Pages Function)

**Files:**
- Create: `src/lib/gated-auth.ts` (pure helpers)
- Create: `functions/gated/_middleware.ts` (Cloudflare Pages Function glue)
- Modify: `scripts/test-lib.mjs` to bundle & test `gated-auth.ts`

**Interfaces:**
- `src/lib/gated-auth.ts` exports:
  - `parseCookie(header: string, name: string): string | null`
  - `createToken(signingKey: string, now?: number): Promise<string>` — returns `<timestamp>.<base64url-hmac>` string
  - `verifyToken(token: string, signingKey: string, maxAgeSeconds: number, now?: number): Promise<boolean>`
  - `renderLoginForm(actionPath: string, errorMsg?: string): string` — returns full HTML page
- `functions/gated/_middleware.ts` exports a Cloudflare-compatible `onRequest` handler.

**Design notes:**
- Token format: `"${issuedAtSeconds}.${base64url(HMAC-SHA256(signingKey, String(issuedAtSeconds)))}"`. Cookie holds this raw string.
- Cookie name: `gated_auth`. Attributes: `HttpOnly; Secure; SameSite=Strict; Path=/gated; Max-Age=2592000` (30 days).
- Password check uses `crypto.subtle` constant-time comparison to avoid timing leaks. For string equality this means encoding both sides and comparing via a length-independent byte comparison.
- Web Crypto API (`crypto.subtle.sign`, `crypto.subtle.importKey`) is available in Cloudflare Workers runtime and in Node ≥19, so the same code runs in both prod and tests.

- [ ] **Step 5.1: Write failing tests for pure helpers**

Append to `scripts/test-lib.mjs`. First find the existing test block (search for `test(` calls) and add new tests for the gated helpers. If the file structure makes this awkward, create `scripts/test-gated-auth.mjs` as a sibling with the same esbuild pattern and add `node scripts/test-gated-auth.mjs` to the CI test step.

Tests to add:

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";

// The following assume gatedAuth is exported from the bundled test entry.
// If splitting into a new file, replicate the esbuild bundle-and-import setup
// from test-lib.mjs targeting src/lib/gated-auth.ts.

test("parseCookie returns value for named cookie", () => {
  assert.equal(
    gatedAuth.parseCookie("foo=1; gated_auth=abc.def; other=x", "gated_auth"),
    "abc.def"
  );
});

test("parseCookie returns null when missing", () => {
  assert.equal(gatedAuth.parseCookie("foo=1", "gated_auth"), null);
});

test("parseCookie handles empty header", () => {
  assert.equal(gatedAuth.parseCookie("", "gated_auth"), null);
});

test("createToken produces timestamp.signature format", async () => {
  const token = await gatedAuth.createToken("secret-key", 1_700_000_000);
  const [ts, sig] = token.split(".");
  assert.equal(ts, "1700000000");
  assert.ok(sig && sig.length > 0);
});

test("verifyToken accepts a freshly minted token", async () => {
  const now = 1_700_000_000;
  const token = await gatedAuth.createToken("secret-key", now);
  const ok = await gatedAuth.verifyToken(token, "secret-key", 2_592_000, now);
  assert.equal(ok, true);
});

test("verifyToken rejects a token past maxAge", async () => {
  const issued = 1_700_000_000;
  const token = await gatedAuth.createToken("secret-key", issued);
  const later = issued + 2_592_001; // 30 days + 1 second
  const ok = await gatedAuth.verifyToken(token, "secret-key", 2_592_000, later);
  assert.equal(ok, false);
});

test("verifyToken rejects a token signed with different key", async () => {
  const token = await gatedAuth.createToken("key-A", 1_700_000_000);
  const ok = await gatedAuth.verifyToken(token, "key-B", 2_592_000, 1_700_000_000);
  assert.equal(ok, false);
});

test("verifyToken rejects tampered timestamp", async () => {
  const token = await gatedAuth.createToken("key-A", 1_700_000_000);
  const [, sig] = token.split(".");
  const tampered = `9999999999.${sig}`;
  const ok = await gatedAuth.verifyToken(tampered, "key-A", 2_592_000, 1_700_000_000);
  assert.equal(ok, false);
});

test("verifyToken rejects malformed token", async () => {
  assert.equal(await gatedAuth.verifyToken("not-a-token", "k", 100, 0), false);
  assert.equal(await gatedAuth.verifyToken("", "k", 100, 0), false);
});

test("renderLoginForm includes the form action and no XSS from errorMsg", () => {
  const html = gatedAuth.renderLoginForm("/gated/foo", "<script>alert(1)</script>");
  assert.ok(html.includes('action="/gated/foo"'));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});
```

Update the esbuild `writeFileSync` block in `test-lib.mjs` to also re-export from `gated-auth.ts`:
```javascript
writeFileSync(
  entryPath,
  `export { excerpt } from ${JSON.stringify(join(libDir, "text.ts"))};
export { readingTime } from ${JSON.stringify(join(libDir, "reading-time.ts"))};
export { SERIES_META } from ${JSON.stringify(join(libDir, "series-meta.ts"))};
export * as gatedAuth from ${JSON.stringify(join(libDir, "gated-auth.ts"))};
`
);
```

- [ ] **Step 5.2: Run tests to verify they fail**

```bash
node scripts/test-lib.mjs
```
Expected: fails on `gatedAuth` import (module doesn't exist yet).

- [ ] **Step 5.3: Implement `src/lib/gated-auth.ts`**

```typescript
// Pure helpers for the /gated/* Pages Function.
// All crypto uses the Web Crypto API — same code runs in Cloudflare Workers
// and in Node 19+ tests.

export function parseCookie(header: string, name: string): string | null {
  if (!header) return null;
  const parts = header.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return part.slice(idx + 1).trim();
  }
  return null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacSha256Hex(signingKey: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(signingKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return base64UrlEncode(new Uint8Array(sig));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createToken(signingKey: string, now?: number): Promise<string> {
  const ts = Math.floor((now ?? Date.now() / 1000));
  const sig = await hmacSha256Hex(signingKey, String(ts));
  return `${ts}.${sig}`;
}

export async function verifyToken(
  token: string,
  signingKey: string,
  maxAgeSeconds: number,
  now?: number
): Promise<boolean> {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const tsStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(tsStr) || !sig) return false;

  const ts = parseInt(tsStr, 10);
  const nowSec = Math.floor(now ?? Date.now() / 1000);
  if (nowSec - ts > maxAgeSeconds || ts > nowSec + 60) return false; // clock skew tolerance

  const expected = await hmacSha256Hex(signingKey, tsStr);
  return constantTimeEqual(sig, expected);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderLoginForm(actionPath: string, errorMsg?: string): string {
  const err = errorMsg ? `<p class="err">${escapeHtml(errorMsg)}</p>` : "";
  const action = escapeHtml(actionPath);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width" />
<meta name="robots" content="noindex,nofollow" />
<title>需要密码 | zhang-llmlab</title>
<style>
  body { font-family: -apple-system, "Noto Sans SC", sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #111; color: #eee; }
  .box { max-width: 340px; padding: 2rem; border: 1px solid #333; border-radius: 8px; background: #1a1a1a; }
  h1 { margin: 0 0 .5rem; font-size: 1.15rem; font-weight: 600; }
  p { margin: .35rem 0 1rem; color: #aaa; font-size: .9rem; }
  input { width: 100%; box-sizing: border-box; padding: .55rem .7rem; font-size: .95rem; background: #0d0d0d; color: #eee; border: 1px solid #333; border-radius: 4px; }
  button { margin-top: .75rem; width: 100%; padding: .55rem; font-size: .95rem; background: #4a9eff; color: #fff; border: 0; border-radius: 4px; cursor: pointer; }
  button:hover { background: #3a8eef; }
  .err { color: #f88; font-size: .85rem; margin-top: .5rem; }
</style>
</head>
<body>
  <form class="box" method="POST" action="${action}">
    <h1>需要密码</h1>
    <p>此区域内容受密码保护，请输入访问密码。</p>
    <input name="password" type="password" autocomplete="current-password" autofocus required />
    <button type="submit">进入</button>
    ${err}
  </form>
</body>
</html>`;
}
```

- [ ] **Step 5.4: Run tests to verify they pass**

```bash
node scripts/test-lib.mjs
```
Expected: all tests pass, including 10 new ones for gated-auth.

- [ ] **Step 5.5: Implement the Pages Function**

`functions/gated/_middleware.ts`:
```typescript
import {
  parseCookie,
  createToken,
  verifyToken,
  renderLoginForm
} from "../../src/lib/gated-auth";

interface Env {
  GATED_PASSWORD: string;
  GATED_SIGNING_KEY: string;
}

const COOKIE_NAME = "gated_auth";
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (!env.GATED_PASSWORD || !env.GATED_SIGNING_KEY) {
    return new Response("Gated area is misconfigured (missing secrets).", { status: 500 });
  }

  // Already authenticated?
  const cookieHeader = request.headers.get("Cookie") ?? "";
  const token = parseCookie(cookieHeader, COOKIE_NAME);
  if (token && (await verifyToken(token, env.GATED_SIGNING_KEY, MAX_AGE_SECONDS))) {
    return next();
  }

  // Login attempt
  if (request.method === "POST") {
    const form = await request.formData();
    const password = String(form.get("password") ?? "");
    if (password && password === env.GATED_PASSWORD) {
      const newToken = await createToken(env.GATED_SIGNING_KEY);
      return new Response(null, {
        status: 303,
        headers: {
          "Location": url.pathname,
          "Set-Cookie": `${COOKIE_NAME}=${newToken}; HttpOnly; Secure; SameSite=Strict; Path=/gated; Max-Age=${MAX_AGE_SECONDS}`,
          "Cache-Control": "no-store"
        }
      });
    }
    return new Response(renderLoginForm(url.pathname, "密码错误"), {
      status: 401,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store"
      }
    });
  }

  // GET without valid cookie → show form
  return new Response(renderLoginForm(url.pathname), {
    status: 401,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
};
```

Note the constant-time password comparison: for this specific use case (single short-lived shared password, HTTPS-only), a plain `===` is acceptable — the more important constant-time check is inside `verifyToken` for the HMAC signature.

- [ ] **Step 5.6: Manually verify with wrangler pages dev**

First-time only: install wrangler globally or use npx.

Create a temporary `.dev.vars` file at repo root (⚠ `.gitignore` it):
```bash
echo "GATED_PASSWORD=test-password" > .dev.vars
echo "GATED_SIGNING_KEY=test-signing-key-do-not-use-in-prod" >> .dev.vars
echo ".dev.vars" >> .gitignore
```

Build & serve:
```bash
npm run build
npx wrangler pages dev dist --compatibility-date=2024-05-01
```

In another terminal:
```bash
# Should get 401 with login form
curl -sI http://localhost:8788/gated/

# Login with wrong password → 401
curl -si -X POST -d "password=wrong" http://localhost:8788/gated/

# Login with correct password → 303 redirect + Set-Cookie
curl -si -X POST -d "password=test-password" http://localhost:8788/gated/

# Copy the gated_auth=... value from Set-Cookie, then:
curl -sI -H "Cookie: gated_auth=<value>" http://localhost:8788/gated/
# Expected: 200
```

If all four checks behave as expected, the function works.

- [ ] **Step 5.7: Commit**

```bash
git add src/lib/gated-auth.ts functions/gated/_middleware.ts scripts/test-lib.mjs .gitignore
git commit -m "feat: add shared-password gate for /gated via Pages Function"
```

---

## Task 6: Nav updates (add 笔记, lock icons)

**Files:**
- Modify: `src/components/Nav.astro`

**Interfaces:** none new; visual/UX only.

- [ ] **Step 6.1: Update the `links` array and render lock icons**

In `src/components/Nav.astro`, change the `links` array to:
```typescript
const links = [
  { href: "/", label: "首页" },
  { href: "/posts", label: "文章" },
  { href: "/notes", label: "笔记" },
  { href: "/series", label: "专题" },
  { href: "/projects", label: "作品集", locked: true },
  { href: "/gated", label: "精选", locked: true },
  { href: "/search", label: "搜索" }
];
```

Update the type of links (if TS complains) by adding `locked?: boolean` to the inferred shape — or explicitly annotate:
```typescript
const links: Array<{ href: string; label: string; locked?: boolean }> = [ ... ];
```

Change the link rendering to conditionally render a small lock glyph:
```astro
{links.map((link) => (
  <li>
    <a
      class:list={["site-nav__link", { "is-active": linkActive(link.href, currentPath) }]}
      href={link.href}
      aria-current={linkActive(link.href, currentPath) ? "page" : undefined}
    >
      {link.label}
      {link.locked && <span class="lock" aria-label="需要访问权限">🔒</span>}
    </a>
  </li>
))}
```

Add to the `<style>` block:
```css
.lock {
  margin-left: 0.2rem;
  font-size: 0.75em;
  opacity: 0.7;
}
```

- [ ] **Step 6.2: Verify visually**

```bash
npm run dev
```
Visit `/` — nav should show 首页/文章/笔记/专题/作品集🔒/精选🔒/搜索.

- [ ] **Step 6.3: Commit**

```bash
git add src/components/Nav.astro
git commit -m "feat: add 笔记 nav entry and lock icons on protected sections"
```

---

## Task 7: Migration runbook (manual, operational)

**Files:**
- Create: `docs/superpowers/plans/RUNBOOK-migration.md`

**Nature:** This task is not TDD. It is an ordered operational checklist executed against GitHub, Cloudflare, and the local machine. Each step has a verification check.

**Interfaces:** none (this is the deploy handoff).

- [ ] **Step 7.1: Draft the runbook file with the following exact content**

`docs/superpowers/plans/RUNBOOK-migration.md`:
````markdown
# Migration Runbook: Public GH Pages → Private Repo + Cloudflare Pages

Run this AFTER all code tasks (Tasks 1-6) are committed to `main` in the current
public repo and CI is green.

## Phase A — Create private repo and mirror history

- [ ] On github.com, create a new **private** repo, e.g. `zhang-llmlab-site`.
      Do NOT initialize with README/gitignore/license.

- [ ] From the current local checkout:
  ```bash
  git remote add private git@github.com:<user>/zhang-llmlab-site.git
  git push private main
  git push private --tags
  ```

- [ ] Verify on github.com that the new private repo has the same commit history
      as the public one.

## Phase B — Connect Cloudflare Pages

- [ ] Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** →
      **Connect to Git** → authorize the Cloudflare GitHub App on the private repo.

- [ ] Configure build:
  - Framework preset: **Astro**
  - Build command: `npm run build`
  - Output directory: `dist`
  - Node version (env): `NODE_VERSION=20`

- [ ] Deploy. Wait for green build. Note the assigned `<project>.pages.dev` URL.

- [ ] Visit `https://<project>.pages.dev/` — the public site should render.

## Phase C — Configure Pages Function secrets

- [ ] Choose two secrets (strong random strings, ≥32 chars each). Generate with:
  ```bash
  openssl rand -base64 32   # GATED_PASSWORD
  openssl rand -base64 48   # GATED_SIGNING_KEY
  ```

- [ ] Cloudflare Dashboard → your Pages project → **Settings** → **Environment variables** →
      **Production** → add:
  - `GATED_PASSWORD` (encrypt / mark as secret)
  - `GATED_SIGNING_KEY` (encrypt / mark as secret)

- [ ] Trigger a redeploy so the Function picks up the new env vars
      (Deployments → latest → **Retry deployment**).

- [ ] Verify: `curl -sI https://<project>.pages.dev/gated/` returns `HTTP/2 401`
      and body contains 「需要密码」 form.

- [ ] Verify: POST with the correct password returns `303` + `Set-Cookie: gated_auth=...`.

## Phase D — Configure Cloudflare Access for /projects/*

- [ ] Cloudflare Dashboard → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.

- [ ] Application config:
  - Name: `zhang-llmlab projects`
  - Session duration: **7 days**
  - Application domain: `<project>.pages.dev`, Path: `/projects/*`

- [ ] Identity provider: enable **One-time PIN** (default in free plan).

- [ ] Add a policy:
  - Name: `Allowed emails`
  - Action: **Allow**
  - Selector: **Emails**
  - Value: your own email + any trusted collaborators (comma-separated)

- [ ] Save. Verify: visit `https://<project>.pages.dev/projects/` in an incognito
      window → Cloudflare Access login page appears → email input → correct email
      receives 6-digit PIN → PIN accepted → projects list renders.

- [ ] Verify: repeat with an email NOT on the allowlist → after PIN entry, access is denied.

## Phase E — Retire the old public repo

- [ ] In the old public repo (`zhang-llmlab.github.io`), on `main`:
  - Replace the deploy source with a single `index.html` that meta-refreshes to the new URL. Simplest: put the file at the repo root, disable Astro deploy workflow (delete or comment out `deploy.yml`), enable GitHub Pages "Deploy from branch: main / (root)".
  - Contents of `index.html`:
    ```html
    <!doctype html>
    <html lang="zh-CN"><head>
    <meta charset="utf-8">
    <meta http-equiv="refresh" content="5;url=https://<project>.pages.dev/">
    <title>已迁移 · zhang-llmlab</title>
    </head><body style="font-family:sans-serif;max-width:38rem;margin:4rem auto;padding:0 1rem;line-height:1.6;">
    <h1>站点已迁移</h1>
    <p>本站已迁移至新地址。5 秒后自动跳转，或点击：</p>
    <p><a href="https://<project>.pages.dev/">https://&lt;project&gt;.pages.dev/</a></p>
    </body></html>
    ```
  - Commit and push.

- [ ] Wait 1-2 months for search-engine indexing to migrate.

- [ ] Then archive the old repo (GitHub → repo Settings → bottom → **Archive this repository**).

## Phase F — Post-migration sanity

- [ ] `https://<project>.pages.dev/rss.xml` — contains `/posts/` and `/notes/` items, no `/projects/` or `/gated/`.
- [ ] `https://<project>.pages.dev/sitemap-index.xml` (and the referenced `sitemap-0.xml`) — no `/projects/` or `/gated/`.
- [ ] `https://<project>.pages.dev/search` — search returns notes but no projects.
- [ ] Rotate the shared password: change `GATED_PASSWORD` in Cloudflare Pages env → Retry deployment → old cookie users can still enter until you also rotate `GATED_SIGNING_KEY`, at which point all sessions invalidate.

## Rollback

If Cloudflare Pages behaves unexpectedly, the old public repo still has full history and the old GitHub Pages deploy workflow. Revert Phase E (restore original files, re-enable deploy workflow) to fall back to the old URL within minutes. Private repo remains intact for a retry.
````

- [ ] **Step 7.2: Commit the runbook**

```bash
git add docs/superpowers/plans/RUNBOOK-migration.md
git commit -m "docs: add migration runbook for GH Pages → Cloudflare Pages"
```

- [ ] **Step 7.3: Execute the runbook**

Follow `docs/superpowers/plans/RUNBOOK-migration.md` end to end. This is the actual go-live. Do NOT delete the old public repo until Phase F is fully verified — archive-not-delete.

---

## Post-implementation checklist (verification against spec)

Confirm each spec §12 acceptance criterion:

- [ ] New private repo builds on Cloudflare Pages, reachable at `<project>.pages.dev`
- [ ] `/projects/xxx` unauthenticated → Cloudflare Access OTP page
- [ ] Email not on allowlist → cannot get in
- [ ] `/gated/xxx` unauthenticated → password form
- [ ] Correct password → 30-day cookie → subsequent visits pass through
- [ ] `/rss.xml`, `/search`, `/sitemap-*.xml` contain no `/projects/` or `/gated/` URLs
- [ ] Old repo redirects to new URL
- [ ] `posts` and `notes` fully public, SEO parity with pre-migration
