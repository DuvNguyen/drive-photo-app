import { NextRequest, NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { ensureRootGalleryFolder } from "@/lib/drive-sync";
import { getDriveClient } from "@/lib/google-drive";

export async function POST(request: NextRequest) {
  try {
    const { ids, targetFolderId } = (await request.json()) as {
      ids?: string[];
      targetFolderId?: string;
    };

    if (!Array.isArray(ids) || ids.length === 0 || !targetFolderId) {
      return NextResponse.json(
        { error: "ids and targetFolderId are required" },
        { status: 400 }
      );
    }

    const db = getDb();
    const items = await db
      .select()
      .from(mediaItems)
      .where(inArray(mediaItems.id, ids.slice(0, 100)));

    if (items.length === 0) {
      return NextResponse.json({ moved: 0 });
    }

    const drive = await getDriveClient();
    const resolvedFolderId =
      targetFolderId === "__root__"
        ? await ensureRootGalleryFolder(drive)
        : targetFolderId;

    await Promise.all(
      items.map(async (item) => {
        const { data: file } = await drive.files.get({
          fileId: item.driveFileId,
          fields: "parents",
        });
        const previousParents = (file.parents ?? []).join(",");
        await drive.files.update({
          fileId: item.driveFileId,
          addParents: resolvedFolderId,
          ...(previousParents ? { removeParents: previousParents } : {}),
          fields: "id, parents",
        });
      })
    );

    await db
      .update(mediaItems)
      .set({ folderId: resolvedFolderId })
      .where(
        inArray(
          mediaItems.id,
          items.map((i) => i.id)
        )
      );

    return NextResponse.json({ moved: items.length, targetFolderId: resolvedFolderId });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to move items to album";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
