// 轻量登录态探针：middleware 已鉴权（未登录 401）。供顶部导航判断是否显示"管理"入口。
import type { AdminEnv } from "../../../src/lib/admin-env";

export const onRequestGet: PagesFunction<AdminEnv> = async () => {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
};