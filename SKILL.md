---
name: docprep-studio-smart-tools
description: Guide for working in, testing, deploying, and integrating DocPrep Studio / @printhub/smart-tools — a standalone, local-only document scanner, PDF optimizer, read-only signature validator, ID copy maker, photo collage sheet maker, and PDF utilities toolkit.
---

# SKILL: DocPrep Studio (`@printhub/smart-tools`)

Use this skill whenever extending, debugging, verifying, deploying, or integrating `@printhub/smart-tools` (`DocPrep Studio`).

## 1. Core Identity & Non-Negotiable Constraints
- **100% local browser processing.** Never introduce paid AI APIs, cloud uploads, external CDNs, backend servers, databases, authentication, roles, payments, Razorpay, or printer queues into this package.
- **Strict CSP required.** Production builds must pass under:
  ```http
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;
  ```
  Never add `'unsafe-eval'`, `'unsafe-inline'` (in production), or `data:` to `connect-src`.
- **Zero PII in Git.** Never commit real customer documents, ID cards, Aadhaar images, private screenshots, `.pdf`, `.jpg`, `.png`, `.wasm`, `.onnx`, or `.mp4` files. Store real local test photos strictly under gitignored `.tmp/real-benchmark/private/`.
- **Honesty rule.** Never fake signature trust (`valid_trusted` requires an explicit root trust store + revocation check), fake compression percentages, fake progress bars, or claim unverified browsers/devices passed.

## 2. Repository Layout & Package Exports
- **`src/`** — Library source (`tsc` strict, `noUncheckedIndexedAccess: true`, target `chrome108` / `safari16.4`):
  - `src/index.ts` → `@printhub/smart-tools` (engine, validation, EXIF `1–8`, geometry, quality, capabilities)
  - `src/pdf/index.ts` → `@printhub/smart-tools/pdf` (lazy `pdf-lib` PDF builder & print layout)
  - `src/react/index.ts` → `@printhub/smart-tools/react` (`<DocumentImprover />`, `styles.css`)
  - `src/studio/index.ts` → `@printhub/smart-tools/studio` (headless Studio modules):
    - `print-layout.ts` — paper sizes, `fitRectCentered`, `getCollageGrid`, `computeCoverCrop`, `drawCutGuides`, `parsePageRangeList`
    - `pdf-optimizer.ts` — `analyzePdfForOptimization`, `optimizePdfBytes` (in-place JPEG XObject recompression, signed PDF derivative guard)
    - `pdf-signatures.ts` — `validatePdfSignatures` (read-only `ByteRange` + ASN.1 DER/CMS + Web Crypto `RSASSA-PKCS1-v1_5`)
    - `id-copy.ts` — `buildIdCopyPdf` (`side-by-side` / `vertical` / `front-only` / `back-only`, `1–4` copies)
    - `photo-collage.ts` — `buildPhotoCollagePdf` (`2, 4, 6, 8, 9, 12` presets, `fit`/`crop`, multi-page)
    - `pdf-utilities.ts` — `inspectPdfPages`, `mergePdfBytes`, `rebuildPdfFromPlan`, `extractPdfRange`, `splitPdfByRanges`, `imagesToPdf`
  - `src/worker/` — classic IIFE Web Worker (`geometry.worker.ts`, `geometry-detect.ts`, `orientation.ts`, `dewarp.ts`, `enhance.ts`, `mat-guard.ts`)
- **`demo/`** — Standalone 6-tool **DocPrep Studio** React/Vite web app (`demo/src/App.tsx`, `demo/src/studio.css`, `demo/src/components/*`, `demo/src/tools/*`).
- **`scripts/`** — Build & verification scripts:
  - `copy-opencv-assets.mjs` — copies & applies 5 exact-match Apache-2.0 CSP patches to `@techstark/opencv-js@4.12.0-release.1`
  - `verify-browser.mjs`, `verify-m2-browser.mjs`, `verify-m3-browser.mjs`, `verify-m4-browser.mjs`, `verify-m4-1-safety.mjs`, `verify-m5-browser.mjs`, `verify-m6-browser.mjs`, `verify-id-regression.mjs`, `verify-studio-browser.mjs`, `run-real-benchmark.mjs`
