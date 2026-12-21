import { NextRequest, NextResponse } from "next/server";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { getDriveClient } from "@/lib/google-drive";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = getDb();
    const [item] = await db
      .select()
      .from(mediaItems)
      .where(eq(mediaItems.id, id))
      .limit(1);

    if (!item) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }

    const drive = await getDriveClient();
    const driveStreamRes = await drive.files.get(
      { fileId: item.driveFileId, alt: "media" },
      { responseType: "stream" }
    );

    const webStream = Readable.toWeb(
      driveStreamRes.data as unknown as Readable
    ) as ReadableStream<Uint8Array>;

    const safeFilename = encodeURIComponent(item.filename).replace(
      /['()]/g,
      escape
    );

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        "Content-Type": item.mimeType,
        "Content-Disposition": `attachment; filename*=UTF-8''${safeFilename}`,
        ...(item.sizeBytes ? { "Content-Length": String(item.sizeBytes) } : {}),
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Download failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
