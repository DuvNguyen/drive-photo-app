import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { folders, mediaItems } from "@/db/schema";
import { getDriveClient } from "@/lib/google-drive";
import { deleteFromR2, isR2Configured } from "@/lib/r2";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { name } = (await request.json()) as { name?: string };
    const trimmed = name?.trim();

    if (!trimmed) {
      return NextResponse.json(
        { error: "Tên album không được để trống" },
        { status: 400 }
      );
    }

    const db = getDb();
    const [existing] = await db
      .select()
      .from(folders)
      .where(eq(folders.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Album not found" }, { status: 404 });
    }

    const drive = await getDriveClient();
    await drive.files.update({
      fileId: existing.driveFolderId,
      requestBody: { name: trimmed },
    });

    const [updated] = await db
      .update(folders)
      .set({ name: trimmed, updatedAt: new Date() })
      .where(eq(folders.id, id))
      .returning();

    return NextResponse.json({ folder: updated });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Rename album failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const [existing] = await db
      .select()
      .from(folders)
      .where(eq(folders.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Album not found" }, { status: 404 });
    }

    const drive = await getDriveClient();
    await drive.files
      .update({
        fileId: existing.driveFolderId,
        requestBody: { trashed: true },
      })
      .catch(() => {});

    // Clean up any indexed media items belonging to this folder
    const folderMedia = await db
      .select()
      .from(mediaItems)
      .where(eq(mediaItems.folderId, existing.driveFolderId));

    if (isR2Configured() && folderMedia.length > 0) {
      await Promise.all(
        folderMedia.flatMap((m) => [
          m.r2ThumbKey ? deleteFromR2(m.r2ThumbKey).catch(() => {}) : Promise.resolve(),
          m.r2PreviewKey ? deleteFromR2(m.r2PreviewKey).catch(() => {}) : Promise.resolve(),
        ])
      );
    }

    await db
      .delete(mediaItems)
      .where(eq(mediaItems.folderId, existing.driveFolderId));
    await db.delete(folders).where(eq(folders.id, id));

    return NextResponse.json({ deleted: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Delete album failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
