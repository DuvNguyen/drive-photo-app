import exifr from "exifr";

/** Fixed offset used when a file carries a wall-clock time without timezone. */
const DEFAULT_OFFSET = process.env.APP_TZ_OFFSET || "+07:00";

/** EXIF header normally lives in the first few hundred KB (JPEG / HEIC). */
export const EXIF_HEAD_BYTES = 512 * 1024;

function exifWallClockToDate(raw: string, offset?: string | null): Date | null {
  const m = raw
    .trim()
    .match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const off = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : DEFAULT_OFFSET;
  const date = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${off}`);
  if (Number.isNaN(date.getTime())) return null;
  // Ignore placeholder dates such as 0000:00:00 or the Unix epoch
  if (date.getUTCFullYear() < 1990) return null;
  return date;
}

/** Reads the real capture time from image bytes (EXIF), including HEIC. */
export async function readExifTakenAt(buffer: Buffer): Promise<Date | null> {
  try {
    const tags = (await exifr.parse(buffer, {
      pick: [
        "DateTimeOriginal",
        "CreateDate",
        "OffsetTimeOriginal",
        "OffsetTimeDigitized",
        "OffsetTime",
      ],
      reviveValues: false,
    })) as Record<string, unknown> | undefined;
    if (!tags) return null;

    const raw = (tags.DateTimeOriginal ?? tags.CreateDate) as unknown;
    if (typeof raw !== "string") return null;
    const offset = (tags.OffsetTimeOriginal ??
      tags.OffsetTimeDigitized ??
      tags.OffsetTime) as string | undefined;
    return exifWallClockToDate(raw, offset);
  } catch {
    return null;
  }
}

/** Drive's own parsed EXIF time ("YYYY:MM:DD HH:MM:SS", no timezone). */
export function parseDriveExifTime(time?: string | null): Date | null {
  return time ? exifWallClockToDate(time, null) : null;
}

/** "IMG_1234.HEIC" and "IMG_1234.MOV" share the stem "img_1234" (Live Photo). */
export function filenameStem(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").toLowerCase();
}
