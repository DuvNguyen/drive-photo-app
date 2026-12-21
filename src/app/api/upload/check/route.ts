import { NextRequest, NextResponse } from "next/server";
import { inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";

interface CheckItem {
  filename: string;
  sizeBytes: number;
  md5Checksum?: string;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { files?: CheckItem[] };
    const files = body.files ?? [];

    if (!Array.isArray(files) || files.length === 0) {
      return NextResponse.json({ duplicates: [] });
    }

    const db = getDb();
    const filenames = Array.from(
      new Set(files.map((f) => f.filename).filter(Boolean))
    );
    const md5s = files
      .map((f) => f.md5Checksum)
      .filter((m): m is string => Boolean(m));

    const existing = await db
      .select({
        id: mediaItems.id,
        filename: mediaItems.filename,
        sizeBytes: mediaItems.sizeBytes,
        md5Checksum: mediaItems.md5Checksum,
        driveFileId: mediaItems.driveFileId,
      })
      .from(mediaItems)
      .where(
        md5s.length > 0
          ? or(
              inArray(mediaItems.md5Checksum, md5s),
              inArray(mediaItems.filename, filenames)
            )
          : inArray(mediaItems.filename, filenames)
      );

    return NextResponse.json({ duplicates: existing });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Duplicate check failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
