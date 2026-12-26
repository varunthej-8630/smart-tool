export {
  buildPrintReadyPdf,
  encodeRgbaForPdf,
  isLowColorLineArtRgba,
  type BuiltPdfResult,
  type EncodeCandidateOptions,
  type PdfCompressionMethod,
} from './build-pdf.js';

export {
  computePdfPageLayout,
  DEFAULT_PDF_JPEG_QUALITY,
  DEFAULT_PDF_MARGIN_PT,
  DEFAULT_PDF_SOFT_TARGET_BYTES,
  MIN_PDF_JPEG_QUALITY,
  PAPER_SIZES_PT,
  resolvePdfPageMode,
  type PdfLayoutResult,
} from './layout.js';
