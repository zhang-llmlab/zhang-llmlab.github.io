# 在线博客编辑器设计（/admin）

日期：2026-11-23
状态：已与作者逐节确认

## 1. 背景与目标

现状：本站是 Astro 纯静态站，内容以 MDX 存于 git 私仓 `zhang-llmlab-site`，本地写作 → 三绿检查 → push → Cloudflare Pages 自动构建部署（2-3 分钟生效）。线上无任何写接口。

目标：在站内增加密码保护的 `/admin` 写作后台，浏览器里完成新建、编辑、删除文章，保存即触发与本地写作完全等价的发布链路。

### 已确认的需求

| 需求点 | 决定 |
|---|---|
| 实现路线 | 自建在线编辑器（不用现成 CMS，不做动态渲染） |
| 内容范围 | posts / notes / gated / projects 四种集合全部支持 |
| 编辑能力 | 新建 + 编辑已有 + 删除 |
| 图片 | 支持粘贴/拖拽上传，遵循现有目录约定 |
| 编辑器形态 | 双栏：Markdown 源码 + 实时预览 |
| 预览渲染 | 代码高亮、KaTeX 公式、**mermaid 流程图**（与线上同库同主题，效果一致） |
| 草稿流程 | 草稿（draft: true）+ 发布（draft: false）两态，每次保存 = 一次 commit + 一次部署 |

### 核心原则

- **git 仍是唯一内容源**。在线编辑与本地写 MDX 完全等价，lint / zod schema / pagefind / 索引隔离 / giscus 全部照常，不改现有构建管线。
- 发布有 2-3 分钟构建延迟，这是静态站架构的固有取舍，接受。

## 2. 总体架构

```
浏览器 /admin（密码保护）
  │  frontmatter 表单 + Markdown 源码 + 实时预览
  │  保存/发布 = POST /admin/api/...
  ▼
Cloudflare Pages Functions（functions/admin/）
  │  1. 校验登录 cookie
  │  2. 校验 frontmatter（枚举/必填/编号/路径白名单）
  │  3. 持 GITHUB_TOKEN 调 GitHub Git Data API
  │  4. 一次原子 commit：MDX + 图片提交到 zhang-llmlab-site
  ▼
现有 Cloudflare Pages 自动构建（lint → build → pagefind → 部署）
  ▼
2-3 分钟后线上生效
```

### 认证

- **独立于 gated**：新增 `ADMIN_PASSWORD` + `ADMIN_SIGNING_KEY` 两个 Cloudflare 加密变量。不复用 `GATED_PASSWORD`（已分享给朋友，而写作后台可改全站内容，权限必须分开）。
- 复用 `src/lib/gated-auth.ts` 的 HMAC 签名 cookie 机制（parseCookie / createToken / verifyToken / renderLoginForm）。
- 新写 `functions/admin/_middleware.ts`，罩住 `/admin` 页面与全部 `/admin/api/*`；cookie 名 `admin_auth`，`Path=/admin`，HttpOnly / Secure / SameSite=Strict。

### GitHub 访问

- **fine-grained PAT**，只授予 `zhang-llmlab-site` 单仓 Contents 读写权限，存 Cloudflare 加密变量 `GITHUB_TOKEN`，永不暴露给浏览器。
- **原子提交**用 Git Data API（blobs → tree → commit → ref），不用逐文件 contents API：保证"MDX + N 张图"一次 commit、只触发一次部署。
- **并发保护**：提交携带文章文件基线 sha / ref 旧值；本地 git 抢先改过同一篇时 GitHub 拒绝更新，前端提示刷新，不互相覆盖。

## 3. 编辑器页面与交互

两个 Astro 页面 + 原生 TS（不引入 React，与现有组件风格一致）。

### /admin —— 文章管理列表

- Function 拉取仓库 git tree，列出四种集合全部文章：标题 / 集合 / series / draft 状态，支持筛选。
- 每种集合一个"新建"入口。

### /admin/edit —— 编辑页

三块区域：

1. **frontmatter 表单**：按集合动态切换字段。
   - posts：title、description、pubDate、category（8 枚举下拉）、series（8 枚举下拉）、seriesOrder（自动生成）、tags（逗号输入）、level、audience、keywords、toc、cover、draft。
   - notes：title、pubDate、subject（6 枚举下拉）、description、tags、draft。
   - gated：title、pubDate、description、tags、draft。
   - projects：title、description、role、stack、period、links（demo/github/writeup）、cover、highlights、tags、draft。
   - 枚举全部做成下拉，杜绝拼错。
2. **正文**：CodeMirror 6（Markdown 高亮、行号）+ 右侧实时预览（见 §4）。
3. **操作条**：「存草稿」（draft: true）、「发布」（draft: false）、「删除」（二次确认，连图片目录一起删）。

### 自动化规则（固化 PUBLISHING_GUIDE 约定）

- 新建时输入英文 kebab-case slug，实时校验；**编辑已有文章时 slug 只读**，防止 URL 变动破坏外链。
- 选定 series 后自动查该系列当前最大编号，`seriesOrder` 与文件名前缀 `NN-` 自动生成，不断号。
- 图片粘贴/拖拽后**暂存浏览器内存**，预览用 blob URL；点保存时图片 + MDX 一次原子 commit：
  - 正文图 → 文章同名子目录 `./<文件名>/xxx.png`（posts/notes/gated 均按各自目录约定）
  - 封面图 → `public/covers/`
  - 贴图不单独触发部署。
- 编辑已有文章时，正文相对图片经 Function 代理接口加载（私仓不能直连 raw.githubusercontent）。
- 不做自动保存 commit；编辑器内容实时镜像 localStorage，仅用于崩溃恢复。

## 4. 预览管线（含 mermaid）

