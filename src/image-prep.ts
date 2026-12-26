import { detectRuntimeCapabilities } from './capabilities.js';
import { getExifTransform, injectExifOrientationIntoJpeg } from './exif.js';
import {
  SmartToolsError,
  type ExifOrientation,
  type ImagePreparationOptions,
  type ImagePreparationResult,
  type PreparedImageBuffer,
  type SmartToolsWarning,
} from './types.js';
import { validateImageInput } from './validation.js';

export const DEFAULT_PROXY_MAX_EDGE = 1024;
export const DEFAULT_WORKING_MAX_EDGE = 2480;

/**
 * Computes aspect-ratio-preserving target dimensions capped at `maxLongEdge`.
 * Never upscales smaller inputs.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxLongEdge: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    throw new SmartToolsError(
      'INVALID_DIMENSIONS',
      'validation',
      `Cannot scale non-positive dimensions (${width}x${height}).`,
    );
  }
  if (maxLongEdge <= 0) {
    throw new SmartToolsError(
      'INVALID_DIMENSIONS',
      'validation',
      `maxLongEdge must be positive (got ${maxLongEdge}).`,
    );
  }
  const longEdge = Math.max(width, height);
  if (longEdge <= maxLongEdge) {
    return { width, height };
  }
  const scale = maxLongEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Checks whether an RGBA pixel buffer contains any non-opaque pixel (`alpha < 255`).
 */
export function hasTransparentPixels(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i]! < 255) return true;
  }
  return false;
}

/**
 * Composites RGBA pixels onto an opaque white background (#FFFFFF) in place.
 */
export function compositeRgbaOntoWhite(rgba: Uint8ClampedArray): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a === 255) continue;
    if (a === 0) {
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
      rgba[i + 3] = 255;
      continue;
    }
    const alpha = a / 255;
    const inv = 1 - alpha;
    rgba[i] = Math.round(rgba[i]! * alpha + 255 * inv);
    rgba[i + 1] = Math.round(rgba[i + 1]! * alpha + 255 * inv);
    rgba[i + 2] = Math.round(rgba[i + 2]! * alpha + 255 * inv);
    rgba[i + 3] = 255;
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new SmartToolsError('ABORTED', 'cancelled', 'Document preparation was cancelled.');
  }
}

function releaseCanvas(canvas: HTMLCanvasElement | OffscreenCanvas | null): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore release errors during cleanup.
  }
}

function createWorkingCanvas(
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas === 'function') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  throw new SmartToolsError(
    'UNSUPPORTED_CAPABILITY',
    'unsupported',
    'No Canvas implementation available in this environment.',
  );
}

function get2dContext(
  canvas: OffscreenCanvas | HTMLCanvasElement,
): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null;
  if (!ctx) {
    throw new SmartToolsError(
      'MEMORY_LIMIT',
      'processing',
      'Could not acquire a 2D canvas context (device memory limit may have been reached).',
    );
  }
  return ctx;
}

type BrowserDecodeMode = 'none-returns-raw' | 'from-image-returns-upright' | 'unverified';

let cachedDecodeMode: BrowserDecodeMode | null = null;

/**
 * Resets cached browser EXIF decode probe (useful in tests).
 */
export function resetBrowserExifProbeCache(): void {
  cachedDecodeMode = null;
}

function isRedPixel(r: number, g: number, b: number): boolean {
  return r > 150 && g < 90 && b < 90;
}
function isBluePixel(r: number, g: number, b: number): boolean {
  return b > 150 && r < 90 && g < 110;
}

/**
 * Empirically tests the running browser's actual `createImageBitmap` EXIF handling
 * using an asymmetric synthetic JPEG injected with EXIF orientations 3 (180°) and 2 (mirror H).
 *
 * Dimension comparisons alone cannot distinguish 180° rotation or mirroring.
 */
