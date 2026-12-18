// /admin/edit 客户端主模块。原生 TS，无框架。
// 职责：动态 frontmatter 表单、CodeMirror 正文、预览调度、保存/发布/删除、localStorage 崩溃镜像。
import { EditorView, basicSetup } from "codemirror";
import { markdown } from "@codemirror/lang-markdown";
import {
  CATEGORIES,
  SERIES,
  NOTE_SUBJECTS,
  LEVELS,
  isValidSlug,
  nextSeriesOrder,
  buildContentPath,
  collectionOfPath,
  relativeImageRef,
  suggestSlug,
  type CollectionName
} from "../content-schema";
import { parseFrontmatter } from "../frontmatter";
import { renderPreview } from "./preview";

interface StagedImage {
  path: string;
  base64: string;
  blobUrl: string;
}

const state = {
  collection: "posts" as CollectionName,
  isNew: true,
  path: "", // 编辑已有时的仓库路径（新建保存后回填）
  baseSha: "", // 并发基线
  fm: {} as Record<string, any>,
  images: [] as StagedImage[],
  view: null as EditorView | null
};

type Field = {
  key: string;
  label: string;
  kind: "text" | "textarea" | "date" | "select" | "tags" | "combo";
  options?: readonly string[];
};

const FORMS: Record<CollectionName, Field[]> = {
  posts: [
    { key: "title", label: "标题", kind: "text" },
    { key: "description", label: "摘要", kind: "textarea" },
    { key: "pubDate", label: "发布日期", kind: "date" },
    { key: "category", label: "分类", kind: "combo", options: CATEGORIES },
    { key: "series", label: "系列", kind: "combo", options: SERIES },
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

let slugInput: HTMLInputElement | null = null;
let slugHint: HTMLElement | null = null;
let orderHint: HTMLElement | null = null;
let listCache: any[] | null = null;
let previewTimer: number | undefined;
let originalSeries: string | null = null; // 编辑模式加载时的系列，用于判断是否新增/切换系列
let seriesTitleWrap: HTMLElement | null = null;
let seriesTitleInput: HTMLInputElement | null = null;
const knownSeries = new Set<string>(); // 本会话已保存注册的系列（客户端 SERIES 常量可能滞后）
let seriesOptions: readonly string[] = SERIES; // 启动时从服务端拉取最新枚举（管理页新建后立即可选）
const seriesMetaLive = new Map<string, { title: string; description: string }>();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setStatus(msg: string, isErr = false) {
  const el = $("edit-status");
  el.textContent = msg;
  el.classList.toggle("err", isErr);
}

function mirrorKey(): string {
  return `admin-draft:${state.isNew ? state.collection + ":" + (slugInput?.value ?? "") : state.path}`;
}

function currentNewPath(): string {
  return buildContentPath(state.collection, {
    slug: slugInput?.value.trim() ?? "",
    series: state.fm.series || undefined,
    seriesOrder: state.fm.seriesOrder
  });
}

function mdxPath(): string {
  return state.isNew ? currentNewPath() : state.path;
}

/** 预览图片解析：暂存图走 blob URL（Task 10），已入库图走 Function 代理 */
function resolveImageUrl(src: string): string {
  const p = mdxPath();
  const dir = p.slice(0, p.lastIndexOf("/") + 1);
  const abs = dir + src.slice(2);
  const staged = state.images.find((i) => i.path === abs);
  if (staged) return staged.blobUrl;
  return `/admin/api/file?path=${encodeURIComponent(abs)}`;
}

function schedulePreview() {
  window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => {
    const body = state.view?.state.doc.toString() ?? "";
    renderPreview(body, $("preview"), resolveImageUrl);
    try {
      localStorage.setItem(mirrorKey(), JSON.stringify({ fm: state.fm, body }));
    } catch {}
  }, 300);
}

// ---------- 图片暂存 ----------
// 粘贴/拖拽图片 → 暂存内存（base64 + blob URL），保存时随 MDX 原子 commit。

async function stageImage(file: File): Promise<void> {
  if (state.isNew && !isValidSlug(slugInput?.value.trim() ?? "")) {
    setStatus("请先填写合法 slug，再粘贴图片（图片目录以文章文件名命名）", true);
    return;
  }
  const p = mdxPath();
  const ext = (file.name.split(".").pop() || "png").toLowerCase();
  const name = `${Date.now()}.${ext}`;
  const imagePath = p.replace(/\.mdx$/, "") + "/" + name;
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  const base64 = btoa(bin);
  const blobUrl = URL.createObjectURL(file);
  state.images.push({ path: imagePath, base64, blobUrl });
  const insert = `![${file.name}](${relativeImageRef(p, imagePath)})`;
  state.view!.dispatch(state.view!.state.replaceSelection(insert));
  setStatus(`已暂存图片 ${name}，保存时随文章一起提交`);
}

function bindImageEvents() {
  const cmDom = state.view!.dom;
  cmDom.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      files.forEach(stageImage);
    }
  });
  cmDom.addEventListener("drop", (e) => {
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      files.forEach(stageImage);
    }
  });
  cmDom.addEventListener("dragover", (e) => e.preventDefault());
}

