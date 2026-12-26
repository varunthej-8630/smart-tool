# Integration Guide — Embedding `@printhub/smart-tools` into a Host App

`DocPrep Studio` (`@printhub/smart-tools`) is intentionally decoupled from authentication, user roles, payments, storage, databases, and printer queues. A host application (such as a customer web portal or desktop app) owns those responsibilities and consumes only the exported TypeScript modules and self-hosted assets.

---

## 1. Package Exports

| Subpath Export | Runtime Deps | Purpose |
| --- | --- | --- |
| `@printhub/smart-tools` | none (uses lazy OpenCV worker) | Core engine (`createSmartToolsEngine`), validation, EXIF normalization, capability detection, types. |
| `@printhub/smart-tools/pdf` | `pdf-lib` | Lazy print-ready PDF builder (`buildPrintReadyPdf`, `computePdfPageLayout`). |
| `@printhub/smart-tools/react` | optional peer `react`, `react-dom` (17/18/19) | One-click `<DocumentImprover />` React component + `@printhub/smart-tools/react/styles.css`. |
| `@printhub/smart-tools/studio` | `pdf-lib` | Headless Studio modules: PDF Optimizer, Signature Validator, ID Copy Maker, Photo Collage Sheet, PDF Utilities, Print Layout helpers. |

> `lucide-react` and `pdfjs-dist` are **devDependencies** used only by the standalone `demo/` app. They are not required by library consumers unless you also want to render live PDF canvas previews.

---

## 2. Self-Hosted Assets

Copy these files into your host app's public directory (e.g., `/smart-tools/`):

- `assets/opencv.js` (CSP-patched single-file OpenCV 4.12.0 with inline base64 WASM)
- `dist/geometry.worker.js` (classic Web Worker bundle)
- Optional (if using `pdfjs-dist` preview in your host UI): `node_modules/pdfjs-dist/build/pdf.worker.mjs`

Never load these assets from an external CDN.

---

## 3. Required Content Security Policy (CSP)

```text
default-src 'self';
script-src 'self' 'wasm-unsafe-eval';
worker-src 'self' blob:;
connect-src 'self';
style-src 'self';
img-src 'self' blob: data:;
```

- `'unsafe-eval'` is **NOT** required (all 5 OpenCV dynamic eval sites are patched out).
- `connect-src 'self'` stays strict (data-URI fetch is patched out).
- Do **NOT** disable `webSecurity` or enable `nodeIntegration` in Electron.

---

## 4. Embedding the One-Click Scanner (React)

```tsx
import { useEffect, useState } from 'react';
import { createSmartToolsEngine, type SmartToolsEngine } from '@printhub/smart-tools';
import { DocumentImprover } from '@printhub/smart-tools/react';
import '@printhub/smart-tools/react/styles.css';

export function ScanStep({ file, onApproved }: { file: File; onApproved: (pdf: Blob) => void }) {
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
      onAccept={(result) => {
        if (result.pdfBlob) onApproved(result.pdfBlob);
      }}
      onKeepOriginal={(originalFile) => {
        // Host retains original bytes untouched
      }}
    />
  );
}
```

> **React 18/19 StrictMode note:** Create the engine inside `useEffect` (as shown above) so StrictMode's dev-only unmount/remount does not leave a disposed singleton.

---

## 5. Using the Headless Studio Modules

```ts
import {
  analyzePdfForOptimization,
  optimizePdfBytes,
  validatePdfSignatures,
  buildIdCopyPdf,
  buildPhotoCollagePdf,
  mergePdfBytes,
  extractPdfRange,
  splitPdfByRanges,
  rebuildPdfFromPlan,
  imagesToPdf,
} from '@printhub/smart-tools/studio';
```

All Studio functions operate strictly on `Uint8Array` / `Blob` inputs in memory and never overwrite the input bytes or transmit files over the network.

---

## 6. Electron Host Notes (Unresolved Integration Requirement)

For an Electron 22+ renderer (such as a shop-owner desktop app):
- If the renderer runs with `sandbox: true` and `script-src 'self'`, you must allow `'wasm-unsafe-eval'` in `script-src` so WebAssembly compiles.
- If the renderer loads over `file://`, verify worker script loading against your custom protocol or `app://` handler (`fetch(file://)` is not guaranteed). Do **not** weaken `sandbox`, `contextIsolation`, or `webSecurity`.
- Always check `detectRuntimeCapabilities()` at runtime so older/unsupported devices fall back gracefully to the normal upload/print flow.
