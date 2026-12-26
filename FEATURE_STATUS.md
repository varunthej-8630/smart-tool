# Feature Status — DocPrep Studio (`@printhub/smart-tools`)

Statuses are strictly honest: `COMPLETE`, `PARTIAL`, `BLOCKED`, `NOT STARTED`.

| Feature / Module | Status | Verified Evidence | Known Limitations |
| --- | --- | --- | --- |
| Core Engine (validation, EXIF 1–8, OpenCV worker, strict CSP) | `COMPLETE` | `npm test` (91/91), `verify:browser`, `verify:m2`, `verify:m3`, `verify:m4`, `verify:m4.1`, `verify:m5` | Node 22 LTS CI run pending (tested locally on Node `v24.18.0`). |
| **Smart Scanner** (single-pass Normal/Enhanced, dewarp, orientation, batch PDF, wipe/side/PDF preview) | `COMPLETE` | `verify:id` (3/3 + QR), `benchmark:real` (notebook + laminated ID), `verify-studio-browser.mjs` | Synthetic + 2 local tuning photos only; broader held-out real-world dataset pending. Sideways semantic orientation relies on layout cues (`ORIENTATION_UNVERIFIED` warning). |
| **PDF Optimizer** (analyze, Small/Balanced/Print, in-place JPEG recompression, signed PDF guard) | `COMPLETE` | Unit tests + `verify-studio-browser.mjs` | FlateDecode/JPX/SMask images are skipped conservatively to avoid quality/mask loss. Cannot shrink already-optimal vector-only PDFs. |
| **Signature Validator** (read-only ByteRange + ASN.1 DER/CMS + Web Crypto) | `COMPLETE` | Unit tests (unsigned, malformed, genuine RSA-SHA256 `valid_untrusted`, trailing `modified`, in-range tamper) + browser test | Offline-only: no built-in root CA trust store (e.g., CCA India / Adobe AATL) and no CRL/OCSP revocation check. ECDSA/unsupported CMS variants report `unable_to_verify`. |
| **ID Copy Maker** (front+back auto-crop, 4 layouts, 1–4 copies, cut guides, borders) | `COMPLETE` | Unit tests + `verify-studio-browser.mjs` | Does not infer physical CR80 mm dimensions from photos; uses aspect-preserving sheet placement. |
| **Photo Collage & Print Sheet Maker** (2/4/6/8/9/12, fit/crop, reorder, multi-page PDF) | `COMPLETE` | Unit tests + `verify-studio-browser.mjs` (5 photos → 2-page PDF) | Large batches of high-MP photos run sequentially in browser memory. |
| **PDF Utilities** (merge, split/extract, reorder, rotate, delete, images → PDF) | `COMPLETE` | Unit tests + `verify-studio-browser.mjs` | Password-protected/encrypted PDFs cannot be modified without decryption support. |
| **Dashboard UI, Light/Dark Theme, Animations, Responsive Layout** | `COMPLETE` | `verify-studio-browser.mjs` at `320`, `360`, `390`, `1280` px; screenshots inspected | `prefers-reduced-motion: reduce` honored via CSS media query. |
| **Strict CSP & Zero External Requests** | `COMPLETE` | Verified under `PRODUCTION_CSP` (`script-src 'self' 'wasm-unsafe-eval'`, zero violations, zero external requests) | Dev server (`demo:dev`) uses exact React Refresh hash + `ws:` HMR. |
| **Isolated Vercel Online Deployment** | `PARTIAL` | `vercel.json` configured with strict CSP, SPA rewrite, `.wasm`/`.mjs` headers | `vercel` CLI is not installed in this environment; live deployment URL not yet created. |
| **Physical Mobile & Electron 22 Testing** | `NOT STARTED` | Desktop Chrome/Edge verified | Physical iOS Safari `16.4+`, Android Chrome, and Electron `22.3.27` testing remain pending. |
| **ML / ONNX Document Segmentation (Phase 5)** | `NOT STARTED` | Deferred per approval | Classical OpenCV only; no ONNX models downloaded or bundled. |
