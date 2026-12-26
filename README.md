# `@printhub/smart-tools` (Milestone 1 Baseline)

Independent, privacy-first, local document-improvement package for PrintHub.  
**No external APIs, no CDN requests, no backend/database, no `'unsafe-eval'`, no `data:` required in `connect-src`.**

## Target Compatibility
- **iOS Safari 16.4+** (`OffscreenCanvas` 2D + `convertToBlob()` + CSP `'wasm-unsafe-eval'`)
- **Android Chrome** (108+)
- **Electron 22** (Chromium 108 renderer; zero Node.js runtime APIs)
- Older or unsupported devices fail runtime capability detection cleanly via `detectRuntimeCapabilities()` and continue using the ordinary PrintHub workflow.

## OpenCV.js Asset Format & Strict CSP
- Pinned source package: `@techstark/opencv-js@4.12.0-release.1` (**Apache 2.0**)
- **Actual distribution format:** single self-contained `opencv.js` with **inline base64-encoded WebAssembly** (`data:application/octet-stream;base64,...`). There is **no separate `.wasm` file**.
- Sizes & SHA-256 checksums are generated and recorded in `assets/manifest.json` during `npm run assets:copy`.
- **Strict CSP patch (5 exact-match replacements):** `scripts/copy-opencv-assets.mjs` replaces four Emscripten embind dynamic-code-gen helpers with closures and skips `fetch()` on the embedded `data:` WASM URI in `getBinaryPromise()`. See `THIRD_PARTY_NOTICES.md` for the Apache 2.0 §4(b) modification notice.
- Required CSP header (no `'unsafe-eval'`, no `data:` in `connect-src`):
  ```http
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval';
  worker-src 'self' blob:;
  connect-src 'self';
  ```

## Scripts (Node 22 LTS target; currently developed on Node 24)
```bash
npm run assets:copy     # Extracts & CSP-patches self-hosted assets/opencv.js + manifest
npm run typecheck       # tsc --noEmit
npm run build           # Copies assets + builds ESM/CJS/.d.ts targeting chrome108, safari16.4
npm test                # Vitest unit tests
npm run demo:build      # Builds standalone Vite demo + copies self-hosted assets/ -> demo/dist/smart-tools/
npm run verify:browser  # Headless Chrome strict-CSP & lazy-load verification (uses local Chrome)
```

## Unresolved Host Integration Items
1. **Electron 22 renderer protocol:** PrintHub desktop source is not present in this workspace. Confirm whether the renderer uses a custom protocol (`app://`), localhost, or `file://`, and verify CSP injection via `webRequest.onHeadersReceived` without disabling web security or enabling Node integration. Do not assume `fetch('file://...')` works.
2. **Physical mobile testing:** iOS Safari 16.4+ and Android Chrome testing on physical hardware remain pending.
3. **Node 22 LTS verification:** Local dev environment runs Node `v24.18.0`; release CI should also verify builds on Node 22 LTS.
