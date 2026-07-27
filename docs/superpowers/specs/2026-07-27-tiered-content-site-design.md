# 个人站分层内容架构设计

**日期**：2026-07-27
**范围**：将当前 Astro 站从「单一公开博客」演进为「公开 + 私人 + 半公开 + 未来付费」四层内容站

---

## 1. 背景与目标

当前站点 `zhang-llmlab.github.io` 是一个基于 Astro 5 的静态个人博客，通过 GitHub Actions 部署到 GitHub Pages，仓库公开。站点内容全部对外开放。

未来站点承载三类（未来四类）内容：

| 层 | 内容说明 | 访问策略 |
|---|---|---|
| 公开 | 已有文章 + 各领域基础知识/学习笔记 | 全公开 |
| 私人 | 作品集：完整项目过程经验总结 | Cloudflare Access + 邮箱 OTP |
| 半公开 | 想设个门槛但便于传播的内容 | Cloudflare Pages Function + 共享密码 |
| 未来付费 | 付费专栏 | 架构预留，本轮不实现 |

## 2. 架构总览

- 宿主：**Cloudflare Pages**（免费）；代码源：**新建的 GitHub 私有仓库**
- 构建：Cloudflare Pages 内置构建，`npm run build`，输出 `dist/`
- 访问控制两套并行：
  - **Cloudflare Access + OTP**：保护 `/projects/*`（作品集）
  - **Pages Function + 共享密码**：保护 `/gated/*`（半公开内容）
- 域名：使用 Cloudflare 默认 `<project>.pages.dev` 子域名（不启用自定义域名）
- 原公开仓库 `zhang-llmlab.github.io`：归档并放置跳转说明

## 3. 内容数据模型

Astro Content Collections 使用四个独立集合：

```
src/content/
  posts/     # 公开文章（现有）
  notes/     # 公开笔记（新增）
  projects/  # 作品集，OTP 保护（现有 → 改为私人）
  gated/     # 半公开内容，共享密码保护（新增，可先为空）
```

四个集合共用基础 frontmatter：
- `title: string`
- `date: string (YYYY-MM-DD)`
- `tags: string[]`
- `summary: string`
- `draft?: boolean`

集合专属字段：
- `notes`: `subject: string`（主题分类，如「系统」「AI」「数学」）
- `projects`: `client?`, `duration?`, `role?`（项目元数据）
- `gated`: 无额外字段
- `columns/`（未来付费）**本轮不创建目录**，避免死代码

**分集合而不是共集合 + 类型字段的理由**：URL 结构、列表页样式、Pagefind 分区索引、RSS 拆分订阅、访问控制路径匹配——四条链路都天然按集合分。合并会让每条链路都要写 filter。

## 4. 路由

```
/                    landing
/posts/              公开文章列表
/posts/[slug]/       公开文章详情
/notes/              公开笔记列表（新增）
/notes/[slug]/       公开笔记详情（新增）
/projects/           作品集列表（OTP 保护）
/projects/[slug]/    作品集详情（OTP 保护）
/gated/              半公开内容列表（共享密码保护）
/gated/[slug]/       半公开内容详情（共享密码保护）
/tags, /categories, /search, /rss.xml   保留，仅索引公开集合
```

**导航栏**：显示「文章 / 笔记 / 作品集 / 精选」四个入口。作品集与精选入口带小锁图标；不做「登录前隐藏入口」处理，因为受众需要知道入口存在才会请求访问。

## 5. 迁移方案：公开仓库 → 私有仓库 + Cloudflare Pages

按顺序执行：

1. GitHub 新建私有仓库，建议命名 `zhang-llmlab-site`
2. 从当前仓库 clone，改 remote 到新仓库，`git push --all` + `git push --tags`，保留全部历史
3. 从新仓库中删除 `.github/workflows/deploy.yml`（GitHub Pages 部署不再使用）
4. Cloudflare Dashboard → Workers & Pages → Create → Connect to Git → 授权访问新私有仓库
5. 构建设置：Framework preset 选 Astro，构建命令 `npm run build`，输出目录 `dist`，Node 版本 20
6. 部署完成后获得 `<project>.pages.dev` 子域名
7. 原公开仓库处理：
   - 新增 `index.html`（放于仓库根目录 `docs/` 或作为 Pages 源），内容为 `<meta http-equiv="refresh" content="5;url=https://<new-domain>">`，附文字提示
   - 完成 SEO 过渡后（约 1~2 个月），在 GitHub 仓库设置里归档（Archive），不删除

## 6. 访问控制：作品集（Cloudflare Access + OTP）

在 Cloudflare Zero Trust 控制台创建 Access Application：

- **Application type**: Self-hosted
- **Application domain**: `<project>.pages.dev`，Path 填 `/projects/*`
- **Identity provider**: One-time PIN（免费，无需外部 IdP）
- **Policy**:
  - Action: `Allow`
  - Selector: `Emails`
  - Value: 允许访问的邮箱列表（逗号分隔，随时增删；例如 `me@example.com, friend@x.com`）
