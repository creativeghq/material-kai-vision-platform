# Deployment Guide

## 🔐 **Complete Secrets Reference**

**All secrets required for deployment across all platforms.**

> **Resolution priority (platform-wide)**: every edge function resolves secrets via `_shared/secrets.ts → resolveSecret(key)`, which checks the **environment variable first**, then the `platform_secrets` table as fallback. Env always wins. The `platform_secrets` table lets admins configure any non-env'd key from the UI (`/admin/modules?tab=platform-keys` for platform-wide keys, or each module's own Settings tab for module-specific keys) without a redeploy.
>
> Practical implications:
> - **Production deployment**: set env vars as you always have. The DB layer never overrides them.
> - **Self-service config**: leave env unset to let an admin configure a key from `/admin/modules?tab=platform-keys` or the relevant module Settings tab.
> - **Sensitive values are masked** in admin GETs (`oxy_••••wxyz`). The full plaintext only leaves the edge function when it makes an outbound call.
> - Module-specific keys (per-module API wrappers) live in each module's Settings tab. AI/Stripe/VAPID/cron keys live in `/admin/modules?tab=platform-keys`.

### **Supabase Secrets**

| Secret Name | Type | Where Used | Description | Example/Format |
|------------|------|------------|-------------|----------------|
| `SUPABASE_URL` | Public | Frontend, Backend, Edge Functions | Supabase project URL | `https://bgbavxtjlbvgplozizxu.supabase.co` |
| `SUPABASE_ANON_KEY` | Public | Frontend, Backend | Public anonymous key for client-side | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret** | Backend, Edge Functions | Service role key (admin access) | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `SUPABASE_JWT_SECRET` | **Secret** | Backend | JWT verification secret | `your-super-secret-jwt-secret-with-at-least-32-characters` |
| `SUPABASE_DB_PASSWORD` | **Secret** | Direct DB access (optional) | Database password | `your-secure-db-password` |

### **GitHub Secrets**

Set these in **GitHub repo > Settings > Secrets and variables > Actions**.

| Secret Name | Type | Used By Workflow | Description | Example/Format |
|------------|------|------------------|-------------|----------------|
| `SUPABASE_ACCESS_TOKEN` | **Secret** | `deploy.yml`, `update-supabase-types.yml` | Supabase CLI access token for deploying edge functions and generating types | `sbp_xxxxxxxxxxxxxxxx` |
| `SUPABASE_PROJECT_ID` | **Secret** | `deploy.yml`, `update-supabase-types.yml` | Supabase project reference ID | `bgbavxtjlbvgplozizxu` |
| `CLOUDFLARE_API_TOKEN` | **Secret** | `deploy.yml` | Cloudflare API token used by `wrangler` to upload and promote the `materialshub-app` Worker | `xxxxxxxxxxxxxxxxxxxxxxxxx` |
| `CLOUDFLARE_ACCOUNT_ID` | Public | `deploy.yml` | Cloudflare account that owns the Worker | `xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | Public | `deploy.yml` (`build-frontend`) | Baked into the frontend bundle at build time | see Supabase Secrets |
| `GH_TOKEN` | **Secret** | `ai-changelog-update.yml`, `deploy-docs.yml` | GitHub personal access token (cross-repo access) | `ghp_xxxxxxxxxxxxxxxxxxxx` |
| `OPENAI_API_KEY` | **Secret** | `ai-changelog-update.yml` | OpenAI API key for AI-powered changelog analysis | `sk-proj-xxxxxxxxxxxxxxxx` |
| `SSH_PRIVATE_KEY` | **Secret** | Backend deployment (manual/orchestrated) | SSH key for MIVAA server deployment | `-----BEGIN OPENSSH PRIVATE KEY-----...` |
| `SSH_HOST` | Public | Backend deployment (manual/orchestrated) | Server hostname | `v1api.materialshub.gr` |
| `SSH_USER` | Public | Backend deployment (manual/orchestrated) | SSH username | `root` or `deploy` |

### **Frontend Build Variables**

The frontend is a static Vite build; its variables are baked in at `npm run build` time in the `build-frontend` job of `deploy.yml`. There is no hosting-side environment store — these four are the only variables the bundle reads.

| Variable Name | Where Set | Description | Example/Format |
|------------|-----------|-------------|----------------|
| `SUPABASE_URL` | GitHub secret | Supabase project URL (exposed as `process.env.SUPABASE_URL` via `define` in `vite.config.ts`) | `https://bgbavxtjlbvgplozizxu.supabase.co` |
| `SUPABASE_ANON_KEY` | GitHub secret | Supabase anonymous/publishable key | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `VITE_STRIPE_PRO_PRICE_ID` | GitHub repo variable | Stripe price ID for Pro subscription | `price_...` |
| `VITE_STRIPE_ENTERPRISE_PRICE_ID` | GitHub repo variable | Stripe price ID for Enterprise subscription | `price_...` |

The Worker itself (`cloudflare/app-worker`) has its own runtime config for the sitemap and knowledge-base prerender: `SUPABASE_URL` as a `var` in `wrangler.jsonc`, and `SUPABASE_ANON_KEY` as a Worker secret (`npx wrangler@4 secret put SUPABASE_ANON_KEY`).

### **Backend/MIVAA Service Secrets**

| Secret Name | Type | Where Set | Description | Example/Format |
|------------|------|-----------|-------------|----------------|
| `SUPABASE_URL` | Public | Server ENV | Supabase project URL | `https://bgbavxtjlbvgplozizxu.supabase.co` |
| `SUPABASE_ANON_KEY` | Public | Server ENV | Supabase anonymous key | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret** | Server ENV | Service role key | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `JWT_SECRET_KEY` | **Secret** | Server ENV | JWT signing secret | `your-super-secret-jwt-secret-with-at-least-32-characters` |
| `OPENAI_API_KEY` | **Secret** | Server ENV | OpenAI API key | `sk-proj-xxxxxxxxxxxxxxxx` |
| `ANTHROPIC_API_KEY` | **Secret** | Server ENV | Anthropic API key | `sk-ant-xxxxxxxxxxxxxxxx` |
| `VOYAGE_API_KEY` | **Secret** | Server ENV | Voyage AI API key for text embeddings | `pa-xxxxxxxxxxxxxxxx` |
| `PADDLEOCR_MODAL_API_KEY` | **Secret** | Server ENV | Bearer for the **PaddleOCR-VL** structural-pass endpoint on **Modal** (the layout+OCR backbone — replaced Surya-2 on 2026-06-13). **The only required runtime secret for the backbone** — must equal the `PADDLEOCR_API_KEY` value inside the `paddleocr-api-key` Modal secret. | `<openssl rand -hex 32>` |
| `PADDLEOCR_MODAL_URL` | Public | Server ENV | Override for the Modal endpoint URL. Optional — the deployed app URL is baked as the `config.py` default. | `https://basilakis--paddleocr-vl-paddleservice-web.modal.run` |
| `PADDLEOCR_ENABLED` | Public | Server ENV | Enable the PaddleOCR-VL structural pass. Empty → code default (enabled). | `true` |
| `SLIG_MODAL_URL` | Public | Server ENV | SLIG Modal endpoint URL (both GPU endpoints are on Modal; HuggingFace hosts nothing) | `https://basilakis--slig-sligservice-web.modal.run` |
| `SLIG_MODAL_API_KEY` | **Secret** | Server ENV | SLIG Modal bearer (shared `paddleocr-api-key` Modal secret value) | `<openssl rand -hex 32>` |
| `HUGGING_FACE_ACCESS_TOKEN` | **Secret** | Server ENV | No longer required for SLIG — SLIG moved to Modal 2026-06-14. HuggingFace hosts nothing in this platform now; this token can be removed. | `hf_xxxxxxxxxxxxxxxx` |
| `MODAL_TOKEN_ID` | **Secret** | **GitHub Actions only** (not server ENV) | Modal API token id — lets the `deploy-modal` CI job run `modal deploy modal_app/paddleocr_vl.py`. Create at https://modal.com/settings/tokens | `ak-xxxxxxxxxxxx` |
| `MODAL_TOKEN_SECRET` | **Secret** | **GitHub Actions only** (not server ENV) | Modal API token secret (pairs with `MODAL_TOKEN_ID`). | `as-xxxxxxxxxxxx` |
| `MAX_CONCURRENT_PRODUCTS` | Public | Server ENV | How many products process in parallel inside one PDF job. **Set to `1` on a 4 GB droplet** (anything higher hits cgroup MemoryHigh). Bump to 2-3 on 8 GB+ | `1` |
| `REPLICATE_API_TOKEN` | **Secret** | Server ENV | Replicate API token | `r8_xxxxxxxxxxxxxxxx` |
| `FIRECRAWL_API_KEY` | **Secret** | Server ENV | Firecrawl API key for price scraping | `fc-xxxxxxxxxxxxxxxx` |
| `SENTRY_DSN` | **Secret** | Server ENV | Sentry error tracking DSN | `https://xxxxx@xxxxx.ingest.sentry.io/xxxxx` |
| `CORS_ORIGINS` | Public | Server ENV | Allowed CORS origins | `https://app.materialshub.gr,https://materialshub-app.broad-smoke-1567.workers.dev` |
| `ENVIRONMENT` | Public | Server ENV | Environment name | `production`, `staging`, `development` |
| `DEBUG` | Public | Server ENV | Debug mode | `false` (production), `true` (development) |
| `LOG_LEVEL` | Public | Server ENV | Logging level | `ERROR`, `WARNING`, `INFO`, `DEBUG` |
| `VISION_GUIDED_ENABLED` | Public | Server ENV | Enable Vision AI Layer 3 for image extraction | `false` (default), `true` |
| `VISION_GUIDED_PROVIDER` | Public | Server ENV | Vision AI provider (uses existing API keys) | `anthropic`, `openai`, `together` |
| `VISION_GUIDED_MODEL` | Public | Server ENV | Vision model for image analysis (post-2026-05-01: Anthropic-only) | `claude-opus-5` (default + recommended) |
| `VISION_GUIDED_CONFIDENCE_THRESHOLD` | Public | Server ENV | Minimum confidence for vision crops | `0.8` (default, range: 0.0-1.0) |
| `VISION_GUIDED_FALLBACK_TO_PYMUPDF` | Public | Server ENV | Fallback to PyMuPDF if Vision AI fails | `true` (default), `false` |
| `HUGGING_FACE_ACCESS_TOKEN` | **Secret** | Server ENV (GitHub Actions deploy) | No longer needed for SLIG — SLIG moved to Modal 2026-06-14. HuggingFace hosts nothing now; this deploy-workflow secret can be removed. | `hf_xxxxxxxxxxxxxxxx` |
| `REDIS_URL` | Public | Server ENV | Redis connection URL for embedding cache (optional — disables cache if not set) | `redis://localhost:6379` or `redis://your-redis-host:6379` |
| ~~`ADMIN_RESTART_TOKEN`~~ | — | — | **Not implemented.** There is no `/api/admin/restart` route, handler or env read anywhere in the edge functions, `src`, or the MIVAA app. Setting it does nothing. | — |

### **PDF Pipeline Structural Backbone — PaddleOCR-VL on Modal**

