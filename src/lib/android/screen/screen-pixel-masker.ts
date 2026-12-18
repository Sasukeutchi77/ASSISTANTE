/**
 * SCREEN PIXEL MASKER & REGION LOCALIZER (ISOMORPHIC NODE + BROWSER)
 *
 * Implements separated pipeline stages for Server & Client Privacy Enforcement:
 * - Stage 2: High-confidence coordinate localization (`scaleBoundsToImage`, unknown app check)
 * - Stage 3: Pure-TypeScript PNG pixel masking (opaque [0, 0, 0, 255] over localized boxes)
 * - Stage 4: Post-masking pixel verification (`verifyPngRegionsMasked`)
 * - Stage 5: Transmission & preview authorization (`authorizeScreenTransmission`)
 *
 * Uses Web Standard `DecompressionStream` / `CompressionStream` ('deflate') so no Node-only
 * native addons or `node:*` built-ins are required, ensuring clean Vite + Node compatibility.
 */

import type {
  OcrTextBounds,
  ScreenPrivacyAuditResult,
  ScreenTransmissionAuthorization,
  ScreenVisionSource,
  SensitiveCategory,
  SensitiveRegionMatch,
} from './types.js';

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export const UNKNOWN_ACTIVE_APP_MARKERS = new Set([
  '',
  'unknown',
  'unidentified',
  'display.active',
  'android.window.display',
]);

// --- Base64 helpers without Node Buffer dependency ---

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

export function readPngDimensions(base64OrBytes: string | Uint8Array): { width: number; height: number } | null {
  try {
    const bytes = typeof base64OrBytes === 'string' ? base64ToUint8Array(base64OrBytes) : base64OrBytes;
    if (!isPngBytes(bytes)) return null;
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = readU32BE(bytes, offset);
      const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) return null;
      if (type === 'IHDR') {
        if (length < 13) return null;
        const width = readU32BE(bytes, dataStart);
        const height = readU32BE(bytes, dataStart + 4);
        if (width <= 0 || height <= 0 || width > 4096 || height > 4096) return null;
        return { width, height };
      }
      offset = dataEnd + 4;
    }
    return null;
  } catch {
    return null;
  }
}

// --- Stage 2: Coordinate Scaling & Reliability Checks ---

export function isReliableActiveApp(params: {
  packageName?: string;
  appTitle?: string;
  isAccessibilityEnabled?: boolean;
  source?: ScreenVisionSource;
}): boolean {
  if (params.isAccessibilityEnabled === false) {
    return false;
  }
  const pkg = (params.packageName || '').trim().toLowerCase();
  if (UNKNOWN_ACTIVE_APP_MARKERS.has(pkg)) {
    return false;
  }
  if (pkg === 'browser.display' && params.source !== 'browser_display') {
    return false;
  }
  return true;
}

export function scaleBoundsToImage(
  bounds: OcrTextBounds | null | undefined,
  imageWidth: number,
  imageHeight: number,
  displayWidth = 0,
  displayHeight = 0,
): OcrTextBounds | null {
  if (!bounds) return null;
  if (
    !Number.isFinite(bounds.left) ||
    !Number.isFinite(bounds.top) ||
    !Number.isFinite(bounds.right) ||
    !Number.isFinite(bounds.bottom)
  ) {
    return null;
  }
  if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) {
    return null;
  }

  if (imageWidth <= 0 || imageHeight <= 0) {
    return {
      left: Math.round(bounds.left),
      top: Math.round(bounds.top),
      right: Math.round(bounds.right),
      bottom: Math.round(bounds.bottom),
    };
  }

  let sx = 1;
  let sy = 1;
  if (displayWidth > 0 && displayHeight > 0) {
    sx = imageWidth / displayWidth;
    sy = imageHeight / displayHeight;
  } else if (bounds.right <= imageWidth && bounds.bottom <= imageHeight) {
    sx = 1;
    sy = 1;
  } else {
    // Bounds exceed image dimensions and display dimensions are unknown -> reject low-confidence mapping
    return null;
  }

  const left = Math.max(0, Math.min(imageWidth, Math.round(bounds.left * sx)));
  const top = Math.max(0, Math.min(imageHeight, Math.round(bounds.top * sy)));
  const right = Math.max(0, Math.min(imageWidth, Math.round(bounds.right * sx)));
  const bottom = Math.max(0, Math.min(imageHeight, Math.round(bounds.bottom * sy)));

  if (right - left < 2 || bottom - top < 2) {
    return null;
  }
  return { left, top, right, bottom };
}

