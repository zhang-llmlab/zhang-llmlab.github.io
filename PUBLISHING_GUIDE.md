# 发布说明文档

如何在本站新建笔记、图片、专题（series），如何在另一台机器上克隆继续更新，以及推送发布的完整流程。

> 本文档跟随代码版本更新；若你看到与实际不符的地方，以 `src/content/config.ts` 和 `src/lib/series-meta.ts` 为准。

---

## TL;DR

在当前机器上追加一篇文章的最短路径：

```bash
# 1. 新建文件（示例：ml-basics 系列的第 10 篇）
touch src/content/posts/ml-basics/10-my-topic.mdx

# 2. 写 frontmatter + 正文（见 §2）

# 3. 本地预览
npm run dev
# → http://localhost:4321/posts/ml-basics/10-my-topic

# 4. 三绿再推
node scripts/lint-content.mjs
node scripts/test-lib.mjs
npm run build

# 5. push 到私仓触发 Cloudflare 自动部署
git add src/content/posts/ml-basics/10-my-topic.mdx
git commit -m "post(ml-basics): 添加 XX 笔记"
git push private main
```

推送后 Cloudflare Pages 自动构建部署，2-3 分钟后 [https://zhang-llmlab-site.pages.dev/](https://zhang-llmlab-site.pages.dev/) 生效。

> **⚠️ push 目标是 `private`，不是 `origin`。** 原因见 §5.3。

**在另一台机器上第一次接手：** 见 §5「多环境同步」。

---

## 0. 站点内容架构总览

本站有 4 种内容集合，各自的目录、可见性、URL 规则都不同：

| 集合                      | 目录                                               | 用途               | 可见性      | URL                   |
| ------------------------- | -------------------------------------------------- | ------------------ | ----------- | --------------------- |
| **posts** 文章      | `src/content/posts/<series>/` 或 `posts/misc/` | 完整、成体系的教程 | 🌐 公开     | `/posts/<slug>/`    |
| **notes** 笔记      | `src/content/notes/`                             | 短小、片段性摘要   | 🌐 公开     | `/notes/<slug>/`    |
| **projects** 作品集 | `src/content/projects/`                          | 项目案例           | 🔒 密码保护 | `/projects/<slug>/` |
| **gated** 精选      | `src/content/gated/`                             | 半公开深度内容     | 🔒 密码保护 | `/gated/<slug>/`    |

**保护机制**：`/projects/*` 和 `/gated/*` 由 Cloudflare Pages Function（`functions/projects/_middleware.ts` 和 `functions/gated/_middleware.ts`）在边缘拦截，未登录直接返回 401 + 密码表单。共享同一个 `GATED_PASSWORD`。运维见 §8。

**索引隔离**：受保护内容不进 RSS/sitemap/搜索索引/pagefind，`scripts/check-index-isolation.mjs` 每次 build 自动校验。

---

## 1. 目录结构与放置规则

```
src/content/
├── _templates/                     ← 模板（下划线前缀 Astro 忽略）
│   └── knowledge-blog.mdx
├── posts/
│   ├── langgraph/                  ← series: langgraph
│   ├── pytorch/                    ← series: pytorch
│   ├── ml-basics/                  ← series: ml-basics
│   ├── agent-dev/                  ← series: agent-dev
│   ├── skills/                     ← series: skills
│   ├── harness/                    ← series: harness
│   ├── nginx/                      ← series: nginx
│   ├── embodied-ai-base/           ← series: embodied-ai
│   └── misc/                       ← 无 series 的零散篇
├── notes/                          ← 短笔记（无子目录，直接放 slug.mdx）
├── projects/                       ← 🔒 作品集
└── gated/                          ← 🔒 精选（半公开）
```

### 归属决策树

| 你想发的内容                           | 放在哪                          | 文件名规则                               |
| -------------------------------------- | ------------------------------- | ---------------------------------------- |
| LangGraph / 智能体工作流编排           | `posts/langgraph/`            | `NN-slug.mdx`（如 `08-my-note.mdx`） |
| PyTorch 深度学习基础                   | `posts/pytorch/`              | `NN-slug.mdx`                          |
| 机器学习原理 / 经典算法                | `posts/ml-basics/`            | `NN-slug.mdx`                          |
| Agent 开发实践 / 框架对比              | `posts/agent-dev/`            | `NN-slug.mdx`                          |
| Anthropic Skills 协议                  | `posts/skills/`               | `NN-slug.mdx`                          |
| Harness 工程 / Claude Code 实现        | `posts/harness/`              | `NN-slug.mdx`                          |
| Nginx / 反向代理 / 负载均衡            | `posts/nginx/`                | `NN-slug.mdx`                          |
| 具身智能 / Embodied AI                 | `posts/embodied-ai-base/`     | `NN-slug.mdx`                          |
| **属于新方向、暂时只有 1-2 篇**  | `posts/misc/`                 | `slug.mdx`（不加编号）                 |
| **计划写 3+ 篇的新方向**         | **新建 series**（见 §6） | `NN-slug.mdx`                          |
| **短笔记、片段摘要、单页知识点** | `notes/`                      | `slug.mdx`                             |
| **项目/作品案例**                | `projects/`                   | `slug.mdx`                             |
| **深度阅读、半公开**             | `gated/`                      | `slug.mdx`                             |

### 命名规则

- **必须英文 kebab-case**：`08-tensor-basics.mdx` ✓，`08张量基础.mdx` ✗（中文文件名会被 URL 编码成 `%E5%BC%A0...`，不能分享）
- **posts 里 series 内加两位数字前缀**：`08-` 而不是 `8-` —— 排序稳定
- **编号必须紧接上一篇**：不能跳号、不能重复（`lint-content.mjs` 会拦截）
- **`posts/misc/`、`notes/`、`projects/`、`gated/` 都不加编号**：直接 `slug.mdx`
- **中文标题写在 frontmatter 的 `title` 字段里**：文件名英文，标题中文，两不冲突
- **未完成的草稿**：见下面 §1.1 「三种不发布方式」

### 1.1 临时内容与草稿：三种不发布方式

想把内容放进仓库但不让它出现在线上，有三种做法，各自适用场景不同：

| 你想要的效果 | 方式 | 需要写完整 frontmatter？ | 生成路由？ | git 追踪？ |
|---|---|---|---|---|
| 写完了但还想憋一憋，等择日发布 | `draft: true` 字段 | ✅ 要（schema 校验照常） | ❌ 不生成 | ✅ |
| **临时素材、没写完、frontmatter 都没写** | **`_` 前缀（文件或目录）** | ❌ 不用（完全被忽略） | ❌ 不生成 | ✅ |
| 只是本地看一眼，根本不想进 git | 加到 `.gitignore` | ─ | ─ | ❌ |

**`_` 前缀的含义**（Astro content collection 官方约定）：

以 `_` 或 `.` 开头的文件/目录，collection loader **完全跳过**。具体后果：

| 行为 | 效果 |
|---|---|
| Frontmatter schema 校验 | ❌ 不做（`_foo.mdx` 可以完全没 frontmatter） |
| 生成路由 | ❌ 不生成（`/posts/_foo/` 404） |
| 出现在 `getCollection(...)` 结果 | ❌ 不出现（列表页/首页看不到） |
| `scripts/lint-content.mjs` 检查 | ❌ 跳过 |
| **git 是否追踪** | ✅ **正常追踪**（Astro 忽略 ≠ git 忽略） |
| 图片资源引用 | ✅ 可以引用（`_foo.mdx` 里的相对图片路径正常工作） |

**`misc/` 下能不能建子目录？**

技术上完全可以——路由是 `src/pages/posts/[...slug].astro`（catch-all），支持任意深度：

```
posts/misc/temp/foo.mdx  →  /posts/misc/temp/foo/
posts/misc/2026/x.mdx    →  /posts/misc/2026/x/
```

但对"临时不发布"的诉求，**推荐用带 `_` 前缀的子目录**：

```bash
mkdir src/content/posts/misc/_temp
# 或更语义化：
mkdir src/content/posts/_drafts
mkdir src/content/posts/_wip
```

进这类目录的所有 `.mdx` 都被 Astro 完全忽略，无需 frontmatter，git 照常同步到其他机器。

**从临时转正的迁移路径：**

```
posts/misc/_temp/xxx.mdx        ← 临时素材、贴原文、没写完
    │
    │ 加 frontmatter，写完主体
    ▼
posts/misc/xxx.mdx (draft: true)  ← 快好了，等择日发布
    │
    │ 改 draft: false + 校验清单过一遍
    ▼
posts/misc/xxx.mdx (发布)
```

用 `git mv src/content/posts/misc/_temp/xxx.mdx src/content/posts/misc/xxx.mdx`（同时补好 frontmatter）转正，git 保留改名历史。

**已有的 `_` 前缀示例（供参考）：**

- `src/content/_templates/knowledge-blog.mdx` — 文章模板
- `src/content/posts/embodied-ai-base/_note.mdx` — 原始学习笔记素材
- `src/content/posts/misc/_CAA_note.mdx` 等 — 之前处理过的草稿

---

## 2. Frontmatter 详解

### 2.1 posts 文章

#### 必填字段

| 字段         | 类型   | 说明                                  |
| ------------ | ------ | ------------------------------------- |
| `title`    | string | 中文人类可读标题                      |
| `pubDate`  | date   | 首发日期，`YYYY-MM-DD`              |
| `category` | enum   | **必须是 8 个枚举之一**（见下） |

#### Category 枚举（拼错编译时报错）

- `机器学习`
- `深度学习`
- `LLM 应用`
- `Agent 框架`
- `Agent 工程`
- `强化学习`
- `工具与笔记`
- `具身智能`

#### 可选字段

| 字段            | 类型                   | 说明                                                      |
| --------------- | ---------------------- | --------------------------------------------------------- |
| `description` | string                 | 一句话摘要。允许含 markdown                               |
| `updatedDate` | date                   | 最近更新日期；若没改过内容可省略                          |
| `series`      | enum                   | 8 个 series 之一（见下）；不属于 series 的省略            |
| `seriesOrder` | positive int           | series 内的序号；**`series` 存在则必填**          |
| `tags`        | string[]               | 自由多标签；与 category 同名的会被剥去                    |
| `level`       | enum                   | `beginner` / `intermediate` / `advanced`            |
| `audience`    | string[]               | 目标读者                                                  |
| `keywords`    | string[]               | SEO 关键词（跟 tags 相似但侧重搜索匹配）                  |
| `toc`         | boolean\| `"inline"` | 默认`true`；`"inline"` 是文首块状目录；`false` 关闭 |
| `draft`       | boolean                | 默认`false`。**`true` 时线上不显示**            |
| `cover`       | string                 | 封面图路径。文件必须真实存在（lint 会检查）               |

#### Series 枚举（拼错编译时报错）

`langgraph` / `pytorch` / `ml-basics` / `agent-dev` / `skills` / `harness` / `nginx` / `embodied-ai`

#### 模板 · 属于 series 的文章

```yaml
---
title: "梯度消失与梯度爆炸"
description: "深层网络训练中最常见的两类数值问题：原因、检测方法、常用缓解手段。"
pubDate: 2026-07-15
updatedDate: 2026-07-15
category: "深度学习"
series: "pytorch"
seriesOrder: 5
tags: ["梯度消失", "反向传播", "训练稳定性"]
level: "intermediate"
audience: ["深度学习学习者"]
draft: false
---

正文从这里开始……
```

#### 模板 · misc（零散笔记）

```yaml
---
title: "vim 编辑技巧速查"
description: "日常常用的 vim 命令与配置片段。"
pubDate: 2026-07-15
category: "工具与笔记"
tags: ["vim", "编辑器"]
draft: false
---
```

### 2.2 notes 笔记

短小、片段性摘要专用。**无 series 概念**，用 `subject` 做分类。

#### 必填字段

| 字段        | 类型   | 说明                                                                              |
| ----------- | ------ | --------------------------------------------------------------------------------- |
| `title`   | string | 标题                                                                              |
| `pubDate` | date   | 首发日期                                                                          |
| `subject` | enum   | 主题分类：`机器学习` / `深度学习` / `系统` / `工具` / `数学` / `其他` |

#### 可选字段

| 字段            | 类型     | 说明          |
| --------------- | -------- | ------------- |
| `description` | string   | 一句话简介    |
| `tags`        | string[] | 自由标签      |
| `draft`       | boolean  | 默认`false` |

#### 模板

```yaml
---
title: "Embedding 与向量检索速记"
description: "为什么用余弦相似度、常见维度、faiss 基础用法。"
pubDate: 2026-07-29
subject: "机器学习"
tags: ["embedding", "vector search"]
draft: false
---

正文从这里开始……
```

**文件路径**：`src/content/notes/embedding-recall.mdx`
**URL**：`/notes/embedding-recall/`

### 2.3 projects 作品集（🔒 密码保护）

#### 必填字段

| 字段      | 类型   | 说明   |
| --------- | ------ | ------ |
| `title` | string | 项目名 |

#### 可选字段

| 字段                                        | 类型     | 说明                             |
| ------------------------------------------- | -------- | -------------------------------- |
| `description`                             | string   | 一句话说明                       |
| `role`                                    | string   | 你的角色，如 "主创 / 独立开发"   |
| `stack`                                   | string[] | 技术栈                           |
| `period`                                  | string   | 时间跨度，如`"2026-06 ~ 至今"` |
| `links.demo` / `.github` / `.writeup` | url      | 相关链接（URL 校验）             |
| `cover`                                   | string   | 封面                             |
| `highlights`                              | string[] | 关键亮点条目                     |
| `tags`                                    | string[] | 标签                             |
| `category`                                | string   | 默认`"作品"`                   |
| `draft`                                   | boolean  | 默认`false`                    |

#### 模板

```yaml
---
title: "个人站与作品集平台"
description: "基于 Astro + MDX + Pagefind + Cloudflare 的静态站。"
role: "主创 / 独立开发"
stack: ["Astro", "TypeScript", "Cloudflare Pages"]
period: "2026-06 ~ 至今"
links:
  demo: "https://zhang-llmlab-site.pages.dev/"
  github: "https://github.com/zhang-llmlab/zhang-llmlab-site"
highlights:
  - "从 GitHub Pages 迁移到 Cloudflare Pages + 边缘 Function"
  - "分层内容：公开 posts/notes + 密码保护 projects/gated"
tags: ["astro", "cloudflare"]
draft: false
---
```

**文件路径**：`src/content/projects/portfolio-site.mdx`
**URL**：`/projects/portfolio-site/` —— **访问要密码**

### 2.4 gated 精选（🔒 密码保护）

#### 必填字段

| 字段        | 类型   | 说明     |
| ----------- | ------ | -------- |
| `title`   | string | 标题     |
| `pubDate` | date   | 首发日期 |

#### 可选字段

| 字段            | 类型     | 说明          |
| --------------- | -------- | ------------- |
| `description` | string   | 一句话简介    |
| `tags`        | string[] | 标签          |
| `draft`       | boolean  | 默认`false` |

#### 模板

```yaml
---
title: "内部经验：从 0 搭建一个 Agent 团队"
description: "半年经验回顾，不适合公开分享的细节。"
pubDate: 2026-07-29
tags: ["agent", "团队", "内部经验"]
draft: false
---
```

**文件路径**：`src/content/gated/agent-team-buildup.mdx`
**URL**：`/gated/agent-team-buildup/` —— **访问要密码**

---

## 3. 图片：粘贴、路径、referencing

### 3.1 编辑器里贴图（推荐流程）

前提：VS Code / Cursor 装了 **Paste Image** 扩展（`mushan.vscode-paste-image`）；工作区 `.vscode/settings.json` 已配好粘贴路径规则。

操作：

1. **先保存当前 `.mdx` 文件**（未保存无法确定目录）
2. 截图或复制图片到剪贴板
3. 在文章任意位置按 **Ctrl+Alt+V**
4. 图片自动落到 `与当前文件同目录、以文章文件名为名的子文件夹`。举例：
   - 当前文件：`src/content/posts/ml-basics/08-knn.mdx`
   - 图片会保存到：`src/content/posts/ml-basics/08-knn/xxx.png`
   - MDX 里自动插入：`![](./08-knn/xxx.png)`

### 3.2 手动引用图片

若在外面处理好图片再拷进来，遵循同样的目录约定：

```mdx
![KNN 决策边界示意](./08-knn/knn-decision.svg)
```

### 3.3 封面 cover

Frontmatter 里的 `cover` 字段用**站点根路径**，图放到 `public/covers/`：

```yaml
cover: "/covers/my-post-cover.jpg"
```

对应文件：`public/covers/my-post-cover.jpg`。若引用了不存在的文件，`lint-content.mjs` 会挂。

### 3.4 图片校验

`node scripts/lint-content.mjs` 会检查：

- 每个 frontmatter 的 `cover` 若有值，对应文件必须存在
- 每个 `![...](./xxx/yyy.png)` 相对引用文件必须存在

---

## 4. 命令速查

### 4.1 写作阶段

```bash
# 起本地 dev server（热重载）
npm run dev
# 打开 http://localhost:4321/
```

**本地 dev server 的密码闸限制：** `/projects/*` 和 `/gated/*` 的密码保护由 Cloudflare Pages Function 实现，本地 dev server 不跑 Function，所以本地会**直接看到内容**——这是正常的开发行为，不代表线上没保护。若要本地验证密码闸：`npx wrangler pages dev dist`（前提是 Node ≥20 且创建了 `.dev.vars`，见 §8.4）。

### 4.2 Commit 前必跑（三绿检查）

```bash
node scripts/lint-content.mjs   # 内容完整性检查（图片、slug、seriesOrder 不断号）
node scripts/test-lib.mjs        # 27 case 工具函数单元测试（含 gated-auth 加密）
npm run build                    # 完整构建 + isolation check（frontmatter 拼错这里挂）
```

**任意一个红 → 不要 commit**，看错误信息改内容/frontmatter 再来。

### 4.3 发布到线上

```bash
git add src/content/<集合>/<你的文件>
git commit -m "<前缀>: <标题简写>"
git push private main
```

**commit message 前缀参考：**

| 类型               | 前缀                  | 例子                                |
| ------------------ | --------------------- | ----------------------------------- |
| 新增/更新 posts    | `post(<series>):`   | `post(ml-basics): 添加决策树笔记` |
| 新增/更新 notes    | `note:`             | `note: 添加 embedding 速记`       |
| 新增/更新 projects | `project:`          | `project: 新增作品集平台案例`     |
| 新增/更新 gated    | `gated:`            | `gated: 添加深度阅读 XX`          |
| 修 bug/样式        | `fix:` / `style:` | `fix: 修正 note 卡片布局`         |
| 站点功能           | `feat:`             | `feat: 加暗色模式切换`            |
| 文档               | `docs:`             | `docs: 更新 PUBLISHING_GUIDE`     |

推送后：

- Cloudflare Pages 自动跑 `Install → Build → Pagefind → Isolation check → Deploy`
- 全绿约 2-3 分钟，[https://zhang-llmlab-site.pages.dev/](https://zhang-llmlab-site.pages.dev/) 自动更新
- 挂了看 Cloudflare Dashboard → 项目 → Deployments → 最新一次的日志

---

## 5. 多环境同步（另一台机器上第一次接手）

在新机器上要能继续更新笔记，需要 4 件事就绪：SSH key、Node 20+、私仓 clone、remote 配置。

### 5.1 环境要求

| 依赖              | 版本                                            | 用途            |
| ----------------- | ----------------------------------------------- | --------------- |
| **Git**     | ≥ 2.30                                         | 版本控制        |
| **Node.js** | **≥ 20**（**必须**，Astro 5 依赖） | 构建 + 测试     |
| **npm**     | ≥ 10（随 Node 20 自带）                        | 依赖管理        |
| **SSH key** | 已注册到 GitHub 账号                            | clone/push 私仓 |

Node 装法（推荐 nvm）：

```bash
# 安装 nvm（若没装）
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
source ~/.nvm/nvm.sh

# 装 Node 20 并设为默认
nvm install 20
nvm alias default 20
node -v   # v20.x.x

# 验证 npm
npm -v    # 10.x.x
```

### 5.2 首次 clone

```bash
# clone 到你想要的位置
cd ~/workspace   # 或其他路径
git clone git@github.com:zhang-llmlab/zhang-llmlab-site.git
cd zhang-llmlab-site

# 装依赖（约 1-3 分钟）
npm install
```

**如果 clone 报 permission denied：** 说明 SSH key 没配好或没关联到你的 GitHub 账号。快速排查：

```bash
ssh -T git@github.com
# 期望：Hi <your-user>! You've successfully authenticated, but GitHub does not provide shell access.
```

若报 permission denied，去 GitHub Settings → SSH and GPG keys 添加 `~/.ssh/id_ed25519.pub`（或 `id_rsa.pub`）。key 没有就先 `ssh-keygen -t ed25519 -C "你的邮箱"`。

### 5.3 remote 配置

Clone 下来默认只有一个 `origin` remote，指向 `zhang-llmlab-site`（Cloudflare 部署源）。这时候的命名和主开发机不一致——主开发机的 `origin` 是**老公开仓** `zhang-llmlab.github.io`，`private` 才是 `zhang-llmlab-site`。

**推荐做法：** 在新机器上保持 `origin = zhang-llmlab-site`（clone 默认），不加老公开仓的 remote（新机器上一般用不到）：

```bash
git remote -v
# origin  git@github.com:zhang-llmlab/zhang-llmlab-site.git (fetch)
# origin  git@github.com:zhang-llmlab/zhang-llmlab-site.git (push)
```

这样在新机器上就用 `git push origin main`（不是 `git push private main`），日常操作与常规 git 项目一致。

**如果偏要和主机一致（让 `private` 指向部署源）：**

```bash
git remote rename origin private
git remote add origin git@github.com:zhang-llmlab/zhang-llmlab.github.io.git
```

之后要 push 到部署源就是 `git push private main`。

### 5.4 首次 build 验证环境

```bash
node scripts/lint-content.mjs
node scripts/test-lib.mjs
npm run build
```

三绿说明环境正常。build 最后应该看到 `Index isolation OK.`。

### 5.5 日常同步

**开工前拉最新：**

```bash
git pull   # 或 git pull origin main / git pull private main（视你的 remote 命名）
```

**推送后触发部署：** 只有 push 到 `zhang-llmlab-site` 那个 remote 才会触发 Cloudflare 构建。在新机器上如果 `origin` 就是那个仓（推荐配置），`git push` / `git push origin main` 都会自动生效。

### 5.6 多环境冲突预防

- **同一时刻只在一台机器上写**，避免两边并行改造成冲突
- 每次开工前先 `git pull`
- 每次收工前 `git push`（哪怕 commit message 是 `wip:`）
- 图片贴完确认 `git status` 里出现了图片路径，别忘了 `git add`（Ctrl+Alt+V 只是复制文件，不自动 add）

---

## 6. 新建 series / category

### 6.1 新建 series（专题）

**能新建，但要改代码**。schema 用 zod enum 强约束，写死避免拼错和散养。

#### 判断要不要新建

- **暂时只有 1-2 篇** → 放 `misc/`，别急着抽 series
- **计划写 3+ 篇，主题聚合明确** → 值得新建 series
- **是现有 series 的进阶补充** → 直接续 `NN-` 编号即可，无需新建

#### 4 步流程（以新建 `nlp` 为例）

**Step 1 · 在 `src/content/config.ts` 加 series slug**

```diff
 const SERIES = [
   "langgraph",
   "pytorch",
   "ml-basics",
   "agent-dev",
   "skills",
   "harness",
   "nginx",
-  "embodied-ai"
+  "embodied-ai",
+  "nlp"
 ] as const;
```

**Step 2 · 在 `src/lib/series-meta.ts` 加中文 title + description**

```diff
 export const SERIES_META: Record<string, SeriesMetaEntry> = {
   // ... 现有 8 个 ...
+  nlp: {
+    title: "NLP 与文本处理",
+    description: "分词、词向量、文本分类到 Transformer 的原理与实现。"
+  }
 };
```

**Step 3 · 建目录 + 写第一篇**

```bash
mkdir -p src/content/posts/nlp
touch src/content/posts/nlp/01-tokenization.mdx
```

Frontmatter：

```yaml
---
title: "分词方法总览"
description: "从 whitespace 到 BPE，主流分词策略对比。"
pubDate: 2026-07-15
category: "深度学习"          # 从 8 个 category 里选一个跟内容匹配的
series: "nlp"                # ← 用新 series 的 slug
seriesOrder: 1
tags: ["分词", "BPE", "Tokenizer"]
draft: false
---
```

**Step 4 · 三绿 + push**

```bash
node scripts/lint-content.mjs
node scripts/test-lib.mjs
npm run build

git add src/content/config.ts src/lib/series-meta.ts src/content/posts/nlp/
git commit -m "feat: add nlp series with first post on tokenization"
git push private main    # 或 git push（视你的 remote 命名）
```

**验证效果：**

- 首页"专题矩阵"会新增 nlp 格子
- `/series` 页面新增 nlp 大格
- `/series/nlp` 可访问，显示中文 title `NLP 与文本处理`

### 6.2 新建 category（更罕见）

若新方向连现有 8 个 category 都装不下，改 `src/content/config.ts`：

```diff
 const CATEGORIES = [
   "机器学习",
   "深度学习",
   "LLM 应用",
   "Agent 框架",
   "Agent 工程",
   "强化学习",
   "工具与笔记",
-  "具身智能"
+  "具身智能",
+  "系统工程"
 ] as const;
```

**注意**：只有新方向真的跟现有 8 个都不契合时才加；否则应尽量映射到现有 category 保持视觉一致性。

### 6.3 新建 notes 的 subject（很罕见）

notes 的 `subject` 也是 enum，改 `src/content/config.ts`：

```diff
 const NOTE_SUBJECTS = [
   "机器学习",
   "深度学习",
   "系统",
   "工具",
   "数学",
-  "其他"
+  "其他",
+  "语言学"
 ] as const;
```

### 6.4 新建全新集合（极其罕见）

如果要加第 5 种集合（例如 `talks` 演讲、`tools` 工具），需要：

1. 在 `src/content/config.ts` 加 `defineCollection`
2. 建 `src/pages/<集合>/index.astro` 和 `[slug].astro` 路由
3. 决定可见性：公开则参考 posts/notes；密码则加 `functions/<集合>/_middleware.ts` 并更新 `check-index-isolation.mjs`

详细参考 `docs/superpowers/specs/2026-07-27-tiered-content-site-design.md`。

---

## 7. 常见错误速查

### Build 阶段的报错与解决

| 报错关键词                                                        | 原因                                  | 解决                                                                        |
| ----------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------- |
| `InvalidContentEntryDataError` + `Expected '机器学习' \| ...`  | posts 的`category` 拼错或没在枚举里 | 改成 8 个枚举之一                                                           |
| `InvalidContentEntryDataError` + `Expected 'langgraph' \| ...` | posts 的`series` 拼错               | 改成 8 个枚举之一，或加新 series（§6.1）                                   |
| `series 和 seriesOrder 必须同时存在或同时缺失`                  | 一个填了一个没填                      | 补上另一个，或两个都删                                                      |
| `Expected number, received string`                              | `seriesOrder` 加了引号              | 去掉引号：`seriesOrder: 5` 不是 `"5"`                                   |
| `Expected date`                                                 | `pubDate` 格式不对                  | 用`YYYY-MM-DD`，不要 `2026/7/15`                                        |
| `notes → xxx: subject: Invalid enum value`                     | notes 的`subject` 拼错              | 6 个之一：`机器学习/深度学习/系统/工具/数学/其他`                         |
| `[FAIL] required index ... not found in dist/`                  | build 中断，dist 不完整               | 先修上面的错，再重跑                                                        |
| `[FAIL] pagefind fragment ... contains /projects/`              | 保护片元数据泄露到 pagefind 索引      | 检查`PostLayout.astro` 的 `data-pagefind-ignore` 是否覆盖 `<article>` |

### Lint 阶段的报错与解决

| 报错关键词                           | 原因                     | 解决                                     |
| ------------------------------------ | ------------------------ | ---------------------------------------- |
| `slug 重复`                        | 两篇文章 slug 相同       | 换文件名                                 |
| `series 'xxx' 的 seriesOrder 缺号` | 断号（如有 1,2,4 缺 3）  | 补上或调整编号                           |
| `series 'xxx' 的 seriesOrder 重复` | 两篇同 series 同 order   | 改其中一个的号                           |
| `cover 图不存在: /covers/xxx.jpg`  | frontmatter cover 路径错 | 检查`public/covers/xxx.jpg` 是否真存在 |
| `内文图片不存在: ./xxx/yyy.png`    | MDX 里引用了不存在的图   | 检查目录名和文件名                       |

### 视觉问题（build 通过但显示不对）

| 现象                        | 原因                                      | 解决                         |
| --------------------------- | ----------------------------------------- | ---------------------------- |
| 卡片标签区显示`—`（空）  | 该 post 的`tags` 和 `keywords` 都是空 | 加`tags: ["xxx"]`          |
| 文章不显示在列表里          | `draft: true`                           | 改成`draft: false`         |
| 首页专题矩阵没显示新 series | 加 series slug 后忘了 SERIES_META         | 补`src/lib/series-meta.ts` |
| 图片贴不进去                | 未先保存 mdx 文件                         | 先 Ctrl+S，再 Ctrl+Alt+V     |

### Push / 部署问题

| 现象                                                                   | 原因                                                     | 解决                                                                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| push 到`private`（或 clone 后的 `origin`）成功但 Cloudflare 没构建 | Cloudflare GitHub App 没绑到这个仓                       | Cloudflare Dashboard → 项目 → Settings → Git → Reconnect                                          |
| Cloudflare 构建成功但`/projects/` 或 `/gated/` 变成 200 静态页     | Function 没被识别（多半是 Worker 项目而不是 Pages 项目） | 见`docs/superpowers/plans/RUNBOOK-migration.md`                                                     |
| 线上`/gated/` 返回 500 `misconfigured (missing secrets)`           | 环境变量丢了或没加                                       | Dashboard → 项目 → Settings → Environment variables 确认`GATED_PASSWORD` + `GATED_SIGNING_KEY` |

---

## 8. 密码保护运维

### 8.1 密码存哪里

**生产密码存在 Cloudflare Dashboard**，不在代码里：

- Dashboard → Workers & Pages → `zhang-llmlab-site` → **Settings → Environment variables → Production**
- 两个变量：
  - `GATED_PASSWORD` — 分享给可信朋友的密码
  - `GATED_SIGNING_KEY` — 签 cookie 用，只有你知道
- 两个都应该 **Encrypt**

**日常存备份：** 把这两个值同步到密码管理器（1Password / Bitwarden 等）。Cloudflare 加密后的 env var 不能再读出来，只能覆盖，本地丢了没法找回。

### 8.2 修改（rotate）密码

**改 `GATED_PASSWORD`**（例如某个朋友不再可信，或者定期轮换）：

1. Dashboard → Environment variables → 找到 `GATED_PASSWORD` → Edit → 填新值 → Save
2. Deployments → 最新那次 → ⋯ → **Retry deployment**（新 env var 对已部署 Function 不生效，必须重新部署）
3. 等构建完 → 老密码立刻失效，新密码生效
4. **但**：已登录的 cookie 30 天内仍能访问（因为 cookie 用 signing key 签的，不是密码）

**立即踢掉所有 session**（比如 `GATED_SIGNING_KEY` 泄露了）：

1. 同时 rotate `GATED_SIGNING_KEY` 为新值
2. Retry deployment
3. 所有已签的 cookie 立刻验签失败 → 全部需要重新输密码

### 8.3 给朋友分享密码

1. 打开 [https://zhang-llmlab-site.pages.dev/gated/](https://zhang-llmlab-site.pages.dev/gated/)（或 `/projects/`）
2. 让他输入 `GATED_PASSWORD`
3. **提醒：他要在 `/gated/` 和 `/projects/` 各登一次**——两片的 cookie 独立（`gated_auth` 和 `projects_auth`），Path 隔离
4. 登完 30 天内不用再输

### 8.4 本地端到端验证（wrangler）

如果改了 `functions/gated/*.ts` 或 `functions/projects/*.ts`，push 前想本地验证 Function 行为：

```bash
# 一次性准备（若无 .dev.vars）
echo "GATED_PASSWORD=$(openssl rand -base64 24)" > .dev.vars
echo "GATED_SIGNING_KEY=$(openssl rand -base64 32)" >> .dev.vars

# .dev.vars 已在 .gitignore，不会被 commit

# 起 wrangler（Node ≥20）
nvm use 20
npm run build
npx wrangler pages dev dist --compatibility-date=2024-05-01
# 首次会下载 workerd runtime

# 另开 shell 跑 curl 检查（无 cookie 应 401，POST 正确密码应 303）
curl -sI http://localhost:8788/gated/
curl -si -X POST -d "password=$(grep GATED_PASSWORD .dev.vars | cut -d= -f2)" http://localhost:8788/gated/ | head -8
```

---

## 9. 完整实操场景

### 场景 A · 在已有 series 续写一篇（最常见）

```bash
# 假设：ml-basics 系列现在有 1-9 共 9 篇，你想加第 10 篇
touch src/content/posts/ml-basics/10-gradient-descent.mdx
```

frontmatter：

```yaml
---
title: "梯度下降与优化器"
description: "从 SGD 到 Adam 的演进：为什么、区别、何时用哪个。"
pubDate: 2026-07-15
category: "机器学习"
series: "ml-basics"
seriesOrder: 10
tags: ["梯度下降", "SGD", "Adam", "优化器"]
draft: false
---

正文……
```

三绿 → commit → push。

### 场景 B · 加一篇散文（无 series）

```bash
touch src/content/posts/misc/why-i-use-tmux.mdx
```

```yaml
---
title: "为什么我用 tmux"
description: "对比 iTerm2 tabs 和 tmux 会话的差异。"
pubDate: 2026-07-15
category: "工具与笔记"
tags: ["tmux", "终端", "工作流"]
draft: false
---
```

三绿 → commit → push。**misc/ 不加数字编号，不写 series。**

### 场景 C · 新建一个全新 series 并写第一篇

参考 §6.1 的 4 步流程。**关键点**：改 schema + 加 SERIES_META 要跟第一篇文章一起 commit，否则 build 会挂。

### 场景 D · 加一条 note 短笔记

```bash
touch src/content/notes/embedding-recall.mdx
```

```yaml
---
title: "Embedding 检索速记"
description: "为什么用余弦相似度、faiss 基础用法。"
pubDate: 2026-07-29
subject: "机器学习"
tags: ["embedding"]
draft: false
---

正文……
```

三绿 → `git add src/content/notes/embedding-recall.mdx` → `git commit -m "note: 添加 embedding 速记"` → push。

### 场景 E · 加一条 gated 深度阅读（密码保护）

```bash
touch src/content/gated/agent-team-buildup.mdx
```

```yaml
---
title: "从 0 搭建 Agent 团队的半年经验"
description: "内部经验回顾，不适合公开分享的细节。"
pubDate: 2026-07-29
tags: ["agent", "团队"]
draft: false
---

正文……
```

三绿 → `git add src/content/gated/agent-team-buildup.mdx` → `git commit -m "gated: 添加 agent 团队搭建经验"` → push。

推送后线上 `<域名>/gated/agent-team-buildup/` 需要密码才能访问；未登录看到密码表单。

### 场景 F · 新增一个作品到 projects

```bash
touch src/content/projects/my-cli-tool.mdx
```

```yaml
---
title: "my-cli-tool"
description: "一个个人写的命令行工具。"
role: "独立开发"
stack: ["Rust", "clap"]
period: "2026-05"
links:
  github: "https://github.com/xxx/my-cli-tool"
tags: ["cli", "rust"]
draft: false
---

正文……
```

三绿 → `git add src/content/projects/my-cli-tool.mdx` → `git commit -m "project: 新增 my-cli-tool 案例"` → push。

线上 `<域名>/projects/my-cli-tool/` 需要密码访问。

### 场景 G · 在另一台机器上第一次接手更新笔记

```bash
# 装 Node 20（若还没）
nvm install 20 && nvm use 20

# clone 私仓
cd ~/workspace
git clone git@github.com:zhang-llmlab/zhang-llmlab-site.git
cd zhang-llmlab-site
npm install

# 首次三绿验证环境
node scripts/lint-content.mjs && node scripts/test-lib.mjs && npm run build

# 开始写
npm run dev &
touch src/content/notes/hello-from-new-machine.mdx
# 写 frontmatter + 正文

# 收工
node scripts/lint-content.mjs && node scripts/test-lib.mjs && npm run build
git add src/content/notes/hello-from-new-machine.mdx
git commit -m "note: 换机测试笔记"
git push   # clone 后默认 origin 就是 zhang-llmlab-site，push 直接触发部署
```

---

## 10. 修改现有内容

- 修改内容 → 更新 `updatedDate` 字段（可选但推荐）
- **修改 slug（改文件名）→ URL 会变**，破坏外链和搜索引擎索引。避免。若一定要改，加 astro redirect
- 删文章 → 直接 `git rm`，不要留空文件
- 迁移文章到另一个 series → 就是"改路径"，同样会改 URL，避免

---

## 11. 发布前校验清单

- [ ] 文件在正确的集合目录下（posts/<series></series>/、posts/misc/、notes/、projects/、gated/）
- [ ] 文件名英文 kebab-case
- [ ] posts 系列内的编号紧接上一篇、不断号不重复
- [ ] `title` 是中文人类可读
- [ ] `pubDate` 是 `YYYY-MM-DD` 格式
- [ ] posts 的 `category` 是 8 个枚举之一；notes 的 `subject` 是 6 个之一
- [ ] posts 若有 `series` 则 `seriesOrder` 也有
- [ ] `tags` 别与自己的 category 同名（会被过滤）
- [ ] 若有 `cover` 则对应文件真实存在于 `public/covers/`
- [ ] 正文里的 `![](./xxx/yyy.png)` 引用文件真实存在
- [ ] `draft: false`
- [ ] 三绿都过：`lint-content.mjs` + `test-lib.mjs` + `npm run build`
- [ ] 本地 `npm run dev` 预览正常
- [ ] push 到正确的 remote（部署源是 `zhang-llmlab-site`）

---

## 12. 在线写作（/admin）

除了本地写 MDX，还可以直接在浏览器里写博客：入口 `<域名>/admin/`。

### 12.1 能力与流程

- 支持 posts / notes / gated / projects 四种集合的新建、编辑、删除
- 双栏编辑器：frontmatter 表单（枚举全部下拉）+ Markdown 源码 + 实时预览（代码高亮 / KaTeX / mermaid，mermaid 与线上同库同主题）
- 图片可直接粘贴/拖拽，暂存在浏览器，点保存时随 MDX 一次原子 commit（目录约定与本地一致：`./<文章文件名>/xxx.png`）
- 选 series 后自动算下一个编号，不会断号；编辑已有文章时 slug 只读（保 URL 稳定）
- 「存草稿」= `draft: true`（线上不显示）；「发布」= `draft: false`
- **每次保存都是一次 git commit + 一次 Cloudflare 构建**，约 2-3 分钟后线上生效。git 仍是唯一内容源，在线写与本地写完全等价

### 12.2 认证与密钥

- `/admin` 用**独立密码** `ADMIN_PASSWORD`，与 gated/projects 的 `GATED_PASSWORD` 不同（后者分享过朋友，写作后台权限更高，必须分开）
- cookie 有效期 7 天（gated 是 30 天）
- Cloudflare 需配置 3 个加密变量（Production）：
  - `ADMIN_PASSWORD` — 写作后台密码
  - `ADMIN_SIGNING_KEY` — 签 cookie（`openssl rand -base64 32`）
  - `GITHUB_TOKEN` — fine-grained PAT，**仅** `zhang-llmlab-site` 单仓的 Contents 读写权限
- 可选：`GITHUB_REPO`（默认 `zhang-llmlab/zhang-llmlab-site`）、`GITHUB_REF`（默认 `main`，E2E 调试可指到测试分支）
- 三个值备份进密码管理器；rotate 方式同 §8.2（改值 + Retry deployment）

### 12.3 注意事项

- **构建额度**：Cloudflare 免费额度每月 500 次构建。存草稿也触发构建，别把保存当 Ctrl+S 高频按；编辑器内容会实时镜像到 localStorage，崩溃/误关可恢复
- **与本地 git 并行**：保存时校验文章基线 sha，若本地刚改过同一篇会报 409 冲突，刷新加载最新版再改，不会互相覆盖
- **保存成功但构建失败**（如引用了不存在的图）：线上保持旧版本不会挂站，去 Cloudflare Dashboard 看构建日志；save 接口已预检图片引用，尽量提前拦截
- **本地调试**：`npm run dev` 不跑 Functions，`/admin` 直接可见（同 gated）；验证认证用 `npx wrangler pages dev dist`，`.dev.vars` 需加 `ADMIN_PASSWORD` / `ADMIN_SIGNING_KEY` / `GITHUB_TOKEN`
- `/admin` 不进 sitemap / RSS / pagefind / 搜索索引（`check-index-isolation.mjs` 每次 build 自动断言）

