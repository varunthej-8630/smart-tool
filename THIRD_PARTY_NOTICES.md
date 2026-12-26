# Third-Party Notices

This package distributes or depends on the following open-source software:

## Runtime Dependencies
### `pdf-lib`
- Version: `1.17.1`
- License: **MIT License**
- Purpose: Client-side, print-ready PDF generation (exposed via lazy-loaded `./pdf` subpath export).

## Self-Hosted OpenCV.js (`@techstark/opencv-js`)
- Version: `4.12.0-release.1`
- License: **Apache License 2.0**
- Source: https://github.com/TechStark/opencv-js / https://opencv.org/
- Distribution format: single self-contained `opencv.js` with inline base64-encoded WebAssembly (no separate `.wasm` file).
- Full license text copied to `assets/OPENCV_LICENSE.txt` during build (originally `node_modules/@techstark/opencv-js/LICENSE`).

### Modifications Notice (Apache License 2.0, §4(b))
Unmodified `@techstark/opencv-js@4.12.0-release.1` uses dynamic JavaScript code generation (`new Function` and `new_(Function, ...)`) inside four Emscripten embind helpers, and calls `fetch()` on its embedded `data:` WASM URI inside `getBinaryPromise()`. Under strict CSP (`script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'`), those cause `EvalError` and a `connect-src` violation.

`scripts/copy-opencv-assets.mjs` applies **five** narrowly scoped, exact-match modifications to `assets/opencv.js`:
1. `createNamedFunction` — closure + `Object.defineProperty(fn, "name", ...)` (no `new Function`)
2. `makeDynCaller` (inside `embind__requireFunction`) — closure forwarding via `dynCall.apply(null, ...)` (no `new Function`)
3. `craftInvokerFunction` — closure mirroring Emscripten `DYNAMIC_EXECUTION=0` (no `new_(Function, ...)`)
4. `__emval_get_method_caller` — closure mirroring Emscripten `DYNAMIC_EXECUTION=0` (no `new_(Function, ...)`)
5. `getBinaryPromise` — skips `fetch()` when `isDataURI(wasmBinaryFile)` is true, decoding the inline base64 WASM directly via Emscripten's existing `tryParseAsDataURI()` path

Original and patched SHA-256 digests and byte counts are recorded in `assets/manifest.json`.

## Development / Test-Only Dependencies (Not Bundled Into Runtime `dist/` or `assets/`)
- `jsqr@1.4.0` — **Apache License 2.0** (QR code decode verification in tests)
- `qrcode@1.5.4` — **MIT License** (synthetic QR code fixture generation in tests)
- `@zxing/library@0.23.0` — **Apache License 2.0** (Code128 barcode decode verification in tests)
- `jsbarcode@3.12.3` — **MIT License** (synthetic Code128 barcode fixture generation in tests)
- `pdfjs-dist@6.5.438` — **Apache License 2.0** (independent PDF parsing & rendering verification in M5 tests)
- `typescript`, `tsup`, `vite`, `vitest`, `playwright-core` — build and test tooling only.