// --- Stage 3: Pure-TS PNG Codec & Opaque Pixel Masking ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeU32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeU32BE(chunk, 8 + data.length, crc);
  return chunk;
}

async function runStreamTransform(input: Uint8Array, stream: any): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(input).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      totalLength += value.length;
    }
  }
  await writePromise;
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export async function decodePngToRgba(base64OrBytes: string | Uint8Array): Promise<DecodedPng> {
  const bytes = typeof base64OrBytes === 'string' ? base64ToUint8Array(base64OrBytes) : base64OrBytes;
  if (!isPngBytes(bytes)) {
    throw new Error('NOT_A_PNG');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Uint8Array[] = [];
  let idatTotal = 0;

  while (offset + 12 <= bytes.length) {
    const length = readU32BE(bytes, offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      throw new Error('CORRUPT_PNG_CHUNK');
    }
    const data = bytes.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      if (length < 13) throw new Error('INVALID_IHDR');
      width = readU32BE(data, 0);
      height = readU32BE(data, 4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
      idatTotal += data.length;
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    throw new Error('INVALID_PNG_DIMENSIONS');
  }
  if (bitDepth !== 8 || interlace !== 0 || ![0, 2, 4, 6].includes(colorType)) {
    throw new Error(`UNSUPPORTED_PNG_FORMAT(bitDepth=${bitDepth},colorType=${colorType},interlace=${interlace})`);
  }

  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const compressed = new Uint8Array(idatTotal);
  let pos = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, pos);
    pos += chunk.length;
  }

  const rawScanlines = await runStreamTransform(compressed, new DecompressionStream('deflate'));
  const stride = width * channels;
  const expectedLength = height * (stride + 1);
  if (rawScanlines.length < expectedLength) {
    throw new Error('TRUNCATED_PNG_SCANLINES');
  }

  const unfiltered = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const srcRow = y * (stride + 1);
    const filterType = rawScanlines[srcRow];
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const val = rawScanlines[srcRow + 1 + x];
      const left = x >= channels ? unfiltered[dstRow + x - channels] : 0;
      const up = y > 0 ? unfiltered[prevRow + x] : 0;
      const upLeft = y > 0 && x >= channels ? unfiltered[prevRow + x - channels] : 0;

      let recon = val;
      if (filterType === 1) recon = (val + left) & 0xff;
      else if (filterType === 2) recon = (val + up) & 0xff;
      else if (filterType === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      else if (filterType !== 0) throw new Error(`UNSUPPORTED_PNG_FILTER(${filterType})`);

      unfiltered[dstRow + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  if (channels === 4) {
    rgba.set(unfiltered);
  } else {
    for (let i = 0, p = 0; i < width * height; i++) {
      if (channels === 3) {
        rgba[p++] = unfiltered[i * 3];
        rgba[p++] = unfiltered[i * 3 + 1];
        rgba[p++] = unfiltered[i * 3 + 2];
        rgba[p++] = 255;
      } else if (channels === 2) {
        const g = unfiltered[i * 2];
        rgba[p++] = g;
        rgba[p++] = g;
        rgba[p++] = g;
        rgba[p++] = unfiltered[i * 2 + 1];
      } else {
        const g = unfiltered[i];
        rgba[p++] = g;
        rgba[p++] = g;
        rgba[p++] = g;
        rgba[p++] = 255;
      }
    }
  }

  return { width, height, rgba };
}

export async function encodeRgbaToPngBase64(width: number, height: number, rgba: Uint8Array): Promise<string> {
  if (rgba.length !== width * height * 4) {
    throw new Error('INVALID_RGBA_BUFFER_SIZE');
  }
  const stride = width * 4;
  const rawScanlines = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    rawScanlines[dst] = 0; // Filter None
    rawScanlines.set(rgba.subarray(y * stride, (y + 1) * stride), dst + 1);
  }

  const compressed = await runStreamTransform(rawScanlines, new CompressionStream('deflate'));
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // non-interlaced

  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', compressed);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let pos = 0;
  out.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.length;
  out.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  out.set(idatChunk, pos);
  pos += idatChunk.length;
  out.set(iendChunk, pos);

  return uint8ArrayToBase64(out);
}

export interface PngPixelMaskResult {
  success: boolean;
  maskedBase64?: string;
  maskedCount: number;
  maskedRegions: OcrTextBounds[];
  failureReason?: string;
}

/**
 * Overwrites every localized sensitive bounding box inside a PNG image with solid opaque black
 * ([0, 0, 0, 255]) pixels and verifies post-mask pixel values before re-encoding.
 */
export async function maskPngRegions(
  rawBase64: string,
  matches: SensitiveRegionMatch[],
  paddingPx = 4,
): Promise<PngPixelMaskResult> {
  const validBounds = matches
    .map((m) => m.bounds)
    .filter((b): b is OcrTextBounds => Boolean(b && b.right > b.left && b.bottom > b.top));

  if (validBounds.length === 0) {
    return {
      success: false,
      maskedCount: 0,
      maskedRegions: [],
      failureReason: 'Aucune zone de coordonnées valide à masquer sur l’image.',
    };
  }

  try {
    const decoded = await decodePngToRgba(rawBase64);
    const { width, height, rgba } = decoded;
    const clampedRegions: OcrTextBounds[] = [];

    for (const b of validBounds) {
      if (b.right <= 0 || b.bottom <= 0 || b.left >= width || b.top >= height) {
        return {
          success: false,
          maskedCount: 0,
          maskedRegions: [],
          failureReason: 'Zone de coordonnées hors des limites de l’image PNG.',
        };
      }
      const pad = Math.min(Math.max(paddingPx, 0), Math.max(2, Math.floor(Math.min(width, height) / 4)));
      const left = Math.max(0, Math.min(width - 1, Math.floor(b.left) - pad));
      const top = Math.max(0, Math.min(height - 1, Math.floor(b.top) - pad));
      const right = Math.max(left + 1, Math.min(width, Math.ceil(b.right) + pad));
      const bottom = Math.max(top + 1, Math.min(height, Math.ceil(b.bottom) + pad));

      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const idx = (y * width + x) * 4;
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 255;
        }
      }
      clampedRegions.push({ left, top, right, bottom });
    }

    // Verify all masked pixels are irreversibly opaque black
    for (const r of clampedRegions) {
      for (let y = r.top; y < r.bottom; y++) {
        for (let x = r.left; x < r.right; x++) {
          const idx = (y * width + x) * 4;
          if (rgba[idx] !== 0 || rgba[idx + 1] !== 0 || rgba[idx + 2] !== 0 || rgba[idx + 3] !== 255) {
            return {
              success: false,
              maskedCount: 0,
              maskedRegions: [],
              failureReason: 'Échec de vérification du masquage des pixels PNG.',
            };
          }
        }
      }
    }

    const maskedBase64 = await encodeRgbaToPngBase64(width, height, rgba);
    return {
      success: true,
      maskedBase64,
      maskedCount: clampedRegions.length,
      maskedRegions: clampedRegions,
    };
  } catch (err: any) {
    return {
      success: false,
      maskedCount: 0,
      maskedRegions: [],
      failureReason: err?.message ? `Masquage PNG impossible (${err.message}).` : 'Masquage PNG impossible.',
    };
  }
}

