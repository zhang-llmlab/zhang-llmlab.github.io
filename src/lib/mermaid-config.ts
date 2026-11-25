// 线上 MermaidRuntime 与 /admin 编辑器预览共用的 mermaid 初始化配置。
import type { MermaidConfig } from "mermaid";

/** 浅色（默认，Firefly 琥珀橙系） */
export const MERMAID_CONFIG: MermaidConfig = {
  startOnLoad: false,
  theme: "base",
  securityLevel: "loose",
  fontFamily: "inherit",
  themeVariables: {
    primaryColor: "#fdf3e3",
    primaryTextColor: "#3d3226",
    primaryBorderColor: "#e0912f",
    lineColor: "#8a7a63",
    secondaryColor: "#f6ead6",
    tertiaryColor: "#faf6ee"
  }
};

/** 深色（深海军蓝底 + 琥珀描边） */
export const MERMAID_CONFIG_DARK: MermaidConfig = {
  startOnLoad: false,
  theme: "base",
  securityLevel: "loose",
  fontFamily: "inherit",
  themeVariables: {
    primaryColor: "#2b2f3d",
    primaryTextColor: "#ece8e1",
    primaryBorderColor: "#e3a455",
    lineColor: "#9a97a0",
    secondaryColor: "#232734",
    tertiaryColor: "#1a1d28"
  }
};