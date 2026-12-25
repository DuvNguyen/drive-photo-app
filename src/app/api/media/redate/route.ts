import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, gt, ilike } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { getDriveClient } from "@/lib/google-drive";
import { downloadDriveHead } from "@/lib/drive-sync";
import { filenameStem, readExifTakenAt } from "@/lib/taken-at";

const BATCH = 12;

/**
 * Re-reads the real capture time from each photo's EXIF (and re-pairs Live
 * Photo videos). Processes one batch per call; the client loops until `done`.
 */
export async function POST(request: NextRequest) {
  try {
    const { after } = (await request.json().catch(() => ({}))) as {
      after?: string;
    };

    const db = getDb();
    const rows = await db
      .select()
      .from(mediaItems)
      .where(
        and(
          ilike(mediaItems.mimeType, "image/%"),
          after ? gt(mediaItems.driveFileId, after) : undefined
        )
      )
      .orderBy(asc(mediaItems.driveFileId))
      .limit(BATCH);

    if (rows.length === 0) {
      return NextResponse.json({ updated: 0, done: true, next: null });
    }

    const drive = await getDriveClient();
    let updated = 0;

    await Promise.all(
      rows.map(async (row) => {
        const head = await downloadDriveHead(drive, row.driveFileId);
        if (!head) return;
        const exifDate = await readExifTakenAt(head);
        if (!exifDate) return;

        if (!row.takenAt || row.takenAt.getTime() !== exifDate.getTime()) {
          await db
            .update(mediaItems)
            .set({ takenAt: exifDate })
            .where(eq(mediaItems.id, row.id));
          updated++;
        }

        if (row.folderId) {
          const stem = filenameStem(row.filename).replace(/[%_]/g, "\\$&");
          await db
            .update(mediaItems)
            .set({ takenAt: exifDate })
            .where(
              and(
                eq(mediaItems.folderId, row.folderId),
                ilike(mediaItems.filename, `${stem}.%`),
                ilike(mediaItems.mimeType, "video/%")
              )
            );
        }
      })
    );

    const last = rows[rows.length - 1];
    return NextResponse.json({
      updated,
      done: rows.length < BATCH,
      next: last ? last.driveFileId : null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to refresh dates";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
