# PrintHub Project Context

## Product Vision
PrintHub is developed under **Homies Digital Solutions Private Limited** to modernize traditional Xerox, photocopy, printing, and internet centres across India.

- **Customers:** students, job applicants, government-service applicants, and the general public who need document scanning, printing, photocopying, and PDF preparation without learning complex software.
- **Shop owners:** operators who need simpler, faster, more reliable document intake, preview, pricing, payment verification, and printing workflows.

## Core Principles
1. Functionality before decoration.
2. Accuracy before speed.
3. Simple workflows before complicated features.
4. Privacy before convenience.
5. Reuse existing working code.
6. Test with real-world documents, not only synthetic examples.
7. No unnecessary dependencies or paid services.
8. Never claim a feature works without verified evidence.

## Ecosystem Repositories & Boundaries
All four paths below were verified on disk during Phase 0 discovery (2026-12-26):

| Location | Purpose | Branch / HEAD | Status | Rule |
|---|---|---|---|---|
| `D:\printhub-smart-tools` | Independent reusable scanner package (`@printhub/smart-tools@0.1.0-m6.0`) | `main` (`d345d03`, clean) | Active workspace | Primary scanner repo |
| `D:\printdrop` | Existing PrintHub SaaS release repo (`backend/`, `customer-web/`, `shop-app/`) | `release/v1.0` (`7f5bff7`, ahead 5 / behind 20; 1 untracked `SumatraPDF-settings.txt`) | Separate repo | Do NOT modify until branch authority & Electron protocol are approved |
| `D:\printdrop-review` | Diverged PrintHub review branch (includes `20d72a1 refactor: remove the paper scanner`) | Detached `HEAD` (`9fa34a5`) | Separate repo | Do NOT merge or modify without explicit approval |
| `C:\Users\VARUN THEJ\OneDrive\Desktop\Aitoolprint` | Original M1 OneDrive backup | `master` (no commits) | Read-only backup | NEVER modify or delete |

## Technical Decisions Summary
- **Package:** `@printhub/smart-tools` (`pdf-lib@1.17.1` runtime dep, lazy dynamic import; optional peerDeps `react >=17 || >=18 || >=19`).
- **CV Runtime:** `@techstark/opencv-js@4.12.0-release.1` (Apache 2.0), single-file JS with inline base64 WASM (`10,872,058` B patched / `3,505,942` B gzip-9 / `2,972,189` B brotli-6), 5 exact-match CSP patches (no `'unsafe-eval'`, no `data:` in `connect-src`).
- **Compatibility targets:** iOS Safari 16.4+, compatible Android Chrome, and Electron `22.3.27` (Chromium 108). Older devices fall back to the ordinary PrintHub upload workflow via runtime capability detection.
- **Confirmed host versions in `D:\printdrop`:**
  - `customer-web`: `react@^19.0.0`, `vite@^6.2.0`, `typescript@^5.7.3` (no login, `en`/`te`/`hi`, zero customer prices/QR).
  - `shop-app`: `react@^18.3.1`, `electron@22.3.27`, `pdf-lib@^1.17.1`, `pdfjs-dist@^3.11.174`, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, loads `file://` in production (`mainWindow.loadFile(...)`).
  - `backend`: Express, PostgreSQL, S3/local storage, ClamAV (`zINSTREAM`), LibreOffice headless, `pdf-lib@1.17.1`, `heic-convert@2.1.0`, Razorpay webhooks, IST reports.
- **Scanner model:** One-click, local-only processing, zero paid APIs, zero external transmission, zero generative reconstruction, original file bytes never overwritten. Single geometry pass outputs both **Normal** (cropped/rectified original colours) and **Enhanced** (same geometry + document-type-aware enhancement).

## Current Development Status (2026-12-26)
- **Milestones M1–M6 (`a6fcba9` → `6442eb2`):** COMPLETE (synthetic + headless Chrome/Edge verified).
- **Scanner Redesign Option A (Phases 1–4, dual variants, ID-card hardening):** COMPLETE on `main` (`d345d03`).
- **Real-world cases verified locally (gitignored):**
  - Handwritten notebook (`real-notebook.jpg`, `900×1600`): `COMPLETE` (tuning case — cropped, `Normal` + `scan-clean` `Enhanced`, desk removed, paper `169 → 243`, `inkΔ: 45 → 177`).
  - Laminated Aadhaar card (`raw-whatsapp-id.jpg`, `904×1280`): `PARTIAL` (cropped `1013×661`, rotated `270°` upright, fabric & `53 px` footer removed, `id-safe` profile, `ORIENTATION_UNVERIFIED` warning; raw WhatsApp QR undecodable by `jsQR`).
- **Independent held-out real-world benchmark across all 14 document categories:** NOT STARTED (0 held-out real photos in `.tmp/real-benchmark/held-out/`).
- **PrintHub Portal Integration (Phase 3):** BLOCKED pending owner confirmation of authoritative repo (`D:\printdrop` `release/v1.0` vs `D:\printdrop-review` `9fa34a5`) and Electron 22 `file://` + `'wasm-unsafe-eval'` CSP change.
- **Animated UI Redesign (Phase 6):** NOT STARTED (held back intentionally until scanner engine quality is approved).
- **M7 / Release / GitHub push:** ON HOLD.

## Standalone Studio Update (2026-12-26)
Built the independent **DocPrep Studio** (Smart Document & Print Preparation Studio) web app inside `demo/` backed by a new headless `@printhub/smart-tools/studio` entrypoint (`src/studio/`). Zero PrintHub auth, roles, database, payments, Razorpay, or printer queues.
- **5 working local-only tools:** Smart Scanner, PDF Optimizer, ID Copy Maker, Photo Collage Sheet (2/4/6/8/9/12 multi-page), and PDF Utilities (Merge/Split/Extract/Reorder/Rotate/Delete/Images→PDF). Signature Validator was removed per product decision.
- **UI & Assets:** Neutral light/dark theme (`demo/src/studio.css`), `lucide-react` & `pdfjs-dist` kept strictly in `devDependencies` (library runtime deps stay strictly `pdf-lib`). Self-hosted `pdf.worker.mjs` under `/smart-tools/`.
- **Deployment prep:** Root `vercel.json` configured with strict `PRODUCTION_CSP`, SPA rewrite, `.wasm`/`.mjs` headers (`vercel` CLI not installed locally — not yet deployed online).
- **New handover docs:** `STANDALONE_SETUP.md`, `INTEGRATION_GUIDE.md`, `PUBLIC_API.md`, `FEATURE_STATUS.md`.
