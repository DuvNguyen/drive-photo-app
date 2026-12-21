import { NextRequest, NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import JSZip from "jszip";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { getDriveClient } from "@/lib/google-drive";

export async function POST(request: NextRequest) {
  try {
    const { ids } = (await request.json()) as { ids?: string[] };
    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { error: "ids array is required" },
        { status: 400 }
      );
    }

    const db = getDb();
    const items = await db
      .select()
      .from(mediaItems)
      .where(inArray(mediaItems.id, ids.slice(0, 50)));

    if (items.length === 0) {
      return NextResponse.json({ error: "No matching items" }, { status: 404 });
    }

    const drive = await getDriveClient();
    const zip = new JSZip();

    await Promise.all(
      items.map(async (item) => {
        const res = await drive.files.get(
          { fileId: item.driveFileId, alt: "media" },
          { responseType: "arraybuffer" }
        );
        zip.file(item.filename, Buffer.from(res.data as ArrayBuffer));
      })
    );

    const zipBuffer = await zip.generateAsync({
      type: "nodebuffer",
      compression: "STORE", // Media is already compressed; STORE is much faster
    });

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="drive-gallery-${Date.now()}.zip"`,
        "Content-Length": String(zipBuffer.length),
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Batch ZIP download failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
