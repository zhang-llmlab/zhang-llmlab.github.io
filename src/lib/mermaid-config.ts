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