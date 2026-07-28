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
