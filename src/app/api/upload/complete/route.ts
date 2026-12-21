import { NextRequest, NextResponse } from "next/server";
import { getDriveClient } from "@/lib/google-drive";
import { indexDriveFile } from "@/lib/drive-sync";

export async function POST(request: NextRequest) {
  try {
    const { driveFileId } = (await request.json()) as { driveFileId?: string };
    if (!driveFileId) {
      return NextResponse.json(
        { error: "driveFileId is required" },
        { status: 400 }
      );
    }

    const drive = await getDriveClient();
    const { data: file } = await drive.files.get({
      fileId: driveFileId,
      fields:
        "id, name, mimeType, size, md5Checksum, createdTime, parents, thumbnailLink, imageMediaMetadata, trashed",
    });

    const saved = await indexDriveFile(drive, file);
    if (!saved) {
      return NextResponse.json(
        { error: "Unsupported or invalid media file" },
        { status: 400 }
      );
    }

    return NextResponse.json({ item: saved });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to finalize upload";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
