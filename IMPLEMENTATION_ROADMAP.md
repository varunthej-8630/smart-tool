# Implementation Roadmap

## Completed Milestones (`D:\printhub-smart-tools`, branch `main`)
| Milestone / Phase | Commit | Status | Evidence |
|---|---|---|---|
| M1 — Scaffold & OpenCV worker CSP spike | `a6fcba9` | COMPLETE | 5 exact-match CSP patches, `verify:browser` PASS |
| M2 — Types, validation, EXIF 1–8, image prep | `726eb44` | COMPLETE | 30 unit tests + `verify:m2` (16/16 EXIF cases) |
| M3 — Boundary detection, safety gates, warp | `8007144` | COMPLETE | `verify:m3` (16/16 fixtures + 8/8 manual EXIF) |
| M4 — Quality assessment, LAB-L, 9 guards, QR/barcode | `3c124e9` | COMPLETE | `verify:m4` (21 fixtures, 4/4 QR/Code128 intact) |
| M4.1 — Internal-box cropping safety fix | `35246d6` | COMPLETE | `verify:m4.1` (8/8 internal-box fixtures) |
| M5 — Lazy `pdf-lib` PDF module & engine lifecycle | `e9ce0d6` | COMPLETE | `verify:m5` (8 cases, 7 PDFs rendered by `pdfjs-dist`) |
| M6 — React `<DocumentImprover />` & standalone demo | `6442eb2` | COMPLETE | `verify:m6` (UI, CSP, 320/360/390, 12 MP QR+Code128 PDF) |
| Demo CSP dev fix & StrictMode engine lifecycle | `a840f3b` | COMPLETE | Live Edge verified, zero blank screen |
| Decouple full-frame enhancement + Pass B trigger | `36b63b7` | COMPLETE | Superseded/refined by Scanner Redesign Phases 1–4 |
| Scanner P1 — Ranking fix, `fitLine`, texture-Otsu, GrabCut | `279540a` | COMPLETE | `real-notebook.jpg` cropped cleanly, `72/72` unit |
| Scanner P2 — `scan-clean` (Magic Color) & interior ROI stats | `1b8b6e1` | COMPLETE | Paper `169 → 243`, `inkΔ: 45 → 177`, `99.6%` faint retention |
| Scanner P3 — Conservative `cv.remap` curved-page dewarp | `64f67ba` | COMPLETE | Synthetic curved straightened (`minJac: 0.9996`), flat skipped |
| Scanner P4 — Real-world 6-panel benchmark harness | `a5b5a97` | COMPLETE | `scripts/run-real-benchmark.mjs` + gitignored `.tmp/real-benchmark/` |
| ID Card Support — Footer mask, semantic orientation, `id-safe` | `54af476` | COMPLETE | `270°` upright, `id-safe`, `leakedHandles: 0` |
| Dual Variants — Single-pass Normal + Enhanced + lazy PDF | `607dbed` | COMPLETE | Instant toggle (`0` OpenCV re-runs, `~50–60 ms` lazy PDF) |
| Full-res WhatsApp ID fixes + diagnostics + synthetic ID QR test | `e6bcf8f`, `d345d03` | COMPLETE | Raw `904×1280` ID → `1013×661` upright, `3/3` synthetic QR PASS |

## Pending / Blocked Phases
| Phase | Status | Dependency / Next Step |
|---|---|---|
| Phase 1/2 — Real-world held-out benchmark (14 categories) | PARTIAL | Add 15–30 consented/dummy/redacted photos into `.tmp/real-benchmark/held-out/<category>/` & run `npm run benchmark:real` |
| Phase 2 — Optional Tier 2 ML spike (`lcnet100` ~4.8 MB ONNX) | NOT STARTED | Conditional only if held-out real benchmark shows classical CV gaps; requires explicit owner approval |
| Phase 3 — Integration into `customer-web` & `shop-app` | BLOCKED | Confirm authoritative branch (`D:\printdrop` `release/v1.0` vs `D:\printdrop-review` `9fa34a5`) + Electron 22 `file://` asset loading & `'wasm-unsafe-eval'` CSP approval |
| Phase 4 — Cross-device physical testing (Electron 22, Android Chrome, iOS Safari 16.4+, Node 22 LTS CI) | NOT STARTED | Requires physical devices / Win 7–11 test VMs / Node 22 CI |
| Phase 6 — Animated UI redesign (stage-matched scan animations) | NOT STARTED | Deferred until owner manually approves scanning quality |
| Phase 7 / M7 — Package release & private GitHub push | NOT STARTED | On hold until engine + held-out validation + integration pass |

## Standalone DocPrep Studio Build (2026-12-26)
| Phase | Status | Evidence |
|---|---|---|
| Headless `@printhub/smart-tools/studio` modules (`src/studio/`) | COMPLETE | `npm run typecheck`, `npm run build`, `npm test` (`91/91`) |
| 6-tool `DocPrep Studio` web UI (`demo/src/`), light/dark, animations, responsive | COMPLETE | `scripts/verify-studio-browser.mjs` (all 6 tools, `0` CSP violations, `0` overflow `320`–`1280` px) |
| Handover documentation (`STANDALONE_SETUP.md`, `INTEGRATION_GUIDE.md`, `PUBLIC_API.md`, `FEATURE_STATUS.md`) | COMPLETE | All 4 created and aligned to actual exports |
| Isolated Vercel config (`vercel.json`) | PARTIAL | Config ready; `vercel` CLI not installed locally |
