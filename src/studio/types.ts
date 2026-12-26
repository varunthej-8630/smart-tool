export type StudioPaperSize = 'A4' | 'A3' | 'Letter' | 'Legal' | 'Custom';
export type StudioOrientation = 'portrait' | 'landscape' | 'auto';

export interface StudioPageDimensions {
  widthPt: number;
  heightPt: number;
  label: string;
}

export interface StudioLayoutConfig {
  paperSize: StudioPaperSize;
  customWidthMm?: number;
  customHeightMm?: number;
  orientation: StudioOrientation;
  marginPt: number;
  spacingPt: number;
  backgroundHex?: string;
  showBorder?: boolean;
  showCutGuides?: boolean;
}

export interface PlacedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PdfOptimizeProfile = 'small' | 'balanced' | 'print';

export interface PdfImageInspection {
  refKey: string;
  pageNumbers: number[];
  width: number;
  height: number;
  bytes: number;
  filter: string;
  colorSpace: string;
  estimatedDpi: number | null;
}

export interface PdfAnalysisReport {
  fileName: string;
  fileSizeBytes: number;
  pageCount: number;
  pages: Array<{ pageNumber: number; widthPt: number; heightPt: number; rotation: number }>;
  imageCount: number;
  totalImageBytes: number;
  images: PdfImageInspection[];
  hasSignatures: boolean;
  signatureFieldCount: number;
  canOptimizeMeaningfully: boolean;
  notes: string[];
}

export interface PdfOptimizeResult {
  pdfBytes: Uint8Array;
  pdfBlob: Blob;
  profile: PdfOptimizeProfile;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  reductionPct: number;
  pageCount: number;
  imagesInspected: number;
  imagesRecompressed: number;
  imagesSkipped: number;
  wasSigned: boolean;
  isDerivativeCopy: boolean;
  warnings: string[];
  durationMs: number;
}

export type SignatureStatus =
  | 'valid_trusted'
  | 'valid_untrusted'
  | 'invalid'
  | 'modified'
  | 'unable_to_verify';

export interface SignatureFieldReport {
  fieldName: string;
  status: SignatureStatus;
  statusLabel: string;
  signerName: string | null;
  issuerName: string | null;
  serialNumberHex: string | null;
  signingTime: string | null;
  certNotBefore: string | null;
  certNotAfter: string | null;
  isExpired: boolean;
  digestAlgorithm: string | null;
  signatureAlgorithm: string | null;
  byteRange: [number, number, number, number] | null;
  coversWholeDocument: boolean;
  cryptographicallyValid: boolean | null;
  trustEstablished: boolean;
  reason: string | null;
  location: string | null;
  details: string[];
}

export interface SignatureValidationReport {
  fileName: string;
  fileSizeBytes: number;
  signatureCount: number;
  visibleSignatureHint: boolean;
  overallStatus: SignatureStatus | 'no_signatures';
  signatures: SignatureFieldReport[];
  limitations: string[];
  durationMs: number;
}

export type IdCopyLayoutMode = 'side-by-side' | 'vertical' | 'front-only' | 'back-only';

export interface IdCopyExportOptions extends Partial<StudioLayoutConfig> {
  layout: IdCopyLayoutMode;
  copies: number;
}

export type CollagePreset = 2 | 4 | 6 | 8 | 9 | 12;
export type CollageFitMode = 'fit' | 'crop';

export interface CollageOptions extends Partial<StudioLayoutConfig> {
  preset: CollagePreset;
  fitMode: CollageFitMode;
}

export interface CollagePhotoInput {
  id: string;
  name: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
}

export interface PdfPageDescriptor {
  sourceIndex: number;
  pageNumber: number; // 1-indexed inside its source PDF
  rotationDeg: number; // additional clockwise rotation 0|90|180|270
  widthPt: number;
  heightPt: number;
}
