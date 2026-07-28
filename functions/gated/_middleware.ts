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
