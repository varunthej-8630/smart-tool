export type ProcessingStage =
  | 'validating'
  | 'loading-engine'
  | 'normalizing'
  | 'detecting'
  | 'enhancing'
  | 'building-pdf';

/**
 * Four distinct quality-related outcomes when processing completes normally.
 * Cancellation, unsupported inputs, and runtime/processing failures MUST throw
 * `SmartToolsError` instead of being disguised as `fallback_original`.
 */
export type QualityResultStatus =
  | 'enhanced'
  | 'enhanced_no_crop'
  | 'already_good'
  | 'fallback_original';

export type ScanFilterMode = 'normal' | 'enhanced';

export type EnhancementProfileKind = 'none' | 'gentle-safe' | 'scan-clean' | 'id-safe';

export interface ScanVariantArtifact {
  /** True only when this variant represents a genuine processed output (cropped/oriented/enhanced). */
  available: boolean;
  blob: Blob;
  mimeType: SupportedMimeType;
  width: number;
  height: number;
  cropApplied: boolean;
  enhancementApplied: boolean;
  enhancementProfile: EnhancementProfileKind;
}

export type SupportedImageFormat = 'jpeg' | 'png';
export type SupportedMimeType = 'image/jpeg' | 'image/png';

/**
 * Existing PrintHub standard paper sizes plus explicit auto/fit modes.
 * Real-world physical document dimensions are never inferred from pixel aspect ratio.
 */
export type PrintHubPaperSize = 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal';
export type PdfPageMode = PrintHubPaperSize | 'auto' | 'fit';

export type SmartToolsWarningCode =
  | 'MIME_TYPE_MISMATCH'
  | 'EXTENSION_MISMATCH'
  | 'EXIF_MISSING'
  | 'EXIF_DUPLICATE_ORIENTATION'
  | 'EXIF_TRUNCATED_OR_INVALID'
  | 'ORIENTATION_UNVERIFIED'
  | 'PNG_TRANSPARENCY_FLATTENED'
  | 'LOW_CONFIDENCE_BOUNDARY'
  | 'MULTIPLE_DOCUMENTS_DETECTED'
  | 'INCOMPLETE_DOCUMENT_DETECTED'
  | 'NON_DOCUMENT_PHOTO'
  | 'DOCUMENT_TOO_SMALL'
  | 'EXTREME_PERSPECTIVE'
  | 'SEVERE_BLUR'
  | 'DARK_SCENE'
  | 'FULL_FRAME_SKIPPED_CROP'
  | 'ENHANCEMENT_SKIPPED_QUALITY_GUARD'
  | 'PDF_SOFT_TARGET_EXCEEDED';

export interface SmartToolsWarning {
  code: SmartToolsWarningCode;
  severity: 'info' | 'warning';
  message: string;
}

export type SmartToolsErrorCategory = 'cancelled' | 'unsupported' | 'validation' | 'processing';

export type SmartToolsErrorCode =
  | 'ABORTED'
  | 'UNSUPPORTED_CAPABILITY'
  | 'UNSUPPORTED_FORMAT'
  | 'EMPTY_FILE'
  | 'CORRUPT_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'PIXEL_LIMIT_EXCEEDED'
  | 'INVALID_DIMENSIONS'
  | 'MALFORMED_SEGMENT'
  | 'DECODE_FAILED'
  | 'ORIENTATION_ERROR'
  | 'WASM_LOAD_FAILED'
  | 'PROCESSING_TIMEOUT'
  | 'MEMORY_LIMIT'
  | 'WORKER_ERROR';

export class SmartToolsError extends Error {
  public readonly code: SmartToolsErrorCode;
  public readonly category: SmartToolsErrorCategory;
  public readonly details?: Record<string, unknown>;
  public readonly cause?: unknown;

