// 编辑器实时预览占位：Task 9 替换为 markdown-it + KaTeX + highlight.js + mermaid 完整管线。
export async function renderPreview(
  md: string,
  host: HTMLElement,
  _resolveImage: (src: string) => string
): Promise<void> {
  host.textContent = md;
}