- markdown-it 渲染 → 普通代码块 highlight.js、公式 KaTeX、` ```mermaid ` 围栏块交 mermaid 绘制 SVG。
- **mermaid 配置共享**：把 `MermaidRuntime.astro` 中的 `initialize`（dark 主题 + 金色系 themeVariables）抽到 `src/lib/mermaid-config.ts`，线上运行时与编辑器预览共用，改主题只改一处。mermaid 预览与线上最终渲染**完全一致**（同为浏览器端渲染）；代码高亮预览是近似（highlight.js vs 构建期 Shiki），以构建产物为准。
- **增量渲染**：打字防抖约 300ms；mermaid 图仅在该图源码变化时重绘（渲染较重，不能每键重画）。
- **语法容错**：mermaid 语法错误时在图位置显示错误提示 + 保留源码，不影响其余预览。

## 5. API 设计

全部在 `/admin/api/*`，被 admin middleware 统一保护。

| 接口 | 作用 |
|---|---|
| `GET /admin/api/list` | 拉 git tree，返回四种集合文章清单（路径、标题、draft 状态、sha） |
| `GET /admin/api/file?path=` | 取单篇 MDX 原文 + sha；也代理图片二进制供预览 |
| `POST /admin/api/save` | frontmatter + 正文 + 暂存图片（base64）→ 校验 → Git Data API 原子 commit |
| `POST /admin/api/delete` | 删文章 + 其图片目录，一次 commit |

### 安全边界

- save / delete 的 path 白名单校验：只允许 `src/content/{posts,notes,gated,projects}/` 与 `public/covers/` 下的 `.mdx` / 图片文件。即使 cookie 泄露也改不了 workflow、config 等仓库其他文件。
- file 代理接口同样限制在上述路径 + 图片扩展名。

### 校验复用（关键 refactor）

`src/content/config.ts` 依赖 `astro:content`，无法在 workerd 中 import。将枚举与规则抽到纯 TS 模块 `src/lib/content-schema.ts`：

- CATEGORIES（8）、SERIES（8）、NOTE_SUBJECTS（6）
- series / seriesOrder 成对、slug kebab-case、必填字段、路径白名单

三处共用：zod schema（config.ts）、Function 保存前校验、`scripts/lint-content.mjs`。

**保存前必须校验通过才 commit**：坏 frontmatter 会让 Cloudflare 构建挂掉，堵住后续所有发布。

## 6. 错误处理

| 场景 | 行为 |
|---|---|
| cookie 失效 | 401，前端跳登录表单 |
| 本地 git 抢先修改同一篇 | sha / ref 不匹配，GitHub 拒绝更新；提示"文章已被外部修改，请刷新加载最新版"；编辑器内容不丢（localStorage 镜像） |
| frontmatter 校验失败 | 表单字段级红字提示，不发 commit |
| GitHub API 超时/限流 | 明确报错，内容保留可重试 |
| commit 成功但构建失败 | 线上保持旧版本不挂站；提示去 Cloudflare Dashboard 看日志；save 前预检图片引用存在性，尽量提前拦截 |

## 7. 测试

延续现有"三绿"体系：

- `scripts/test-lib.mjs` 扩充：
  - content-schema 校验规则单测（枚举、成对规则、slug 格式、路径白名单）
  - admin cookie 签发/验签
  - Git Data API commit 载荷构造（纯函数，mock 输入）
- **本地端到端**：`wrangler pages dev dist` + `.dev.vars` 增加 `ADMIN_PASSWORD` / `ADMIN_SIGNING_KEY` / `GITHUB_TOKEN`；E2E 提交目标指向测试分支（如 `admin-e2e`，环境变量 `GITHUB_REF` 可配），避免调试期间往 main 刷 commit。
- **索引隔离**：`check-index-isolation.mjs` 增加断言——`/admin` 不出现在 pagefind / sitemap / search-index；admin 页面加 `noindex` + `data-pagefind-ignore`；sitemap filter 排除 `/admin/`。
- CI（deploy.yml）结构不变，新测试随 `test-lib.mjs` 自动跑。

## 8. 落地顺序（每步独立可验证、可 push）

1. **纯 refactor**：抽 `content-schema.ts` + `mermaid-config.ts`，线上行为零变化，三绿验证。
2. **认证层**：`functions/admin/_middleware.ts` + 登录页；Cloudflare 配 3 个加密变量（ADMIN_PASSWORD / ADMIN_SIGNING_KEY / GITHUB_TOKEN）。
3. **只读能力**：list / file API + `/admin` 文章列表页。
4. **写作能力**：save API（原子 commit）+ 编辑页（表单 + CodeMirror + 预览）。
5. **图片 + mermaid 预览 + 删除**。
6. **收尾**：隔离断言、PUBLISHING_GUIDE 补"在线写作"章节。

## 9. 已知取舍与运维注意

- **构建额度**：每次保存（含存草稿）触发一次 Cloudflare 构建，免费额度每月 500 次。编辑器用明确保存按钮而非自动保存，正是为此；个人写作频率足够。
- **发布延迟**：保存后 2-3 分钟线上生效，编辑器保存成功后给出明确提示（含预期生效时间）。
- **密钥管理**：三个加密变量同步备份到密码管理器；rotate 方式与现有 GATED_PASSWORD 相同（改值 + Retry deployment）。
- **本地 dev 无认证**：`npm run dev` 不跑 Functions，`/admin` 本地直接可见（与 gated 现状一致）；本地验证认证用 wrangler。

## 10. 新增依赖

- `codemirror`（6.x，Markdown 编辑）
- `markdown-it`（预览渲染）
- `highlight.js`（预览代码高亮）
- `mermaid`、`katex`：已有，复用