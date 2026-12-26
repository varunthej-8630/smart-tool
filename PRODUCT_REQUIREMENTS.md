# PrintHub Smart Tools — Product Requirements

## Objective
Convert ordinary smartphone photographs of physical papers, documents, notebooks, certificates, hall tickets, receipts, laminated ID cards, and printed photographs into clean, properly oriented, cropped, straightened, readable, lightweight, print-ready PDFs in a single explicit user action.

## Customer Workflow
`Select photo/document → (Optional preview) → Explicitly click Improve/Enhance Document → View progress stages → Compare Original vs scan → Choose Normal or Enhanced → Explicitly accept (Use improved document) OR Keep original → Download PDF or continue in PrintHub upload flow.`

- **Zero automatic processing on upload.**
- **Zero automatic replacement of the original file.**
- **Zero automatic printing or third-party upload.**

## Shop-Owner Workflow (Target Integration)
- Uses the exact same `@printhub/smart-tools` engine and `<DocumentImprover />` component.
- Must reuse `D:\printdrop`'s existing `DocumentAccessRequestDto` customer-consent workflow before replacing any customer-submitted file.
- Never bypasses authentication, payment gates, retention policies, or audit logging.

## Functional Requirements
| ID | Requirement | Status |
|---|---|---|
| ST-F1 | Validate JPEG and PNG via magic bytes, safe dimension parsing, configurable file-size/MP limits (provisional: `20 MB`, `16 MP` mobile, `32 MP` desktop) | COMPLETE |
| ST-F2 | Handle all 8 EXIF orientations (incl. mirrored & 180°, little/big endian) without double rotation | COMPLETE |
| ST-F3 | Memory-safe `1024 px` detection proxy & `2480 px` working buffer; flatten PNG transparency to white; preserve aspect ratio; never upscale | COMPLETE |
| ST-F4 | Mandatory geometry detection attempting edge detection, background cropping, perspective correction, and rotation once per scan | COMPLETE |
| ST-F5 | Distinguish document from shadows, transparent lamination pouches, textured fabric/desks, scanner-app white header/footer bars, and internal boxes (M4.1) | COMPLETE (synthetic + 2 real cases; held-out real set pending) |
| ST-F6 | Semantic orientation detection (`0° / 90° / 180° / 270°`) for sideways documents with honest `ORIENTATION_UNVERIFIED` warning when polarity lacks OCR certainty | PARTIAL (axis detection reliable; 0/180 polarity heuristic only) |
| ST-F7 | Conservative curved-page dewarping via `cv.remap` with strict Jacobian validation (`>= 0.78`), skipping flat pages | COMPLETE (synthetic curved verified; real bowed-page set pending) |
| ST-F8 | Exactly two filter options sharing identical rectified geometry: **Normal** (original colours/lighting) and **Enhanced** (document-type-aware cleaning) | COMPLETE |
| ST-F9 | Instant switching between Normal and Enhanced without rerunning OpenCV; lazy PDF generation from the selected variant | COMPLETE |
| ST-F10 | Document-type-appropriate enhancement profiles: `scan-clean` (white/ruled paper), `id-safe` (photo/ID cards preserving portrait, emblem, tricolor, QR, texture), `gentle-safe` (tinted/coloured/security), `none` | COMPLETE (synthetic + 2 real cases; more real categories pending) |
| ST-F11 | Keep Original as a separate safety action (never disguised as a filter) | COMPLETE |
| ST-F12 | Safe fallback preserving original bytes when boundaries cannot be detected reliably; distinguish cancellation/unsupported/error from quality fallback | COMPLETE |
| ST-F13 | Lightweight print-ready PDF (`A4` default, host-selected paper size precedence, `auto`/`fit`, `18 pt` margins, no clipping/stretching/upscaling, soft `1.5 MB` target) | COMPLETE |
| ST-F14 | Development diagnostics explaining boundary outcome, selected pass, confidence, rejection reason, orientation, dewarp, enhancement profile, and guard violations | COMPLETE |
| ST-F15 | Reusable `<DocumentImprover />` React component + standalone responsive demo (`320 / 360 / 390 px` + desktop, light/dark, keyboard accessible) | COMPLETE |
| ST-F16 | Real-world benchmark across all 14 categories (A4, notebooks, curved pages, laminated IDs, certificates, hall tickets, receipts, printed photos, coloured docs, stamps/signatures, QR/barcodes, textured backgrounds, shadows, WhatsApp-compressed) | PARTIAL (2 real cases + synthetic suites; held-out set NOT STARTED) |
| ST-F17 | Animated stage-matched UI redesign (edge detection, cropping, straightening, PDF prep) | NOT STARTED (deferred until engine approval) |

## Non-Functional Requirements
- **Privacy & Security:** 100% local in-browser processing; zero external network requests; strict CSP (`script-src 'self' 'wasm-unsafe-eval'`); zero PII logged or committed to Git.
- **Performance:** Lazy-load OpenCV (`0` requests before user click) and `pdf-lib`; idle worker termination (`60 s`); single-flight processing with cancellation & stale-result protection; zero leaked `cv.Mat` handles.
- **Quality & Honesty:** Synthetic test passes alone do NOT establish production readiness; never report `PARTIAL` or `NOT STARTED` items as `COMPLETE`.

## Standalone DocPrep Studio Requirements (Added 2026-12-26)
| ID | Requirement | Status |
|---|---|---|
| DS-F1 | Smart PDF Optimizer (analyze, `small`/`balanced`/`print`, vector-safe, signed PDF derivative warning) | COMPLETE |
| DS-F2 | Read-only PDF Signature Validator (`ByteRange` + ASN.1 DER/CMS + Web Crypto, 5 honest statuses, offline disclaimers) | COMPLETE |
| DS-F3 | ID Copy Maker (`side-by-side`, `vertical`, `front-only`, `back-only`, 1–4 copies, cut guides, borders) | COMPLETE |
| DS-F4 | Photo Collage & Print Sheet Maker (`2/4/6/8/9/12`, `fit`/`crop`, reorder, multi-page PDF) | COMPLETE |
| DS-F5 | PDF Utilities (merge, split/extract ranges, reorder, rotate, delete, images → PDF) | COMPLETE |
| DS-F6 | Neutral light/dark dashboard, responsive `320`–`1280` px, strict CSP, stage-matched animations (`prefers-reduced-motion` safe) | COMPLETE |
| DS-F7 | Isolated Vercel static deployment config (`vercel.json`) | PARTIAL (config ready; CLI not installed) |
