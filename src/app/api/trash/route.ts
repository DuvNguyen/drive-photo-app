import { NextRequest, NextResponse } from "next/server";
import { getDriveClient } from "@/lib/google-drive";
import { indexDriveFile } from "@/lib/drive-sync";

export async function GET() {
  try {
    const drive = await getDriveClient();
    const res = await drive.files.list({
      q: "trashed = true",
      fields:
        "files(id, name, mimeType, size, createdTime, thumbnailLink, parents)",
      orderBy: "modifiedTime desc",
      pageSize: 100,
    });

    const items = (res.data.files ?? []).map((f) => ({
      driveFileId: f.id ?? "",
      name: f.name ?? "Không tên",
      mimeType: f.mimeType ?? "application/octet-stream",
      sizeBytes: Number(f.size ?? 0),
      createdAt: f.createdTime ?? null,
      thumbnailLink: f.thumbnailLink ?? null,
      isFolder: f.mimeType === "application/vnd.google-apps.folder",
    }));

    return NextResponse.json({ items });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load trash";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Restore items from Google Drive Trash back to the gallery. */
export async function POST(request: NextRequest) {
  try {
    const { fileIds } = (await request.json()) as { fileIds?: string[] };
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      return NextResponse.json(
        { error: "fileIds array is required" },
        { status: 400 }
      );
    }

    const drive = await getDriveClient();
    let restored = 0;

    for (const fileId of fileIds.slice(0, 50)) {
      const { data: file } = await drive.files.update({
        fileId,
        requestBody: { trashed: false },
        fields:
          "id, name, mimeType, size, md5Checksum, createdTime, parents, thumbnailLink, imageMediaMetadata, trashed",
      });
      await indexDriveFile(drive, file);
      restored++;
    }

    return NextResponse.json({ restored });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Restore failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** Permanently delete items from Google Drive (bypasses Trash). */
export async function DELETE(request: NextRequest) {
  try {
    const { fileIds } = (await request.json()) as { fileIds?: string[] };
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      return NextResponse.json(
        { error: "fileIds array is required" },
        { status: 400 }
      );
    }

    const drive = await getDriveClient();
    await Promise.all(
      fileIds.slice(0, 50).map((fileId) =>
        drive.files.delete({ fileId }).catch(() => {})
      )
    );

    return NextResponse.json({ deleted: fileIds.length });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Permanent delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
