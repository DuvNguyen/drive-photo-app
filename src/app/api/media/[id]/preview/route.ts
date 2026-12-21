import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { getAuthenticatedOAuthClient, getDriveClient } from "@/lib/google-drive";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const size = request.nextUrl.searchParams.get("size") === "full" ? 1600 : 400;

    const db = getDb();
    const [item] = await db
      .select()
      .from(mediaItems)
      .where(eq(mediaItems.id, id))
      .limit(1);

    if (!item) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const drive = await getDriveClient();
    const { data: fileMeta } = await drive.files.get({
      fileId: item.driveFileId,
      fields: "thumbnailLink",
    });

    if (fileMeta.thumbnailLink) {
      const oauth2 = await getAuthenticatedOAuthClient();
      const { token } = await oauth2.getAccessToken();
      const sizedUrl = fileMeta.thumbnailLink.replace(/=s\d+$/, `=s${size}`);
      const thumbRes = await fetch(sizedUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (thumbRes.ok) {
        const buf = Buffer.from(await thumbRes.arrayBuffer());
        return new NextResponse(new Uint8Array(buf), {
          status: 200,
          headers: {
            "Content-Type": thumbRes.headers.get("content-type") || "image/jpeg",
            "Cache-Control": "private, max-age=3600",
          },
        });
      }
    }

    // Fallback: stream & resize from original Drive file
    const mediaRes = await drive.files.get(
      { fileId: item.driveFileId, alt: "media" },
      { responseType: "arraybuffer" }
    );
    const webp = await sharp(Buffer.from(mediaRes.data as ArrayBuffer))
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: size === 400 ? 78 : 84 })
      .toBuffer();

    return new NextResponse(new Uint8Array(webp), {
      status: 200,
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Preview failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
