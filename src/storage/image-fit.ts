import { BadRequestException } from '@nestjs/common';
import sharp, { Metadata } from 'sharp';

// Keep memory low on small hosts (Render free tier): no libvips cache, one thread per image.
sharp.cache(false);
sharp.concurrency(1);

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // larger uploads are refused before processing

/** Formats a browser can show. Anything else (e.g. HEIC iPhone photos) is rejected. */
const READABLE = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);

export type ImagePreset = {
  /** Longest side in pixels. Smaller images are never enlarged. */
  maxSize: number;
  /** WebP quality 1-100 (ignored when lossless). */
  quality?: number;
  /** Keep every pixel exact, e.g. for QR codes that must still scan. */
  lossless?: boolean;
};

/** Menu and recipe photos: shown as thumbnails and cards, 800px is plenty. */
export const MENU_PHOTO: ImagePreset = { maxSize: 800, quality: 80 };
/** Payment screenshots: text on them must stay readable. */
export const SCREENSHOT: ImagePreset = { maxSize: 2000, quality: 85 };
/** Payment QR codes: lossless so the code still scans. */
export const QR_CODE: ImagePreset = { maxSize: 1200, lossless: true };

export type FittedImage = { buffer: Buffer; contentType: string; ext: string; resized: boolean };

/**
 * Checks the bytes are a real image a browser can show, then converts it to WebP:
 * rotated upright, scaled down to fit preset.maxSize, metadata stripped.
 * Animated GIF/WebP stay animated.
 */
export async function fitImage(input: Buffer, preset: ImagePreset = MENU_PHOTO): Promise<FittedImage> {
  let meta: Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw new BadRequestException('The file is not a readable image');
  }
  // sharp reports AVIF as "heif" with AV1 compression. HEIC (HEVC, iPhone photos) stays rejected:
  // most browsers cannot show it.
  const name = meta.format === 'heif' && meta.compression === 'av1' ? 'avif' : meta.format;
  if (!name || !READABLE.has(name) || !meta.width || !meta.height) {
    throw new BadRequestException('Use a JPEG, PNG, WebP, GIF or AVIF image');
  }

  const animated = (meta.pages ?? 1) > 1;
  const buffer = await sharp(input, { animated })
    .rotate() // apply EXIF orientation
    .resize({ width: preset.maxSize, height: preset.maxSize, fit: 'inside', withoutEnlargement: true })
    .webp(preset.lossless ? { lossless: true } : { quality: preset.quality ?? 80 })
    .toBuffer();

  return { buffer, contentType: 'image/webp', ext: 'webp', resized: true };
}
