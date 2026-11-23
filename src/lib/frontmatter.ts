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
  return v
    .slice(1, -1)
    .split(",")
    .map((s) => s.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

export function parseFrontmatter(src: string): { data: FM; body: string } | null {
  const m = src.match(FM_RE);
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  const data: FM = {};
  let i = 0;
  while (i < lines.length) {
    const kv = lines[i].match(/^(\w+):\s*(.*)$/);
    if (!kv) {
      i++;
      continue;
    }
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
  const keys = [
    ...order.filter((k) => fm[k] !== undefined),
    ...Object.keys(fm).filter((k) => !order.includes(k) && fm[k] !== undefined)
  ];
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