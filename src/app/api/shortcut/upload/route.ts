import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { getDriveClient } from "@/lib/google-drive";
import { ensureRootGalleryFolder, indexDriveFile } from "@/lib/drive-sync";
import { isSupportedMediaMime } from "@/lib/media";

function verifyShortcutToken(authHeader: string | null): boolean {
  const expected = process.env.SHORTCUT_API_KEY;
  if (!expected || !authHeader?.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

export async function POST(request: NextRequest) {
  if (!verifyShortcutToken(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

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

    const mimeType = file.type || "image/jpeg";
    if (!isSupportedMediaMime(mimeType)) {
      return NextResponse.json(
        { error: `Unsupported media type: ${mimeType}` },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const created = await drive.files.create({
      requestBody: {
        name: file.name || `iphone-${Date.now()}.jpg`,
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
    return NextResponse.json({ ok: true, item: saved });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Shortcut upload failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
