export {
  detectDeviceClass,
  detectRuntimeCapabilities,
  PROVISIONAL_DESKTOP_MAX_PIXELS,
  PROVISIONAL_MOBILE_MAX_PIXELS,
  type RuntimeCapabilities,
} from './capabilities.js';

export {
  applyExifOrientationToRgba,
  buildExifApp1Segment,
  getExifTransform,
  injectExifOrientationIntoJpeg,
  parseJpegExifOrientation,
  type ExifTransform,
} from './exif.js';

export {
  areSamePhysicalPage,
  computeCandidateHeuristicScore,
  computeInteriorAngles,
  computeOppositeSideRatio,
  computePerspectiveOutputSize,
  computeQuadBboxIoU,
  computeQuadCornerRmse,
  countBoundaryTouches,
  distance,
  isAlreadyAlignedQuad,
  isConvexQuad,
  isFullFrameQuad,
  isPointInsidePolygon,
  isQuadMostlyContainedIn,
  isSelfIntersectingQuad,
  mapQuadFromProxyToWorking,
  normalizeQuad,
  orderQuadCorners,
  polygonArea,
  quadBoundingBox,
  selectBestBoundaryCandidate,
  type BoundaryOutcome,
  type BoundarySelectionContext,
  type BoundarySelectionResult,
  type CandidateMetrics,
  type Point2D,
  type Quad,
} from './geometry.js';

export {
  createBoundaryWorkerClient,
  type BoundaryDetectionRunResult,
  type BoundaryWorkerClient,
  type BoundaryWorkerClientOptions,
  type ProcessDocumentRunResult,
} from './geometry-client.js';

export {
  assessImageQuality,
  checkEnhancementQualityGuards,
  DEFAULT_ENHANCE_THRESHOLDS,
  evaluateEnhancementPlan,
  isEligibleForFullFrameEnhancement,
  resolveQualityResultStatus,
  type EnhancementGuardResult,
  type EnhancementGuardViolation,
  type EnhancementPlan,
  type FullFrameEligibility,
  type QualityMetrics,
} from './quality.js';

export {
  compositeRgbaOntoWhite,
  computeScaledDimensions,
  DEFAULT_PROXY_MAX_EDGE,
  DEFAULT_WORKING_MAX_EDGE,
  hasTransparentPixels,
  prepareImageForProcessing,
  resetBrowserExifProbeCache,
} from './image-prep.js';

export {
  createSmartToolsEngine,
  DEFAULT_ENGINE_TIMEOUT_MS,
  DEFAULT_IDLE_TERMINATE_MS,
  type SmartToolsEngine,
} from './engine.js';

export {
  isSmartToolsError,
  SmartToolsError,
  type ConfidenceReport,
  type ExifOrientation,
  type ExifParseResult,
  type ImagePreparationOptions,
  type ImagePreparationResult,
  type ImproveOptions,
  type ImproveResult,
  type NormalizedPoint,
  type PdfMetadataSummary,
  type PdfOptions,
  type PdfPageMode,
  type PreparedImageBuffer,
  type PrintHubPaperSize,
  type ProcessingStage,
  type QualityResultStatus,
  type SmartToolsAssets,
  type SmartToolsEngineConfig,
  type SmartToolsErrorCategory,
  type SmartToolsErrorCode,
  type SmartToolsWarning,
  type SmartToolsWarningCode,
  type SupportedImageFormat,
  type SupportedMimeType,
  type ValidatedImageMetadata,
  type ValidationLimits,
} from './types.js';

export {
  DEFAULT_MAX_DIMENSION_PX,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  DEFAULT_MAX_HEADER_SCAN_BYTES,
  detectImageFormatFromMagicBytes,
  parseJpegHeader,
  parsePngHeader,
  resolveValidationLimits,
  validateImageBytes,
  validateImageInput,
  type ResolvedValidationLimits,
} from './validation.js';

export { createMatScope, withMatScope, type DisposableCvObject, type MatScope } from './worker/mat-guard.js';

// Retained Milestone 1 compatibility spike API.
export {
  createOpenCvSpikeClient,
  type OpenCvSpikeClient,
  type OpenCvSpikeOptions,
  type OpenCvSpikeResult,
  type OpenCvSymbolCheck,
} from './spike-client.js';
