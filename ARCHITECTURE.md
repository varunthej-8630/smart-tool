# PrintHub Smart Tools — Architecture

## High-Level Data Flow
```mermaid
flowchart LR
    U["User selects JPG/PNG"] --> V["validate + EXIF 1-8 + ImagePrep\n(proxy 1024px / working 2480px)"]
    V -->|"Explicit click only"| W["Lazy Web Worker\n(assets/opencv.js patched, MatScope)"]
    W --> G["Geometry Once:\nBorder mask -> Multi-pass detect\n-> M4.1 safety -> Warp\n-> Semantic orient -> Dewarp"]
    G --> N["Normal Variant\n(rectified original colours)"]
    G --> E["Enhanced Variant\n(scan-clean / id-safe / gentle-safe / none)"]
    N --> T["Instant Filter Toggle\n(0 OpenCV re-runs)"]
    E --> T
    T --> P["Lazy pdf-lib PDF Builder\n(selected variant only, zero double-encode)"]
    P --> A["User Accepts or Keeps Original"]
```

## Module Map (`D:\printhub-smart-tools`)
| Path | Responsibility |
|---|---|
| `src/types.ts` | Public TypeScript contracts, `QualityResultStatus` (4 states), `ScanFilterMode`, `ScanVariantArtifact`, `EngineDiagnosticsSummary`, typed `SmartToolsError` / `SmartToolsWarning` |
| `src/capabilities.ts` | Runtime capability detection (Web Worker, WASM, Canvas, ImageBitmap) |
| `src/validation.ts` | Magic-byte JPEG/PNG validation, SOF/IHDR safe dimension parsing, file/pixel limits |
| `src/exif.ts` | Safe JPEG APP1 EXIF orientation parser (orientations 1–8, little/big endian) |
| `src/image-prep.ts` | EXIF-safe decoding without double rotation, PNG transparency flattening, proxy/working resize |
| `src/geometry.ts` | Pure geometry math, corner ordering, `areSamePhysicalPage`, consistent `rankCompare`, M4.1 `isSuspiciousInternalBox`, candidate scoring & selection |
| `src/worker/mat-guard.ts` | Scoped `cv.Mat`/`cv.MatVector` cleanup (`MatScope`, `withMatScope`) |
| `src/worker/geometry-detect.ts` | `detectScannerBorderMask` (text-bearing footer strips guarded against full-frame white margins), `measureBoundarySupport` (`±10 px` band + border-excluded exterior check), `convexHull` + `cv.fitLine` reconstruction, passes: `canny-normal`, `canny-tight`, `chroma`, `otsu`, `texture-otsu`, `grabcut` |
| `src/worker/orientation.ts` | Document-agnostic text-line projection axis detection (`0°/180°` vs `90°/270°`) + conservative layout polarity heuristic + honest `ORIENTATION_UNVERIFIED` flag |
| `src/worker/dewarp.ts` | Sobel-Y horizontal ridge tracing, quadratic fit, `0.9%–6.5%` bow gate, Jacobian (`>= 0.78`) check, single-pass `cv.remap` |
| `src/quality.ts` | Interior ROI quality metrics (`roiInsetRatio`), 6×6 patch saturation + YCbCr skin detector (`isPhotographicOrIdCard`), profile selection (`none`/`gentle-safe`/`scan-clean`/`id-safe`), 9 quality guards |
| `src/worker/enhance.ts` | Profile implementations: `scan-clean` (Magic Color, white shoulder `~248`, adaptive ink curve, blank-paper-only smoothing), `id-safe` (gentle shadow lift, no sharpening/whitening), `gentle-safe` (conservative LAB-L) |
| `src/worker/pipeline.ts` | Orchestrates single-pass geometry → `normalImage` + `finalImage` |
| `src/worker/geometry.worker.ts` | Classic Web Worker loading self-hosted `opencv.js` via `importScripts`, transferable `ArrayBuffer` responses, CSP event listener |
| `src/geometry-client.ts` | Lazy single-flight worker client, generation guards, timeout, cancellation |
| `src/engine.ts` | Public `createSmartToolsEngine()` — `improveDocument()`, lazy `buildPdfFromVariant()`, `60 s` idle terminate, `dispose()` |
| `src/pdf/layout.ts`, `src/pdf/build-pdf.ts` | Lazy `pdf-lib@1.17.1` single-page print layout (`A4`/`A3`/`A5`/`Letter`/`Legal`/`auto`/`fit`), effective DPI calc, JPEG `0.82/0.76/0.70` soft target `1.5 MB`, PNG path, clean PII-free metadata |
| `src/react/*` | Peer-dep React component (`<DocumentImprover />`), `useDocumentImprover`, neutral customer messages, `styles.css` (strict CSP safe, zero inline `<style>`) |
| `demo/` | Standalone Vite demo app with light/dark mode, responsive layout, dev-only diagnostics panel (`buildTag: "scanner-v2"`) |
| `scripts/copy-opencv-assets.mjs` | Copies `@techstark/opencv-js@4.12.0-release.1` into `assets/opencv.js` with 5 exact-match CSP patches and writes SHA-256 `assets/manifest.json` |

