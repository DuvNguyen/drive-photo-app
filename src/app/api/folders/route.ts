import { NextRequest, NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { folders } from "@/db/schema";
import { ensureRootGalleryFolder } from "@/lib/drive-sync";
import { getDriveClient } from "@/lib/google-drive";

export async function GET() {
  try {
    const db = getDb();
    const list = await db
      .select()
      .from(folders)
      .where(eq(folders.isRootGallery, false))
      .orderBy(asc(folders.name));

    return NextResponse.json({ folders: list });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load folders";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { name } = (await request.json()) as { name?: string };
    const trimmed = name?.trim();
    if (!trimmed) {
      return NextResponse.json(
        { error: "Folder name is required" },
        { status: 400 }
      );
    }

    const drive = await getDriveClient();
    const rootFolderId = await ensureRootGalleryFolder(drive);

    const created = await drive.files.create({
      requestBody: {
        name: trimmed,
        mimeType: "application/vnd.google-apps.folder",
        parents: [rootFolderId],
      },
      fields: "id, name, parents",
    });

    if (!created.data.id) {
      return NextResponse.json(
        { error: "Failed to create folder in Google Drive" },
        { status: 500 }
      );
    }

    const db = getDb();
    const [folder] = await db
      .insert(folders)
      .values({
        driveFolderId: created.data.id,
        name: created.data.name || trimmed,
        parentDriveId: rootFolderId,
        isRootGallery: false,
        updatedAt: new Date(),
      })
      .returning();

    return NextResponse.json({ folder });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create folder";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