async function probeBrowserExifDecodeMode(): Promise<BrowserDecodeMode> {
  if (cachedDecodeMode) return cachedDecodeMode;

  let baseCanvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  let readCanvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  try {
    // 16x16 JPEG with 4 distinct quadrants: TL=Red, TR=Green, BL=Blue, BR=White
    baseCanvas = createWorkingCanvas(16, 16);
    const bctx = get2dContext(baseCanvas);
    bctx.fillStyle = '#ff0000';
    bctx.fillRect(0, 0, 8, 8);
    bctx.fillStyle = '#00ff00';
    bctx.fillRect(8, 0, 8, 8);
    bctx.fillStyle = '#0000ff';
    bctx.fillRect(0, 8, 8, 8);
    bctx.fillStyle = '#ffffff';
    bctx.fillRect(8, 8, 8, 8);

    let baseBlob: Blob;
    if ('convertToBlob' in baseCanvas && typeof baseCanvas.convertToBlob === 'function') {
      baseBlob = await baseCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.98 });
    } else if ('toBlob' in baseCanvas && typeof baseCanvas.toBlob === 'function') {
      baseBlob = await new Promise<Blob>((resolve, reject) => {
        (baseCanvas as HTMLCanvasElement).toBlob(
          (b) => (b ? resolve(b) : reject(new Error('toBlob returned null'))),
          'image/jpeg',
          0.98,
        );
      });
    } else {
      cachedDecodeMode = 'unverified';
      return cachedDecodeMode;
    }
    const baseBytes = new Uint8Array(await baseBlob.arrayBuffer());

    readCanvas = createWorkingCanvas(16, 16);
    const rctx = get2dContext(readCanvas);

    async function sampleCorners(
      orientation: ExifOrientation,
      option: 'none' | 'from-image',
    ): Promise<{ tl: [number, number, number]; br: [number, number, number]; tr: [number, number, number] }> {
      const bytes = injectExifOrientationIntoJpeg(baseBytes, orientation, 'big');
      const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
        type: 'image/jpeg',
      });
      const bmp = await createImageBitmap(blob, { imageOrientation: option });
      try {
        rctx.clearRect(0, 0, 16, 16);
        rctx.drawImage(bmp, 0, 0, 16, 16);
        const tlData = rctx.getImageData(2, 2, 1, 1).data;
        const trData = rctx.getImageData(13, 2, 1, 1).data;
        const brData = rctx.getImageData(13, 13, 1, 1).data;
        return {
          tl: [tlData[0]!, tlData[1]!, tlData[2]!],
          tr: [trData[0]!, trData[1]!, trData[2]!],
          br: [brData[0]!, brData[1]!, brData[2]!],
        };
      } finally {
        bmp.close();
      }
    }

    // Prefer browser native orientation when empirically verified (`from-image` on Chrome 108+/Safari 16.4+),
    // avoiding extra Canvas transforms; fall back to `none` + manual matrix if browser ignores EXIF on `from-image`.
    const fi3 = await sampleCorners(3, 'from-image');
    const fi2 = await sampleCorners(2, 'from-image');
    if (isRedPixel(...fi3.br) && isRedPixel(...fi2.tr)) {
      cachedDecodeMode = 'from-image-returns-upright';
      return cachedDecodeMode;
    }

    const none3 = await sampleCorners(3, 'none');
    const none2 = await sampleCorners(2, 'none');
    if (isRedPixel(...none3.tl) && isRedPixel(...none2.tl) && !isBluePixel(...none3.tl)) {
      cachedDecodeMode = 'none-returns-raw';
      return cachedDecodeMode;
    }

    cachedDecodeMode = 'unverified';
    return cachedDecodeMode;
  } catch {
    cachedDecodeMode = 'unverified';
    return cachedDecodeMode;
  } finally {
    releaseCanvas(baseCanvas);
    releaseCanvas(readCanvas);
  }
}

function drawOrientedScaled(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  dstWidth: number,
  dstHeight: number,
  orientation: ExifOrientation,
  applyManualTransform: boolean,
  backgroundFill?: string,
): void {
  if (backgroundFill) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = backgroundFill;
    ctx.fillRect(0, 0, dstWidth, dstHeight);
  }

  if (!applyManualTransform || orientation === 1) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bitmap, 0, 0, dstWidth, dstHeight);
    return;
  }

  const transform = getExifTransform(orientation, bitmap.width, bitmap.height);
  const scaleX = dstWidth / transform.dstWidth;
  const scaleY = dstHeight / transform.dstHeight;
  const [a, b, c, d, e, f] = transform.matrix;
  // Scale output coordinates so we orient + downscale in a single canvas pass (saves RAM!).
  ctx.setTransform(a * scaleX, b * scaleY, c * scaleX, d * scaleY, e * scaleX, f * scaleY);
  ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * Memory-safe validation, EXIF-normalisation, transparency flattening, and dual-resolution
 * buffer preparation (`working` <= 2480 px, `proxy` <= 1024 px, never upscaled).
 *
 * Always preserves `file` untouched. Must only be invoked after explicit user interaction.
 */
