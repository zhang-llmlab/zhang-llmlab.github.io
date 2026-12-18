#!/usr/bin/env node
// Ad-hoc test runner. No new deps. Run with: node scripts/test-lib.mjs
//
// Node <22 cannot import `.ts` files directly. We use esbuild (already installed
// transitively via astro/pagefind) to transpile the three lib files into a tmp
// ESM bundle, then dynamic-import it. Zero new dependencies.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { webcrypto } from "node:crypto";

// Node 19+ exposes `globalThis.crypto`; Node 18 launched via `node file.mjs`
// does not. Shim it so the bundled lib code (which uses the Web Crypto API
// directly, as it does in Cloudflare Workers) can run under the local test
// harness. Production is untouched.
if (typeof globalThis.crypto === "undefined") {
  globalThis.crypto = webcrypto;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const libDir = join(__dirname, "..", "src", "lib");

// Bundle the three lib files into one ESM module in a tmp dir.
const outDir = mkdtempSync(join(tmpdir(), "test-lib-"));
const entryPath = join(outDir, "entry.ts");
writeFileSync(
  entryPath,
  `export { excerpt } from ${JSON.stringify(join(libDir, "text.ts"))};
export { readingTime } from ${JSON.stringify(join(libDir, "reading-time.ts"))};
export { SERIES_META } from ${JSON.stringify(join(libDir, "series-meta.ts"))};
export * as gatedAuth from ${JSON.stringify(join(libDir, "gated-auth.ts"))};
export * as contentSchema from ${JSON.stringify(join(libDir, "content-schema.ts"))};
export * as frontmatter from ${JSON.stringify(join(libDir, "frontmatter.ts"))};
export * as githubApi from ${JSON.stringify(join(libDir, "github-api.ts"))};
export { onRequestPost as adminSave } from ${JSON.stringify(join(__dirname, "..", "functions", "admin", "api", "save.ts"))};
export { onRequestPost as adminDelete } from ${JSON.stringify(join(__dirname, "..", "functions", "admin", "api", "delete.ts"))};
export { onRequestGet as adminSeriesGet, onRequestPost as adminSeriesPost } from ${JSON.stringify(join(__dirname, "..", "functions", "admin", "api", "series.ts"))};
`
);
const outFile = join(outDir, "bundle.mjs");
await build({
  entryPoints: [entryPath],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node18",
  outfile: outFile,
  logLevel: "silent"
});

const mod = await import(pathToFileURL(outFile).href);
const { excerpt, readingTime, SERIES_META, gatedAuth, contentSchema, frontmatter, githubApi, adminSave, adminDelete, adminSeriesGet, adminSeriesPost } = mod;

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err.message}`);
    process.exitCode = 1;
  }
}

console.log("excerpt()");
await test("returns empty string on undefined", () => {
  assert.equal(excerpt(undefined), "");
});
await test("returns empty string on empty", () => {
  assert.equal(excerpt(""), "");
});
await test("strips table pipes and separator rows", () => {
  const s = excerpt("| 框架 | 定位 | 特点 | | --------------------- | ---------------------- |");
  assert.ok(!s.includes("|"), `pipes not stripped: ${s}`);
  assert.ok(!s.includes("---"), `separator not stripped: ${s}`);
  assert.ok(s.includes("框架"), `content lost: ${s}`);
});
await test("strips blockquote markers", () => {
  assert.equal(excerpt("> 作为 Agent 开发工程师视角的思考"), "作为 Agent 开发工程师视角的思考");
});
await test("strips bold/italic asterisks", () => {
  assert.equal(excerpt("**Harness** 是包裹在 **LLM** 外面"), "Harness 是包裹在 LLM 外面");
});
await test("preserves link anchor text, drops URL", () => {
  assert.equal(excerpt("参见 [文档](https://example.com) 章节"), "参见 文档 章节");
});
await test("drops images entirely", () => {
  assert.equal(excerpt("前 ![alt](/img.png) 后"), "前  后".replace(/\s+/g, " ").trim());
});
await test("collapses whitespace", () => {
  assert.equal(excerpt("a    b\n\n\tc"), "a b c");
});
await test("truncates and adds ellipsis at 120 chars by default", () => {
  const long = "字".repeat(200);
  const out = excerpt(long);
  assert.equal(out.length, 121, `got ${out.length}`);
  assert.ok(out.endsWith("…"));
});
await test("custom maxLen", () => {
  assert.equal(excerpt("字字字字字", 3), "字字字…");
});

console.log("readingTime()");
await test("returns 1 for empty body", () => {
  assert.equal(readingTime(""), 1);
});
await test("300 Chinese chars = 1 min", () => {
  assert.equal(readingTime("字".repeat(300)), 1);
});
await test("900 Chinese chars = 3 min", () => {
  assert.equal(readingTime("字".repeat(900)), 3);
});
await test("250 English words = 1 min", () => {
  assert.equal(readingTime(Array(250).fill("hello").join(" ")), 1);
});
await test("mixed Chinese + English rounds up", () => {
  // 300 zh (1 min) + 250 en (1 min) = 2 min
  const body = "字".repeat(300) + " " + Array(250).fill("hello").join(" ");
  assert.equal(readingTime(body), 2);
});

console.log("SERIES_META");
await test("has all 6 series keys", () => {
  const expected = ["langgraph", "pytorch", "ml-basics", "agent-dev", "skills", "harness"];
  for (const k of expected) {
    assert.ok(SERIES_META[k], `missing key: ${k}`);
    assert.ok(SERIES_META[k].title, `missing title for: ${k}`);
  }
});
await test("titles are Chinese human-readable", () => {
  // spec §6.4 canonical titles
  assert.equal(SERIES_META.langgraph.title, "LangGraph 与智能体应用");
  assert.equal(SERIES_META.pytorch.title, "PyTorch 深度学习基础");
  assert.equal(SERIES_META["ml-basics"].title, "机器学习基础");
  assert.equal(SERIES_META["agent-dev"].title, "Agent 开发实践");
  assert.equal(SERIES_META.skills.title, "Skills 协议");
  assert.equal(SERIES_META.harness.title, "Harness 工程");
});

console.log("gatedAuth.parseCookie()");
await test("returns value for named cookie", () => {
  assert.equal(
    gatedAuth.parseCookie("foo=1; gated_auth=abc.def; other=x", "gated_auth"),
    "abc.def"
  );
});
await test("returns null when missing", () => {
  assert.equal(gatedAuth.parseCookie("foo=1", "gated_auth"), null);
});
await test("handles empty header", () => {
  assert.equal(gatedAuth.parseCookie("", "gated_auth"), null);
});

console.log("gatedAuth.createToken() / verifyToken()");
await test("createToken produces timestamp.signature format", async () => {
  const token = await gatedAuth.createToken("secret-key", 1_700_000_000);
  const [ts, sig] = token.split(".");
  assert.equal(ts, "1700000000");
  assert.ok(sig && sig.length > 0);
});
await test("verifyToken accepts a freshly minted token", async () => {
  const now = 1_700_000_000;
  const token = await gatedAuth.createToken("secret-key", now);
  const ok = await gatedAuth.verifyToken(token, "secret-key", 2_592_000, now);
  assert.equal(ok, true);
});
await test("verifyToken rejects a token past maxAge", async () => {
  const issued = 1_700_000_000;
  const token = await gatedAuth.createToken("secret-key", issued);
  const later = issued + 2_592_001; // 30 days + 1 second
  const ok = await gatedAuth.verifyToken(token, "secret-key", 2_592_000, later);
  assert.equal(ok, false);
});
await test("verifyToken rejects a token signed with different key", async () => {
  const token = await gatedAuth.createToken("key-A", 1_700_000_000);
  const ok = await gatedAuth.verifyToken(token, "key-B", 2_592_000, 1_700_000_000);
  assert.equal(ok, false);
});
await test("verifyToken rejects tampered timestamp", async () => {
  const token = await gatedAuth.createToken("key-A", 1_700_000_000);
  const [, sig] = token.split(".");
  const tampered = `9999999999.${sig}`;
  const ok = await gatedAuth.verifyToken(tampered, "key-A", 2_592_000, 1_700_000_000);
  assert.equal(ok, false);
});
await test("verifyToken rejects malformed token", async () => {
  assert.equal(await gatedAuth.verifyToken("not-a-token", "k", 100, 0), false);
  assert.equal(await gatedAuth.verifyToken("", "k", 100, 0), false);
});

console.log("gatedAuth.renderLoginForm()");
await test("includes the form action and no XSS from errorMsg", () => {
  const html = gatedAuth.renderLoginForm("/gated/foo", "<script>alert(1)</script>");
  assert.ok(html.includes('action="/gated/foo"'));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});

console.log("contentSchema");
await test("枚举与 config.ts 一致", async () => {
  const { readFileSync } = await import("node:fs");
  const cfg = readFileSync(join(__dirname, "..", "src", "content", "config.ts"), "utf8");
  // config.ts 直接 import 同一份枚举（结构性一致）；在线扩分类/系列后数量会增长，不断言固定个数
  assert.ok(cfg.includes('import { CATEGORIES, SERIES, NOTE_SUBJECTS } from "../lib/content-schema"'));
  assert.ok(contentSchema.CATEGORIES.length >= 8);
  assert.ok(contentSchema.SERIES.length >= 8);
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
await test("relativeImageRef：文章目录基准的相对引用", () => {
  assert.equal(
    contentSchema.relativeImageRef("src/content/posts/pytorch/05-foo.mdx", "src/content/posts/pytorch/05-foo/123.png"),
    "./05-foo/123.png"
  );
  assert.equal(
    contentSchema.relativeImageRef("src/content/notes/bar.mdx", "src/content/notes/bar/x.jpg"),
    "./bar/x.jpg"
  );
});
await test("planSeriesMaintenance：编辑旧文新增系列自动取号（修复 series/seriesOrder 成对报错）", () => {
  const posts = [
    { path: "src/content/posts/pytorch/01-a.mdx", fm: { series: "pytorch", seriesOrder: 1 } },
    { path: "src/content/posts/pytorch/02-b.mdx", fm: { series: "pytorch", seriesOrder: 2 } }
  ];
  // 编辑无系列旧文，填 series 但缺 seriesOrder → 分配 max+1
  const r = contentSchema.planSeriesMaintenance({}, { series: "pytorch" }, false, posts);
  assert.equal(r.assignOrder, 3);
  assert.deepEqual(r.renumber, []);
  // 空系列 → 从 1 开始
  assert.equal(contentSchema.planSeriesMaintenance({}, { series: "gpu" }, false, posts).assignOrder, 1);
  // 编辑时系列未变且已有编号 → 不动
  const keep = contentSchema.planSeriesMaintenance(
    { series: "pytorch", seriesOrder: 2 },
    { series: "pytorch", seriesOrder: 2 },
    false,
    posts
  );
  assert.equal(keep.assignOrder, null);
  assert.deepEqual(keep.renumber, []);
  // 新建已带编号 → 信任客户端，不重新取号
  assert.equal(contentSchema.planSeriesMaintenance({}, { series: "pytorch", seriesOrder: 3 }, true, posts).assignOrder, null);
});
await test("planSeriesMaintenance：移出/切换系列时原系列重新连号", () => {
  const posts = [
    { path: "p1.mdx", fm: { series: "pytorch", seriesOrder: 1 } },
    { path: "p3.mdx", fm: { series: "pytorch", seriesOrder: 3 } },
    { path: "g1.mdx", fm: { series: "gpu", seriesOrder: 1 } }
  ];
  // 清空系列（本文原为 pytorch#2）→ 剩余 1,3 重连为 1,2
  const removed = contentSchema.planSeriesMaintenance({ series: "pytorch", seriesOrder: 2 }, {}, false, posts);
  assert.equal(removed.assignOrder, null);
  assert.deepEqual(removed.renumber, [{ path: "p3.mdx", order: 2 }]);
  // 切换 pytorch#2 → gpu：gpu 取 2，pytorch 剩余重连号
  const switched = contentSchema.planSeriesMaintenance(
    { series: "pytorch", seriesOrder: 2 },
    { series: "gpu", seriesOrder: 2 },
    false,
    posts
  );
  assert.equal(switched.assignOrder, 2);
  assert.deepEqual(switched.renumber, [{ path: "p3.mdx", order: 2 }]);
  // 移出后剩余本就连续 → 无需重连
  const noGap = contentSchema.planSeriesMaintenance({ series: "gpu", seriesOrder: 2 }, {}, false, posts);
  assert.deepEqual(noGap.renumber, []);
});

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
  assert.ok(out.includes('links:\n  github: "https://g.com/x"'));
});

console.log("githubApi");
await test("utf8/base64 往返（含中文）", () => {
  const s = "你好 mermaid 🎉";
  assert.equal(githubApi.base64ToUtf8(githubApi.utf8ToBase64(s)), s);
});
await test("buildTreeEntries：新增/删除混合", () => {
  const entries = githubApi.buildTreeEntries([
    { path: "a.mdx", sha: "blob1" },
    { path: "img/x.png", sha: "blob2" },
    { path: "old.mdx", delete: true }
  ]);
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
  } finally {
    globalThis.fetch = origFetch;
  }
});
await test("commitFiles：正常提交返回 commitSha", async () => {
  const env = { token: "t", repo: "o/r" };
  const origFetch = globalThis.fetch;
  let refPatched = null;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/git/ref/")) return Response.json({ object: { sha: "head1" } });
    if (u.endsWith("/git/commits/head1")) return Response.json({ tree: { sha: "tree1" } });
    if (u.endsWith("/git/blobs")) return Response.json({ sha: "blobN" });
    if (u.endsWith("/git/trees")) return Response.json({ sha: "tree2" });
    if (u.endsWith("/git/commits") && init?.method === "POST") return Response.json({ sha: "commit2" });
    if (u.includes("/git/refs/")) { refPatched = JSON.parse(init.body); return Response.json({}); }
    throw new Error("unexpected " + u);
  };
  try {
    const r = await githubApi.commitFiles(env, "msg", [{ path: "a.mdx", content: "x" }, { path: "old.mdx", delete: true }]);
    assert.equal(r.commitSha, "commit2");
    assert.deepEqual(refPatched, { sha: "commit2", force: false });
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log("taxonomy extension");
await test("extendEnumSource：真实源码插入新分类", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(join(libDir, "content-schema.ts"), "utf8");
  const out = contentSchema.extendEnumSource(src, "CATEGORIES", ["量子计算"]);
  assert.ok(out.includes('"量子计算"'));
  assert.ok(/export const CATEGORIES = \[[\s\S]*?"量子计算"\n\] as const;/.test(out));
  assert.ok(out.includes('"embodied-ai"')); // SERIES 段不受影响
});
await test("extendEnumSource：重复值不插、坏源码返回 null、多值追加", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(join(libDir, "content-schema.ts"), "utf8");
  assert.equal(contentSchema.extendEnumSource(src, "SERIES", ["pytorch"]), src);
  assert.equal(contentSchema.extendEnumSource("export const OTHER = [1];", "SERIES", ["x"]), null);
  const out = contentSchema.extendEnumSource(src, "SERIES", ["new-series", "another-one"]);
  assert.ok(out.includes('"new-series",\n  "another-one"'));
});
await test("taxonomyAdditions + validateFrontmatter 临时扩枚举放行", async () => {
  const fm = { title: "t", pubDate: "2026-11-23", category: "量子计算", series: "new-series", seriesOrder: 1 };
  const adds = contentSchema.taxonomyAdditions(fm);
  assert.deepEqual(adds, { categories: ["量子计算"], series: ["new-series"] });
  assert.ok(contentSchema.validateFrontmatter("posts", fm).length > 0);
  assert.deepEqual(contentSchema.validateFrontmatter("posts", fm, adds), []);
  assert.deepEqual(contentSchema.taxonomyAdditions({ category: "机器学习", series: "pytorch" }), { categories: [], series: [] });
});
await test("extendSeriesMetaSource：插入新系列标题、跳过已有、坏结构 null", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(join(libDir, "series-meta.ts"), "utf8");
  const out = contentSchema.extendSeriesMetaSource(src, "gpu", { title: "GPU 硬件基础", description: "从架构到编程模型" });
  assert.ok(out.includes('"gpu": {'));
  assert.ok(out.includes('title: "GPU 硬件基础"'));
  assert.ok(out.includes('description: "从架构到编程模型"'));
  assert.ok(out.includes('"embodied-ai"')); // 既有条目保留
  // 已有系列（含带连字符的 key）跳过，不覆盖人工维护
  assert.equal(contentSchema.extendSeriesMetaSource(src, "pytorch", { title: "X" }), src);
  assert.equal(contentSchema.extendSeriesMetaSource(src, "ml-basics", { title: "X" }), src);
  // 结构不匹配拒绝自动改
  assert.equal(contentSchema.extendSeriesMetaSource("export const OTHER = {};", "gpu", { title: "X" }), null);
  // 描述可选
  const noDesc = contentSchema.extendSeriesMetaSource(src, "gpu", { title: "T" });
  assert.ok(noDesc.includes('"gpu": {'));
  assert.ok(!noDesc.includes('description: "T"'));
});

await test("suggestSlug：英文词 kebab、纯中文回退日期+随机", async () => {
  assert.equal(contentSchema.suggestSlug("Hello World 笔记", "posts", "2026-11-23", "ab12"), "hello-world");
  assert.equal(contentSchema.suggestSlug("LangGraph 入门", "posts", "2026-11-23", "ab12"), "langgraph");
  assert.equal(contentSchema.suggestSlug("纯中文标题", "notes", "2026-11-23", "ab12"), "notes-2026-11-23-ab12");
  assert.equal(contentSchema.suggestSlug("", "posts", "2026-11-23", "ab12"), "posts-2026-11-23-ab12");
});

console.log("admin save/delete（mock GitHub API）");
await test("系列编号自动维护：编辑加系列/删除重连号/切换系列/新建缺编号", async () => {
  const env = { GITHUB_TOKEN: "t", GITHUB_REPO: "o/r" };
  const base = { title: "T", pubDate: "2026-12-18", category: "机器学习", draft: true };
  const post = (fm) => frontmatter.stringifyFrontmatter("posts", fm) + "\n\nbody\n";
  const files = new Map(Object.entries({
    "src/content/posts/pytorch/01-a.mdx": post({ ...base, series: "pytorch", seriesOrder: 1 }),
    "src/content/posts/pytorch/02-b.mdx": post({ ...base, series: "pytorch", seriesOrder: 2 }),
    "src/content/posts/pytorch/03-c.mdx": post({ ...base, series: "pytorch", seriesOrder: 3 }),
    "src/content/posts/nginx/01-n.mdx": post({ ...base, series: "nginx", seriesOrder: 1 }),
    "src/content/posts/misc/target.mdx": post({ ...base })
  }));
  const blobs = new Map();
  let n = 0;
  const shaOf = (path) => {
    let h = 0;
    for (const c of files.get(path)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return "s" + h;
  };
  const pfx = "/repos/o/r";
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const p = new URL(String(url)).pathname;
    if (p === `${pfx}/git/ref/heads/main`) return Response.json({ object: { sha: "head" } });
    if (p === `${pfx}/git/commits/head`) return Response.json({ tree: { sha: "tree" } });
    if (p === `${pfx}/git/trees/tree`) {
      return Response.json({ tree: [...files.keys()].map((path) => ({ path, sha: shaOf(path), type: "blob" })) });
    }
    if (p.startsWith(`${pfx}/contents/`)) {
      const path = decodeURIComponent(p.slice(`${pfx}/contents/`.length));
      if (!files.has(path)) return Response.json({ message: "Not Found" }, { status: 404 });
      return Response.json({ content: githubApi.utf8ToBase64(files.get(path)), sha: shaOf(path) });
    }
    if (p === `${pfx}/git/blobs` && init?.method === "POST") {
      const sha = "blob" + ++n;
      blobs.set(sha, githubApi.base64ToUtf8(JSON.parse(init.body).content));
      return Response.json({ sha });
    }
    if (p === `${pfx}/git/trees` && init?.method === "POST") {
      for (const e of JSON.parse(init.body).tree) {
        if (e.sha === null) files.delete(e.path);
        else files.set(e.path, blobs.get(e.sha));
      }
      return Response.json({ sha: "tree" });
    }
    if (p === `${pfx}/git/commits` && init?.method === "POST") return Response.json({ sha: "c" + ++n });
    if (p === `${pfx}/git/refs/heads/main` && init?.method === "PATCH") return Response.json({});
    throw new Error("unexpected " + p);
  };
  const call = (handler, payload) =>
    handler({ env, request: new Request("http://x/admin/api/x", { method: "POST", body: JSON.stringify(payload) }) });
  const orderOf = (path) => Number(files.get(path).match(/seriesOrder: (\d+)/)?.[1]);
  const target = "src/content/posts/misc/target.mdx";
  try {
    // 1）复现缺陷载荷：编辑无系列旧文，填 series 但缺 seriesOrder → 200 且自动取 max+1
    let r = await call(adminSave, {
      path: target,
      frontmatter: { ...base, series: "pytorch" },
      body: "body",
      baseSha: shaOf(target)
    });
    assert.equal(r.status, 200, `编辑加系列应成功：${JSON.stringify(await r.clone().json())}`);
    assert.equal(orderOf(target), 4);
    // 2）删除系列中间的 02-b → 03-c 与 target 同 commit 重连号
    r = await call(adminDelete, { path: "src/content/posts/pytorch/02-b.mdx", baseSha: shaOf("src/content/posts/pytorch/02-b.mdx") });
    assert.equal(r.status, 200);
    assert.ok(!files.has("src/content/posts/pytorch/02-b.mdx"));
    assert.equal(orderOf("src/content/posts/pytorch/03-c.mdx"), 2);
    assert.equal(orderOf(target), 3);
    // 3）切换系列 pytorch → nginx（客户端仍带旧编号）→ nginx 取 2，pytorch 剩余已连续不动
    r = await call(adminSave, {
      path: target,
      frontmatter: { ...base, series: "nginx", seriesOrder: 3 },
      body: "body",
      baseSha: shaOf(target)
    });
    assert.equal(r.status, 200);
    assert.equal(orderOf(target), 2);
    assert.equal(orderOf("src/content/posts/pytorch/03-c.mdx"), 2);
    // 4）新建文章带系列但缺编号 → 服务端兜底取号
    r = await call(adminSave, {
      path: "src/content/posts/pytorch/09-new.mdx",
      frontmatter: { ...base, series: "pytorch" },
      body: "body"
    });
    assert.equal(r.status, 200);
    assert.equal(orderOf("src/content/posts/pytorch/09-new.mdx"), 3);
  } finally {
    globalThis.fetch = origFetch;
  }
});
await test("新系列同 commit 扩枚举并写入中文显示标题（重复保存不覆盖）", async () => {
  const { readFileSync } = await import("node:fs");
  const env = { GITHUB_TOKEN: "t", GITHUB_REPO: "o/r" };
  const base = { title: "T", pubDate: "2026-12-18", category: "机器学习", draft: true };
  const target = "src/content/posts/misc/gpu-cpu.mdx";
  const files = new Map([
    ["src/lib/content-schema.ts", readFileSync(join(libDir, "content-schema.ts"), "utf8")],
    ["src/lib/series-meta.ts", readFileSync(join(libDir, "series-meta.ts"), "utf8")],
    [target, frontmatter.stringifyFrontmatter("posts", base) + "\n\nbody\n"]
  ]);
  const blobs = new Map();
  let n = 0;
  const shaOf = (path) => {
    let h = 0;
    for (const c of files.get(path)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return "s" + h;
  };
  const pfx = "/repos/o/r";
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const p = new URL(String(url)).pathname;
    if (p === `${pfx}/git/ref/heads/main`) return Response.json({ object: { sha: "head" } });
    if (p === `${pfx}/git/commits/head`) return Response.json({ tree: { sha: "tree" } });
    if (p === `${pfx}/git/trees/tree`) {
      return Response.json({ tree: [...files.keys()].map((path) => ({ path, sha: shaOf(path), type: "blob" })) });
    }
    if (p.startsWith(`${pfx}/contents/`)) {
      const path = decodeURIComponent(p.slice(`${pfx}/contents/`.length));
      if (!files.has(path)) return Response.json({ message: "Not Found" }, { status: 404 });
      return Response.json({ content: githubApi.utf8ToBase64(files.get(path)), sha: shaOf(path) });
    }
    if (p === `${pfx}/git/blobs` && init?.method === "POST") {
      const sha = "blob" + ++n;
      blobs.set(sha, githubApi.base64ToUtf8(JSON.parse(init.body).content));
      return Response.json({ sha });
    }
    if (p === `${pfx}/git/trees` && init?.method === "POST") {
      for (const e of JSON.parse(init.body).tree) {
        if (e.sha === null) files.delete(e.path);
        else files.set(e.path, blobs.get(e.sha));
      }
      return Response.json({ sha: "tree" });
    }
    if (p === `${pfx}/git/commits` && init?.method === "POST") return Response.json({ sha: "c" + ++n });
    if (p === `${pfx}/git/refs/heads/main` && init?.method === "PATCH") return Response.json({});
    throw new Error("unexpected " + p);
  };
  const call = (payload) =>
    adminSave({ env, request: new Request("http://x/admin/api/save", { method: "POST", body: JSON.stringify(payload) }) });
  try {
    // 编辑旧文加入新系列 gpu + 中文标题：文章/枚举/meta 同一次 commit
    let r = await call({
      path: target,
      frontmatter: { ...base, series: "gpu" },
      body: "body",
      baseSha: shaOf(target),
      seriesMeta: { title: "GPU 硬件基础", description: "从架构到编程模型" }
    });
    assert.equal(r.status, 200, `新系列保存应成功：${JSON.stringify(await r.clone().json())}`);
    assert.ok(files.get(target).includes("seriesOrder: 1"));
    assert.ok(files.get("src/lib/content-schema.ts").includes('"gpu"'));
    const meta = files.get("src/lib/series-meta.ts");
    assert.ok(meta.includes('"gpu": {'));
    assert.ok(meta.includes('title: "GPU 硬件基础"'));
    // 重复保存传不同标题：已有条目跳过，不覆盖人工维护
    r = await call({
      path: target,
      frontmatter: { ...base, series: "gpu", seriesOrder: 1 },
      body: "body",
      baseSha: shaOf(target),
      seriesMeta: { title: "别的标题" }
    });
    assert.equal(r.status, 200);
    assert.ok(files.get("src/lib/series-meta.ts").includes('title: "GPU 硬件基础"'));
    assert.ok(!files.get("src/lib/series-meta.ts").includes("别的标题"));
    // 标题超长拒绝
    r = await call({
      path: target,
      frontmatter: { ...base, series: "gpu", seriesOrder: 1 },
      body: "body",
      baseSha: shaOf(target),
      seriesMeta: { title: "长".repeat(41) }
    });
    assert.equal(r.status, 400);
  } finally {
    globalThis.fetch = origFetch;
  }
});
await test("枚举/meta 解析重写：语义 roundtrip + 格式漂移拒绝", async () => {
  const { readFileSync } = await import("node:fs");
  const schema = readFileSync(join(libDir, "content-schema.ts"), "utf8");
  const meta = readFileSync(join(libDir, "series-meta.ts"), "utf8");
  const vals = contentSchema.parseEnumSource(schema, "SERIES");
  assert.ok(vals.includes("gpu"));
  const rewritten = contentSchema.rewriteEnumSource(schema, "SERIES", [...vals, "demo-x"]);
  assert.deepEqual(contentSchema.parseEnumSource(rewritten, "SERIES"), [...vals, "demo-x"]);
  assert.equal(contentSchema.parseEnumSource("export const SERIES = 1;", "SERIES"), null);
  const entries = contentSchema.parseSeriesMetaSource(meta);
  assert.ok(entries.length >= 8);
  const meta2 = contentSchema.rewriteSeriesMetaSource(meta, entries);
  assert.deepEqual(contentSchema.parseSeriesMetaSource(meta2), entries);
  assert.equal(contentSchema.parseSeriesMetaSource(meta.replace('title: "', 'titulo: "')), null);
  assert.equal(contentSchema.rewriteSeriesMetaSource("nope", entries), null);
});
await test("专题管理 API：列表/新建/改标题/改名迁移文章/在用拒删/空专题可删", async () => {
  const { readFileSync } = await import("node:fs");
  const env = { GITHUB_TOKEN: "t", GITHUB_REPO: "o/r" };
  const gpuPost = "src/content/posts/misc/gpu-cpu.mdx";
  const files = new Map([
    ["src/lib/content-schema.ts", readFileSync(join(libDir, "content-schema.ts"), "utf8")],
    ["src/lib/series-meta.ts", readFileSync(join(libDir, "series-meta.ts"), "utf8")],
    [gpuPost, frontmatter.stringifyFrontmatter("posts", { title: "G", pubDate: "2026-12-18", category: "机器学习", series: "gpu", seriesOrder: 1 }) + "\n\nbody\n"]
  ]);
  const blobs = new Map();
  let n = 0;
  const shaOf = (path) => {
    let h = 0;
    for (const c of files.get(path)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return "s" + h;
  };
  const pfx = "/repos/o/r";
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const p = new URL(String(url)).pathname;
    if (p === `${pfx}/git/ref/heads/main`) return Response.json({ object: { sha: "head" } });
    if (p === `${pfx}/git/commits/head`) return Response.json({ tree: { sha: "tree" } });
    if (p === `${pfx}/git/trees/tree`) {
      return Response.json({ tree: [...files.keys()].map((path) => ({ path, sha: shaOf(path), type: "blob" })) });
    }
    if (p.startsWith(`${pfx}/contents/`)) {
      const path = decodeURIComponent(p.slice(`${pfx}/contents/`.length));
      if (!files.has(path)) return Response.json({ message: "Not Found" }, { status: 404 });
      return Response.json({ content: githubApi.utf8ToBase64(files.get(path)), sha: shaOf(path) });
    }
    if (p === `${pfx}/git/blobs` && init?.method === "POST") {
      const sha = "blob" + ++n;
      blobs.set(sha, githubApi.base64ToUtf8(JSON.parse(init.body).content));
      return Response.json({ sha });
    }
    if (p === `${pfx}/git/trees` && init?.method === "POST") {
      for (const e of JSON.parse(init.body).tree) {
        if (e.sha === null) files.delete(e.path);
        else files.set(e.path, blobs.get(e.sha));
      }
      return Response.json({ sha: "tree" });
    }
    if (p === `${pfx}/git/commits` && init?.method === "POST") return Response.json({ sha: "c" + ++n });
    if (p === `${pfx}/git/refs/heads/main` && init?.method === "PATCH") return Response.json({});
    throw new Error("unexpected " + p);
  };
  const post = (payload) =>
    adminSeriesPost({ env, request: new Request("http://x/admin/api/series", { method: "POST", body: JSON.stringify(payload) }) });
  const get = () => adminSeriesGet({ env, request: new Request("http://x/admin/api/series") });
  try {
    // 列表：gpu 计数 1，含显示标题（meta 无 gpu → 空）
    let list = (await (await get()).json()).series;
    const gpu = list.find((s) => s.slug === "gpu");
    assert.equal(gpu.count, 1);
    assert.equal(list.find((s) => s.slug === "pytorch").title, "PyTorch 深度学习基础");
    // 新建：枚举 + meta 同 commit
    let r = await post({ action: "create", slug: "rl-basics", title: "强化学习基础", description: "从 MDP 到 PPO" });
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
    assert.ok(files.get("src/lib/content-schema.ts").includes('"rl-basics"'));
    assert.ok(files.get("src/lib/series-meta.ts").includes('title: "强化学习基础"'));
    // 重复新建 409；缺标题 400
    assert.equal((await post({ action: "create", slug: "rl-basics", title: "X" })).status, 409);
    assert.equal((await post({ action: "create", slug: "xx-yy" })).status, 400);
    // 改标题：meta 更新、枚举不变
    r = await post({ action: "update", slug: "rl-basics", title: "RL 基础" });
    assert.equal(r.status, 200);
    assert.ok(files.get("src/lib/series-meta.ts").includes('title: "RL 基础"'));
    // 改名 gpu → gpu-hw：文章 series 同步迁移
    r = await post({ action: "update", slug: "gpu", newSlug: "gpu-hw", title: "GPU 硬件基础" });
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
    assert.ok(files.get(gpuPost).includes('series: "gpu-hw"'));
    assert.ok(files.get("src/lib/content-schema.ts").includes('"gpu-hw"'));
    assert.ok(!files.get("src/lib/content-schema.ts").includes('"gpu"'));
    assert.ok(files.get("src/lib/series-meta.ts").includes('"gpu-hw": {'));
    // 在用专题拒删
    assert.equal((await post({ action: "delete", slug: "gpu-hw" })).status, 409);
    // 空专题可删：枚举 + meta 同 commit 移除
    r = await post({ action: "delete", slug: "rl-basics" });
    assert.equal(r.status, 200);
    assert.ok(!files.get("src/lib/content-schema.ts").includes('"rl-basics"'));
    assert.ok(!files.get("src/lib/series-meta.ts").includes("rl-basics"));
    list = (await (await get()).json()).series;
    assert.ok(list.find((s) => s.slug === "gpu-hw"));
    assert.ok(!list.find((s) => s.slug === "rl-basics"));
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode ?? 0);
