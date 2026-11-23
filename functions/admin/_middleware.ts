import {
  parseCookie,
  createToken,
  verifyToken,
  renderLoginForm
} from "../../src/lib/gated-auth";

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

  // Already authenticated?
  const cookieHeader = request.headers.get("Cookie") ?? "";
  const token = parseCookie(cookieHeader, COOKIE_NAME);
  if (token && (await verifyToken(token, env.ADMIN_SIGNING_KEY, MAX_AGE_SECONDS))) {
    return next();
  }

  // API 未登录：返回 401 JSON，前端据此跳登录
  if (isApi) {
    return Response.json({ error: "unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" }
    });
  }

  // Login attempt（仅页面路径的 POST 视为登录）
  if (request.method === "POST") {
    const form = await request.formData();
    const password = String(form.get("password") ?? "");
    if (password && password === env.ADMIN_PASSWORD) {
      const newToken = await createToken(env.ADMIN_SIGNING_KEY);
      return new Response(null, {
        status: 303,
        headers: {
          "Location": url.pathname,
          "Set-Cookie": `${COOKIE_NAME}=${newToken}; HttpOnly; Secure; SameSite=Strict; Path=/admin; Max-Age=${MAX_AGE_SECONDS}`,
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