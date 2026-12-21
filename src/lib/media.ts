import sharp from "sharp";

const IMAGE_MIME_PREFIX = "image/";
const VIDEO_MIME_PREFIX = "video/";

export function isImageMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith(IMAGE_MIME_PREFIX);
}

export function isSupportedMediaMime(mimeType: string): boolean {
  const lower = mimeType.toLowerCase();
  return (
    lower.startsWith(IMAGE_MIME_PREFIX) || lower.startsWith(VIDEO_MIME_PREFIX)
  );
}

export interface WebpVariants {
  thumb: Buffer;
  preview: Buffer;
  width: number | null;
  height: number | null;
}

/**
 * Generates 400px grid thumbnail and 1600px lightbox preview in WebP format.
 * Automatically applies EXIF orientation via sharp.rotate().
 */
export async function generateWebpVariants(
  inputBuffer: Buffer
): Promise<WebpVariants | null> {
  try {
    const base = sharp(inputBuffer, { failOn: "none" }).rotate();
    const metadata = await base.metadata();

    const [thumb, preview] = await Promise.all([
      base
        .clone()
        .resize(400, 400, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer(),
      base
        .clone()
        .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 84 })
        .toBuffer(),
    ]);

    return {
      thumb,
      preview,
      width: metadata.width ?? null,
      height: metadata.height ?? null,
    };
  } catch {
    return null;
  }
}