## Security Boundaries & CSP
- **Smart Tools Production CSP:**
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;`
- **Dev Server Only (`demo/vite.config.ts`):** adds Vite React Refresh preamble SHA-256 hash + `ws://127.0.0.1:*` + `Cache-Control: no-store` on HTML and `/smart-tools/*`.
- **Zero external requests, zero `eval`/`new Function`, zero PII in logs or Git, `0` production npm audit vulnerabilities.**

## PrintHub Ecosystem Integration Blueprint (Read-Only Analysis — Not Yet Applied)
1. **Customer Web (`D:\printdrop\customer-web`, React 19, Vite 6):**
   - Integration point: optional `"Improve / Enhance"` button inside [FileCard.tsx](file:///D:/printdrop/customer-web/src/components/FileCard.tsx) (JPEG/PNG items only) before [App.tsx](file:///D:/printdrop/customer-web/src/App.tsx) `handleSubmit()`.
   - Preserve original `item.file`; only swap the uploaded artifact when the customer explicitly clicks **Use improved document**.
   - **Host requirement:** serve self-hosted `assets/opencv.js` and `dist/geometry.worker.js`, and add a strict CSP header with `script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;` in `Caddyfile` / `customer-web/index.html` (currently no CSP header exists in `customer-web/index.html` or `Caddyfile`).
2. **Shop Desktop App (`D:\printdrop\shop-app`, Electron 22.3.27, React 18):**
   - Integration point: optional action inside [JobDetailPanel.tsx](file:///D:/printdrop/shop-app/src/renderer/components/JobDetailPanel.tsx) strictly gated behind the existing `DocumentAccessRequestDto` customer-consent approval flow (never bypass it!).
   - **Two verified host blockers in `D:\printdrop\shop-app`:**
     1. `shop-app/index.html:7` currently has `script-src 'self';` — **must add `'wasm-unsafe-eval'`** (without `'unsafe-eval'`).
     2. Production loads via **`file://`** (`mainWindow.loadFile(...)`) with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (`shop-app/src/main/index.ts:62-80`). Worker loading of `opencv.js` from `file://` must be verified on Electron 22 — or exposed via a narrow allowlisted preload IPC returning the self-hosted script bytes/Blob URL without relaxing sandbox/isolation.
3. **Branch authority prerequisite:** Owner must confirm whether integration targets `D:\printdrop` (`release/v1.0`, `7f5bff7`) or `D:\printdrop-review` (`9fa34a5`, where the paper scanner was removed in `20d72a1`).

## Standalone Studio Extension (`@printhub/smart-tools/studio` & `demo/`)
| Path | Responsibility |
|---|---|
| `src/studio/types.ts` | Shared types for PDF Optimizer, Signature Validator, ID Copy, Collage, PDF Utilities, and Print Layout |
| `src/studio/print-layout.ts` | Paper sizes (`A4`/`A3`/`Letter`/`Legal`/`Custom`), `fitRectCentered`, `getCollageGrid`, `computeCoverCrop`, `drawCutGuides`, `parsePageRangeList` |
| `src/studio/pdf-optimizer.ts` | Local PDF analysis, in-place `/DCTDecode` JPEG recompression, object stream compaction, signed PDF derivative protection |
| `src/studio/pdf-signatures.ts` | Read-only `ByteRange` + ASN.1 DER/CMS + Web Crypto `RSASSA-PKCS1-v1_5` signature verification (5 honest statuses) |
| `src/studio/id-copy.ts` | Multi-copy front/back ID sheet PDF builder with borders and cut guides |
| `src/studio/photo-collage.ts` | Multi-page photo sheet builder (`2, 4, 6, 8, 9, 12`), `fit`/`crop` modes |
| `src/studio/pdf-utilities.ts` | `inspectPdfPages`, `mergePdfBytes`, `rebuildPdfFromPlan`, `extractPdfRange`, `splitPdfByRanges`, `imagesToPdf` |
| `demo/src/App.tsx` | 6-tool `DocPrep Studio` dashboard, hash routing, breadcrumb nav, light/dark toggle |
| `demo/src/components/*` | `StageProgress`, `PdfPreviewPane` (lazy `pdfjs-dist` + self-hosted `/smart-tools/pdf.worker.mjs`), `ComparisonWipe` |
| `demo/src/tools/*` | `SmartScannerTool`, `PdfOptimizerTool`, `SignatureValidatorTool`, `IdCopyTool`, `PhotoCollageTool`, `PdfUtilitiesTool` |
| `vercel.json` | Strict production CSP, SPA rewrite, `.wasm`/`.mjs` MIME & caching headers |
