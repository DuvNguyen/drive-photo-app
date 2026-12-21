import { NextRequest, NextResponse } from "next/server";
import { Readable } from "node:stream";
import { getDriveClient } from "@/lib/google-drive";
import { ensureRootGalleryFolder, indexDriveFile } from "@/lib/drive-sync";
import { isSupportedMediaMime } from "@/lib/media";

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const drive = await getDriveClient();
    const folderId =
      (formData.get("folderId") as string | null) ||
      (await ensureRootGalleryFolder(drive));

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file field" }, { status: 400 });
    }

    const mimeType = file.type || "application/octet-stream";
    if (!isSupportedMediaMime(mimeType)) {
      return NextResponse.json(
        { error: `Unsupported media type: ${mimeType}` },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const created = await drive.files.create({
      requestBody: {
        name: file.name,
        ...(folderId ? { parents: [folderId] } : {}),
      },
      media: {
        mimeType,
        body: Readable.from(buffer),
      },
      fields:
        "id, name, mimeType, size, md5Checksum, createdTime, parents, thumbnailLink, imageMediaMetadata",
    });

    const saved = await indexDriveFile(drive, created.data, buffer);
    return NextResponse.json({ item: saved });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Direct upload failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