- **Session duration**: 7 天

登录流程：访客访问 `/projects/xxx` → Cloudflare 拦截 → 输入邮箱 → Cloudflare 发送 6 位 PIN → 输入 → 会话建立 → 进入内容。

**上限**：Zero Trust 免费版 50 seats（独立登录过的邮箱数），远超个人使用需求。

## 7. 访问控制：半公开内容（Pages Function + 共享密码）

在项目中新增 `functions/gated/_middleware.ts`（Cloudflare Pages Functions 约定路径），拦截 `/gated/*` 所有请求：

- 校验请求 Cookie 中是否有有效令牌
- 无令牌 → 返回一个内嵌的密码输入表单（POST 提交到同路径）
- 表单 POST → 校验密码 = 环境变量 `GATED_PASSWORD`（Cloudflare Pages 项目设置中作为 secret 配置）
- 校验通过 → 设置 HttpOnly、Secure、SameSite=Strict 的签名 Cookie，30 天有效，重定向到原路径
- 校验失败 → 返回表单页面并显示错误

Cookie 签名使用另一个 secret `GATED_SIGNING_KEY`（HMAC-SHA256），防止伪造。

**密码轮换**：改 `GATED_PASSWORD` 只影响后续登录，不使已有 Cookie 失效；要让所有旧会话立即失效，必须同时轮换 `GATED_SIGNING_KEY`（此后旧 Cookie 的签名校验会失败）。

**成本**：Pages Functions 免费额度是每天 10 万次请求，远超个人站流量。

## 8. 搜索、RSS、Sitemap 的隔离（防泄漏）

即便 `/projects/*` 与 `/gated/*` 有网关保护，如果索引类文件把这两个集合的内容也吐出来，等于白加密。必须改造以下位置只索引 `posts` + `notes`：

- `src/pages/search-index.json.ts`：显式过滤 collection，只保留 `posts` 与 `notes`
- `src/pages/rss.xml.ts`：仅生成 posts + notes 的 RSS
- `astro.config.mjs` 中的 sitemap 集成：排除 `/projects/*` 与 `/gated/*`
- 构建后运行 pagefind 时，`projects` 与 `gated` 页面模板加 `data-pagefind-ignore` 属性，让 Pagefind 忽略这两片
- `projects` 与 `gated` 详情页 `<head>` 加 `<meta name="robots" content="noindex,nofollow">`（双保险，防止爬虫在网关未生效时抓到快照）

## 9. 付费层的架构预留（本轮不实现）

现在只做零代码的预留：

- **路由预留**：`/columns/` 路径当前不存在（访问 404 即可）；未来启用时再新建
- **不预建** `src/content/columns/` 目录，避免空目录污染构建
- **不预设** frontmatter `tier` 字段——真正做付费时业务模型会变化，现在猜的字段大概率要推翻
- **不做** Stripe / 用户账号 / 权益校验 / KV/D1 存储

理由：付费功能是不同的产品形态，等真的启动时会更清楚定价、tier 数量、退款、发票等细节；提前设计的字段与接口反而会成为迁移包袱。

## 10. 明确不做的事（YAGNI）

- 不引入 Ghost / Substack / Notion 等外部平台
- 不做用户注册/账号系统
- 不做多语言 i18n
- 不做自定义域名（先用 `pages.dev`）
- 不重写主题/样式（现有 Astro layouts 沿用）
- 不做「登录前隐藏导航入口」（小锁图标即可）
- 不引入 CMS 后台（内容仍是 MDX + Git）

## 11. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 迁移后 `zhang-llmlab.github.io` 旧链接失效 | 原公开仓库放 meta refresh 跳转，保留 1-2 个月 |
| Cloudflare Pages 首次构建失败 | 保留原公开仓库直到新站验证通过再归档 |
| OTP 邮件被国内邮箱标记垃圾 | README/入口文案提示访客检查垃圾箱 |
| 共享密码泄漏 | 轮换 `GATED_PASSWORD` + `GATED_SIGNING_KEY` 立即失效 |
| Pages Functions 或 Access 未来收费 | 免费额度足够个人使用；真收费时可回落到 staticrypt 客户端加密 |

## 12. 验收标准

设计实现完成后应满足：

- 新私有仓库能被 Cloudflare Pages 自动构建并部署到 `<project>.pages.dev`
- 未登录访问 `/projects/xxx` 会被 Cloudflare Access 拦截到 OTP 登录页
- 名单外的邮箱输入后收不到验证码，或收到但被拒
- 未登录访问 `/gated/xxx` 会看到密码输入表单
- 输入正确密码后写入 Cookie，30 天内该浏览器可直接访问 `/gated/*`
- `/rss.xml`、`/search`、`/sitemap.xml` 均不包含 `projects` 或 `gated` 内容
- 原公开仓库 `zhang-llmlab.github.io` 有跳转说明
- `posts` 与 `notes` 全公开可访问，SEO 与之前一致
