# Public API Reference — `@printhub/smart-tools`

## 1. Core Entrypoint (`@printhub/smart-tools`)

- `createSmartToolsEngine(config: SmartToolsEngineConfig): SmartToolsEngine`
  - `improveDocument(file: File | Blob, options?: ImproveOptions): Promise<ImproveResult>`
  - `buildPdfFromVariant(variant: ScanVariantArtifact, options?: PdfOptions): Promise<{ pdfBlob: Blob; pdfMeta: PdfMetadata }>`
  - `cancel(): void`
  - `dispose(): void`
- `detectRuntimeCapabilities(): RuntimeCapabilities`
- `validateImageInput(file: File | Blob, limits?: InputLimits): Promise<ValidatedImageInfo>`
- `parseJpegExifOrientation(bytes: Uint8Array): ExifParseResult`
- `SmartToolsError` (typed error categories: `'unsupported' | 'cancelled' | 'processing' | 'timeout'`)

### Key Result Statuses (`ImproveResult.status`)
- `'enhanced'` — Cropped/rectified (or geometry-corrected) and safely enhanced.
- `'enhanced_no_crop'` — Boundary uncertain; full-frame readability safely improved without cropping.
- `'already_good'` — Document already clean; no material transformation needed.
- `'fallback_original'` — Safe fallback; original bytes retained unchanged.

### Single-Pass Dual Variants (`ImproveResult.variants`)
- `variants.normal` — Cropped/straightened geometry with original appearance preserved.
- `variants.enhanced` — Identical geometry with document-aware enhancement (`scan-clean`, `id-safe`, or `gentle-photo`).
- Switching between `normal` and `enhanced` and calling `engine.buildPdfFromVariant()` performs **zero** OpenCV re-runs.

---

## 2. PDF Entrypoint (`@printhub/smart-tools/pdf`)

- `PAPER_SIZES_PT` (`A4`, `A3`, `Letter`, `Legal`, etc.)
- `DEFAULT_PDF_MARGIN_PT` (`18`)
- `resolvePdfPageMode(...)`
- `computePdfPageLayout(...)`
- `isLowColorLineArtRgba(...)`
- `buildPrintReadyPdf(...)`

---

## 3. React Entrypoint (`@printhub/smart-tools/react`)

- `<DocumentImprover file engine paperSize? onResult? onAccept? onKeepOriginal? />`
- Stylesheet: `@printhub/smart-tools/react/styles.css`
- Re-exported types: `DocumentImproverProps`, `EnhancementProfileKind`, `ScanFilterMode`, `ScanVariantArtifact`

---

## 4. Studio Entrypoint (`@printhub/smart-tools/studio`)

### Print Layout (`print-layout.ts`)
- `MM_TO_PT`, `STUDIO_PAPER_SIZES_PT`
- `resolvePageDimensions(paperSize, orientation, options?)`
- `fitRectCentered(contentW, contentH, box, options?)`
- `getCollageGrid(preset, isLandscape)` — supports `2, 4, 6, 8, 9, 12`
- `computeCoverCrop(srcW, srcH, targetW, targetH)`
- `hexToRgbUnit(hex)`
- `drawCutGuides(page, rgbFn, rect, tickLen?)`
- `parsePageRangeList(input, maxPage)`

### PDF Optimizer (`pdf-optimizer.ts`)
- `analyzePdfForOptimization(pdfBytes: Uint8Array, fileName?: string): Promise<PdfAnalysisReport>`
- `optimizePdfBytes(pdfBytes: Uint8Array, profile: 'small' | 'balanced' | 'print', options?: { allowSignedDerivative?: boolean }): Promise<PdfOptimizeResult>`
  - Never rasterizes entire pages.
  - Preserves text/vectors/page sizes.
  - Blocks silent modification of signed PDFs unless `allowSignedDerivative: true`, labeling the output as a derivative copy.

### Signature Validator (`pdf-signatures.ts`)
- `validatePdfSignatures(pdfBytes: Uint8Array, fileName?: string): Promise<SignatureValidationReport>`
  - Read-only `ByteRange` + ASN.1 DER/CMS + Web Crypto (`RSASSA-PKCS1-v1_5`) inspection.
  - Honest statuses: `'valid_trusted' | 'valid_untrusted' | 'invalid' | 'modified' | 'unable_to_verify' | 'no_signatures'`.
  - Offline verification never sets `trustEstablished: true` without an explicit root trust store and never checks CRL/OCSP revocation.

### ID Copy Maker (`id-copy.ts`)
- `buildIdCopyPdf(front, back, options: IdCopyExportOptions): Promise<IdCopyBuildResult>`
  - Layouts: `'side-by-side' | 'vertical' | 'front-only' | 'back-only'`, `copies: 1–4`, paper sizes, borders, and cut guides.

### Photo Collage Sheet (`photo-collage.ts`)
- `buildPhotoCollagePdf(photos: readonly CollagePhotoInput[], options: CollageOptions): Promise<CollageBuildResult>`
  - Presets: `2 | 4 | 6 | 8 | 9 | 12`, `fitMode: 'fit' | 'crop'`, multi-page overflow, margins/spacing/borders/cut guides.

### PDF Utilities (`pdf-utilities.ts`)
- `inspectPdfPages(pdfBytes: Uint8Array, sourceIndex?: number): Promise<PdfPageDescriptor[]>`
- `mergePdfBytes(sources: readonly Uint8Array[]): Promise<PdfMergeResult>`
- `rebuildPdfFromPlan(sources, plan): Promise<PdfMergeResult>` — extract, reorder, rotate, delete.
- `extractPdfRange(pdfBytes: Uint8Array, rangeText: string): Promise<PdfMergeResult>`
- `splitPdfByRanges(pdfBytes: Uint8Array, rangeText: string): Promise<Array<{ label: string; result: PdfMergeResult }>>`
- `imagesToPdf(images, options?): Promise<PdfMergeResult>`
