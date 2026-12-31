# Testing and QA

## Automated Suites (Executed on Windows 11, Node `v24.18.0`, Chrome `159` / Edge `159`)
| Command | Scope | Latest Result |
|---|---|---|
| `npm run typecheck` | TypeScript strict check (`tsc --noEmit`) | PASS |
| `npm run build` | Asset copy (5 CSP patches, SHA-256 check), ESM/CJS/DTS + IIFE worker | PASS (0 DTS warnings) |
| `npm run demo:build` | Production Vite demo build (strict `PRODUCTION_CSP`) | PASS |
| `npm test` | Vitest unit suites (capabilities, EXIF, validation, image-prep, geometry, quality, PDF, React messages) | PASS (8/8 files, 72/72+ tests) |
| `npm run verify:browser` | M1 lazy OpenCV worker, real ops, strict CSP, terminate | PASS |
| `npm run verify:m2` | M2 16/16 browser EXIF pixel-orientation cases | PASS |
| `npm run verify:m3` | M3 16/16 boundary fixtures + 8/8 simulated `manual-from-raw` EXIF | PASS |
| `npm run verify:m4` | M4 21 enhancement fixtures + 4/4 real QR/Code128 payload checks + 0 leaks | PASS |
| `npm run verify:m4.1` | M4.1 8/8 internal-box cropping safety fixtures | PASS |
| `npm run verify:m5` | M5 8 PDF cases, 7 independently parsed/rendered via `pdfjs-dist`, QR/Code128 decoded from rendered PDF | PASS |
| `npm run verify:m6` | M6 UI flows, strict CSP, mobile `320/360/390`, 12 MP QR+Code128 PDF | PASS |
| `node scripts/verify-id-regression.mjs` | Synthetic zero-PII sideways laminated ID + glossy pouch + fabric + footer bar + real QR (`375×529`, `720×1016`, `1080×1524` JPEG q=0.78) | PASS (3/3, QR decoded in Normal, Enhanced & PDF) |

## Real-World Cases Tested Locally (Gitignored — Never Committed)
| Case | Split | Input | Boundary & Orientation | Profile / Filters | PDF Result | Notes / Limitations |
|---|---|---|---|---|---|---|
| Handwritten ruled notebook on mesh desk (`real-notebook.jpg`) | Tuning | `900×1600`, `234,728 B` | `warped` (`otsu`, `1.0`), `0°` unchanged, `728×1137` | `Normal` (`83 KB`) + `Enhanced` (`scan-clean`, `142.7 KB`, paper `169→243`, `inkΔ: 45→177`) | `84 KB` (Normal) / `143.6 KB` (Enhanced) A4 @ `101.6 DPI` | Slight curved edge preserved without clipping; not independent validation |
| Laminated Aadhaar card on grey fabric w/ `"Scanned with OKEN Scanner"` footer (`raw-whatsapp-id.jpg`) | Tuning | `904×1280`, `106,339 B` | `warped` (`otsu`, `0.996`), `270°` upright, `1013×661` | `Normal` + `Enhanced` (`id-safe`, portrait/emblem/tricolor preserved) | Generated from cropped upright `1013×661` card | Emits `ORIENTATION_UNVERIFIED`; raw WhatsApp QR undecodable by `jsQR` even pre-processing |

## Pending Real-World Held-Out Categories (0 Photos Currently in `.tmp/real-benchmark/held-out/`)
Printed A4, handwritten notebooks (unseen), curved/open-book pages, certificates, hall tickets, narrow thermal receipts, laminated ID cards (unseen/dummy/redacted), physical printed photographs, coloured documents, stamps & signatures, real-photo QR/barcodes, textured backgrounds, heavy shadows, WhatsApp-compressed photos.

## Known Limitations & Unverified Environments
1. **0° vs 180° upright polarity** cannot be guaranteed without OCR — engine emits `ORIENTATION_UNVERIFIED` when relying on layout cues.
2. **Dense UIDAI Secure QR codes** compressed by WhatsApp may not decode with `jsQR` even in raw untouched inputs.
3. **3 synthetic M4 code fixtures** (`17_real_qr_code`, `V1_validation_invoice_qr`, `V2_validation_dim_barcode`) safely revert `scan-clean` via `FAINT_STROKE_LOSS` guard (all 4/4 payloads survive).
4. **Physical hardware/runtime testing pending:** Electron `22.3.27` (Chromium 108, Windows 7–11), Android Chrome, iOS Safari 16.4+, and Node 22 LTS CI build.

## Release Criteria
- Held-out real-world benchmark across all target categories reviewed visually.
- `D:\printdrop` integration tested on confirmed branch (incl. Electron 22 `file://` asset loading + `'wasm-unsafe-eval'` CSP + consent gate).
- Zero critical/high security findings (`npm audit --omit=dev` clean; strict CSP verified).
- Node 22 LTS CI + physical Android/iOS/Electron 22 verification complete.

## DocPrep Studio Verification (2026-12-26)
- `npm test`: **9/9 files, 91/91 tests PASS** (includes 16 new `tests/unit/studio.test.ts` tests covering print layout, PDF utilities, ID copy, photo collage, PDF optimizer, signed PDF protection, and genuine RSA-2048/SHA-256 CMS signature verification + tampering detection).
- `node scripts/verify-studio-browser.mjs` (strict `PRODUCTION_CSP` against `demo/dist`): **PASS**
  - `cspViolations`: `[]`
  - `consoleErrors`: `[]`
  - `pageErrors`: `[]`
  - `externalRequests`: `[]`
  - `opencvLoadedBeforeClick`: `false`
  - `responsiveOverflow`: `0` px at `320`, `360`, `390`, `1280` px
  - All 6 tools tested end-to-end with sample synthetic outputs saved under gitignored `.tmp/studio-samples/` and screenshots visually inspected under `.tmp/studio-screenshots/`.
- Full M1–M5 + ID + real-world benchmark regression suite (`verify:browser`, `verify:m2`, `verify:m3`, `verify:m4`, `verify:m4.1`, `verify:m5`, `verify:id`, `benchmark:real`): **ALL PASSED**.

## UI/UX Redesign & Signature Validator Removal (2027-01-01)
- `npm run typecheck`: PASS (`0` errors)
- `npm run demo:build`: PASS (`dist/studio/index.js` reduced to `25.23 KB` after removing `pdf-signatures.ts`)
- `npm test`: **9/9 files, 86/86 tests PASS** (Signature Validator unit block removed; signed-PDF derivative guard in `pdf-optimizer.ts` still tested)
- `node scripts/verify-studio-browser.mjs`: **PASS** (all 5 tools, quick-switcher pill nav, keyboard shortcuts `4` & `Esc`, DOM absence of Signature Validator, `cspViolations: []`, `externalRequests: []`, `0` px overflow at `320`, `360`, `390`, `1280` px)
