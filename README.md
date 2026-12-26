# DocPrep Studio (`@printhub/smart-tools`)

**Smart Document & Print Preparation Studio** — a standalone, privacy-first, 100% local browser toolkit for scanning, optimizing, inspecting signatures, laying out ID copies, building photo print sheets, and organizing PDFs.

> **Zero uploads. Zero paid AI APIs. Zero backend or database. Zero `'unsafe-eval'`.**  
> Every operation runs locally inside the browser using patched WebAssembly OpenCV, Web Crypto, `pdf-lib`, and `pdfjs-dist`.

---

## Table of Contents
- [Included Tools (DocPrep Studio)](#included-tools-docprep-studio)
- [Package Exports (`@printhub/smart-tools`)](#package-exports-printhubsmart-tools)
- [Architecture Overview](#architecture-overview)
- [Quick Start (Local Development)](#quick-start-local-development)
- [Production Build & Strict-CSP Preview](#production-build--strict-csp-preview)
- [Vercel Deployment](#vercel-deployment)
- [Integration Guide (React & Electron)](#integration-guide-react--electron)
- [Strict Content Security Policy (CSP)](#strict-content-security-policy-csp)
- [Testing & Verification](#testing--verification)
- [Browser & Runtime Compatibility](#browser--runtime-compatibility)
- [Documentation Index](#documentation-index)
- [Current Limitations](#current-limitations)
- [Licensing & Third-Party Notices](#licensing--third-party-notices)

---

## Included Tools (DocPrep Studio)

The standalone web app in [`demo/`](./demo) provides six dedicated tools behind a clean light/dark dashboard (responsive from `320 px` mobile to desktop):

1. **Smart Scanner**
   - Validates JPEG/PNG magic bytes, safely parses dimensions, normalizes all 8 EXIF orientations, detects document boundaries (multi-pass OpenCV + M4.1 internal-box protection), removes surrounding background, corrects perspective and conservative page curvature, and handles sideways layouts with honest `ORIENTATION_UNVERIFIED` warnings.
   - Generates **Normal** (rectified original colours) and **Enhanced** (`scan-clean`, `id-safe`, or `gentle-safe`) variants from a single geometry pass — switching filters never reruns OpenCV.
   - Includes Wipe comparison, Side-by-Side view, live PDF preview, Keep Original safety action, and multi-image batch PDF export.
2. **PDF Optimizer**
   - Inspects file size, page count, dimensions, embedded image streams, and digital signature presence.
   - Three profiles: **Small file**, **Balanced**, and **Print quality**.
   - Recompresses oversized JPEG (`/DCTDecode`) XObjects **in place** without full-page rasterization, preserving selectable text and vectors.
   - Flags digitally signed PDFs and blocks silent modification unless the user explicitly chooses to create a labeled derivative copy.
3. **Signature Validator** (Read-Only)
   - Parses PDF `/ByteRange` and ASN.1 DER/CMS `SignedData` structures and checks cryptographic signatures (`RSASSA-PKCS1-v1_5`) offline via Web Crypto.
   - Reports honest statuses: `valid_trusted`, `valid_untrusted`, `invalid`, `modified`, `unable_to_verify`, or `no_signatures`.
   - Clearly states offline limitations: no built-in CA root trust store (e.g., CCA India / Adobe AATL) and no live CRL/OCSP revocation checks. Never fakes a "legally trusted" green tick.
4. **ID Copy Maker**
   - Combines front and back ID card photos onto one sheet with automatic boundary cropping and `id-safe` enhancement.
   - Supports **Side-by-side**, **Vertical**, **Front only**, and **Back only** layouts, `1–4` copies per sheet, paper size/orientation options, optional borders, and corner cut guides.
5. **Photo Collage & Print Sheet Maker**
   - Supports JPEG, PNG, and WebP multi-upload, drag/arrow reordering, presets **`2`, `4`, `6`, `8`, `9`, `12`**, **`fit`** (no crop) or **`crop`** (cover-centered) modes, margins, spacing, borders, cut guides, and multi-page PDF export.
6. **PDF Utilities**
   - **Merge PDFs**, **Split / Extract** page ranges (`1-3, 5`), **Reorder / Rotate / Delete** individual pages, and **Images → PDF** with live offline preview.

---

## Package Exports (`@printhub/smart-tools`)

| Export Subpath | Runtime Deps | Contents |
| --- | --- | --- |
| `@printhub/smart-tools` | None (lazy OpenCV worker) | `createSmartToolsEngine`, `detectRuntimeCapabilities`, `validateImageInput`, `parseJpegExifOrientation`, `SmartToolsError`, public TS types |
| `@printhub/smart-tools/pdf` | `pdf-lib` | `buildPrintReadyPdf`, `computePdfPageLayout`, `resolvePdfPageMode`, `PAPER_SIZES_PT`, `DEFAULT_PDF_MARGIN_PT` |
| `@printhub/smart-tools/react` | Optional peer `react` / `react-dom` (17/18/19) | `<DocumentImprover />` one-click component & `useDocumentImprover()` hook |
| `@printhub/smart-tools/react/styles.css` | — | External CSP-safe stylesheet (`style-src 'self'`) |
| `@printhub/smart-tools/studio` | `pdf-lib` | `analyzePdfForOptimization`, `optimizePdfBytes`, `validatePdfSignatures`, `buildIdCopyPdf`, `buildPhotoCollagePdf`, `inspectPdfPages`, `mergePdfBytes`, `rebuildPdfFromPlan`, `extractPdfRange`, `splitPdfByRanges`, `imagesToPdf`, `print-layout` helpers |

> `lucide-react` and `pdfjs-dist` are **devDependencies** used only by the standalone `demo/` web app. Library consumers do not inherit them.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["DocPrep Studio UI (demo/src)"] --> Core["@printhub/smart-tools\n(Validation, EXIF 1-8, Engine)"]
    UI --> Studio["@printhub/smart-tools/studio\n(Optimizer, Signatures, ID Copy, Collage, Utilities)"]
    Core -->|"Explicit user click only"| Worker["Web Worker\n(geometry.worker.js + patched opencv.js)"]
    Core --> Pdf["@printhub/smart-tools/pdf\n(lazy pdf-lib)"]
    Studio --> PdfLib["pdf-lib (local bytes)"]
    Studio --> WebCrypto["Web Crypto API (read-only verify)"]
    UI --> PdfJs["pdfjs-dist\n(self-hosted pdf.worker.mjs)"]
```

- **Lazy loading:** Neither `opencv.js` nor `pdf-lib` executes automatically on file upload; OpenCV loads only inside the Web Worker after explicit user action.
- **Original byte preservation:** Uploaded files are never overwritten or mutated.
- **Zero backend coupling:** No authentication, user roles, payments, database, storage, or printer queue logic lives in this repository.

---

## Quick Start (Local Development)

**Prerequisites:** Node.js `>=22.18.0` (verified locally on Node `v24.18.0`, npm `11.16.0`).

```bash
git clone https://github.com/varunthej-8630/smart-tool.git
cd smart-tool
npm install
npm run demo:dev
```

Open **`http://127.0.0.1:5179/`**.

On Windows PowerShell, if you want to keep temp and npm caches inside the project directory:
```powershell
$env:TEMP = "$PWD\.tmp"
$env:TMP = "$PWD\.tmp"
$env:npm_config_cache = "$PWD\.cache\npm"
npm install
npm run demo:dev
```

---

## Production Build & Strict-CSP Preview

```bash
npm run typecheck      # Strict TypeScript check (tsc --noEmit)
npm run demo:build     # Copies/patches OpenCV, builds dist/* via tsup, builds demo/dist/* via Vite
npm run demo:preview   # Serves demo/dist at http://127.0.0.1:4173/ with strict PRODUCTION_CSP
```

`npm run demo:build` automatically generates and bundles these self-hosted worker files under `demo/dist/smart-tools/`:
- `opencv.js` — single-file `@techstark/opencv-js@4.12.0-release.1` with 5 exact-match CSP patches (no `'unsafe-eval'`, no `data:` fetch)
- `geometry.worker.js` — classic Web Worker bundle (IIFE, zero external imports)
- `pdf.worker.mjs` — `pdfjs-dist` worker for offline PDF previews

---

## Vercel Deployment

A ready-to-use [`vercel.json`](./vercel.json) is included at the repository root:
- **`framework`:** `null` (custom static Vite build)
- **`buildCommand`:** `npm run demo:build`
- **`outputDirectory`:** `demo/dist`
- **SPA rewrites:** routes non-asset paths to `/index.html` while serving `/smart-tools/*` and `/assets/*` directly
- **Security headers:** strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`
- **MIME & caching:** proper `application/javascript` / `application/wasm` headers on `/smart-tools/*`, `no-cache` on `index.html`, and safe `max-age=3600` on unhashed worker assets

### Option A — Deploy via Vercel Dashboard (Recommended)
1. Go to [vercel.com/new](https://vercel.com/new) and import `https://github.com/varunthej-8630/smart-tool`.
2. Vercel auto-detects `vercel.json` (`npm run demo:build` → `demo/dist`).
3. Ensure Node.js version is set to **22.x** (Project Settings → General → Node.js Version).
4. Click **Deploy** — no environment variables or secrets are required.

### Option B — Deploy via Vercel CLI
```bash
npm i -g vercel
vercel login
vercel --prod
```

> **Status note:** No live Vercel deployment has been triggered from this machine yet because the Vercel CLI is not installed/authenticated locally.

---

## Integration Guide (React & Electron)

### Embedding `<DocumentImprover />` in React (17 / 18 / 19)
```tsx
import { useEffect, useState } from 'react';
import { createSmartToolsEngine, type SmartToolsEngine } from '@printhub/smart-tools';
import { DocumentImprover } from '@printhub/smart-tools/react';
import '@printhub/smart-tools/react/styles.css';

export function ScanStep({ file, paperSize, onDone }) {
  // Create & dispose inside useEffect so React 18/19 StrictMode remounts stay safe
  const [engine, setEngine] = useState<SmartToolsEngine | null>(null);
  useEffect(() => {
    const instance = createSmartToolsEngine({
      assets: {
        opencvJsUrl: '/smart-tools/opencv.js',
        workerUrl: '/smart-tools/geometry.worker.js',
      },
      idleTerminateMs: 60_000,
    });
    setEngine(instance);
    return () => instance.dispose();
  }, []);

  if (!engine) return null;

  return (
    <DocumentImprover
      file={file}
      engine={engine}
      paperSize={paperSize}
      onAccept={(result) => onDone(result.pdfBlob ?? result.previewBlob, result)}
      onKeepOriginal={(originalFile) => onDone(originalFile)}
    />
  );
}
```

### Electron 22+ Host Notes
- Copy `assets/opencv.js` and `dist/geometry.worker.js` to your renderer's self-hosted static directory.
- Keep `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` enabled.
- Add `'wasm-unsafe-eval'` to `script-src` so WebAssembly compiles (do **not** add `'unsafe-eval'`).
- If loading via `file://`, verify worker asset loading in your host protocol (`fetch(file://)` is not guaranteed).

See [`INTEGRATION_GUIDE.md`](./INTEGRATION_GUIDE.md) and [`PUBLIC_API.md`](./PUBLIC_API.md) for full details.

---

## Strict Content Security Policy (CSP)

Production builds run with zero violations under:
```http
default-src 'self';
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self' blob:;
connect-src 'self';
style-src 'self';
img-src 'self' blob: data:;
```

- Zero `'unsafe-eval'` (all 4 Emscripten embind dynamic eval sites are patched out).
- Zero `data:` in `connect-src` (embedded WASM data-URI fetch is bypassed by patch #5).
- Zero external network requests.

---

## Testing & Verification

| Command | Scope |
| --- | --- |
| `npm test` | Vitest unit tests (`9/9` files, **`91/91` tests PASS** including RSA-2048/SHA-256 CMS signature verification) |
| `npm run verify:browser` | M1 lazy OpenCV worker, real CV ops, strict CSP, clean termination |
| `npm run verify:m2` | All 8 EXIF orientations (LE + BE), transparency flattening, scaling, byte preservation |
| `npm run verify:m3` | 16 synthetic boundary fixtures + 8 manual EXIF fallback cases |
| `npm run verify:m4` | 21 enhancement fixtures, 9 quality guards, QR/Code128 payload integrity |
| `npm run verify:m4.1` | 8 internal-box cropping safety regression fixtures |
| `npm run verify:m5` | PDF layout, compression, memory lifecycle, independent `pdfjs-dist` rendering |
| `npm run verify:id` | Synthetic zero-PII sideways laminated ID + QR regression (3 resolutions) |
| `node scripts/verify-studio-browser.mjs` | End-to-end strict-CSP browser test of **all 6 DocPrep Studio tools** at `320`, `360`, `390`, `1280` px + screenshots & sample PDFs |
| `npm run benchmark:real` | Private local real-world benchmark harness (gitignored `.tmp/real-benchmark/`) |

---

## Browser & Runtime Compatibility
- **Target browsers:** Chrome / Chromium `108+`, iOS Safari `16.4+`, modern Android Chrome, Electron `22+` (Chromium `108`).
- **Verified locally:** Windows 11, Node `v24.18.0`, Chrome `159`.
- **Fallback:** Use `detectRuntimeCapabilities()` so older/unsupported devices keep the standard upload/print flow.

---

## Documentation Index
- [`SKILL.md`](./SKILL.md) — AI-agent & developer quick-reference skill file
- [`STANDALONE_SETUP.md`](./STANDALONE_SETUP.md) — Setup, build, verification, and deployment guide
- [`INTEGRATION_GUIDE.md`](./INTEGRATION_GUIDE.md) — Embedding into React portals & Electron apps
- [`PUBLIC_API.md`](./PUBLIC_API.md) — Public TypeScript API reference
- [`FEATURE_STATUS.md`](./FEATURE_STATUS.md) — Honest feature-by-feature status matrix
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture & module map
- [`PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md) — Product vision & repository boundaries
- [`PRODUCT_REQUIREMENTS.md`](./PRODUCT_REQUIREMENTS.md) — Functional requirements
- [`IMPLEMENTATION_ROADMAP.md`](./IMPLEMENTATION_ROADMAP.md) — Completed & pending milestones
- [`DECISIONS_LOG.md`](./DECISIONS_LOG.md) — Recorded architectural decisions (`ST-D1`–`ST-D15`)
- [`TESTING_AND_QA.md`](./TESTING_AND_QA.md) — Executed QA evidence & release criteria
- [`CHANGELOG.md`](./CHANGELOG.md) — Commit-by-commit changelog
- [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) — Apache 2.0 §4(b) OpenCV patch notices & dependency licenses

---

## Current Limitations
- **Signature Validator** runs strictly offline: no built-in root CA trust store and no live CRL/OCSP revocation check. Unsupported algorithms (e.g., some ECDSA/CMS variants) report `unable_to_verify`.
- **PDF Optimizer** skips `FlateDecode`/JPX/`SMask` streams conservatively to avoid quality or alpha-mask loss; already-optimal vector-only PDFs may show minimal reduction.
- **Smart Scanner** semantic sideways orientation uses layout cues without OCR and emits `ORIENTATION_UNVERIFIED` when polarity cannot be proven.
- **ID Copy Maker** does not infer physical CR80 mm dimensions from photo pixel ratios.
- **Real-world benchmark:** Held-out multi-category real photo benchmarking, Node `22` LTS CI, and physical iOS/Android/Electron `22` testing remain pending.

---

## Licensing & Third-Party Notices
See [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for full details:
- **`@techstark/opencv-js@4.12.0-release.1`** — Apache-2.0 (5 exact-match CSP modifications documented in `scripts/copy-opencv-assets.mjs` and generated `assets/manifest.json`)
- **`pdf-lib@1.17.1`** — MIT (only library runtime dependency)
- **Dev/Demo dependencies:** `lucide-react` (ISC), `pdfjs-dist` (Apache-2.0), React/Vite/tsup/Vitest/Playwright
