# Decisions Log

| ID | Date | Decision | Rationale / Must Not Change Without Approval |
|---|---|---|---|
| ST-D1 | 2026-12-26 | Package name `@printhub/smart-tools`, independent repo at `D:\printhub-smart-tools` | Decoupled from PrintHub auth, pricing, consent, storage, and print queues. Never modify OneDrive backup (`C:\Users\VARUN THEJ\OneDrive\Desktop\Aitoolprint`). |
| ST-D2 | 2026-12-26 | Target iOS Safari 16.4+, compatible Android Chrome, Electron `22.3.27` (Chromium 108) | Legacy/unsupported devices retain ordinary PrintHub upload flow via runtime capability detection. |
| ST-D3 | 2026-12-26 | Self-hosted patched `@techstark/opencv-js@4.12.0-release.1` (5 exact-match CSP patches) | Single JS with inline base64 WASM. Do NOT enable `'unsafe-eval'`, `data:` in `connect-src`, disabled web security, or CDN/external processing. |
| ST-D4 | 2026-12-26 | Lazy-load OpenCV worker and `pdf-lib@1.17.1` only after explicit user action | Zero automatic processing on upload, zero OpenCV download before click, zero automatic printing or original overwrite. |
| ST-D5 | 2026-12-26 | A4 default PDF paper size, host-selected paper size precedence, `generatePdfOnFallback: false`, soft `1.5 MB` target | Prioritizes readable print quality over aggressive compression. Never infer physical dimensions (e.g. ID-1 size) from pixel aspect ratio. |
| ST-D6 | 2026-12-26 | Preserve M4.1 internal-box cropping protection (`isSuspiciousInternalBox`) | Never lower safety thresholds to inflate crop counts; exclude artificial scanner-app white header/footer strips instead (`d345d03`). |
| ST-D7 | 2026-12-26 | Option A approved first: upgraded classical OpenCV scanner (no new runtime deps / no ONNX models) | Phase 5 ML (`lcnet100` ~4.8 MB) requires separate explicit approval after held-out classical benchmark results. |
| ST-D8 | 2026-12-26 | Single-pass geometry producing exactly two filters: **Normal** and **Enhanced** (plus separate **Keep original**) | Localization/warp/orientation/dewarp run once; filter toggle never reruns OpenCV; PDF built lazily from selected variant. |
| ST-D9 | 2026-12-26 | Dedicated `id-safe` profile for photographic/ID cards vs `scan-clean` for white/ruled paper | Prevents blowing out portraits, glossy lamination reflections, fabric texture, emblems, tricolor, and QR codes. |
| ST-D10 | 2026-12-26 | Honest `ORIENTATION_UNVERIFIED` warning on heuristic sideways rotations | Without OCR, 0°-vs-180° upright polarity cannot be guaranteed universally; never silently pretend certainty. |
| ST-D11 | 2026-12-26 | Zero real customer documents / ID cards / private screenshots in Git | Keep all private test photos strictly inside gitignored `.tmp/real-benchmark/private/`. Use synthetic zero-PII fixtures in committed tests. |
| ST-D12 | 2026-12-26 | Hold PrintHub repo integration (`D:\printdrop` vs `D:\printdrop-review`) until owner confirms branch authority | Both repos exist with diverged histories (`release/v1.0` vs detached `9fa34a5`). Never modify blindly. |