export async function verifyPngRegionsMasked(base64: string, matches: SensitiveRegionMatch[]): Promise<boolean> {
  const validBounds = matches
    .map((m) => m.bounds)
    .filter((b): b is OcrTextBounds => Boolean(b && b.right > b.left && b.bottom > b.top));
  if (validBounds.length === 0) return false;

  try {
    const { width, height, rgba } = await decodePngToRgba(base64);
    for (const b of validBounds) {
      if (b.right <= 0 || b.bottom <= 0 || b.left >= width || b.top >= height) {
        return false;
      }
      const left = Math.max(0, Math.min(width - 1, Math.floor(b.left)));
      const top = Math.max(0, Math.min(height - 1, Math.floor(b.top)));
      const right = Math.max(left + 1, Math.min(width, Math.ceil(b.right)));
      const bottom = Math.max(top + 1, Math.min(height, Math.ceil(b.bottom)));

      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const idx = (y * width + x) * 4;
          if (rgba[idx] !== 0 || rgba[idx + 1] !== 0 || rgba[idx + 2] !== 0 || rgba[idx + 3] !== 255) {
            return false;
          }
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

// --- Stage 5: Security Validation & Transmission Authorization ---

export function authorizeScreenTransmission(params: {
  audit: Pick<
    ScreenPrivacyAuditResult,
    'actionAllowed' | 'rejectionReason' | 'detectedRegions' | 'unlocalizedSensitive' | 'activeAppReliable' | 'pixelRedactionApplied' | 'sanitizedBase64' | 'maskedRegionsCount' | 'violations'
  >;
  hasImage: boolean;
  ocrEngineUsed?: string;
  allowRemoteAiRequested?: boolean;
}): ScreenTransmissionAuthorization {
  const { audit, hasImage, ocrEngineUsed = 'none', allowRemoteAiRequested = false } = params;

  if (!audit.actionAllowed) {
    return {
      allowedRemoteImage: false,
      allowedRemoteText: false,
      allowedPreview: false,
      allowedLocalAnalysis: false,
      riskLevel: 'BLOCKED',
      reason: audit.rejectionReason || 'Capture bloquée par la politique de confidentialité.',
    };
  }

  if (audit.activeAppReliable === false) {
    return {
      allowedRemoteImage: false,
      allowedRemoteText: false,
      allowedPreview: false,
      allowedLocalAnalysis: ocrEngineUsed !== 'none' || !hasImage,
      riskLevel: 'HIGH_UNKNOWN_APP',
      reason:
        'Application active inconnue ou service d’accessibilité désactivé : envoi distant et aperçu bloqués par prudence.',
    };
  }

  if (audit.unlocalizedSensitive) {
    return {
      allowedRemoteImage: false,
      allowedRemoteText: false,
      allowedPreview: false,
      allowedLocalAnalysis: true,
      riskLevel: 'HIGH_UNLOCALIZED_SENSITIVE',
      reason:
        'Donnée sensible détectée sans position visuelle exacte : l’image originale et l’envoi distant sont bloqués.',
    };
  }

  const hasSensitiveRegions =
    (audit.detectedRegions && audit.detectedRegions.length > 0) ||
    audit.maskedRegionsCount > 0 ||
    audit.violations.some((v) => v.severity === 'mask');

  if (hasSensitiveRegions && hasImage) {
    const hasVerifiedPngBytes =
      Boolean(audit.sanitizedBase64) && isPngBytes(base64ToUint8Array(audit.sanitizedBase64!));
    if (!audit.pixelRedactionApplied || !hasVerifiedPngBytes) {
      return {
        allowedRemoteImage: false,
        allowedRemoteText: false,
        allowedPreview: false,
        allowedLocalAnalysis: true,
        riskLevel: 'BLOCKED_REDACTION_FAILED',
        reason: 'Masquage des pixels sensibles non confirmé sur l’image : image bloquée avant aperçu et envoi.',
      };
    }
  }

  return {
    allowedRemoteImage: Boolean(allowRemoteAiRequested && (!hasImage || audit.sanitizedBase64)),
    allowedRemoteText: Boolean(allowRemoteAiRequested),
    allowedPreview: !hasImage || Boolean(audit.sanitizedBase64),
    allowedLocalAnalysis: true,
    riskLevel: hasSensitiveRegions ? 'MEDIUM_MASKED' : 'LOW',
    reason: undefined,
  };
}

export const SENSITIVE_CATEGORIES_REQUIRING_LOCALIZATION = new Set<SensitiveCategory>([
  'password_field',
  'otp_code',
  'iban',
  'api_secret',
  'pii_sensitive',
  'credit_card',
]);