  constructor(
    code: SmartToolsErrorCode,
    category: SmartToolsErrorCategory,
    message: string,
    options?: { cause?: unknown; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = 'SmartToolsError';
    this.code = code;
    this.category = category;
    this.details = options?.details;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export function isSmartToolsError(value: unknown): value is SmartToolsError {
  return value instanceof SmartToolsError;
}

/**
 * Matches the actual pinned @techstark/opencv-js@4.12.0-release.1 distribution:
 * a single self-contained `opencv.js` containing inline base64-encoded WebAssembly
 * (no separate `.wasm` file).
 */
export interface SmartToolsAssets {
  /** Self-hosted URL pointing to the CSP-safe patched `assets/opencv.js`. */
  opencvJsUrl: string;
  /** Optional custom worker URL if the host bundles the worker separately. */
  workerUrl?: string;
}

export interface ValidationLimits {
  /** Provisional default: 20 MiB. */
  maxFileSizeBytes?: number;
  /** Provisional default: 16 MP (mobile). */
  maxMobilePixels?: number;
  /** Provisional default: 32 MP (desktop). */
  maxDesktopPixels?: number;
  /** Maximum single dimension (width or height). Default: 10_000 px. */
  maxDimensionPx?: number;
  /** Optional override to explicitly force mobile or desktop pixel limit. */
  deviceClass?: 'mobile' | 'desktop';
  /** Maximum JPEG header bytes scanned before rejecting runaway metadata. Default: 2 MiB. */
  maxHeaderScanBytes?: number;
}

export interface SmartToolsEngineConfig {
  assets: SmartToolsAssets;
  limits?: ValidationLimits;
  /** Detection proxy maximum long edge. Default: 1024 px. */
  detectionProxyMaxEdge?: number;
  /** Working image maximum long edge. Default: 2480 px. */
  workingMaxEdge?: number;
  /** Provisional boundary confidence threshold. Default: 0.65. */
  confidenceThreshold?: number;
  /** Processing timeout in ms. Default: 20_000. */
  timeoutMs?: number;
  /** Idle worker termination delay in ms to release WASM heap. Default: 60_000 (0 disables). */
  idleTerminateMs?: number;
}

export interface PdfOptions {
  /** Whether to generate a PDF when processing succeeds. Default: true. */
  enabled?: boolean;
  /**
   * Default standalone paper size is `'A4'`.
   * Host-selected paper size takes precedence via `hostPaperSize`.
   */
  pageMode?: PdfPageMode;
  /** Optional host-selected PrintHub paper size (takes precedence over `pageMode`). */
  hostPaperSize?: PrintHubPaperSize;
  /** Printable margin in PDF points. Default: 18 pt (~6.35 mm). */
  marginPt?: number;
  /** JPEG encoding quality target. Readability takes priority over size. Default: 0.85. */
  jpegQuality?: number;
  /** Soft target size in bytes (never degrades below readable floor). Default: 1_500_000. */
  targetMaxBytes?: number;
  /** Whether to generate a PDF when status is `fallback_original`. Default: false. */
  generatePdfOnFallback?: boolean;
}

export interface ImproveOptions {
  pdf?: PdfOptions;
  signal?: AbortSignal;
  onProgress?: (stage: ProcessingStage, percent: number) => void;
  /** Inward crop inset in pixels. Default: 0 (no inward cropping by default). */
  insetPx?: number;
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface ConfidenceReport {
  overall: number;
  boundaryScore: number;
  areaRatio: number;
  cornerAngleValid: boolean;
  contrastScore: number;
  sharpnessBefore: number;
  sharpnessAfter: number;
  cropApplied: boolean;
  enhancementApplied: boolean;
}

export interface PdfMetadataSummary {
  pdfBytes: number;
  imageBytes: number;
  compressionMethod: 'jpeg' | 'png' | 'passthrough-jpeg' | 'passthrough-png';
  jpegQualityUsed: number | null;
  exceededSoftTarget: boolean;
  paperSizeLabel: string;
  orientation: 'portrait' | 'landscape';
  pageWidthPt: number;
  pageHeightPt: number;
  marginPt: number;
  placedWidthPt: number;
  placedHeightPt: number;
  effectiveDpiX: number;
  effectiveDpiY: number;
  upscalingPrevented: boolean;
}

export interface EngineDiagnosticsSummary {
  buildTag: string;
  boundaryOutcome: string;
  selectedPass: string | null;
  heuristicConfidence: number;
  areaRatio: number;
  candidateCount: number;
  passesExecuted: string[];
  rejectionReason: string | null;
  orientation: {
    applied: boolean;
    rotationDeg: 0 | 90 | 180 | 270;
    axis: 'horizontal' | 'vertical' | 'ambiguous';
    rawAxisRatio: number;
    smearAxisRatio: number;
    uprightConfidence: 'high' | 'medium' | 'low';
    orientationUncertain: boolean;
    reason: string;
  } | null;
  dewarp: {
    applied: boolean;
    bowRatio: number;
    supportingCurves: number;
    minJacobianY: number;
    skipReason: string | null;
  } | null;
  enhancementProfile: EnhancementProfileKind;
  enhancementApplied: boolean;
  revertedByGuard: boolean;
  guardViolations: string[];
}

export interface ImproveResult {
  status: QualityResultStatus;
  /** Always preserved reference to the untouched caller-supplied File or Blob. */
  originalFile: File | Blob;
  previewBlob: Blob;
  previewMimeType: SupportedMimeType;
  previewWidth: number;
  previewHeight: number;
  pdfBlob: Blob | null;
  pdfPageCount: number;
  pdfMeta: PdfMetadataSummary | null;
  /** Single-pass dual scan outputs sharing identical rectified geometry. */
  variants?: {
    normal: ScanVariantArtifact | null;
    enhanced: ScanVariantArtifact | null;
  };
  /** Active filter represented by `previewBlob`/`pdfBlob`. */
  selectedFilter?: ScanFilterMode;
  /** Enhancement profile selected automatically for the Enhanced variant. */
  enhancementProfile?: EnhancementProfileKind;
  /** Optional developer diagnostics explaining geometry, orientation, and fallback decisions. */
  diagnostics?: EngineDiagnosticsSummary;
  detectedQuad: NormalizedPoint[] | null;
  confidence: ConfidenceReport;
  warnings: SmartToolsWarning[];
  timingsMs: {
    total: number;
    validate: number;
    normalize: number;
    load: number;
    process: number;
    pdf: number;
  };
}

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ExifParseResult {
  orientation: ExifOrientation;
  found: boolean;
  endianness: 'little' | 'big' | null;
  hasDuplicateOrientation: boolean;
  warnings: SmartToolsWarning[];
}

export interface ValidatedImageMetadata {
  format: SupportedImageFormat;
  mimeType: SupportedMimeType;
  fileSizeBytes: number;
  width: number;
  height: number;
  pixelCount: number;
  orientedWidth: number;
  orientedHeight: number;
  exif: ExifParseResult;
  pngHasAlphaChannel: boolean;
  maxAllowedPixels: number;
  warnings: SmartToolsWarning[];
}

export interface PreparedImageBuffer {
  width: number;
  height: number;
  /** RGBA pixel data (`width * height * 4` bytes). */
  rgba: Uint8ClampedArray;
}

export interface ImagePreparationOptions {
  limits?: ValidationLimits;
  /** Maximum long edge for the detection proxy. Default: 1024 px. */
  proxyMaxEdge?: number;
  /** Maximum long edge for the working buffer. Default: 2480 px. */
  workingMaxEdge?: number;
  /** Abort signal for clean cancellation. */
  signal?: AbortSignal;
  /** Optional explicit background fill for PNG transparency. Default: '#ffffff'. */
  transparentBackground?: string;
}

export interface ImagePreparationResult {
  /** Always preserved reference to the caller's original File or Blob. */
  originalFile: File | Blob;
  metadata: ValidatedImageMetadata;
  /** Oriented working buffer (never upscaled, aspect ratio preserved, max edge <= 2480). */
  working: PreparedImageBuffer;
  /** Oriented detection proxy (never upscaled, aspect ratio preserved, max edge <= 1024). */
  proxy: PreparedImageBuffer;
  /** Method used to guarantee accurate EXIF orientation without double rotation. */
  orientationMethod: 'manual-from-raw' | 'browser-from-image' | 'none-needed' | 'unverified';
  /** Whether transparent pixels were composited onto white. */
  flattenedTransparency: boolean;
  warnings: SmartToolsWarning[];
}