// ---------- 表单 ----------

function collectForm() {
  const inputs = document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[data-fm-key]");
  inputs.forEach((el) => {
    const key = el.dataset.fmKey!;
    const kind = el.dataset.fmKind!;
    const v = el.value;
    if (kind === "tags") {
      const arr = v.split(",").map((s) => s.trim()).filter(Boolean);
      if (arr.length) state.fm[key] = arr;
      else delete state.fm[key];
    } else if (v === "") {
      delete state.fm[key];
    } else {
      state.fm[key] = v;
    }
  });
  // seriesOrder 由自动编号维护，不从表单收集
}

/** 拉取服务端最新系列枚举 + 显示标题（管理页增删改后无需等重建即可选） */
async function refreshSeriesOptions() {
  try {
    const res = await fetch("/admin/api/series");
    if (!res.ok) return;
    const data = await res.json();
    seriesOptions = (data.series ?? []).map((s: any) => s.slug);
    for (const s of data.series ?? []) {
      seriesMetaLive.set(s.slug, { title: s.title ?? "", description: s.description ?? "" });
      knownSeries.add(s.slug);
    }
  } catch {}
}

async function fetchListOnce(): Promise<any[]> {
  if (listCache) return listCache;
  const res = await fetch("/admin/api/list");
  if (res.status === 401) {
    location.reload();
    return [];
  }
  if (!res.ok) throw new Error((await res.json()).error ?? String(res.status));
  listCache = (await res.json()).items;
  return listCache!;
}

async function refreshSeriesOrder() {
  if (!orderHint) return;
  const series = state.fm.series;
  if (!series) {
    delete state.fm.seriesOrder;
    orderHint.textContent = "";
    return;
  }
  // 编辑模式且系列未变：保持原编号；新增/切换系列时自动取下一编号
  if (!state.isNew && series === originalSeries && typeof state.fm.seriesOrder === "number") {
    orderHint.textContent = `编号 ${state.fm.seriesOrder}（编辑时保持不变）`;
    return;
  }
  try {
    const items = await fetchListOnce();
    const orders = items
      .filter((it) => it.series === series && it.path !== state.path && typeof it.seriesOrder === "number")
      .map((it) => it.seriesOrder);
    state.fm.seriesOrder = nextSeriesOrder(orders);
    orderHint.textContent = state.isNew
      ? `自动编号 ${state.fm.seriesOrder}（文件名前缀 ${String(state.fm.seriesOrder).padStart(2, "0")}-）`
      : `自动编号 ${state.fm.seriesOrder}（加入系列时自动分配，原系列将自动重新连号）`;
  } catch (err: any) {
    orderHint.textContent = `编号获取失败：${err.message}`;
  }
}

/** 标题输入时自动填 slug（仅新建且用户未手动改过）；纯中文标题回退日期+随机 */
function autoSlugFromTitle() {
  if (!state.isNew || !slugInput) return;
  if (slugInput.value.trim() && slugInput.dataset.auto !== "1") return;
  const t = String(state.fm.title ?? "").trim();
  slugInput.value = t
    ? suggestSlug(t, state.collection, new Date().toISOString().slice(0, 10), Math.random().toString(36).slice(2, 6))
    : "";
  slugInput.dataset.auto = "1";
  if (slugHint) {
    slugHint.textContent = "";
    slugHint.classList.remove("err");
  }
}