The catalog pipeline's layout + OCR backbone is **PaddleOCR-VL** (`PaddlePaddle/PaddleOCR-VL-1.6`, 0.9B), a two-stage parser (PP-DocLayoutV3 detector + 0.9B VLM) hosted on **Modal** with scale-to-zero (`$0` idle). It **replaced Surya-2 on 2026-06-13** (which had itself replaced YOLO + Chandra). HuggingFace now hosts nothing; **both** the structural pass (PaddleOCR-VL) and SLIG run on Modal.

| Secret Name | Type | Where Set | Description | Default |
|------------|------|-----------|-------------|---------|
| `PADDLEOCR_MODAL_API_KEY` | **Secret** | Server ENV | Bearer for the Modal endpoint — **only required runtime secret**. Equals the `paddleocr-api-key` Modal secret value. | *(required)* |
| `PADDLEOCR_MODAL_URL` | Public | Server ENV | Endpoint URL override; baked default = deployed app | `https://basilakis--paddleocr-vl-paddleservice-web.modal.run` |
| `PADDLEOCR_ENABLED` | Public | Server ENV | Enable the structural pass | `true` |
| `MODAL_TOKEN_ID` | **Secret** | **GitHub Actions only** | Modal token id for the `deploy-modal` CI job (`modal deploy`). https://modal.com/settings/tokens | *(required for CI deploy)* |
| `MODAL_TOKEN_SECRET` | **Secret** | **GitHub Actions only** | Modal token secret (pairs with `MODAL_TOKEN_ID`) | *(required for CI deploy)* |

**Deploy / redeploy**: pushing a change under `mivaa-pdf-extractor/modal_app/**` to `main` auto-runs `modal deploy modal_app/paddleocr_vl.py` via the `deploy-modal` workflow job (gated on a `modal_app/**` paths-filter). Manual: `modal deploy modal_app/paddleocr_vl.py`. Full reference: [`modal_app/README.md`](https://github.com/creativeghq/mivaa-pdf-extractor/blob/main/modal_app/README.md).

### **AI Service API Keys**

| Service | Secret Name | Where Used | How to Get | Pricing |
|---------|------------|------------|------------|---------|
| **OpenAI** | `OPENAI_API_KEY` | Backend, Edge Functions | https://platform.openai.com/api-keys | Pay-per-use |
| **Anthropic** | `ANTHROPIC_API_KEY` | Backend, Edge Functions | https://console.anthropic.com/ | Pay-per-use |
| **Google Gemini (AI SDK)** | `GOOGLE_GENERATIVE_AI_API_KEY` | Edge Functions (SEO, interior design, floor plan) | https://aistudio.google.com/apikey | Pay-per-use |
| **Google Imagen 3 (REST)** | `GEMINI_API_KEY` | Edge Functions (`generate-social-image`) | https://aistudio.google.com/apikey | Pay-per-use — same key, different env var name for REST API calls |
| **Voyage AI** | `VOYAGE_API_KEY` | Backend, Edge Functions | https://dash.voyageai.com/ → API Keys | Pay-per-use ($0.06/1M tokens) |
| **DataForSEO** | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` | Edge Functions (SEO pipeline) | https://app.dataforseo.com/ → API Settings | Pay-per-task |
| **Replicate** | `REPLICATE_API_TOKEN` | Edge Functions (`generate-interior-gemini`) | https://replicate.com/account/api-tokens | Pay-per-use |
| **Replicate** | `REPLICATE_API_KEY` | Edge Functions (`generate-interior-video-v2`, `generate-social-image`, `generate-social-video`) | https://replicate.com/account/api-tokens | Same token as `REPLICATE_API_TOKEN` — set both to the same value |
| **xAI / Aurora** | `XAI_API_KEY` | Edge Functions (`generate-social-image`) | https://console.x.ai/ | Pay-per-use — for Aurora image generation |
| **Kling AI** | `KLINGAI_ACCESS_KEY` | Edge Functions (video generation via `_shared/ai-client.ts`) | https://platform.kling.ai/ → API Settings | Pay-per-use |
| **Kling AI** | `KLINGAI_SECRET_KEY` | Edge Functions (video generation via `_shared/ai-client.ts`) | https://platform.kling.ai/ → API Settings | Pay-per-use |
| **fal (H3 Max video)** | `FAL_KEY` | Edge Functions (`_shared/ai-client.ts` → H3 Max — the **default** social/interior reel) | https://fal.ai/dashboard/keys | Pay-per-use — **replaced direct MiniMax H3 on 2026-08-30 (#396)** |
| **BytePlus ModelArk (Seedance 2.5)** | `ARK_API_KEY` | Edge Functions (`_shared/ai-client.ts` → Seedance video) | https://console.byteplus.com/ark → API Keys | Pay-per-use — must be a **BytePlus ModelArk** key, NOT a Volcano Engine key |
| **Luma (Ray 3.2 video)** | `LUMA_API_KEY` | Edge Functions (`_shared/ai-client.ts` → Ray 3.2) | https://lumalabs.ai/ → Dream Machine API → Keys | Pay-per-use |
| **Alibaba (WAN 3.0 video)** | `DASHSCOPE_API_KEY` | Edge Functions (`_shared/ai-client.ts` → WAN 3.0; also the Qwen research challenger) | https://modelstudio.console.alibabacloud.com/ → API-KEY (International) | Pay-per-use — Model Studio / DashScope International |
| **Zernio** | `ZERNIO_API_KEY` | Edge Functions (`zernio-api`, `zernio-webhook-handler`, social background agents) | https://zernio.com/ → Settings → API | Social media scheduling |
| **Zernio** | `ZERNIO_WEBHOOK_SECRET` | Edge Functions (`zernio-webhook-handler`) | Zernio webhook settings | HMAC-SHA256 signature verification |
| **Modal** | `MODAL_TOKEN_ID` + `MODAL_TOKEN_SECRET` | GitHub Actions (`deploy-modal` job) | https://modal.com/settings/tokens (or `modal token new`) | Lets CI run `modal deploy` for the PaddleOCR-VL backbone |
| **Modal** | `PADDLEOCR_MODAL_API_KEY` | Backend (PaddleOCR-VL structural pass) | Value of the `paddleocr-api-key` Modal secret | Bearer for the Modal `/parse` endpoint — **only required runtime backbone secret** |
| **Modal** | `SLIG_MODAL_API_KEY` | Backend (SLIG visual-embedding endpoint) | Value of the `paddleocr-api-key` Modal secret (shared with PaddleOCR-VL) | Bearer for the SLIG Modal endpoint — SLIG moved off HuggingFace to Modal 2026-06-14. |
| **HuggingFace** | `HUGGINGFACE_API_KEY` | Edge Functions (`health-check`) | https://huggingface.co/settings/tokens | Health status checks — same token, different name |

### **SLIG (SigLIP2) Modal Endpoint**

The platform uses **no** HuggingFace Inference Endpoints. Both SLIG (visual embeddings) and PaddleOCR-VL (the PDF structural pass — layout + OCR) run on **Modal**. SLIG moved off HuggingFace to Modal on 2026-06-14.

**SLIG (SigLIP2) Endpoint:**
- **URL**: `https://basilakis--slig-sligservice-web.modal.run`
- **App Name**: `slig` (Modal app, file `mivaa-pdf-extractor/modal_app/slig.py`)
- **Workspace**: `basilakis`
- **Model**: `basiliskan/slig` — a duplicate of stock `google/siglip2-base-patch16-512` (SigLIP2 base, native 768D, no projection head)
- **Scale-to-zero**: Enabled ($0 idle; Modal owns autoscaling)

7 via tool use), **YOLO** + **Chandra** (2026-06-13, replaced by Surya-2 then PaddleOCR-VL on Modal) HF endpoints are gone.py` / `surya_*` / YOLO / Chandra code is deleted and has no consumer.service.conf` drop-ins.

**Required GitHub Secrets** (the deploy workflow writes them as systemd `Environment=` lines into `mivaa-pdf-extractor.service` — see `.github/workflows/deploy.yml`):

```
PADDLEOCR_MODAL_API_KEY    ← bearer for the Modal structural-pass endpoint (only required backbone secret)
PADDLEOCR_MODAL_URL        PADDLEOCR_ENABLED   (both optional — code/baked defaults)
SLIG_MODAL_URL             SLIG_MODAL_API_KEY   ← SLIG Modal endpoint URL + bearer (shared `paddleocr-api-key` secret)
MAX_CONCURRENT_PRODUCTS    ← `1` on 4 GB droplet, 2-3 on 8 GB+
MODAL_TOKEN_ID  MODAL_TOKEN_SECRET   ← GitHub Actions only; let the deploy-modal CI job run `modal deploy`
```

> When you redeploy SLIG on Modal (`modal deploy modal_app/slig.py`), the app URL stays stable; update `SLIG_MODAL_URL` only if the Modal URL changes, then trigger a deploy. Do NOT rely on `/etc/systemd/system/mivaa-pdf-extractor.service.d/*.conf` drop-ins — those survive deploys and silently mask the GH Secret values.

---

### **PDF Structural Pass — PaddleOCR-VL on Modal**

**PaddleOCR-VL** (`PaddlePaddle/PaddleOCR-VL-1.6`, 0.9B) is the catalog pipeline's layout + OCR backbone, run as a two-stage parser (PP-DocLayoutV3 RT-DETR detector + 0.9B VLM) in one GPU container on **Modal**. It localizes regions, labels them, predicts reading order, and recognizes content (text, tables→markdown, formulas→LaTeX, charts). It **replaced Surya-2 on 2026-06-13** (which replaced YOLO + Chandra).

#### **How It Works:**
1. **Custom contract** (NOT vLLM): `GET /health` (unauth warmup probe) + `POST /parse {image_b64, mode}` → `{regions:[{bbox, label, content, order}], width, height}`. `mode=page` = structural pass, `mode=block` = per-crop OCR.
2. **Scale-to-zero**: `min_containers=0` + `scaledown_window=120` → **$0 idle**. First request after idle cold-starts a GPU (A10G) container (~90s); MIVAA health-probes `/health` as warmup. `max_containers=8`.
3. **In-process pipeline**: runs the full `paddleocr[doc-parser]` `PaddleOCRVL` pipeline on `paddlepaddle-gpu` (forces `device="gpu"`).

#### **Required Secrets:**

| Secret Name | Type | Default | Description |
|------------|------|---------|-------------|
| `PADDLEOCR_MODAL_API_KEY` | **Secret** | *(required)* | Bearer for the Modal `/parse` endpoint — equals the `paddleocr-api-key` Modal secret value. **Only required runtime backbone secret.** |
| `PADDLEOCR_MODAL_URL` | Public | baked → `https://basilakis--paddleocr-vl-paddleservice-web.modal.run` | Endpoint URL override |
| `PADDLEOCR_ENABLED` | Public | `true` | Enable the structural pass |
| `MODAL_TOKEN_ID` / `MODAL_TOKEN_SECRET` | **Secret** | *(required for CI deploy)* | GitHub Actions only — let the `deploy-modal` job run `modal deploy` |

#### **Deploy / redeploy:**

1. **Create the Modal API-key secret** (one-time): `modal secret create paddleocr-api-key PADDLEOCR_API_KEY=$(openssl rand -hex 32)` — this value becomes `PADDLEOCR_MODAL_API_KEY`.
2. **Auto-deploy from CI**: any push under `mivaa-pdf-extractor/modal_app/**` to `main` runs `modal deploy modal_app/paddleocr_vl.py` via the `deploy-modal` workflow job (authenticated with `MODAL_TOKEN_ID` / `MODAL_TOKEN_SECRET`). Force with `workflow_dispatch → force_modal_deploy=true`.
3. **Manual**: `modal deploy modal_app/paddleocr_vl.py`.
4. Set `PADDLEOCR_MODAL_API_KEY` in GitHub Actions secrets so the next MIVAA deploy writes it to the systemd unit.

