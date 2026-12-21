import { NextRequest, NextResponse } from "next/server";
import { syncDriveGallery } from "@/lib/drive-sync";

export async function POST(request: NextRequest) {
  try {
    let folderId: string | undefined;
    try {
      const body = (await request.json()) as { folderId?: string };
      folderId = body.folderId;
    } catch {
      // Allow empty POST body
    }

    const result = await syncDriveGallery(folderId);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