function renderForm() {
  const host = $("fm-form");
  host.innerHTML = "";

  // slug 行：新建可编辑，编辑只读（URL 稳定性）
  const slugField = document.createElement("div");
  slugField.className = "fm-field";
  const slugLabel = document.createElement("label");
  slugLabel.textContent = state.isNew ? "slug（可留空：按标题自动生成，可改）" : "路径（slug 编辑时不可改）";
  slugInput = document.createElement("input");
  slugInput.type = "text";
  if (state.isNew) {
    slugInput.placeholder = "my-topic";
    slugHint = document.createElement("span");
    slugHint.className = "hint";
    slugInput.addEventListener("input", () => {
      slugInput!.dataset.auto = "0"; // 用户手动改过 → 不再自动覆盖
      const v = slugInput!.value.trim();
      const ok = !v || isValidSlug(v);
      slugHint!.textContent = ok ? "" : "只允许小写字母/数字/连字符";
      slugHint!.classList.toggle("err", !ok);
    });
  } else {
    slugInput.value = state.path;
    slugInput.readOnly = true;
  }
  slugField.append(slugLabel, slugInput);
  if (slugHint) slugField.appendChild(slugHint);
  host.appendChild(slugField);

  for (const f of FORMS[state.collection]) {
    const wrap = document.createElement("div");
    wrap.className = "fm-field";
    const label = document.createElement("label");
    label.textContent = f.label;
    wrap.appendChild(label);

    let el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const cur = state.fm[f.key];
    if (f.kind === "select") {
      const sel = document.createElement("select");
      for (const opt of f.options ?? []) {
        const o = document.createElement("option");
        o.value = opt;
        o.textContent = opt === "" ? "（无）" : opt;
        sel.appendChild(o);
      }
      sel.value = cur ?? "";
      el = sel;
    } else if (f.kind === "combo") {
      // 可选可输入：datalist 候选 + 自由输入新值（保存时同 commit 扩枚举）
      const opts = f.key === "series" ? seriesOptions : (f.options ?? []);
      const inp = document.createElement("input");
      inp.type = "text";
      inp.setAttribute("list", `dl-${f.key}`);
      inp.placeholder = f.key === "series" ? "（无）；可选或输入新系列" : "可选或输入新分类";
      inp.value = cur ?? "";
      const dl = document.createElement("datalist");
      dl.id = `dl-${f.key}`;
      for (const opt of opts) {
        const o = document.createElement("option");
        o.value = opt;
        const metaTitle = f.key === "series" ? seriesMetaLive.get(opt)?.title : "";
        if (metaTitle) o.label = metaTitle;
        dl.appendChild(o);
      }
      wrap.appendChild(dl);
      el = inp;
    } else if (f.kind === "textarea") {
      const ta = document.createElement("textarea");
      ta.rows = 2;
      ta.value = cur ?? "";
      el = ta;
    } else {
      const inp = document.createElement("input");
      inp.type = f.kind === "date" ? "date" : "text";
      inp.value = f.kind === "tags" ? (Array.isArray(cur) ? cur.join(", ") : "") : (cur ?? "");
      el = inp;
    }
    el.dataset.fmKey = f.key;
    el.dataset.fmKind = f.kind;
    el.addEventListener("input", () => {
      collectForm();
      if (f.key === "series") {
        refreshSeriesOrder();
        refreshSeriesTitleField();
      }
      if (f.key === "title") autoSlugFromTitle();
      schedulePreview();
    });
    wrap.appendChild(el);

    if (f.kind === "combo") {
      const hint = document.createElement("span");
      hint.className = "hint";
      const update = () => {
        const v = (el as HTMLInputElement).value.trim();
        const opts = f.key === "series" ? seriesOptions : (f.options ?? []);
        if (!v || opts.includes(v)) {
          hint.textContent = "";
          hint.classList.remove("err");
          return;
        }
        if (f.key === "series" && !isValidSlug(v)) {
          hint.textContent = "新系列必须是英文 kebab-case";
          hint.classList.add("err");
        } else {
          hint.textContent =
            f.key === "series"
              ? "新系列：保存时同 commit 写入枚举，可在下方填中文显示标题"
              : "新分类：保存时同 commit 写入站点枚举配置";
          hint.classList.remove("err");
        }
      };
      el.addEventListener("input", update);
      update();
      wrap.appendChild(hint);
    }

    if (f.key === "series") {
      orderHint = document.createElement("span");
      orderHint.className = "hint";
      wrap.appendChild(orderHint);
      host.appendChild(wrap);
      // 新系列显示标题（可选）：仅当系列不在已知枚举时显示，保存时同 commit 写入 series-meta.ts
      seriesTitleWrap = document.createElement("div");
      seriesTitleWrap.className = "fm-field";
      seriesTitleWrap.hidden = true;
      const stLabel = document.createElement("label");
      stLabel.textContent = "系列显示标题（中文，用于专题页展示）";
      seriesTitleInput = document.createElement("input");
      seriesTitleInput.type = "text";
      seriesTitleInput.placeholder = "如：GPU 硬件基础（留空则显示 slug）";
      seriesTitleWrap.append(stLabel, seriesTitleInput);
      host.appendChild(seriesTitleWrap);
      continue;
    }
    host.appendChild(wrap);
  }
  refreshSeriesOrder();
  refreshSeriesTitleField();
}

