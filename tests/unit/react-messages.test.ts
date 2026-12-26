import { describe, expect, it } from 'vitest';
import { SmartToolsError } from '../../src/index.js';
import {
  getCustomerErrorMessage,
  getCustomerStageLabel,
  getStatusPresentation,
} from '../../src/react/messages.js';

describe('React customer-friendly messaging (M6)', () => {
  it('maps real processing stages cleanly without percentages', () => {
    expect(getCustomerStageLabel('validating')).toBe('Preparing document');
    expect(getCustomerStageLabel('normalizing')).toBe('Preparing document');
    expect(getCustomerStageLabel('loading-engine')).toBe('Preparing document');
    expect(getCustomerStageLabel('detecting')).toBe('Detecting document');
    expect(getCustomerStageLabel('enhancing')).toBe('Improving readability');
    expect(getCustomerStageLabel('building-pdf')).toBe('Preparing PDF');
  });

  it('handles all four QualityResultStatus outcomes truthfully without internal codes', () => {
    const enhanced = getStatusPresentation('enhanced', true, true);
    expect(enhanced.title).toBe('Document improved');
    expect(enhanced.acceptLabel).toBe('Use improved document');

    const enhancedNoCrop = getStatusPresentation('enhanced_no_crop', false, true);
    expect(enhancedNoCrop.description.toLowerCase()).toContain('no cropping');

    const alreadyGood = getStatusPresentation('already_good', false, false);
    expect(alreadyGood.title).toBe('Already looks good');
    expect(alreadyGood.description.toLowerCase()).toContain('no enhancement');

    const fallback = getStatusPresentation('fallback_original', false, false);
    expect(fallback.title).toBe('Original kept unchanged');
    expect(fallback.description).not.toContain('NON_DOCUMENT_PHOTO');
    expect(fallback.description).not.toContain('LOW_CONFIDENCE');
  });

  it('returns neutral messages for distinct typed errors', () => {
    expect(
      getCustomerErrorMessage(new SmartToolsError('ABORTED', 'cancelled', 'aborted')),
    ).toContain('cancelled');
    expect(
      getCustomerErrorMessage(new SmartToolsError('UNSUPPORTED_FORMAT', 'unsupported', 'bad')),
    ).toContain('JPEG and PNG');
    expect(
      getCustomerErrorMessage(new SmartToolsError('PROCESSING_TIMEOUT', 'processing', 'timeout')),
    ).toContain('too long');
    expect(
      getCustomerErrorMessage(new SmartToolsError('IMAGE_TOO_LARGE', 'validation', 'big')),
    ).toContain('too large');
  });
});
