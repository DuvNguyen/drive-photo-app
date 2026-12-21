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
    const db = getDb();

    // Idempotency check: reuse existing folder with the same name under Root
    const escapedName = trimmed.replace(/'/g, "\\'");
    const existingRes = await drive.files.list({
      q: `name = '${escapedName}' and '${rootFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: "files(id, name)",
      pageSize: 1,
    });

    const existingDriveFolder = existingRes.data.files?.[0];
    if (existingDriveFolder?.id) {
      const [folder] = await db
        .insert(folders)
        .values({
          driveFolderId: existingDriveFolder.id,
          name: existingDriveFolder.name || trimmed,
          parentDriveId: rootFolderId,
          isRootGallery: false,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: folders.driveFolderId,
          set: {
            name: existingDriveFolder.name || trimmed,
            updatedAt: new Date(),
          },
        })
        .returning();

      return NextResponse.json({ folder, existed: true });
    }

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

    const [folder] = await db
      .insert(folders)
      .values({
        driveFolderId: created.data.id,
        name: created.data.name || trimmed,
        parentDriveId: rootFolderId,
        isRootGallery: false,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: folders.driveFolderId,
        set: {
          name: created.data.name || trimmed,
          updatedAt: new Date(),
        },
      })
      .returning();

    return NextResponse.json({ folder, existed: false });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create folder";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
