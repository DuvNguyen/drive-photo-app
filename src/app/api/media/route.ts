import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, ilike, lt, or } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { getR2MediaUrl, isR2Configured } from "@/lib/r2";

const DEFAULT_LIMIT = 36;
const MAX_LIMIT = 150;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const folderId = searchParams.get("folderId");
    const favorite = searchParams.get("favorite") === "1";
    const q = searchParams.get("q")?.trim();
    const cursor = searchParams.get("cursor"); // ISO timestamp
    const limitParam = Number(searchParams.get("limit") ?? DEFAULT_LIMIT);
    const limit = Math.min(Math.max(limitParam || DEFAULT_LIMIT, 1), MAX_LIMIT);

    const conditions = [];
    if (favorite) {
      conditions.push(eq(mediaItems.isFavorite, true));
    } else if (folderId) {
      conditions.push(eq(mediaItems.folderId, folderId));
    }
    if (q) {
      conditions.push(ilike(mediaItems.filename, `%${q}%`));
    }
    if (cursor) {
      const cursorDate = new Date(cursor);
      if (!Number.isNaN(cursorDate.getTime())) {
        conditions.push(
          or(
            lt(mediaItems.takenAt, cursorDate),
            lt(mediaItems.createdAt, cursorDate)
          )
        );
      }
    }

    const db = getDb();
    const rows = await db
      .select()
      .from(mediaItems)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(mediaItems.takenAt), desc(mediaItems.createdAt))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const r2Enabled = isR2Configured();
    const items = await Promise.all(
      pageRows.map(async (row) => ({
        ...row,
        thumbUrl:
          r2Enabled && row.r2ThumbKey
            ? await getR2MediaUrl(row.r2ThumbKey)
            : `/api/media/${row.id}/preview?size=thumb`,
        previewUrl:
          r2Enabled && row.r2PreviewKey
            ? await getR2MediaUrl(row.r2PreviewKey)
            : `/api/media/${row.id}/preview?size=full`,
      }))
    );

    const lastItem = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && lastItem
        ? (lastItem.takenAt ?? lastItem.createdAt).toISOString()
        : null;

    return NextResponse.json({ items, nextCursor });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load media";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
