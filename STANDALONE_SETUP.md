# DocPrep Studio — Standalone Setup & Deployment Guide

> **Product:** Smart Document & Print Preparation Studio (`DocPrep Studio`)  
> **Package:** `@printhub/smart-tools` (independent, reusable, local-only browser toolkit)  
> **Workspace:** `D:\printhub-smart-tools` (branch: `main`)

---

## 1. Prerequisites

- **Node.js:** `>=22.18.0` (verified locally with Node `v24.18.0` / npm `11.16.0`; Node 22 LTS verification remains recommended before CI release).
- **Browser target:** Chrome / Chromium `108+`, iOS Safari `16.4+`, modern Android Chrome.
- **No external API keys, databases, or backend services are required.** Everything runs locally in the browser using WebAssembly OpenCV, Web Crypto, `pdf-lib`, and `pdfjs-dist`.

---

## 2. Install & Run Locally

On Windows PowerShell (keeping caches inside the project directory):

```powershell
Set-Location "D:\printhub-smart-tools"
$env:TEMP = "D:\printhub-smart-tools\.tmp"
$env:TMP = "D:\printhub-smart-tools\.tmp"
$env:npm_config_cache = "D:\printhub-smart-tools\.cache\npm"

npm install
npm run demo:dev
```

Open `http://127.0.0.1:5179/`.

---

## 3. Production Build & Strict-CSP Preview

```powershell
npm run typecheck
npm run demo:build
npm run demo:preview
```

`npm run demo:build`:
1. Copies & applies the 5 documented CSP-safe exact-match patches to `@techstark/opencv-js` (`assets/opencv.js`).
2. Builds all library entrypoints via `tsup` (`dist/index.*`, `dist/pdf/*`, `dist/react/*`, `dist/studio/*`, `dist/geometry.worker.js`).
3. Builds the standalone 6-tool `DocPrep Studio` web app into `demo/dist/` and copies self-hosted workers into `demo/dist/smart-tools/` (`opencv.js`, `geometry.worker.js`, `pdf.worker.mjs`).

`npm run demo:preview` serves `demo/dist/` at `http://127.0.0.1:4173/` with the strict production CSP header:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;
```

---

## 4. Verification Commands

| Command | Purpose |
| --- | --- |
| `npm test` | Runs all Vitest unit tests (`tests/unit/*.test.ts`). |
| `npm run verify:browser` | M1 OpenCV worker CSP & lazy-load spike in headless Chrome/Edge. |
| `npm run verify:m2` | All 8 EXIF orientations (LE + BE), transparency, scaling, byte preservation. |
| `npm run verify:m3` | Synthetic boundary detection, warp, fallback safety. |
| `npm run verify:m4` | Safe enhancement, quality guards, QR/Code128 verification. |
| `npm run verify:m4.1` | Internal-box cropping safety (`8/8` cases). |
| `npm run verify:m5` | PDF layout, compression, memory lifecycle, rendered QR check. |
| `npm run verify:id` | Synthetic zero-PII laminated ID + QR regression (3 resolutions). |
| `npm run benchmark:real` | Local private real-world benchmark harness (gitignored inputs/outputs). |
| `node scripts/verify-studio-browser.mjs` | End-to-end verification of all 6 DocPrep Studio tools under strict CSP + responsive checks (`320`–`1280` px) + sample PDFs under `.tmp/studio-samples/`. |

---

## 5. Isolated Vercel Deployment (Prepared, Not Yet Deployed)

A root [`vercel.json`](./vercel.json) is included for static SPA deployment with:
- `buildCommand: "npm run demo:build"`
- `outputDirectory: "demo/dist"`
- SPA rewrite preserving `/smart-tools/*` and `/assets/*`
- Strict production `Content-Security-Policy` headers
- Explicit `Content-Type` headers for `.wasm` and `.mjs` worker assets
- `Cache-Control: no-cache` on `index.html` and immutable caching on versioned worker assets

To deploy once authenticated with Vercel CLI:

```powershell
npm i -g vercel
vercel login
vercel --prod
```

> **Note:** The `vercel` CLI is **not** installed in this environment, so no live URL has been deployed yet.
