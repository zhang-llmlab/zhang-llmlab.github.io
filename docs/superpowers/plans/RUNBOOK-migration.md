# Migration Runbook: Public GH Pages → Private Repo + Cloudflare Pages

Run this AFTER all code tasks (Tasks 1-6) are committed to `main` in the current
public repo and CI is green.

## Phase A — Create private repo and mirror history

- [ ] On github.com, create a new **private** repo, e.g. `zhang-llmlab-site`.
      Do NOT initialize with README/gitignore/license.

- [ ] From the current local checkout:
  ```bash
  git remote add private git@github.com:<user>/zhang-llmlab-site.git
  git push private main
  git push private --tags
  ```

- [ ] Verify on github.com that the new private repo has the same commit history
      as the public one.

## Phase B — Connect Cloudflare Pages

- [ ] Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** →
      **Connect to Git** → authorize the Cloudflare GitHub App on the private repo.

- [ ] Configure build:
  - Framework preset: **Astro**
  - Build command: `npm run build`
  - Output directory: `dist`
  - Node version (env): `NODE_VERSION=20`

- [ ] Deploy. Wait for green build. Note the assigned `<project>.pages.dev` URL.

- [ ] Visit `https://<project>.pages.dev/` — the public site should render.

## Phase C — Configure Pages Function secrets

- [ ] Choose two secrets (strong random strings, ≥32 chars each). Generate with:
  ```bash
  openssl rand -base64 32   # GATED_PASSWORD
  openssl rand -base64 48   # GATED_SIGNING_KEY
  ```

- [ ] Cloudflare Dashboard → your Pages project → **Settings** → **Environment variables** →
      **Production** → add:
  - `GATED_PASSWORD` (encrypt / mark as secret)
  - `GATED_SIGNING_KEY` (encrypt / mark as secret)

- [ ] Trigger a redeploy so the Function picks up the new env vars
      (Deployments → latest → **Retry deployment**).

- [ ] Verify: `curl -sI https://<project>.pages.dev/gated/` returns `HTTP/2 401`
      and body contains 「需要密码」 form.

- [ ] Verify: POST with the correct password returns `303` + `Set-Cookie: gated_auth=...`.

## Phase D — Configure Cloudflare Access for /projects/*

- [ ] Cloudflare Dashboard → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.

- [ ] Application config:
  - Name: `zhang-llmlab projects`
  - Session duration: **7 days**
  - Application domain: `<project>.pages.dev`, Path: `/projects/*`

- [ ] Identity provider: enable **One-time PIN** (default in free plan).

- [ ] Add a policy:
  - Name: `Allowed emails`
  - Action: **Allow**
  - Selector: **Emails**
  - Value: your own email + any trusted collaborators (comma-separated)

- [ ] Save. Verify: visit `https://<project>.pages.dev/projects/` in an incognito
      window → Cloudflare Access login page appears → email input → correct email
      receives 6-digit PIN → PIN accepted → projects list renders.

- [ ] Verify: repeat with an email NOT on the allowlist → after PIN entry, access is denied.

## Phase E — Retire the old public repo

- [ ] In the old public repo (`zhang-llmlab.github.io`), on `main`:
  - Replace the deploy source with a single `index.html` that meta-refreshes to the new URL. Simplest: put the file at the repo root, disable Astro deploy workflow (delete or comment out `deploy.yml`), enable GitHub Pages "Deploy from branch: main / (root)".
  - Contents of `index.html`:
    ```html
    <!doctype html>
    <html lang="zh-CN"><head>
    <meta charset="utf-8">
    <meta http-equiv="refresh" content="5;url=https://<project>.pages.dev/">
    <title>已迁移 · zhang-llmlab</title>
    </head><body style="font-family:sans-serif;max-width:38rem;margin:4rem auto;padding:0 1rem;line-height:1.6;">
    <h1>站点已迁移</h1>
    <p>本站已迁移至新地址。5 秒后自动跳转，或点击：</p>
    <p><a href="https://<project>.pages.dev/">https://&lt;project&gt;.pages.dev/</a></p>
    </body></html>
    ```
  - Commit and push.

- [ ] Wait 1-2 months for search-engine indexing to migrate.

- [ ] Then archive the old repo (GitHub → repo Settings → bottom → **Archive this repository**).

## Phase F — Post-migration sanity

- [ ] `https://<project>.pages.dev/rss.xml` — contains `/posts/` and `/notes/` items, no `/projects/` or `/gated/`.
- [ ] `https://<project>.pages.dev/sitemap-index.xml` (and the referenced `sitemap-0.xml`) — no `/projects/` or `/gated/`.
- [ ] `https://<project>.pages.dev/search` — search returns notes but no projects.
- [ ] Rotate the shared password: change `GATED_PASSWORD` in Cloudflare Pages env → Retry deployment → old cookie users can still enter until you also rotate `GATED_SIGNING_KEY`, at which point all sessions invalidate.

## Rollback

If Cloudflare Pages behaves unexpectedly, the old public repo still has full history and the old GitHub Pages deploy workflow. Revert Phase E (restore original files, re-enable deploy workflow) to fall back to the old URL within minutes. Private repo remains intact for a retry.
