import { describe, expect, it } from 'vitest';
import {
  detectRuntimeCapabilities,
  PROVISIONAL_DESKTOP_MAX_PIXELS,
  PROVISIONAL_MOBILE_MAX_PIXELS,
} from '../../src/capabilities.js';

describe('detectRuntimeCapabilities (Node environment)', () => {
  it('reports unsupported cleanly when browser APIs are absent', () => {
    const caps = detectRuntimeCapabilities();
    expect(caps.supported).toBe(false);
    expect(caps.hasWorker).toBe(false);
    expect(caps.hasOffscreenCanvas2D).toBe(false);
    expect(caps.reasons.length).toBeGreaterThan(0);
    expect(caps.provisionalMaxInputPixels).toBe(PROVISIONAL_DESKTOP_MAX_PIXELS);
    expect(PROVISIONAL_MOBILE_MAX_PIXELS).toBe(16_000_000);
    expect(PROVISIONAL_DESKTOP_MAX_PIXELS).toBe(32_000_000);
  });
});
