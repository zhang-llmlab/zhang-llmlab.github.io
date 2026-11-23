// 编辑器实时预览：markdown-it + texmath(KaTeX) + highlight.js + mermaid。
// mermaid 与线上 MermaidRuntime 同库同配置（MERMAID_CONFIG），渲染结果一致。
import MarkdownIt from "markdown-it";
import texmath from "markdown-it-texmath";
import katex from "katex";
import hljs from "highlight.js/lib/common";
import "highlight.js/styles/github-dark.css";
import { MERMAID_CONFIG } from "../mermaid-config";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  highlight(code, lang) {
    if (lang === "mermaid") return ""; // mermaid 块不走 hljs
    if (lang && hljs.getLanguage(lang)) {
      try {
        return hljs.highlight(code, { language: lang }).value;
      } catch {}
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

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function renderPreview(
  mdSrc: string,
  host: HTMLElement,
  resolveImage: (src: string) => string
): Promise<void> {
  host.innerHTML = md.render(mdSrc);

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
    const code = (blocks[i].textContent ?? "").trim();
    const pre = blocks[i].parentElement!;
    const figure = document.createElement("figure");
    figure.className = "mermaid-wrap";
    const cached = svgCache.get(code);
    if (cached) {
      figure.innerHTML = cached;
    } else {
      try {
        const { svg } = await mermaid.render(`admin-mmd-${seq}-${i}`, code);
        svgCache.set(code, svg);
        figure.innerHTML = svg;
      } catch (err: any) {
        figure.innerHTML = `<div class="mermaid-err">mermaid 语法错误：${escapeHtml(String(err?.message ?? err))}</div><pre>${escapeHtml(code)}</pre>`;
      }
    }
    if (seq !== renderSeq) return; // 已有更新的渲染批次，丢弃本批
    pre.replaceWith(figure);
  }
}