- **`tests/unit/`** — Vitest unit tests (`91/91` tests across 9 files).
- **`vercel.json`** — Isolated static SPA deployment config (`npm run demo:build` → `demo/dist`) with strict CSP headers.

## 3. Dependency Policy
- **Library runtime dependency:** `pdf-lib@1.17.1` ONLY.
- **Peer dependencies (optional):** `react`, `react-dom` (`>=17 || >=18 || >=19`).
- **Demo/dev dependencies:** `@techstark/opencv-js@4.12.0-release.1` (bundled via `scripts/copy-opencv-assets.mjs`), `lucide-react`, `pdfjs-dist`, `vite`, `tsup`, `typescript`, `vitest`, `playwright-core`.

## 4. Essential Commands
```bash
npm run typecheck                  # tsc --noEmit (src/)
npm run build                      # assets:copy + tsup + dist/react/styles.css
npm run demo:build                 # build + vite build demo/ -> demo/dist/
npm run demo:dev                   # dev server on http://127.0.0.1:5179/
npm run demo:preview               # strict-CSP preview on http://127.0.0.1:4173/
npm test                           # vitest run (all unit tests)
node scripts/verify-studio-browser.mjs   # all 6 tools under strict CSP, 320-1280px
npm run verify:browser             # M1 OpenCV worker spike
npm run verify:m2                  # EXIF 1-8 pixel orientation
npm run verify:m3                  # Boundary detection & fallback safety
npm run verify:m4                  # Enhancement & QR/Code128 guards
npm run verify:m4.1                # Internal-box cropping safety (8/8)
npm run verify:m5                  # PDF layout & pdfjs-dist rendering
npm run verify:id                  # Synthetic sideways laminated ID + QR regression
npm run benchmark:real             # Local gitignored real-world benchmark
```

## 5. Key Implementation Pitfalls to Avoid
1. **React 18/19 StrictMode engine lifecycle:** Always create and dispose `createSmartToolsEngine(...)` inside `useEffect`, never inside `useMemo`.
2. **OpenCV memory management:** Always wrap every `cv.Mat` / `cv.MatVector` inside `MatScope` / `withMatScope` so `finally` frees native WASM handles (`leakedHandles: 0`).
3. **Single-pass dual variants:** Never rerun OpenCV when switching between `Normal` and `Enhanced`; call `engine.buildPdfFromVariant(variant)` lazily.
4. **M4.1 internal-box safety:** Do not lower boundary safety thresholds to force crops on hard photos; preserve `isSuspiciousInternalBox` protection against internal tables, barcode boxes, certificate borders, and passport photos.
5. **Signed PDFs:** `optimizePdfBytes` must refuse to rewrite signed PDFs unless `{ allowSignedDerivative: true }` is explicitly passed, and must label outputs as derivative copies.
6. **Self-hosted workers:** Keep `/smart-tools/opencv.js`, `/smart-tools/geometry.worker.js`, and `/smart-tools/pdf.worker.mjs` served from the same origin (`base: './'`).
7. **Windows disk/cache:** On low-C-drive machines, set `TEMP`/`TMP` to `<repo>\.tmp` and `npm_config_cache` to `<repo>\.cache\npm`.
8. **Git leak check:** Before every commit or push, verify `git ls-files` contains no `.jpg`, `.jpeg`, `.png`, `.pdf`, `.wasm`, `.onnx`, `.mp4`, or `.env` files.

## 6. Deploying to Vercel
- Root `vercel.json` is preconfigured with `buildCommand: "npm run demo:build"`, `outputDirectory: "demo/dist"`, SPA rewrites excluding `/smart-tools/*` and `/assets/*`, strict CSP headers, and `.wasm`/`.mjs`/`.js` MIME/cache rules.
- Import `https://github.com/varunthej-8630/smart-tool` in Vercel (Node.js `22.x`), or run `vercel login && vercel --prod` from the repo root.
- No environment variables or API keys are needed.

## 7. Quick Links
- [`README.md`](./README.md) · [`STANDALONE_SETUP.md`](./STANDALONE_SETUP.md) · [`INTEGRATION_GUIDE.md`](./INTEGRATION_GUIDE.md) · [`PUBLIC_API.md`](./PUBLIC_API.md) · [`FEATURE_STATUS.md`](./FEATURE_STATUS.md) · [`DECISIONS_LOG.md`](./DECISIONS_LOG.md)
