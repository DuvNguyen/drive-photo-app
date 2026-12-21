import { NextRequest, NextResponse } from "next/server";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { getAuthenticatedOAuthClient, getDriveClient } from "@/lib/google-drive";

export async function GET(
  request: NextRequest,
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

    const rangeHeader = request.headers.get("range");
    const safeFilename = encodeURIComponent(item.filename).replace(
      /['()]/g,
      escape
    );

    // Forward Range requests directly to Google Drive so iOS Safari can play & scrub <video>
    if (rangeHeader) {
      const oauth2 = await getAuthenticatedOAuthClient();
      const { token } = await oauth2.getAccessToken();
      const driveRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${item.driveFileId}?alt=media`,
        {
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            Range: rangeHeader,
          },
        }
      );

      const headers = new Headers();
      headers.set("Content-Type", item.mimeType);
      headers.set("Accept-Ranges", "bytes");
      const contentRange = driveRes.headers.get("content-range");
      const contentLength = driveRes.headers.get("content-length");
      if (contentRange) headers.set("Content-Range", contentRange);
      if (contentLength) headers.set("Content-Length", contentLength);

      return new NextResponse(driveRes.body, {
        status: driveRes.status,
        headers,
      });
    }

    const drive = await getDriveClient();
    const driveStreamRes = await drive.files.get(
      { fileId: item.driveFileId, alt: "media" },
      { responseType: "stream" }
    );

    const webStream = Readable.toWeb(
      driveStreamRes.data as unknown as Readable
    ) as ReadableStream<Uint8Array>;

    const isDownload = request.nextUrl.searchParams.get("download") === "1";

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        "Content-Type": item.mimeType,
        "Accept-Ranges": "bytes",
        ...(isDownload
          ? { "Content-Disposition": `attachment; filename*=UTF-8''${safeFilename}` }
          : {}),
        ...(item.sizeBytes ? { "Content-Length": String(item.sizeBytes) } : {}),
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Download failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