/** 系列值为新系列（不在客户端枚举且本会话未注册）时显示标题输入框 */
function refreshSeriesTitleField() {
  if (!seriesTitleWrap) return;
  const v = String(state.fm.series ?? "").trim();
  seriesTitleWrap.hidden = !(v && isValidSlug(v) && !seriesOptions.includes(v) && !knownSeries.has(v));
}

// ---------- 保存 / 删除 ----------

async function refreshBaseSha() {
  try {
    const res = await fetch(`/admin/api/file?path=${encodeURIComponent(state.path)}`);
    if (res.ok) state.baseSha = (await res.json()).sha;
  } catch {}
}

async function save(draft: boolean) {
  collectForm();
  state.fm.draft = draft;
  if (state.isNew) {
    if (!slugInput?.value.trim()) autoSlugFromTitle();
    const slug = slugInput?.value.trim() ?? "";
    if (!isValidSlug(slug)) {
      setStatus("slug 必须是英文 kebab-case（小写字母/数字/连字符）", true);
      return;
    }
    if (state.fm.series && !state.fm.seriesOrder) {
      setStatus("系列编号未就绪，请稍候重试", true);
      return;
    }
    state.path = currentNewPath();
  } else if (state.collection === "posts" && state.fm.series && !state.fm.seriesOrder) {
    // 编辑旧文新增系列：编号可能尚未异步就绪，保存前兜底取号
    await refreshSeriesOrder();
    if (!state.fm.seriesOrder) {
      setStatus("系列编号未就绪，请稍候重试", true);
      return;
    }
  }
  const body = state.view?.state.doc.toString() ?? "";
  const buttons = document.querySelectorAll<HTMLButtonElement>(".edit-actions button");
  buttons.forEach((b) => (b.disabled = true));
  setStatus(draft ? "保存草稿中…" : "发布中…");
  try {
    const res = await fetch("/admin/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: state.path,
        frontmatter: state.fm,
        body,
        images: state.images.map(({ path, base64 }) => ({ path, base64 })),
        baseSha: state.baseSha || undefined,
        seriesMeta:
          state.collection === "posts" && state.fm.series && seriesTitleInput?.value.trim()
            ? { title: seriesTitleInput.value.trim() }
            : undefined
      })
    });
    if (res.status === 401) {
      location.reload();
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setStatus(data.fields?.join("；") ?? data.error ?? `保存失败（${res.status}）`, true);
      return;
    }
    // 成功：清暂存图、转编辑模式、刷新基线
    state.images.forEach((i) => URL.revokeObjectURL(i.blobUrl));
    state.images = [];
    const wasNew = state.isNew;
    state.isNew = false;
    originalSeries = typeof state.fm.series === "string" && state.fm.series ? state.fm.series : null;
    if (state.fm.series) knownSeries.add(state.fm.series);
    refreshSeriesTitleField();
    $("btn-delete").hidden = false;
    if (wasNew) {
      history.replaceState(null, "", `/admin/edit?path=${encodeURIComponent(state.path)}`);
      renderForm();
    }
    await refreshBaseSha();
    try {
      localStorage.removeItem(mirrorKey());
    } catch {}
    setStatus(`已提交 ${String(data.commitSha).slice(0, 7)}，约 2-3 分钟后线上生效`);
  } catch (err: any) {
    setStatus(`保存失败：${err.message}`, true);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

async function remove() {
  if (!confirm(`确认删除 ${state.path}？其图片目录会一并删除，不可撤销。`)) return;
  setStatus("删除中…");
  try {
    const res = await fetch("/admin/api/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: state.path, baseSha: state.baseSha || undefined })
    });
    if (res.status === 401) {
      location.reload();
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setStatus(data.error ?? `删除失败（${res.status}）`, true);
      return;
    }
    try {
      localStorage.removeItem(mirrorKey());
    } catch {}
    location.href = "/admin/";
  } catch (err: any) {
    setStatus(`删除失败：${err.message}`, true);
  }
}