Full reference + tuning env vars: [`modal_app/README.md`](https://github.com/creativeghq/mivaa-pdf-extractor/blob/main/modal_app/README.md).

#### **Operate:**
```bash
modal app logs paddleocr-vl     # stream server logs
modal app list                  # deployed apps + status
modal app stop paddleocr-vl     # tear down
```

---

### **Messaging Service API Keys (WhatsApp via Zernio)**

> Twilio (SMS + WhatsApp) was removed 2026-06-08. Messaging now runs on **Zernio** (WhatsApp via Meta Cloud API), sharing keys with the social-media module. SMS is no longer supported. See [inbox-system.md](inbox-system.md).

| Service | Secret Name | Where Used | How to Get | Required? |
|---------|------------|------------|------------|-----------|
| **Zernio** | `ZERNIO_API_KEY` | Supabase Edge Functions (`messaging-api`, `zernio-api`) | https://zernio.com → API settings | ✅ **Required** for WhatsApp (needs Inbox add-on for sending) |
| **Zernio** | `ZERNIO_WEBHOOK_SECRET` | `zernio-webhook-handler` | Zernio dashboard → Webhooks | ✅ **Required** for delivery + reply capture |

### **Price Monitoring API Keys**

| Service | Secret Name | Where Used | How to Get | Required? |
|---------|------------|------------|------------|-----------|
| **Firecrawl** | `FIRECRAWL_API_KEY` | Backend, Edge Functions | https://firecrawl.dev → Dashboard → API Keys | ✅ **Required** |

### **myAADE (ΑΑΔΕ — Greek Business Registry)**

| Service | Setting | Where Used | How to Get | Required? |
|---------|---------|------------|------------|-----------|
| **myAADE (ΑΑΔΕ)** | `AADE_USERNAME` + `AADE_PASSWORD` (also `AADE_AFM_CALLED_BY` optional) | Edge Function `myaade-rgwspublic2` (and any future `myaade-*` function) | https://www1.gsis.gr/sgsisapps/tokenservices/ → log in with TAXISnet → create "Ειδικοί Κωδικοί Πρόσβασης ΑΑΔΕ" pair → authorize for `RgWsPublic2` service | ✅ Required if `myaade` module enabled (Greek business profile auto-fill) |

> e-Invoicing transmission to AADE/myDATA is handled by the **Novus connector** (`NOVUS_API_KEY`), not a per-tenant ERP. (A legacy ERP connector was removed 2026-06-07 — see CLAUDE.md.)

### **Supabase Edge Functions Secrets**

**Required for PDF Processing Agent and other Edge Functions**

#### **API Authentication Keys (New System)**

| Secret Name | Type | Where Set | Description | Example/Format |
|------------|------|-----------|-------------|----------------|
| `API_SECRET_KEY` | **Secret** | Supabase Dashboard | Secret key for server-to-server admin access | `sb_secret_xxxxxxxxxxxxxxxxxxxx` |
| `API_PUBLISHABLE_KEY` | **Secret** | Supabase Dashboard | Publishable key for client access | `sb_publishable_xxxxxxxxxxxxxxxxxxxx` |

> **Note:** These replace the legacy anon/service_role keys for external API access. Get them from Supabase Dashboard > Project Settings > API > API Keys.

#### **Core Secrets**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `ANTHROPIC_API_KEY` | **Secret** | `agent-chat`, `ai-rerank`, `suggest-fields`, `xml-import-orchestrator` | Claude API key | `sk-ant-xxxxxxxxxxxxxxxx` |
| `FIRECRAWL_API_KEY` | **Secret** | `scrape-single-page`, `scrape-preview`, `suggest-fields`, `price-monitoring`, `agent-chat` | Firecrawl web scraping API | `fc-xxxxxxxxxxxxxxxx` |
| `STRIPE_SECRET_KEY` | **Secret** | `stripe-api`, `crm-api`, `stripe-webhooks` | Stripe secret key for payments | `sk_test_...` or `sk_live_...` |
| `STRIPE_WEBHOOK_SECRET` | **Secret** | `stripe-webhooks` | Stripe webhook signing secret | `whsec_...` |
| `STRIPE_CREDITS_PRODUCT_ID` | **Secret** | `stripe-api` | Stripe product ID for credit purchases (single reusable product) | `prod_...` |
| `STRIPE_PRO_PRICE_ID` | Public | `stripe-webhooks` | Stripe price ID for Pro subscription | `price_...` |
| `STRIPE_ENTERPRISE_PRICE_ID` | Public | `stripe-webhooks` | Stripe price ID for Enterprise subscription | `price_...` |
| `MIVAA_GATEWAY_URL` | Public | `agent-chat`, `_shared/embedding-utils.ts` | MIVAA gateway URL (default: `https://v1api.materialshub.gr`) | `https://v1api.materialshub.gr` |
| `MIVAA_SERVICE_URL` | Public | `agent-chat`, `scrape-session-manager` | MIVAA service URL (default: `https://v1api.materialshub.gr`) | `https://v1api.materialshub.gr` |
| `MIVAA_LOCAL_URL` | Public | `mivaa-gateway` | Local MIVAA service URL used by the gateway proxy (default: `http://127.0.0.1:8000`) | `http://127.0.0.1:8000` |
| `MIVAA_API_KEY` | **Secret** | `scrape-session-manager`, `agent-chat`, `_shared/config.ts`, `_shared/embedding-utils.ts` | MIVAA API authentication | `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...` |
| `APP_URL` | Public | `crm-stripe-api` | Frontend app URL used for Stripe checkout redirect URLs | `https://app.materialkai.com` |
| `OPENAI_API_KEY` | **Secret** | `ai-rerank` and other edge functions | OpenAI API key (also needed in some edge functions, not just backend) | `sk-proj-xxxxxxxxxxxxxxxx` |
| `SENTRY_AUTH_TOKEN` | **Secret** | `_shared/sentry.ts` | Sentry API token for error queries | `sntrys_xxxxxxxxxxxxxxxx` |

#### **Email & Messaging Secrets**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `SENDIO_API_KEY` | **Secret** | `email-api` | send.io operator API key for platform email sending (primary provider) | `mx_xxxxxxxxxxxxxxxxxxxxxxxx` |
| `RESEND_API_KEY` | **Secret** | `email-api` | Legacy Resend key — only used as a fallback while `SENDIO_API_KEY` is unset | `re_xxxxxxxxxxxxxxxxxxxxxxxx` |
| `RESEND_WEBHOOK_SECRET` | **Secret** | `email-webhooks` | Resend webhook signing secret (Svix, prefix `whsec_`) | `whsec_xxxxxxxxxxxxxxxxxxxxxxxx` |
| `ZERNIO_API_KEY` | **Secret** | `messaging-api`, `zernio-api`, `messaging-processor` | Zernio API key (WhatsApp + social). Inbox add-on required for sending. | `zer_xxxxxxxxxxxxxxxxxxxxxxxx` |
| `ZERNIO_WEBHOOK_SECRET` | **Secret** | `zernio-webhook-handler` | Zernio webhook HMAC secret (`X-Zernio-Signature`) | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `NOVUS_API_KEY` | **Secret** | `finance-issue-invoice` + finance crons | Novus myDATA provider key (one platform-wide; per-tenant issuer VAT from `finance_settings`). `NOVUS_SANDBOX=true` for dev. | — |

> **Migration note (2026-03-11):** Email provider migrated from Amazon SES to Resend. The following secrets have been removed: `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `SES_CONFIGURATION_SET_NAME`. Delete these from Supabase Edge Function secrets if they still exist.

> **Supabase Auth SMTP:** Configure in Dashboard → Authentication → Email → SMTP Settings: Host `smtp.resend.com`, Port `465`, Username `resend`, Password = a **full-access** Resend key, Sender = an address on a **Resend-verified** domain (`no-reply@mail.materialshub.gr` — *not* the unverified `materialshub.gr` apex). A restricted key or an unverified sender domain gets `550 "The associated domain with your API key is not verified"` from Resend, which breaks password resets and magic links only — the app's own email keeps working, so nothing else shows it. See [email-system.md](email-system.md) Step 3.

#### **Agent Chat & AI Research Secrets**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `APOLLO_API_KEY` | **Secret** | `agent-chat` | Apollo.io for company/contact enrichment + email finder fallback | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `HUNTER_API_KEY` | **Secret** | `agent-chat` | Hunter.io for domain search + person email finder | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `ZEROBOUNCE_API_KEY` | **Secret** | `agent-chat` | ZeroBounce for email validation (all discovered emails) | `xxxxxxxxxxxxxxxxxxxxxxxx` |

#### **SEO Article Pipeline**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `DATAFORSEO_LOGIN` | **Secret** | `seo-research` | DataForSEO API login (email) for keyword research, SERP analysis, content analysis | `your@email.com` |
| `DATAFORSEO_PASSWORD` | **Secret** | `seo-research` | DataForSEO API password | `xxxxxxxxxxxxxxxx` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | **Secret** | `seo-plan`, `seo-analyze` | Google Gemini API key for article planning (structured output) and content analysis/auto-fix | `AIzaSyxxxxxxxxxxxxxxxx` |

> **Note:** The SEO pipeline also uses `ANTHROPIC_API_KEY` (already listed under Core Secrets above) for article writing via Claude Opus. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are auto-provided to all edge functions.

**How to get these keys:**

| Service | How to Get | Pricing |
|---------|------------|---------|
| **DataForSEO** | https://app.dataforseo.com/ → API Settings | Pay-per-task (~$0.05-0.15 per keyword research) |
| **Google Gemini** | https://aistudio.google.com/apikey | Pay-per-use (Gemini 3 Flash Preview — $0.50/$3 per 1M tokens) |

**SEO Pipeline Credit Costs** (1 credit = $0.01, 50% markup on raw API cost):
- Research: 18 credits (DataForSEO: 5 API calls ~$0.117 raw)
- Planning: 2 credits (Gemini 3 Flash: ~3K in/3K out ~$0.01 raw)
- Writing: 20 credits (Claude Opus 5: ~4K in/8K out ~$0.66 raw)
- Analysis: 2 credits (Gemini 3 Flash: ~6K in/3K out ~$0.01 raw, GEO scoring is regex-free)
- Auto-fix: 5 credits per iteration (Gemini 3 Flash: ~10K in/8K out ~$0.03 raw)
- **Total per article: 42 credits (no fix) — 57 credits (max 3 fixes)**

#### **Video & Image Generation**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `REPLICATE_API_TOKEN` | **Secret** | `generate-interior-gemini` | Replicate API token for image generation models | `r8_xxxxxxxxxxxxxxxx` |
| `REPLICATE_API_KEY` | **Secret** | `generate-interior-video-v2`, `generate-social-image`, `generate-social-video` | Replicate API key (same value as `REPLICATE_API_TOKEN` — set both identically) | `r8_xxxxxxxxxxxxxxxx` |
| `KLINGAI_ACCESS_KEY` | **Secret** | `_shared/ai-client.ts` (video generation) | Kling AI native SDK access key for kling-v3.0 video model | Obtained from https://platform.kling.ai/ |
| `KLINGAI_SECRET_KEY` | **Secret** | `_shared/ai-client.ts` (video generation) | Kling AI native SDK secret key | Obtained from https://platform.kling.ai/ |
| `XAI_API_KEY` | **Secret** | `generate-social-image`, `generate-interior-gemini` (Grok path) | xAI Aurora / Grok image generation API key | Obtained from https://console.x.ai/ |
| `FAL_KEY` | **Secret** | `_shared/ai-client.ts` (**H3 Max** video — the default reel) | fal H3 Max — **replaced `MINIMAX_API_KEY` on 2026-08-30 (#396)** | Obtained from https://fal.ai/dashboard/keys |
| `ARK_API_KEY` | **Secret** | `_shared/ai-client.ts` (Seedance 2.5 video) | BytePlus ModelArk key (NOT Volcano Engine) | Obtained from https://console.byteplus.com/ark |
| `LUMA_API_KEY` | **Secret** | `_shared/ai-client.ts` (Luma Ray 3.2 video) | Luma Dream Machine API key | Obtained from https://lumalabs.ai/ |
| `DASHSCOPE_API_KEY` | **Secret** | `_shared/ai-client.ts` (WAN 3.0 video + Qwen research challenger) | Alibaba Model Studio / DashScope International | Obtained from https://modelstudio.console.alibabacloud.com/ |
| `GEMINI_API_KEY` | **Secret** | `generate-social-image` | Google Imagen 3 via REST API (`v1beta` endpoint) — same Google AI key as `GOOGLE_GENERATIVE_AI_API_KEY`, set both identically | `AIzaSyxxxxxxxxxxxxxxxx` |

> **Note on Replicate key naming**: `REPLICATE_API_TOKEN` and `REPLICATE_API_KEY` refer to the same Replicate account token. Different edge functions use different variable names due to historical reasons — set both to the same value.
>
> **Where these resolve (admin page vs edge secret)**: `FAL_KEY`, `ARK_API_KEY`, `LUMA_API_KEY` and `DASHSCOPE_API_KEY` are read through `resolveSecret()`, so they can be set **either** as a Supabase Edge Function secret **or** from the admin **Platform Secrets** page (all four are declared rows there). `KLINGAI_ACCESS_KEY`, `KLINGAI_SECRET_KEY` and `XAI_API_KEY` are read via `Deno.env.get()` **only** — they MUST be set as Supabase Edge Function secrets; a value saved on the admin page alone will not reach them.
>
> **Retired — do NOT re-add**: `MINIMAX_API_KEY` (direct MiniMax H3) was removed on 2026-08-30 (#396); H3 Max on fal (`FAL_KEY`) replaced it — same model lineage, cheaper vendor. It is gone from the code's env sync and from `platform_secrets`.

#### **Social Media (Zernio)**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `ZERNIO_API_KEY` | **Secret** | `zernio-api`, `zernio-webhook-handler`, social background agents | Zernio API key for social media scheduling & analytics | Obtained from https://zernio.com/ → Settings → API |
| `ZERNIO_WEBHOOK_SECRET` | **Secret** | `zernio-webhook-handler` | Zernio webhook signing secret for HMAC-SHA256 verification | Set in Zernio webhook configuration |

#### **HuggingFace (Edge Functions)**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `HUGGINGFACE_API_KEY` | **Secret** | `health-check` | HuggingFace API token used to check endpoint health status | `hf_xxxxxxxxxxxxxxxx` — same token as backend `HF_TOKEN`, set both identically |

#### **Push Notifications (Web Push)**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `VAPID_PUBLIC_KEY` | Public | `notification-dispatcher` | VAPID public key for web push | `BNxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` |
| `VAPID_PRIVATE_KEY` | **Secret** | `notification-dispatcher` | VAPID private key for web push | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `VAPID_SUBJECT` | Public | `notification-dispatcher` | VAPID subject email (default: `mailto:admin@materialkai.com`) | `mailto:admin@materialkai.com` |

> **Generate VAPID keys**: Run `npx web-push generate-vapid-keys` to create a new key pair.

#### **myAADE — Greek Business Registry (ΑΑΔΕ)**

Used by the `myaade` module (`src/modules/myaade/`) — family of `myaade-*` edge functions wrapping ΑΑΔΕ web services (SOAP 1.2 + WS-Security UsernameToken). Today there is one: `myaade-rgwspublic2` (RgWsPublic2 — Greek business lookup by ΑΦΜ). All `myaade-*` functions share helpers in `supabase/functions/_shared/aade/soap.ts` and reuse the same three secrets below.

> **Primary configuration is the UI at `/admin/modules/myaade` → Settings card** (stored in `platform_secrets` rows with `primary_module_slug='myaade'`). Env vars are read first by `_shared/secrets.ts → resolveSecret()`; the DB row is the fallback an admin can edit without a redeploy.

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `AADE_USERNAME` | **Secret** | `myaade-rgwspublic2` (and any future `myaade-*`) | Username from "Ειδικοί Κωδικοί Πρόσβασης ΑΑΔΕ" — NOT your regular TAXISnet login. Create at https://www1.gsis.gr/sgsisapps/tokenservices/ and authorize for the `RgWsPublic2` service. | `mhub_aade_user` |
| `AADE_PASSWORD` | **Secret** | `myaade-rgwspublic2` (and any future `myaade-*`) | Password for the AADE_USERNAME above. Min 6 chars. | (free-form) |
| `AADE_AFM_CALLED_BY` | Public | `myaade-rgwspublic2` (and any future `myaade-*`) | Optional. Platform's own 9-digit ΑΦΜ; logged by ΑΑΔΕ as the lookup originator. Leave empty if the platform has no own ΑΦΜ. | `802349569` |

> **TAXISnet notification side-effect**: every successful ΑΑΔΕ lookup writes an audit entry to the **looked-up** ΑΦΜ's TAXISnet inbox (per ΑΑΔΕ policy, cannot be disabled). The module only calls ΑΑΔΕ when a user is verifying their **own** business — so the notification lands in the same person's inbox who triggered it. Cache TTL on `crm_companies.aade_data_at` is 90 days; same-ΑΦΜ refreshes within that window skip the SOAP call + the notification.

> **Greenfield deployment**: skip the env vars entirely. Deploy `myaade-rgwspublic2`, enable the module on `/admin/modules`, open Settings, paste the two credentials, click "Look up" with any 9-digit ΑΦΜ to verify end-to-end. Done.

> **Adding a new ΑΑΔΕ service**: drop a new `supabase/functions/myaade-<service-slug>/` folder; reuse the shared SOAP/cred helpers. No new secrets needed — the same three above gate the entire family. See `src/modules/myaade/README.md` for the recipe.

#### **VIES — EU VAT Validation**

Used by the `vies-validate` edge function (mounted in `src/components/core/Profile/BusinessSection.tsx` as "Verify via VIES") and by `role-upgrade-requests` on submit to snapshot VAT validity at application time. **No secrets required** — VIES is a public EU service at `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number`, no auth.

| Function | Purpose | Secrets |
|----------|---------|---------|
| `vies-validate` | EU VAT number validation + legal name + structured address extraction (per-country parser for EL/DE/FR/IT/ES/NL/AT/BE/PT). Caches result on `crm_companies.vat_validated*`. | none |
| `role-upgrade-requests` | Dealer/Factory promotion workflow. Re-validates VAT via VIES on submit; snapshots `vat_validated*` on the request row. Sends email via `email-api` to admins on submission and to the user on approve/reject. | uses `RESEND_API_KEY` via `email-api` |

#### **Cron Jobs & Backend URLs**

| Secret Name | Type | Used By Edge Functions | Description | Example/Format |
|------------|------|----------------------|-------------|----------------|
| `CRON_SECRET` | **Secret** | `monitoring-cron` | Secret for authenticating cron job requests | `your-secure-cron-secret` |
| `PYTHON_BACKEND_URL` | Public | `monitoring-cron` | MIVAA Python backend URL | `https://v1api.materialshub.gr` |
| `PYTHON_API_URL` | Public | `xml-import-orchestrator` | Python API URL for XML imports (default: `https://v1api.materialshub.gr`) | `https://v1api.materialshub.gr` |

> **Note:** Default sender email and name are now configured through the Admin Panel at `/admin/email` → Email Settings, not as environment variables.

**How to Set Supabase Edge Function Secrets:**
1. Go to [Supabase Dashboard](https://supabase.com/dashboard)
2. Select your project (KAI - `bgbavxtjlbvgplozizxu`)
3. Navigate to **Edge Functions** → **Settings** → **Secrets**
4. Add each secret with the exact name from the table above
5. Secrets are automatically available to all Edge Functions (no redeployment needed)

**PDF Processing Agent Features:**
- ✅ **Intelligent job recovery** - Checks for existing jobs before upload, resumes from checkpoints
- ✅ **Connection loss resilience** - Verifies job status even when API is down (falls back to database)
- ✅ **Duplicate prevention** - Never starts duplicate jobs for the same PDF
- ✅ **Automatic retry** on transient failures (1 retry for 5xx errors)
- ✅ **Stuck job detection** - Alerts if no progress for 5+ minutes
- ✅ **Comprehensive error diagnostics** with Sentry integration
- ✅ **Server health monitoring** via SSH (disk, memory, CPU)
- ✅ **Conversational progress updates** with real-time stage tracking and emojis
- ✅ **Self-healing suggestions** for common issues
- ✅ **Partial data recovery** - Identifies what was created before failure
- ✅ **Respects user's custom prompts** while auto-executing uploads

### **Optional Monitoring & Analytics Secrets**

| Secret Name | Type | Where Used | Description | Example/Format |
|------------|------|------------|-------------|----------------|
| `SENTRY_DSN` | **Secret** | Backend | Sentry error tracking | `https://xxxxx@xxxxx.ingest.sentry.io/xxxxx` |
| `SENTRY_AUTH_TOKEN` | **Secret** | GitHub Actions, Supabase Edge Functions | Sentry release tracking & error queries | `sntrys_xxxxxxxxxxxxxxxx` |
| `GOOGLE_ANALYTICS_ID` | Public | Frontend | Google Analytics tracking | `G-XXXXXXXXXX` |
| `POSTHOG_API_KEY` | **Secret** | Frontend | PostHog analytics | `phc_xxxxxxxxxxxxxxxx` |

---

## 💳 Stripe Setup (Subscription & Credits System)

### **Step 1: Create Stripe Account & Products**

1. **Create Stripe Account**: https://dashboard.stripe.com/register
2. **Create Products** in Stripe Dashboard:

**Pro Subscription ($29/month):**
- Go to **Products** → **Add Product**
- Name: `Pro Subscription`
- Description: `1000 credits per month + unlimited access`
- Pricing: `$29.00 USD` / `Recurring` / `Monthly`
- Copy the **Price ID** (starts with `price_...`)

**Enterprise Subscription ($99/month):**
- Go to **Products** → **Add Product**
- Name: `Enterprise Subscription`
- Description: `5000 credits per month + priority support`
- Pricing: `$99.00 USD` / `Recurring` / `Monthly`
- Copy the **Price ID** (starts with `price_...`)

**Credit Packages (One-time purchases):**
- 100 Credits: `$10.00 USD` / `One-time`
- 600 Credits: `$50.00 USD` / `One-time`
- 1300 Credits: `$100.00 USD` / `One-time`

### **Step 2: Get Stripe API Keys**

1. Go to **Developers** → **API Keys**
2. Copy **Publishable key** (starts with `pk_test_...` or `pk_live_...`)
3. Copy **Secret key** (starts with `sk_test_...` or `sk_live_...`)

### **Step 3: Set Up Webhook**

1. Go to **Developers** → **Webhooks**
2. Click **Add endpoint**
3. **Endpoint URL**: `https://bgbavxtjlbvgplozizxu.supabase.co/functions/v1/stripe-webhooks`
4. **Events to send**: Select these events:
   - `customer.created`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `payment_intent.succeeded`
   - `invoice.paid`
   - `invoice.payment_failed`
5. Click **Add endpoint**
6. Copy the **Signing secret** (starts with `whsec_...`)

### **Step 4: Configure Supabase Secrets**

**Go to:** https://supabase.com/dashboard/project/bgbavxtjlbvgplozizxu/settings/vault

Add these secrets: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CREDITS_PRODUCT_ID`, `STRIPE_PRO_PRICE_ID`, and `STRIPE_ENTERPRISE_PRICE_ID`.

### **Step 5: Configure the Frontend Build Variables**

**Go to:** GitHub repo → Settings → Secrets and variables → Actions → **Variables**

Add `VITE_STRIPE_PRO_PRICE_ID` and `VITE_STRIPE_ENTERPRISE_PRICE_ID` as repository variables. The next `build-frontend` run bakes them into the bundle; locally, put them in `.env`.

### **Step 6: Test the Integration**

1. **Test Subscription Flow**:
   - Go to `/profile` page
   - Click "Subscribe to Pro"
   - Use Stripe test card: `4242 4242 4242 4242`
   - Verify subscription created in Stripe Dashboard
   - Verify credits granted in database

2. **Test Credit Purchase**:
   - Go to `/profile` page
   - Click "Buy Credits"
   - Complete test purchase
   - Verify credits added to account

3. **Test Webhook Events**:
   - Go to Stripe Dashboard → **Developers** → **Webhooks**
   - Click on your webhook endpoint
   - View **Recent events** to verify events are being received

### **Stripe Test Cards**

| Card Number | Description |
|------------|-------------|
| `4242 4242 4242 4242` | Successful payment |
| `4000 0000 0000 0002` | Card declined |
| `4000 0000 0000 9995` | Insufficient funds |

**Expiry**: Any future date (e.g., `12/34`)
**CVC**: Any 3 digits (e.g., `123`)
**ZIP**: Any 5 digits (e.g., `12345`)

---

## 🚀 Deployment Architecture

The Material Kai Vision Platform uses a multi-service deployment strategy:

1. **Frontend**: Cloudflare Worker `materialshub-app` with static assets (`app.materialshub.gr`)
2. **MIVAA Service**: Systemd service with UV (Self-hosted server)
3. **Database**: Supabase (Managed PostgreSQL)
4. **External APIs**: Third-party services (OpenAI, Anthropic, Voyage AI, Modal, Replicate)

## 🏗️ Infrastructure Overview

**Production Environment**: Cloudflare Worker frontend (static assets + Worker) connects to MIVAA Service (Systemd + UV) and Supabase (Database + Auth). MIVAA Service also connects to External APIs (OpenAI, Anthropic, Voyage AI, Modal).

**Development Environment**: Local Frontend (localhost:5173) connects to Local MIVAA (localhost:8000) and Supabase Cloud (Shared Instance). Local MIVAA also connects to the shared Supabase Cloud instance.

## 🔧 Environment Configuration

### Production Environment Variables

**Frontend variables**: baked in at build time from GitHub — see [Frontend Build Variables](#frontend-build-variables).

**MIVAA Service variables** (set in deployment platform): `ENVIRONMENT=production`, `DEBUG=false`, `LOG_LEVEL=ERROR`, `HOST=0.0.0.0`, `PORT=8000`, the Supabase URL and both keys, `JWT_SECRET_KEY`, `CORS_ORIGINS`, rate limit settings (`RATE_LIMIT_REQUESTS=50`, `RATE_LIMIT_WINDOW=60`), performance settings (`MAX_WORKERS=4`, `CACHE_TTL=3600`, `DATABASE_POOL_SIZE=20`), and monitoring settings (`SENTRY_DSN`, `LOG_FILE`).

## 📦 Frontend Deployment (Cloudflare Worker)

### Worker Configuration

**Worker**: `materialshub-app`, configured in `cloudflare/app-worker/wrangler.jsonc`, code in `cloudflare/app-worker/src/`:
- `index.js` — routing: returns the SPA shell for app routes and a real 404 for missing files and scanner paths (`/.env`, `/wp-login.php`, …).
- `sitemap.js` — `/sitemap.xml`.
- `kbPrerender.js` — `/knowledge-base/:slug` SEO prerender.
- `html.js` — the HTML escaper (invariant 11 twin).

**Static files** from `dist/` are served by Workers static assets, which is free and not metered. The Worker runs only for non-static paths (`run_worker_first` with exclusions for `/assets/*`, `/fonts/*`, etc.).

**Headers and redirects**: cache and security headers live in `public/_headers` (one-year immutable cache on `/assets/*`, `nosniff`, `X-Frame-Options: DENY`, HSTS, report-only CSP); the `/documentation` → `/documentation/` redirect is in `public/_redirects`.

**Domain**: `app.materialshub.gr` is a custom domain attached to the Worker (Cloudflare zone `materialshub.gr`). The workers.dev URL is `materialshub-app.broad-smoke-1567.workers.dev`.

### Deployment Steps

1. **CI (normal path)**: push to `main`. `deploy.yml` runs `build-frontend` → `deploy-frontend` (`wrangler versions upload` — a preview URL that serves no users) → `fe-smoke` (Playwright against that preview URL) → `promote` (`wrangler versions deploy <id>@100%`, then `scripts/probe-live-frontend.mjs` against `app.materialshub.gr`).

2. **Manual deploy**: `npm run build`, then in `cloudflare/app-worker` run `npx wrangler@4 deploy`.

3. **Worker secret** (once): `npx wrangler@4 secret put SUPABASE_ANON_KEY` in `cloudflare/app-worker`.

4. **Rollback**: `npx wrangler@4 rollback`, or `npx wrangler@4 versions deploy <older-id>@100%`.

> Moved from Vercel on 2026-11-20: Vercel Hobby disabled the project after 1M edge requests in 30 days, driven by CI smoke runs.

### Build Optimization

**Vite Configuration** (`vite.config.ts`): Uses `rollupOptions.output.manualChunks` to split the bundle into separate chunks for `vendor` (react, react-dom), `ui` (@radix-ui packages), `supabase` (@supabase/supabase-js), and `utils` (clsx, tailwind-merge, lucide-react). Also enables sourcemaps and sets `chunkSizeWarningLimit: 1000`.

## ⚙️ MIVAA Service Deployment (Systemd + UV)

### 🚀 Deployment Method

The MIVAA backend service is deployed using:
- **UV Package Manager**: Fast Python package installer and resolver
- **Systemd Service**: Linux service manager for process control
- **GitHub Actions**: Automated CI/CD pipeline
- **Direct File Deployment**: No containers, optimized for fast updates

### 🏥 Health Check & Monitoring Features

#### **Real-Time Health Monitoring**
- **HTTP Status Code Verification**: Tests actual endpoint responses (200, 502, 404, etc.)
- **Multiple Endpoint Testing**: Health, docs, redoc, and OpenAPI schema endpoints
- **Response Time Monitoring**: Tracks endpoint response times and availability
- **Retry Logic**: Multiple attempts with intelligent backoff

#### **Automatic Diagnostics**
When health checks fail, the system automatically:
- **System Resource Analysis**: CPU, memory, disk usage, and load averages
- **Service Status Investigation**: systemd service status and configuration
- **Network Diagnostics**: Port availability, process binding, and network interfaces
- **Application Log Analysis**: Recent logs, error logs, and service history
- **Environment Verification**: Python environment, dependencies, and application structure

#### **Auto-Recovery Features**
- **Automatic Service Restart**: Attempts to restart failed services
- **Post-Restart Verification**: Re-tests endpoints after recovery attempts
- **Recovery Status Reporting**: Clear indication of recovery success or failure
- **Escalation Path**: Provides manual intervention steps when auto-recovery fails

### 🌐 Service Endpoints

All MIVAA service endpoints are available at:
- **Base URL**: `https://v1api.materialshub.gr`
- **Health Check**: `https://v1api.materialshub.gr/health`
- **API Documentation**: `https://v1api.materialshub.gr/docs`
- **ReDoc**: `https://v1api.materialshub.gr/redoc`
- **OpenAPI Schema**: `https://v1api.materialshub.gr/openapi.json`
- **PDF Processing**: `https://v1api.materialshub.gr/api/v1/pdf/*`
- **AI Analysis**: `https://v1api.materialshub.gr/api/v1/ai/*`
- **Vector Search**: `https://v1api.materialshub.gr/api/v1/search/*`

### 📋 Systemd Service Configuration

**Service File**: `/etc/systemd/system/mivaa-pdf-extractor.service`

The service is a `simple` type running as `root` with `WorkingDirectory=/var/www/mivaa-pdf-extractor`. It sets all environment variables inline (Supabase URL and keys, JWT secret, Anthropic API key, Voyage AI key, the SLIG Modal endpoint URL/bearer (`SLIG_MODAL_URL` / `SLIG_MODAL_API_KEY`), and `PADDLEOCR_MODAL_API_KEY` for the Modal structural pass; OpenAI key optional). The `ExecStart` command launches uvicorn from the virtual environment at `.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000`. The service uses `Restart=always` with a 3-second restart delay, and logs to the systemd journal.

### 🚀 Deployment Process

#### **Automated Deployment (GitHub Actions)**

The deployment is fully automated via GitHub Actions workflow (`.github/workflows/deploy.yml`):

1. **Code Push**: Push to `main` branch triggers deployment
2. **SSH Connection**: Connects to production server (165.227.31.109)
3. **Code Update**: Pulls latest code from GitHub
4. **Dependency Installation**: Uses UV to install/update dependencies
5. **Service Update**: Updates systemd service file with latest environment variables
6. **Service Restart**: Restarts the mivaa-pdf-extractor service
7. **Health Check**: Verifies all endpoints are responding correctly
8. **Auto-Recovery**: Automatically restarts service if health checks fail

#### **Manual Deployment**

If you need to deploy manually, SSH into the server, navigate to `/var/www/mivaa-pdf-extractor`, pull the latest code with `git pull origin main`, install dependencies with `uv pip install -r requirements.txt`, restart the service with `sudo systemctl restart mivaa-pdf-extractor`, check its status with `sudo systemctl status mivaa-pdf-extractor`, and tail logs with `sudo journalctl -u mivaa-pdf-extractor -f`.

### 🔧 Server Setup (One-Time)

**Initial Server Configuration**: Update system packages with `sudo apt update && sudo apt upgrade -y`. Install Python 3.11 and pip. Install UV with `curl -LsSf https://astral.sh/uv/install.sh | sh`. Clone the repository to `/var/www/`, create a virtual environment with `python3.11 -m venv .venv`, install dependencies with `uv pip install -r requirements.txt`, create the systemd service file at `/etc/systemd/system/mivaa-pdf-extractor.service`, then run `sudo systemctl daemon-reload`, `sudo systemctl enable mivaa-pdf-extractor`, and `sudo systemctl start mivaa-pdf-extractor` to enable and start the service.

## 🤖 GitHub Actions Deployment Workflows

### 🚀 Default Deployment Workflow

**File**: `.github/workflows/deploy.yml`

**Features**:
- **Automatic Triggers**: Push to `main` or `production` branches
- **Manual Triggers**: workflow_dispatch with optional deployment reason
- **Comprehensive Overview**: Pre-deployment system architecture and process breakdown
- **Real-Time Health Checks**: Tests actual service endpoints with HTTP status verification
- **Automatic Diagnostics**: System analysis when health checks fail
- **Auto-Recovery**: Service restart attempts with verification
- **GitHub Summary**: Detailed deployment results on action summary page

**Usage**: Trigger automatically by pushing to `main`. For manual runs, go to GitHub Actions → "MIVAA Deployment (Default)" → Run workflow.

### 🚀 Orchestrated Deployment Workflow

**File**: `.github/workflows/orchestrated-deployment.yml`

**Features**:
- **On-Demand Only**: Manual trigger via workflow_dispatch
- **Multi-Phase Pipeline**: 5-phase deployment with validation gates
- **Configurable Options**:
  - **Deployment Mode**: fast-track, intelligent, comprehensive
  - **Skip Diagnostics**: For faster deployments
  - **Target Branch**: main, production
  - **Deployment Reason**: Custom description for audit trail
- **Advanced Verification**: Comprehensive endpoint testing and system validation
- **Enhanced Diagnostics**: Detailed system analysis and recovery attempts
- **Complete Audit Trail**: Full deployment journey with metrics and status

**Usage**: Go to GitHub Actions → "Orchestrated MIVAA Deployment Pipeline (On-Demand)", configure the deployment mode (e.g., "intelligent"), target branch, and deployment reason, then run.

### 🏥 Health Check Features

Both workflows include comprehensive health monitoring:

#### **Endpoint Testing**
The following endpoints are tested: `https://v1api.materialshub.gr/health`, `/docs`, `/redoc`, and `/openapi.json`.

#### **Status Code Verification**
- **200**: ✅ Service healthy and responding correctly
- **502**: ❌ Bad Gateway - Service not responding
- **404**: ❌ Not Found - Endpoint not available
- **500**: ❌ Internal Server Error - Application error
- **000**: ❌ Connection failed - Service not reachable

#### **Automatic Diagnostics on Failure**
When health checks fail, the system collects: server uptime and load averages, memory and disk usage, service status (`systemctl status mivaa-pdf-extractor`), recent service logs (last 50 lines), network status (port 8000 availability), process binding verification, service restart attempt, and post-restart verification.

#### **GitHub Action Summary**
All deployment results are displayed on the main GitHub Action page with:
- **Deployment Overview**: Architecture, components, and process steps
- **Health Check Results**: Real-time endpoint status with HTTP codes
- **Service Endpoints**: Clickable links to all available endpoints
- **Troubleshooting**: Commands and steps for manual intervention
- **Quick Actions**: Direct links to health check, docs, and service endpoints

### 📋 Deployment Overview Features

#### **Pre-Deployment Information**
- **Deployment Configuration**: Environment, target server, branch, commit details
- **Application Architecture**: Runtime (Python 3.9, pyenv, uv), dependencies, process management
- **Key Components**: PDF processing, AI/ML models, database, authentication
- **Environment Variables**: Verification of all required secrets and configurations (15+ variables)
- **Deployment Process**: 8-step breakdown of the deployment pipeline
- **Expected Outcomes**: Clear expectations for deployment results
- **Summary Table**: All key information displayed on the main action page

#### **Post-Deployment Summary**
- **Deployment Status**: Success/failure with timestamps and duration
- **Service Information**: Server details, service status, process management
- **Health Check Results**: Real-time endpoint testing with HTTP status codes
- **API Endpoints**: Complete list of available endpoints with clickable URLs
- **Verification Checklist**: Confirmation of all deployment steps
- **Automatic Diagnostics**: Comprehensive system analysis when health checks fail
- **Auto-Recovery**: Automatic service restart and re-testing on failures
- **Troubleshooting Guide**: Quick access to logs, status commands, and common fixes
- **Next Steps**: Recommended actions after deployment
- **Results Table**: Deployment results and service status on the main action page

#### **Deployment Process Steps**
1. **🔄 Code Checkout**: Latest code from target branch
2. **🐍 Environment Setup**: Python 3.9, pyenv, uv package manager
3. **📦 Dependency Installation**: Requirements and system packages
4. **🔧 Service Configuration**: systemd service setup and configuration
5. **🚀 Service Deployment**: Service restart and process management
6. **🏥 Health Verification**: Real-time endpoint testing with diagnostics
7. **📊 Summary Generation**: Comprehensive results on GitHub Action page
8. **✅ Completion**: Final status and next steps

#### **System Architecture Overview**
- **Runtime**: Python 3.9+ with pyenv version management
- **Package Manager**: uv (ultrafast Python package installer)
- **Process Management**: systemd service (mivaa-pdf-extractor.service)
- **Web Framework**: FastAPI with Uvicorn ASGI server
- **Database**: Supabase PostgreSQL with vector extensions
- **AI Integration**: OpenAI, Anthropic, Voyage AI, Modal GPU Endpoints (SLIG + PaddleOCR-VL)
- **Visual Embeddings**: SLIG (SigLIP2) via Modal Endpoint (768D, 5 specialized types)
- **Vision Models**: Claude Opus 5 via Anthropic tool use (`VisionAnalysis` Pydantic schema-locked)
- **Layout + OCR (structural pass)**: PaddleOCR-VL on Modal (replaced Surya-2, YOLO, and Chandra; pytesseract + EasyOCR removed)
- **Monitoring**: Sentry error tracking and structured logging
- **Security**: JWT authentication and environment-based secrets

### 🔧 Workflow Configuration

#### **Required Secrets by Workflow**

**`deploy.yml`** (Frontend & Supabase Functions deployment): requires `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_URL` and `SUPABASE_ANON_KEY` (secrets), plus the `VITE_STRIPE_PRO_PRICE_ID` / `VITE_STRIPE_ENTERPRISE_PRICE_ID` repo variables.

**`ai-changelog-update.yml`** (AI-powered changelog on PR merge): requires `GH_TOKEN` and `OPENAI_API_KEY`.

**`deploy-docs.yml`** (Deploy docs to GitHub Pages): requires `GH_TOKEN` (same as above, needs cross-repo access).

**`update-supabase-types.yml`** (Auto-generate TypeScript types): requires `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_ID`.

**Backend Server Deployment** (manual SSH or orchestrated): requires `SSH_PRIVATE_KEY`, `SSH_HOST`, `SSH_USER`, plus all application environment variables including Supabase credentials, JWT secret, AI API keys, and Modal endpoint configuration (SLIG + PaddleOCR-VL).

#### **Deployment Process**
1. **Code Checkout**: Latest code from target branch
2. **Environment Setup**: Python 3.9, pyenv, uv package manager
3. **Dependency Installation**: Requirements and system packages
4. **Service Deployment**: systemd service configuration and restart
5. **Health Verification**: Real-time endpoint testing with diagnostics
6. **Summary Generation**: Comprehensive results on GitHub Action page

## 🗄️ Database Deployment (Supabase)

### Supabase Setup

1. **Create Project**:
   - Go to [supabase.com](https://supabase.com)
   - Create new project
   - Note project URL and keys

2. **Configure Database**: Enable required extensions via the SQL Editor — `uuid-ossp`, `vector`, and `ltree`.

3. **Set Up Authentication**: Configure JWT settings in the Supabase dashboard, set up email templates, and configure OAuth providers if needed.

4. **Deploy Schema**: Initialize and push migrations using the Supabase CLI (`supabase migration new initial_schema` and `supabase db push`).

### Database Security

**Row Level Security (RLS)**: Enable RLS on all tables with `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`. Create workspace-scoped policies using `auth.uid()` and a lookup into `user_workspaces` to ensure users can only access data belonging to their own workspace.

## 🔐 Security Configuration

### SSL/TLS Setup

**Nginx Configuration** (`nginx.conf`): Configure an HTTP-to-HTTPS redirect on port 80, and the main server block on port 443 with SSL (certificate + key, TLSv1.2/1.3, strong cipher suites). The `location /` block proxies requests to `http://mivaa-service:8000` with the standard `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` headers.

### Firewall Configuration

Use UFW to set default deny for incoming, default allow for outgoing, then explicitly allow SSH, port 80/tcp, and port 443/tcp before enabling the firewall.

## 📊 Monitoring & Logging

### Application Monitoring

**Health Check Endpoints**: Test the frontend health at `https://your-domain.com/api/health`, the MIVAA service at `https://your-mivaa-service.com/health`, and the database health at `https://your-mivaa-service.com/api/v1/health`.

### Logging Configuration

**Structured Logging** (`mivaa-pdf-extractor/app/utils/logging.py`): Uses `structlog` to produce structured log entries. Log calls include key-value context such as `document_id`, `processing_time`, and `user_id` alongside the log message.

### Error Tracking

**Sentry Integration**: The frontend initializes Sentry with the DSN from `process.env.VITE_SENTRY_DSN`, the current `NODE_ENV`, a `tracesSampleRate` of `1.0`, and a `Replay` integration with `maskAllText` and `blockAllMedia` enabled.

## 🔄 CI/CD Pipeline

### GitHub Actions Workflow

**File**: `.github/workflows/deploy.yml` — a workflow named "Deploy to Production" triggered on push to `main`. It runs a `test` job (checkout, Node setup, `npm ci`, `npm test`, `npm run build`) and two deployment jobs that depend on `test`: the frontend chain `build-frontend` → `deploy-frontend` (`wrangler versions upload`) → `fe-smoke` (Playwright on the preview URL) → `promote` (`wrangler versions deploy <id>@100%` + live probe), and `deploy-backend` (using the SSH action to pull the latest code, install dependencies with UV, and restart the systemd service).

### ⚠️ GitHub Actions Security Notes

1. **Token Naming**: GitHub doesn't allow environment variables starting with `GITHUB_` prefix
   - ✅ **Correct**: `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`
   - ❌ **Wrong**: `GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}`

2. **SSH Key Security**: Always use SSH keys stored in GitHub Secrets for server access

## 🚨 Deployment Issues & Solutions

### Common Issues

1. **Missing Environment Variables**:
   - **Problem**: Service fails to start due to missing environment variables
   - **Solution**: Ensure all required environment variables are set in systemd service file:
     - SUPABASE_URL
     - SUPABASE_SERVICE_KEY
     - OPENAI_API_KEY
     - ANTHROPIC_API_KEY
     - VOYAGE_API_KEY (for text embeddings)
     - SLIG_MODAL_URL (for visual embeddings — SigLIP2, on Modal)
     - SLIG_MODAL_API_KEY (for visual embeddings — SigLIP2, on Modal)
     - PADDLEOCR_MODAL_API_KEY
     - FIRECRAWL_API_KEY (for price monitoring)

2. **Environment Variable Mismatch**:
   - **Problem**: Different env vars between environments
   - **Solution**: Frontend variables come only from the GitHub secrets/variables read by `build-frontend` (and `.env` locally); the Worker's own config is in `wrangler.jsonc` + `wrangler secret`

3. **CORS Errors**:
   - **Problem**: Frontend can't connect to backend
   - **Solution**: Configure CORS_ORIGINS properly in backend environment

4. **Database Connection Issues**:
   - **Problem**: Can't connect to Supabase
   - **Solution**: Verify connection strings and firewall rules

5. **SSL Certificate Issues**:
   - **Problem**: HTTPS not working
   - **Solution**: Use Let's Encrypt or proper SSL certificates

### Visual Embeddings Configuration

#### **Remote GPU-Accelerated Embeddings (Optional)**

> **Obsolete (2026-06-14)**: visual embeddings now run on the **SLIG Modal endpoint** (`google/siglip2-base-patch16-512`, native 768D), configured via `SLIG_MODAL_URL` / `SLIG_MODAL_API_KEY` (see the SLIG Modal Endpoint section above). The HuggingFace-Inference-API local-vs-remote toggle below is stale and no longer used — HuggingFace hosts nothing in this platform.

~~Enable Hugging Face Inference API for 15x faster visual embeddings by adding the following to the systemd service: `VISUAL_EMBEDDING_MODE=remote`, `HUGGINGFACE_API_KEY` (your HF token), `HUGGINGFACE_SIGLIP_MODEL=google/siglip2-so400m-patch14-384`, `HUGGINGFACE_BATCH_SIZE=10`, `HUGGINGFACE_TIMEOUT=60`, and optionally `VISUAL_EMBEDDING_PRIMARY_MODEL=google/siglip2-so400m-patch14-384` to upgrade the local model to SigLIP v2.~~

**Benefits:**
- ✅ GPU-accelerated: ~15x faster (12-17s → <1s per image)
- ✅ Batch processing: Up to 10 images per request
- ✅ Automatic fallback to local if API fails
- ✅ Cost-effective: ~$0.0001 per image (~$2/month for typical usage)

**Get API Key:**
1. Go to https://huggingface.co/settings/tokens
2. Create new token (Read access)
3. Copy token (starts with `hf_...`)

**Deployment:** Edit the service file (`sudo nano /etc/systemd/system/mivaa-pdf-extractor.service`), add the environment variables, then run `sudo systemctl daemon-reload` and `sudo systemctl restart mivaa-pdf-extractor`. Verify by checking logs for "Visual embedding mode: REMOTE (Hugging Face API)".

**See:** `mivaa-pdf-extractor/HUGGINGFACE_DEPLOYMENT.md` for detailed guide

### Rollback Strategy

To roll back the MIVAA service: SSH into the server at `root@165.227.31.109`, navigate to `/var/www/mivaa-pdf-extractor`, find the desired previous commit hash with `git log --oneline -n 5`, check out that commit with `git checkout <previous-commit-hash>`, restart the service with `sudo systemctl restart mivaa-pdf-extractor`, and verify with `sudo systemctl status mivaa-pdf-extractor` and `curl https://v1api.materialshub.gr/health`.

## 📋 Deployment Checklist

### Pre-Deployment
- All tests passing
- Environment variables configured in GitHub Secrets
- Systemd service file updated with latest environment variables
- SSL certificates ready
- Database migrations prepared
- Backup strategy in place

### Deployment
- Frontend Worker version promoted (`promote` job green, live probe passing)
- Backend deployed to production server
- Database schema updated
- Health checks passing
- SSL/HTTPS working

### Post-Deployment
- Monitor application logs
- Verify all endpoints working
- Check performance metrics
- Validate security headers
- Test critical workflows

## 💾 Backup & Disaster Recovery

### Automated Backup Strategy

**Database Backups** (Supabase): Supabase provides automatic daily backups accessible from the Supabase Dashboard → Settings → Backups. Point-in-time recovery (PITR) is available for 7 days and can be restored via the dashboard or API.

**Application Data Backups**: An automated backup script runs daily via cron and is located at `/usr/local/bin/backup-mivaa.sh`. Backups are stored at `/backups/mivaa_backup_YYYYMMDD_HHMMSS.tar.gz` and the last 7 backups are retained automatically.

### Disaster Recovery Procedures

**Database Recovery**:
1. Go to Supabase Dashboard → Settings → Backups
2. Select desired backup point
3. Click "Restore" and confirm
4. Verify data integrity after restore

**Application Recovery**: Restore from backup by extracting the tar.gz archive from `/backups/` into `/app/`, then restart the service with `systemctl restart mivaa-pdf-extractor`.

---

## 🗄️ Database Migrations & Schema Management

### Migration Strategy

**Using Supabase Migrations**: Create new migrations with `supabase migration new <name>`, apply them with `supabase db push`, and roll back with `supabase db reset`.

**Zero-Downtime Deployments**:
1. Add new columns as nullable
2. Deploy code that handles both old and new columns
3. Backfill data in background job
4. Remove old columns in subsequent deployment

### Extension Management

**Required PostgreSQL Extensions**: Enable in Supabase Dashboard → SQL Editor — `uuid-ossp`, `vector`, and `ltree`.

---

## 🔄 Job Recovery & Signal Handling

### Job Persistence

The platform implements automatic job recovery for PDF processing:

**Job States**:
- `pending` - Waiting to start
- `processing` - Currently running
- `completed` - Successfully finished
- `failed` - Processing failed
- `cancelled` - User cancelled

**Recovery on Restart**: On service startup, the system automatically resumes jobs that were in `processing` state and retries failed jobs up to `max_retries`.

**Graceful Shutdown**: When the service receives SIGTERM, it completes current in-flight operations, persists job state to the database, and exits cleanly. A 30-second grace period is allowed before SIGKILL.

---

## 📊 Performance Optimization & Scaling

### Horizontal Scaling

**MIVAA Service Scaling**: For horizontal scaling, copy the systemd service file to create instances on ports 8001 and 8002 (editing the `ExecStart` port in each copy), then start all three services. Use nginx as a load balancer with an `upstream mivaa_backend` block pointing to `localhost:8000`, `localhost:8001`, and `localhost:8002`, with a `location /` block that `proxy_pass`es to `http://mivaa_backend`.

### Database Connection Pooling

**Supabase Connection Pool**: Set `DATABASE_POOL_SIZE=20` and `DATABASE_POOL_TIMEOUT=30` in the MIVAA service environment.

### Caching Strategy

**Application-Level Caching**: Configure caching with `enabled: true`, `ttl: 3600000` (1 hour), `maxSize: 1000` items, and `strategy: 'lru'` (Least Recently Used).

---

## 🚨 Monitoring & Alerting

### Metrics Collection

**Key Metrics to Monitor**:
- Request latency (p50, p95, p99)
- Error rate (5xx, 4xx responses)
- Database query performance
- Memory usage
- CPU utilization
- Job processing time

**Sentry Configuration**: Initialize Sentry on the frontend with the DSN, current environment, `tracesSampleRate: 1.0`, and a Replay integration with `maskAllText: true` and `blockAllMedia: true`.

### Alert Thresholds

Configure alerts for: `errorRate: 0.05` (5% error rate), `responseTime: 2000` (2 seconds), `memoryUsage: 0.7` (70% memory), and `cpuUsage: 0.8` (80% CPU).

---

## 🔐 Security Hardening

### API Rate Limiting

Set `RATE_LIMIT_REQUESTS=50` and `RATE_LIMIT_WINDOW=60` (per minute) in the MIVAA service environment.

### Security Headers

Configure nginx to add: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `X-XSS-Protection: 1; mode=block`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, and `Content-Security-Policy: default-src 'self'`.

### Secrets Rotation

**Rotation Schedule**:
- JWT Secret: Every 90 days
- API Keys: Every 180 days
- Database Password: Every 90 days

**Rotation Process**:
1. Generate new secret
2. Update in secret manager
3. Deploy with new secret
4. Verify functionality
5. Revoke old secret

---

## 🌐 Edge Functions Deployment

### Supabase Edge Functions

**Deploy Function**: Create new functions with `supabase functions new my-function` and deploy them with `supabase functions deploy my-function --project-ref bgbavxtjlbvgplozizxu`.

**Environment Variables**: Set secrets via the Supabase Dashboard → Edge Functions → Secrets, or use `supabase secrets set JWT_SECRET_KEY=your_secret` from the CLI.

---

## 💼 Operation Management & Services Billing

This section covers all third-party services used by the platform, their pricing plans, and billing management guidelines. Use this as the single reference for operational cost tracking.

---

### 📧 Resend (Email Service)

**Role**: Transactional and marketing email delivery — replaced Amazon SES as of 2026-03-11.

**Dashboard**: https://resend.com/overview
**Billing**: https://resend.com/billing
**Pricing Page**: https://resend.com/pricing

#### Plans

| Plan | Price | Emails/month | Domains | API Keys | Support |
|------|-------|-------------|---------|----------|---------|
| **Free** | $0/month | 3,000 | 1 | 1 | Community |
| **Pro** | From $20/month | 50,000 | Unlimited | Unlimited | Email |
| **Scale** | From $90/month | 300,000 | Unlimited | Unlimited | Priority Email |
| **Enterprise** | Custom | Custom | Unlimited | Unlimited | Dedicated support |

#### Pro Plan — Volume Pricing

| Emails/month | Price |
|-------------|-------|
| Up to 50,000 | $20/month |
| Up to 100,000 | $35/month |
| Up to 200,000 | $60/month |
| Up to 500,000 | $125/month |
| Up to 1,000,000 | $200/month |

#### Key Features by Plan

- **Free**: 3,000 emails/month, 100 emails/day, 1 domain, basic API
- **Pro**: Unlimited domains, webhooks, open/click tracking, suppression lists, scheduled sends, batch API
- **Scale**: All Pro features + dedicated IPs (on request), SLA
- **Enterprise**: All Scale features + custom volume, dedicated account manager, custom contracts

#### What We Use

| Feature | Used For |
|---------|----------|
| REST API (`POST /emails`) | Transactional emails (invitations, notifications, quotes, campaigns) |
| Webhooks (Svix-signed) | Delivery tracking → `email_logs` table (delivered, bounced, complained, opened, clicked) |
| SMTP relay (`smtp.resend.com:465`) | Supabase Auth emails (magic links, confirmations, password reset) |
| Domain verification | Sender domain setup in Resend dashboard |

#### Secrets Required

| Secret | Location | Description |
|--------|----------|-------------|
| `SENDIO_API_KEY` | Supabase Edge Function Secrets | API key for sending emails (prefix `mx_`); `RESEND_API_KEY` (prefix `re_`) is a fallback only |
| `RESEND_WEBHOOK_SECRET` | Supabase Edge Function Secrets | Svix webhook signing secret (prefix `whsec_`) |

#### Billing Tips

- **Free plan** is sufficient for development and low-volume production (< 3,000 emails/month)
- Upgrade to **Pro** when exceeding 3,000 emails/month or needing webhooks + tracking
- Monitor usage in the Resend dashboard → Emails section; set up billing alerts at 80% of plan limit
- Webhooks are required for delivery tracking — **Pro plan minimum** for production environments with reporting

---

### 💳 Stripe (Payments & Subscriptions)

**Role**: Subscription management, one-time credit purchases, and payment processing.

**Dashboard**: https://dashboard.stripe.com
**Billing**: Stripe charges a percentage per transaction — no monthly platform fee.

#### Pricing

| Transaction Type | Fee |
|----------------|-----|
| Card payments (domestic) | 2.9% + $0.30 per transaction |
| Card payments (international) | 3.9% + $0.30 per transaction |
| Recurring subscriptions | 2.9% + $0.30 per payment |
| Dispute/chargeback fee | $15 per dispute |

#### What We Use

| Feature | Used For |
|---------|----------|
| Subscription billing | Pro ($29/month) and Enterprise ($99/month) plans |
| One-time payments | Credit pack purchases (100/600/1300 credits) |
| Customer portal | Self-service subscription management |
| Webhooks | `stripe-webhooks` edge function — updates subscription/credit state in DB |

---

### 🤖 Anthropic (Claude AI)

**Role**: Core AI model for JARVIS agent, SEO article writing, B2B research, and various AI pipelines.

**Dashboard**: https://console.anthropic.com
**Pricing**: https://www.anthropic.com/pricing

#### Key Models & Pricing

| Model | Input | Output | Used For |
|-------|-------|--------|---------|
| Claude Opus 5 | $15/M tokens | $75/M tokens | JARVIS agent, SEO writing, complex reasoning |
| Claude Haiku 4.5 | $0.80/M tokens | $4/M tokens | Demo agent, B2B web search |

---

### 🧠 OpenAI

**Role**: AI changelog generation and product discovery. (updated 2026-04 — production text embeddings use Voyage AI, see below. OpenAI text-embedding-3-small is only retained for the legacy CI changelog workflow.)

**Dashboard**: https://platform.openai.com
**Pricing**: https://openai.com/pricing

| Model | Price | Used For |
|-------|-------|---------|
| text-embedding-3-small | $0.02/M tokens | CI changelog workflow only (legacy) |
| GPT-4o | $2.50/$10/M tokens | AI changelog analysis |

---

### 🌊 Voyage AI

**Role**: High-quality text embeddings (1024D) for semantic search across all product and document content.

**Dashboard**: https://dash.voyageai.com
**Pricing**: https://www.voyageai.com/pricing

| Model | Price | Used For |
|-------|-------|---------|
| voyage-4 | $0.06/M tokens | Text + understanding embeddings (1024D) — sole text embedder |

---

### 🗄️ Supabase (Database + Auth + Edge Functions)

**Role**: Primary database, authentication, real-time subscriptions, and serverless edge functions.

**Dashboard**: https://supabase.com/dashboard
**Pricing**: https://supabase.com/pricing

#### Plans

| Plan | Price | DB Size | Edge Function Invocations | Bandwidth |
|------|-------|---------|--------------------------|-----------|
| **Free** | $0/month | 500 MB | 500K/month | 5 GB |
| **Pro** | $25/month | 8 GB | 2M/month | 250 GB |
| **Team** | $599/month | Unlimited | Unlimited | Unlimited |

#### Add-ons (Pro plan)

| Add-on | Price |
|--------|-------|
| Additional DB storage | $0.125/GB/month |
| Additional edge function invocations | $2 per 1M |
| Additional bandwidth | $0.09/GB |
| Point-in-time recovery (PITR) | $100/month |

---

### ☁️ Cloudflare Workers (Frontend Hosting)

**Role**: Frontend hosting (Worker `materialshub-app` + static assets), custom domain `app.materialshub.gr`, and per-version preview URLs used by CI smoke.

**Dashboard**: https://dash.cloudflare.com
**Pricing**: https://developers.cloudflare.com/workers/platform/pricing/

Static asset requests are free and unmetered; only Worker invocations (non-static paths, roughly one per page load) count against the Workers request allowance.

---

### 🔥 Firecrawl (Web Scraping)

**Role**: Website scraping for price monitoring and product data extraction.

**Dashboard**: https://firecrawl.dev
**Pricing**: https://firecrawl.dev/pricing

| Plan | Price | Credits/month |
|------|-------|--------------|
| **Free** | $0 | 500 |
| **Starter** | $16/month | 3,000 |
| **Standard** | $83/month | 100,000 |
| **Growth** | $333/month | 500,000 |

---

### ⚡ Modal GPU Endpoints

**Role**: GPU-accelerated visual embeddings (SigLIP2 via SLIG) and the PDF layout+OCR structural pass (PaddleOCR-VL). Both run on **Modal** — HuggingFace hosts nothing in this platform anymore. SLIG moved off HuggingFace to Modal on 2026-06-14; the structural pass moved to Modal earlier; vision moved off HF on 2026-05-01 to Anthropic Claude Opus 5 via tool use.

**Dashboard**: https://modal.com
**Pricing**: https://modal.com/pricing

| Endpoint | Host | Instance | Rate | Scale-to-zero |
|----------|------|----------|------|-----------|
| SigLIP2 (SLIG visual embeddings) | **Modal** | GPU (A10G) | ~$1.10/GPU-hour active | Yes — scale-to-zero, $0 idle |
| PaddleOCR-VL (layout + OCR structural pass) | **Modal** | GPU (A10G) | ~$1.10/GPU-hour active | Yes — scale-to-zero, $0 idle |
| ~~Chandra OCR v2 / YOLO DocParser~~ | ~~HuggingFace~~ | — | — | **REMOVED 2026-06-13** — replaced by PaddleOCR-VL on Modal |

**Cost control**: both SLIG and PaddleOCR-VL scale to zero on Modal ($0 idle). Billed per second only when active (Modal A10G list, ≈ $1.10/GPU-hour — the rate `ai_model_pricing` books). Typical monthly cost: $5–$20 depending on PDF processing volume.

---

### 📊 DataForSEO

**Role**: Keyword research, SERP analysis, and content analysis for the SEO article pipeline.

**Dashboard**: https://app.dataforseo.com
**Pricing**: Pay-per-task (~$0.05–0.15 per keyword research task)

---

### 📱 Zernio (WhatsApp)

**Role**: WhatsApp messaging (Meta Cloud API wrapper) for platform notifications + campaigns. Replaced Twilio 2026-06-08; SMS no longer supported. Sending requires Zernio's Inbox add-on.

**Dashboard**: https://zernio.com · **Docs**: https://docs.zernio.com
**Pricing**: Zernio subscription + per-message (WhatsApp conversation pricing)

| Channel | Price |
|---------|-------|
| WhatsApp (template) | ~$0.005/message |

---

### 📈 Monthly Cost Estimate (Typical Production)

| Service | Estimated Monthly Cost | Notes |
|---------|----------------------|-------|
| **Resend** | $20–$35 | Pro plan, ~50K–100K emails |
| **Stripe** | 2.9% + $0.30/tx | Transaction-based |
| **Anthropic** | $50–$200 | Depends on AI usage volume |
| **OpenAI** | $5–$20 | Embeddings + changelog |
| **Voyage AI** | $5–$30 | Embedding volume |
| **Supabase** | $25–$75 | Pro + storage add-ons |
| **Cloudflare Workers** | $0–$5 | Static assets free; Worker requests only |
| **Modal** | $5–$20 | SLIG + PaddleOCR-VL GPU endpoints, scale-to-zero ($0 idle) |
| **Firecrawl** | $16–$83 | Depends on scraping volume |
| **DataForSEO** | $10–$50 | Depends on SEO pipeline usage |
| **Zernio** | Subscription + per-message | WhatsApp messaging + social publishing |
| **Novus** | Per-transmission | Greek AADE/myDATA e-invoicing provider |
| **Total (est.)** | **~$160–$600/month** | Scales with usage |

> **Cost optimization tips:**
> - Modal endpoints (SLIG + PaddleOCR-VL) scale to zero — $0 idle, billed only while serving requests
> - Resend Free plan covers 3,000 emails/month; upgrade to Pro only when needed
> - Monitor Anthropic token usage in the console — JARVIS agent is the largest consumer
> - Supabase PITR ($100/month) is optional but recommended for production data safety

---

## 🧨 Platform Reset (admin destructive operation)

The "Reset Platform" admin action wipes the platform back to a clean install state while preserving accounts, billing, prompts, knowledge base, and CRM. Use this for staging/QA resets — **never** in production except as a last-resort recovery.

**UI**: `/admin` → "Reset Platform" (admin/owner only, requires typed confirmation)
**Edge function**: `supabase/functions/reset-platform/index.ts`
**RPC helper**: `trim_prompt_history(keep_n)`

### What gets wiped

The function clears every table that holds derived/AI-produced/cached data, in FK-safe order. The list is the source of truth in `TABLES_TO_CLEAR`. Categories include: agent chat history, document/PDF processing artefacts, embeddings rows on `document_images` / `products` / `document_vectors`, image variants, generated 3D/virtual-staging outputs, manufacturer analytics, search analytics, audit logs, and the entire VECS image embedding collections (`image_slig_embeddings`, `image_color/texture/style/material_embeddings`, `image_understanding_embeddings`).

Storage buckets cleared: `pdf-extracted-images`, `generated-images`, `staging-outputs`, etc. (anything the platform produces; `quote-templates`, `profile-avatars`, and `pdf-documents` are preserved).

### What is preserved

- `profiles`, `auth.users`, `workspaces`, `workspace_members` — accounts
- `user_credits`, `credit_transactions`, `credit_packages` — billing
- `prompts`, `extraction_prompts` — AI configuration
- `prompt_history` — **trimmed** to the 5 most recent rows per `prompt_id` (audit trail kept, bloat dropped)
- `kb_docs`, `kb_categories`, `kb_doc_attachments` — Knowledge Base
- `crm_companies`, `crm_contacts`, `crm_contact_relationships`, `crm_company_contacts` — CRM
- `flows`, `background_agents`, `roles`, `role_permissions`, `ai_model_pricing`, `subscription_plans`, `webhook_endpoints` — admin config
- `system_settings`, `upsells`, `timeline_steps` — global config
- Storage: `quote-templates`, `profile-avatars`, `pdf-documents`

### Steps the function performs

1. Truncate every table in `TABLES_TO_CLEAR` (FK-safe order)
2. Empty the listed storage buckets
3. Drop and recreate every VECS image embedding collection
4. Trim `prompt_history` via `trim_prompt_history(5)` RPC
5. **Wipe MIVAA server `/tmp` folder** by calling `POST {MIVAA_GATEWAY_URL}/api/system/cleanup-temp-files?max_age_hours=0&dry_run=false` (uses `MIVAA_API_KEY` for auth) — clears any orphan PDF extraction work directories left on the Python backend

The response summary reports: rows deleted, tables affected, storage files removed, VECS embeddings dropped, prompt_history rows trimmed, and MIVAA `/tmp` cleanup status (incl. MB freed).

### Required env vars

| Var | Purpose |
|-----|---------|
| `SUPABASE_SERVICE_ROLE_KEY` | DB + storage wipe |
| `MIVAA_GATEWAY_URL` | MIVAA `/tmp` cleanup endpoint (defaults to `https://v1api.materialshub.gr`) |
| `MIVAA_API_KEY` | Bearer token for the MIVAA cleanup call (call is skipped silently if missing) |

### Safety

- Confirmation modal with typed phrase before invocation
- Function logs every step; partial failures (e.g. one table errors out) are reported in the summary but the function continues
- Idempotent — running it twice on a clean platform is a no-op

---

## 🔗 Related Documentation

- [Platform Secrets](./platform-secrets.md) - Environment & key configuration
- [Role Access Matrix](./role-access-matrix.md) - Security & authorization
- [Troubleshooting Guide](./troubleshooting-guide.md) - Issue resolution
- [Unified Job Tracking](./unified-job-tracking.md) - Job persistence & recovery
