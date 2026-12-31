# Changelog

## Unreleased (`main`, `d345d03`)
- **`d345d03` — Scanner footer bar text-line fix:** Updated `detectScannerBorderMask()` in `src/worker/geometry-detect.ts` to traverse near-white footer/header strips containing thin text/logo lines (`wf >= 0.65`) while verifying non-white interior termination (`< 0.45`). Fixed raw `904×1280` WhatsApp laminated ID failure (`candidateCount: 0` → `warped` `1013×661` upright `270°`, `301.8 ms`, `0` leaks).
- **`e6bcf8f` — Border masking consistency, diagnostics, synthetic ID regression:** Excluded scanner border bars across `canny-normal`, `canny-tight`, `chroma`, `otsu`, `texture-otsu`, and `measureBoundarySupport()`; guarded full-frame white document margins; added `ImproveResult.diagnostics` (`buildTag: "scanner-v2"`); fixed `onResult` firing outside React state updater; added `Cache-Control: no-store` on dev HTML; added zero-PII `scripts/verify-id-regression.mjs` (`3/3` resolutions, QR decoded from Normal/Enhanced/PDF).
- **`607dbed` — Single-pass dual Normal/Enhanced outputs:** Added `result.variants.{normal,enhanced}` sharing identical rectified geometry, `engine.buildPdfFromVariant()` for lazy PDF build without double JPEG compression, minimal `Normal`/`Enhanced` filter toggle in `<DocumentImprover />` (`0` OpenCV re-runs), and public type re-exports from `./react`.
- **`54af476` — Laminated ID & semantic orientation support:** Added `src/worker/orientation.ts` (text-line projection axis detection + conservative layout polarity + `ORIENTATION_UNVERIFIED`), `id-safe` enhancement profile + `isPhotographicOrIdCard` detector (`src/quality.ts`, `src/worker/enhance.ts`), tighter overhang cap on crisp quads, and `leakedHandles` fix.
- **`a5b5a97` — Real-world benchmark harness:** Added `scripts/run-real-benchmark.mjs` generating 6-panel HTML reports under gitignored `.tmp/real-benchmark/`.
- **`64f67ba` — Conservative curved-page dewarping:** Added `src/worker/dewarp.ts` (Sobel-Y ridge trace, quadratic fit, `0.9%–6.5%` bow gate, Jacobian `>= 0.78`, single-pass `cv.remap`).
- **`1b8b6e1` — Scan Clean (Magic Color) enhancement:** Added interior ROI quality stats (`roiInsetRatio`), morphological illumination division, smooth white shoulder (`~248`), adaptive ink-darkening curve, blank-paper smoothing, untouched LAB `a`/`b` channels.
- **`279540a` — Localization & ranking fix:** Fixed unsorted `outerFiltered[1]` ambiguity veto, added `areSamePhysicalPage()` deduplication, prevented edge-leaked contours swallowing clean interior quads, expanded boundary gradient search band (`±10 px`), added `convexHull`+`fitLine`, `texture-otsu`, and low-res `grabCut`.

## Previous Verified Milestones
- **`36b63b7`** — Decoupled safe full-frame enhancement from boundary fallback.
- **`a840f3b`** — Dev-only CSP for Vite React Refresh, inline SVG favicon, StrictMode-safe engine lifecycle.
- **`6442eb2`** — M6: `<DocumentImprover />` reusable React component & standalone demo.
- **`e9ce0d6`** — M5: Lazy `pdf-lib` PDF module, print layout/DPI, `SmartToolsEngine` lifecycle.
- **`35246d6`** — M4.1: Internal-content-box cropping safety fix (`8/8`).
- **`3c124e9`** — M4: Quality assessment, safe LAB-L enhancement, 9 guards, QR/Code128 verification.
- **`8007144`** — M3: OpenCV boundary detection, safety gates, perspective warp, worker client.
- **`726eb44`** — M2: Public TS contracts, JPEG/PNG validation, EXIF 1–8, memory-safe image prep.
- **`a6fcba9`** — M1: Verified OpenCV worker spike baseline (strict CSP, 5 patches, zero warnings).

## DocPrep Studio Standalone Build (2026-12-26)
- Added `@printhub/smart-tools/studio` headless export (`src/studio/`): print-layout helpers, PDF Optimizer (vector-safe, signed-PDF guard), ID Copy Maker, Photo Collage Sheet (2/4/6/8/9/12 multi-page), and PDF Utilities (Merge, Split/Extract, Reorder, Rotate, Delete, Images→PDF).

## UI/UX Redesign & Signature Validator Removal (2027-01-01, local only — not pushed)
- Removed `SignatureValidatorTool.tsx`, `src/studio/pdf-signatures.ts`, its export from `src/studio/index.ts`, its types from `src/studio/types.ts`, and its dedicated unit/browser tests. (`pdf-optimizer.ts` retains its minimal internal read-only `/ByteRange` guard so optimizing a signed PDF still warns before creating a derivative copy.)
- Redesigned `DocPrep Studio` UI & UX (`demo/src/studio.css`, `demo/src/App.tsx`, `demo/index.html`):
  - Replaced indigo-on-grey card grid with a warm archival paper (`#F6F4EF`) + deep obsidian-teal (`#0F766E`) + coral (`#D95B38`) editorial print-studio theme (plus matte graphite `#0D1012` + luminous teal `#2DD4BF` dark mode).
  - Asymmetric **bento home hub**: featured dark-teal Smart Scanner spotlight card with CSS before/after scan art + 2×2 companion tool grid + 3-column trust strip.
  - Added persistent **5-tool quick-switcher pill nav** (desktop header & mobile scrollable rail), **keyboard shortcuts** (`1`–`5` to jump to tools, `Esc` to return home), sticky right-hand tool control panel, tactile dropzones, and subtle entrance transitions (`prefers-reduced-motion` safe).
- Replaced `demo/src/App.tsx` with the 6-tool `DocPrep Studio` dashboard (light/dark theme, hash routing, breadcrumbs, responsive `320`–`1280` px, real-stage animations, lazy `pdfjs-dist` viewer using self-hosted `/smart-tools/pdf.worker.mjs`).
- Moved `lucide-react` to `devDependencies` so library runtime deps remain strictly `pdf-lib` only.
- Fixed `ReadonlyArray` syntax in `src/studio/pdf-utilities.ts` and single-row segmented control width in `demo/src/tools/SmartScannerTool.tsx`.
- Added `vercel.json` for isolated strict-CSP static deployment (CLI not installed locally; not yet deployed).
- Added `tests/unit/studio.test.ts` (16 tests, total `91/91` PASS) and `scripts/verify-studio-browser.mjs` (all 6 tools, strict CSP, zero external requests, screenshots + synthetic sample PDFs).
- Added handover docs: `STANDALONE_SETUP.md`, `INTEGRATION_GUIDE.md`, `PUBLIC_API.md`, `FEATURE_STATUS.md`.
