import { isSmartToolsError, type ProcessingStage, type QualityResultStatus } from '../types.js';

export type CustomerStageLabel =
  | 'Preparing document'
  | 'Detecting document'
  | 'Improving readability'
  | 'Preparing PDF';

/**
 * Maps internal engine processing stages to real customer-facing stage labels.
 * Never fabricates progress percentages.
 */
export function getCustomerStageLabel(stage: ProcessingStage | null): CustomerStageLabel {
  switch (stage) {
    case 'detecting':
      return 'Detecting document';
    case 'enhancing':
      return 'Improving readability';
    case 'building-pdf':
      return 'Preparing PDF';
    case 'validating':
    case 'normalizing':
    case 'loading-engine':
    default:
      return 'Preparing document';
  }
}

export interface StatusPresentation {
  title: string;
  description: string;
  tone: 'positive' | 'neutral' | 'warning';
  acceptLabel: string;
}

/**
 * Neutral, customer-friendly copy for all four QualityResultStatus outcomes.
 * Never exposes internal diagnostic codes such as `NON_DOCUMENT_PHOTO`.
 */
export function getStatusPresentation(
  status: QualityResultStatus,
  cropApplied: boolean,
  enhancementApplied: boolean,
): StatusPresentation {
  switch (status) {
    case 'enhanced':
      if (cropApplied && enhancementApplied) {
        return {
          title: 'Document improved',
          description: 'Background was trimmed, perspective was straightened, and readability was improved.',
          tone: 'positive',
          acceptLabel: 'Use improved document',
        };
      }
      if (cropApplied) {
        return {
          title: 'Document straightened',
          description: 'Background was trimmed and perspective was straightened. Your original lighting and colours were kept.',
          tone: 'positive',
          acceptLabel: 'Use improved document',
        };
      }
      return {
        title: 'Document improved',
        description: 'Readability was improved while keeping your original framing.',
        tone: 'positive',
        acceptLabel: 'Use improved document',
      };
    case 'enhanced_no_crop':
      return {
        title: 'Readability improved',
        description: 'Lighting and readability were gently improved. No cropping was applied, so the full original framing is preserved.',
        tone: 'positive',
        acceptLabel: 'Use improved document',
      };
    case 'already_good':
      return {
        title: 'Already looks good',
        description: 'Your original document already looks clear and well balanced. No enhancement was needed.',
        tone: 'neutral',
        acceptLabel: 'Use original document',
      };
    case 'fallback_original':
      return {
        title: 'Original kept unchanged',
        description: 'We could not safely improve this document automatically, so your original file has been retained without changes.',
        tone: 'warning',
        acceptLabel: 'Use original document',
      };
  }
}

/**
 * Converts typed errors into clear, non-technical customer messages.
 */
export function getCustomerErrorMessage(error: unknown): string {
  if (!isSmartToolsError(error)) {
    return 'Something went wrong while processing this document. Your original file is unchanged.';
  }
  switch (error.code) {
    case 'ABORTED':
      return 'Processing was cancelled. Your original file is unchanged.';
    case 'UNSUPPORTED_CAPABILITY':
      return 'Smart enhancement is not available on this device or browser. You can continue with your original file.';
    case 'UNSUPPORTED_FORMAT':
      return 'Only JPEG and PNG photographs are supported. Please choose a JPG or PNG image.';
    case 'EMPTY_FILE':
      return 'The selected file is empty. Please choose another image.';
    case 'IMAGE_TOO_LARGE':
      return 'This image file is too large to process locally on this device.';
    case 'PIXEL_LIMIT_EXCEEDED':
      return 'This image resolution exceeds the safe local processing limit for this device.';
    case 'CORRUPT_IMAGE':
    case 'MALFORMED_SEGMENT':
    case 'INVALID_DIMENSIONS':
    case 'DECODE_FAILED':
      return 'This image could not be read cleanly. It may be corrupted or incomplete.';
    case 'PROCESSING_TIMEOUT':
      return 'Processing took too long on this device. Please try again or continue with your original file.';
    case 'MEMORY_LIMIT':
      return 'Not enough browser memory was available to improve this image. Your original file is unchanged.';
    case 'WASM_LOAD_FAILED':
      return 'The local document engine could not be loaded. Please check your connection to this app and try again.';
    default:
      return 'We could not finish improving this document. Your original file is unchanged.';
  }
}
