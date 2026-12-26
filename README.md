# `@printhub/smart-tools`

Local, privacy-first, one-click document improvement package for PrintHub.  
**No paid AI APIs, no CDN/external transmission, no backend/database, no manual editing UI, no `'unsafe-eval'`.**

## Target Compatibility
- **iOS Safari 16.4+** (`OffscreenCanvas` 2D + `convertToBlob()` + CSP `'wasm-unsafe-eval'`)
- **Android Chrome** (108+)
- **Electron 22** (Chromium 108 renderer; zero Node.js runtime APIs)
- Unsupported devices retain the ordinary PrintHub workflow via `detectRuntimeCapabilities()`.

## Package Exports
- `@printhub/smart-tools` — engine (`createSmartToolsEngine`), validation, EXIF `1–8`, geometry, quality assessment, capabilities, TypeScript types.
- `@printhub/smart-tools/pdf` — lazy `pdf-lib` PDF layout & builder (`buildPrintReadyPdf`, `computePdfPageLayout`).
- `@printhub/smart-tools/react` — reusable `<DocumentImprover />` component & `useDocumentImprover()` hook.
- `@printhub/smart-tools/react/styles.css` — external CSP-safe stylesheet (`style-src 'self'`).

## Integration Contract

### React Customer Portal (before submission)
```tsx
import { useEffect, useState } from 'react';
import { createSmartToolsEngine, type SmartToolsEngine } from '@printhub/smart-tools';
import { DocumentImprover } from '@printhub/smart-tools/react';
import '@printhub/smart-tools/react/styles.css';

export function OrderPreviewStep({ file, paperSize, onSelectFile }) {
  // React 18/19 StrictMode-safe lifecycle: create & dispose inside useEffect
  const [engine, setEngine] = useState<SmartToolsEngine | null>(null);
  useEffect(() => {
    const instance = createSmartToolsEngine({
      assets: {
        opencvJsUrl: '/smart-tools/opencv.js',
        workerUrl: '/smart-tools/geometry.worker.js',
      },
    });
    setEngine(instance);
    return () => instance.dispose();
  }, []);

  if (!engine) return null;

  return (
    <DocumentImprover
      file={file}
      engine={engine}
      paperSize={paperSize} // Host-selected paper size takes precedence over A4 default
      onAccept={(result) => {
        // Host retains full control over upload, pricing, consent & print submission.
        // Original file is never overwritten.
        onSelectFile(result.pdfBlob ?? result.previewBlob, result);
      }}
      onKeepOriginal={(originalFile) => {
        onSelectFile(originalFile);
      }}
    />
  );
}
```

### Electron 22 Shop-Owner Desktop App (before printing)
- Copy `assets/opencv.js` and `dist/geometry.worker.js` into the renderer's self-hosted static directory (e.g. `smart-tools/`).
- Do **not** change existing renderer protocol or disable web security; renderer protocol (`file://` vs custom `app://`) remains an explicit host integration check before production roll-out.
- Apply strict CSP via `session.defaultSession.webRequest.onHeadersReceived`:
  ```http
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;
  ```
- **Authorization:** `<DocumentImprover />` never reads storage, submits uploads, modifies orders, or prints automatically. Existing PrintHub document-access and replacement authorization remain strictly with the host.

## Local Demo & Verification Commands
```bash
npm run demo:dev        # Start standalone PrintHub Smart Document Enhance demo on localhost
npm run build           # Build ESM/CJS/.d.ts + classic worker + CSP-safe OpenCV asset + CSS
npm run typecheck       # tsc --noEmit
npm test                # Vitest unit suite
npm run demo:build      # Production build of standalone demo
npm run verify:browser  # M1 strict-CSP OpenCV worker spike
npm run verify:m2       # M2 EXIF 1-8 pixel-orientation & image prep
npm run verify:m3       # M3 boundary detection & manual EXIF fallback
npm run verify:m4       # M4 safe enhancement & QR/barcode verification
npm run verify:m4.1     # M4.1 internal-box cropping safety suite
npm run verify:m5       # M5 independent pdfjs-dist PDF & lifecycle verification
npm run verify:m6       # M6 full UI, mobile 320/360/390, 12MP PDF QR/Code128 verification
```

## Licensing & CSP Patch
See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for Apache 2.0 §4(b) OpenCV modification notices (`scripts/copy-opencv-assets.mjs`), `pdf-lib` (MIT), and dev-only test dependencies.
