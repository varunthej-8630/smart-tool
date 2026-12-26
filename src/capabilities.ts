export interface RuntimeCapabilities {
  supported: boolean;
  hasWorker: boolean;
  hasWebAssembly: boolean;
  hasOffscreenCanvas2D: boolean;
  hasConvertToBlob: boolean;
  hasCreateImageBitmap: boolean;
  reasons: string[];
  /**
   * Provisional conservative input pixel limit based on coarse device heuristic.
   * Subject to calibration on physical mobile and desktop devices.
   */
  provisionalMaxInputPixels: number;
  deviceClass: 'mobile' | 'desktop';
}

export const PROVISIONAL_MOBILE_MAX_PIXELS = 16_000_000;
export const PROVISIONAL_DESKTOP_MAX_PIXELS = 32_000_000;

export function detectDeviceClass(): 'mobile' | 'desktop' {
  if (typeof navigator === 'undefined') {
    return 'desktop';
  }
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  // iPadOS 13+ often reports Macintosh UA with multi-touch points.
  const isIpadDesktopUa =
    /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  return isMobileUa || isIpadDesktopUa ? 'mobile' : 'desktop';
}

/**
 * Runtime capability detection for PrintHub Smart Tools V1 targets:
 * - iOS Safari 16.4+
 * - Compatible Android Chrome
 * - Electron 22 (Chromium 108)
 *
 * Unsupported devices must continue using the ordinary PrintHub workflow.
 */
export function detectRuntimeCapabilities(): RuntimeCapabilities {
  const reasons: string[] = [];

  const hasWorker = typeof Worker === 'function';
  if (!hasWorker) {
    reasons.push('Web Workers are not available in this environment.');
  }

  const hasWebAssembly =
    typeof WebAssembly === 'object' &&
    typeof WebAssembly.compile === 'function' &&
    typeof WebAssembly.instantiate === 'function';
  if (!hasWebAssembly) {
    reasons.push('WebAssembly is not available in this environment.');
  }

  let hasOffscreenCanvas2D = false;
  let hasConvertToBlob = false;
  if (typeof OffscreenCanvas === 'function') {
    try {
      const probe = new OffscreenCanvas(1, 1);
      hasOffscreenCanvas2D = probe.getContext('2d') !== null;
      hasConvertToBlob = typeof probe.convertToBlob === 'function';
      probe.width = 0;
      probe.height = 0;
    } catch {
      hasOffscreenCanvas2D = false;
      hasConvertToBlob = false;
    }
  }
  if (!hasOffscreenCanvas2D || !hasConvertToBlob) {
    reasons.push('OffscreenCanvas 2D with convertToBlob() is required (iOS Safari 16.4+, Chromium 108+).');
  }

  const hasCreateImageBitmap = typeof createImageBitmap === 'function';
  if (!hasCreateImageBitmap) {
    reasons.push('createImageBitmap() is not available in this environment.');
  }

  const deviceClass = detectDeviceClass();
  return {
    supported: reasons.length === 0,
    hasWorker,
    hasWebAssembly,
    hasOffscreenCanvas2D,
    hasConvertToBlob,
    hasCreateImageBitmap,
    reasons,
    provisionalMaxInputPixels:
      deviceClass === 'mobile' ? PROVISIONAL_MOBILE_MAX_PIXELS : PROVISIONAL_DESKTOP_MAX_PIXELS,
    deviceClass,
  };
}