// ---------- 启动 ----------

const darkTheme = EditorView.theme({
  "&": { backgroundColor: "var(--bg)", color: "var(--ink)", fontSize: "14px" },
  ".cm-content": { fontFamily: "var(--font-mono)" },
  ".cm-gutters": { backgroundColor: "var(--bg-elevated)", color: "var(--ink-mute)", border: "none" },
  ".cm-activeLine": { backgroundColor: "var(--bg-soft)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--bg-soft)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--accent-soft) !important" },
  ".cm-cursor": { borderLeftColor: "var(--accent)" }
});

function mountEditor(body: string) {
  state.view = new EditorView({
    doc: body,
    extensions: [
      basicSetup,
      markdown(),
      darkTheme,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) schedulePreview();
      })
    ],
    parent: $("cm-host")
  });
}

export async function bootEditor() {
  // ViewTransitions 重入（data-astro-rerun）：清旧编辑器/暂存图/缓存，保证可重复执行
  state.view?.destroy();
  state.view = null;
  state.images.forEach((i) => URL.revokeObjectURL(i.blobUrl));
  state.images = [];
  listCache = null;
  await refreshSeriesOptions();
  $("preview").innerHTML = "";

  const params = new URLSearchParams(location.search);
  const path = params.get("path");
  const collection = params.get("collection") as CollectionName | null;

  // onclick 赋值（而非 addEventListener）避免重入时重复绑定
  $("btn-draft").onclick = () => save(true);
  $("btn-publish").onclick = () => save(false);
  $("btn-delete").onclick = remove;

  if (path) {
    // 编辑模式
    state.isNew = false;
    state.path = path;
    state.collection = collectionOfPath(path) ?? "posts";
    setStatus("加载文章…");
    const res = await fetch(`/admin/api/file?path=${encodeURIComponent(path)}`);
    if (res.status === 401) {
      location.reload();
      return;
    }
    if (!res.ok) {
      setStatus(`加载失败：${(await res.json()).error ?? res.status}`, true);
      return;
    }
    const data = await res.json();
    const parsed = parseFrontmatter(data.content);
    state.fm = parsed?.data ?? {};
    originalSeries = typeof state.fm.series === "string" && state.fm.series ? state.fm.series : null;
    state.baseSha = data.sha;
    $("btn-delete").hidden = false;
    renderForm();
    mountEditor(parsed?.body ?? data.content);
    setStatus(`编辑：${state.fm.title ?? path}`);
  } else {
    // 新建模式
    state.isNew = true;
    originalSeries = null;
    state.collection = collection && ["posts", "notes", "gated", "projects"].includes(collection) ? collection : "posts";
    state.fm = { pubDate: new Date().toISOString().slice(0, 10), draft: true };
    renderForm();
    mountEditor("");
    setStatus(`新建 ${state.collection}：填表单 + 写正文，然后存草稿或发布`);
  }

  // 崩溃恢复：localStorage 镜像与服务端不一致时提示
  try {
    const raw = localStorage.getItem(mirrorKey());
    if (raw) {
      const mirror = JSON.parse(raw);
      const curBody = state.view?.state.doc.toString() ?? "";
      if (mirror.body && mirror.body !== curBody && confirm("检测到未保存的本地修改，是否恢复？")) {
        state.fm = { ...state.fm, ...mirror.fm };
        state.view?.dispatch({ changes: { from: 0, to: state.view.state.doc.length, insert: mirror.body } });
        renderForm();
      }
    }
  } catch {}

  bindImageEvents();
  schedulePreview();
}