export async function prepareImageForProcessing(
  file: File | Blob,
  options?: ImagePreparationOptions,
): Promise<ImagePreparationResult> {
  throwIfAborted(options?.signal);

  const caps = detectRuntimeCapabilities();
  if (!caps.supported) {
    throw new SmartToolsError(
      'UNSUPPORTED_CAPABILITY',
      'unsupported',
      caps.reasons.join(' '),
    );
  }

  const metadata = await validateImageInput(file, options?.limits);
  throwIfAborted(options?.signal);

  const warnings: SmartToolsWarning[] = [...metadata.warnings];
  const proxyMaxEdge = options?.proxyMaxEdge ?? DEFAULT_PROXY_MAX_EDGE;
  const workingMaxEdge = options?.workingMaxEdge ?? DEFAULT_WORKING_MAX_EDGE;
  const bgFill = metadata.format === 'png' ? (options?.transparentBackground ?? '#ffffff') : undefined;

  let orientationMethod: ImagePreparationResult['orientationMethod'] = 'none-needed';
  let decodeOption: 'from-image' | 'none' = 'none';
  let applyManualTransform = false;

  if (metadata.format === 'jpeg' && metadata.exif.orientation !== 1) {
    const mode = await probeBrowserExifDecodeMode();
    throwIfAborted(options?.signal);
    if (mode === 'none-returns-raw') {
      decodeOption = 'none';
      applyManualTransform = true;
      orientationMethod = 'manual-from-raw';
    } else if (mode === 'from-image-returns-upright') {
      decodeOption = 'from-image';
      applyManualTransform = false;
      orientationMethod = 'browser-from-image';
    } else {
      decodeOption = 'from-image';
      applyManualTransform = false;
      orientationMethod = 'unverified';
      warnings.push({
        code: 'ORIENTATION_UNVERIFIED',
        severity: 'warning',
        message: 'Could not verify browser EXIF auto-orientation behavior; result may need visual inspection.',
      });
    }
  } else {
    decodeOption = 'from-image';
  }

  let bitmap: ImageBitmap | null = null;
  let workingCanvas: OffscreenCanvas | HTMLCanvasElement | null = null;
  let proxyCanvas: OffscreenCanvas | HTMLCanvasElement | null = null;

  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: decodeOption });
    } catch (err) {
      throw new SmartToolsError(
        'DECODE_FAILED',
        'processing',
        'Failed to decode image pixels. The file may be corrupted or exceed device limits.',
        { cause: err },
      );
    }

    throwIfAborted(options?.signal);

    // Derive expected upright dimensions from the actual decoded bitmap + transform rule.
    const naturalOriented = applyManualTransform
      ? getExifTransform(metadata.exif.orientation, bitmap.width, bitmap.height)
      : { dstWidth: bitmap.width, dstHeight: bitmap.height };

    const workingDims = computeScaledDimensions(
      naturalOriented.dstWidth,
      naturalOriented.dstHeight,
      workingMaxEdge,
    );
    const proxyDims = computeScaledDimensions(
      workingDims.width,
      workingDims.height,
      proxyMaxEdge,
    );

    workingCanvas = createWorkingCanvas(workingDims.width, workingDims.height);
    const wctx = get2dContext(workingCanvas);
    wctx.imageSmoothingEnabled = true;
    wctx.imageSmoothingQuality = 'high';

    // Single-pass orient + scale + PNG white background fill (avoids double full-res allocation).
    drawOrientedScaled(
      wctx,
      bitmap,
      workingDims.width,
      workingDims.height,
      metadata.exif.orientation,
      applyManualTransform,
      bgFill,
    );

    // Release full-resolution decoded bitmap immediately before reading ImageData or building proxy.
    bitmap.close();
    bitmap = null;

    throwIfAborted(options?.signal);

    const workingImageData = wctx.getImageData(0, 0, workingDims.width, workingDims.height);
    const workingBuffer: PreparedImageBuffer = {
      width: workingDims.width,
      height: workingDims.height,
      rgba: workingImageData.data,
    };

    let flattenedTransparency = false;
    if (metadata.format === 'png' && metadata.pngHasAlphaChannel) {
      flattenedTransparency = true;
      warnings.push({
        code: 'PNG_TRANSPARENCY_FLATTENED',
        severity: 'info',
        message: 'PNG alpha channel was composited onto solid white for print readiness.',
      });
    }

    let proxyBuffer: PreparedImageBuffer;
    if (proxyDims.width === workingDims.width && proxyDims.height === workingDims.height) {
      proxyBuffer = {
        width: workingDims.width,
        height: workingDims.height,
        rgba: workingBuffer.rgba.slice(),
      };
    } else {
      proxyCanvas = createWorkingCanvas(proxyDims.width, proxyDims.height);
      const pctx = get2dContext(proxyCanvas);
      pctx.imageSmoothingEnabled = true;
      pctx.imageSmoothingQuality = 'high';
      pctx.drawImage(workingCanvas, 0, 0, proxyDims.width, proxyDims.height);
      const proxyImageData = pctx.getImageData(0, 0, proxyDims.width, proxyDims.height);
      proxyBuffer = {
        width: proxyDims.width,
        height: proxyDims.height,
        rgba: proxyImageData.data,
      };
    }

    return {
      originalFile: file,
      metadata: {
        ...metadata,
        orientedWidth: naturalOriented.dstWidth,
        orientedHeight: naturalOriented.dstHeight,
      },
      working: workingBuffer,
      proxy: proxyBuffer,
      orientationMethod,
      flattenedTransparency,
      warnings,
    };
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // ignore
      }
    }
    releaseCanvas(workingCanvas);
    releaseCanvas(proxyCanvas);
  }
}
