import { NextRequest, NextResponse } from "next/server";
import {
  getCurrentRootFolder,
  listDriveTopFolders,
  setRootGalleryFolder,
} from "@/lib/drive-sync";

export async function GET(request: NextRequest) {
  try {
    const parentId = request.nextUrl.searchParams.get("parentId");
    if (parentId) {
      const availableFolders = await listDriveTopFolders(parentId);
      return NextResponse.json({ availableFolders });
    }

    const [root, availableFolders] = await Promise.all([
      getCurrentRootFolder(),
      listDriveTopFolders("root"),
    ]);
    return NextResponse.json({ root, availableFolders });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load root settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      folderName?: string;
      driveFolderId?: string;
    };
    const root = await setRootGalleryFolder(body);
    return NextResponse.json({ root });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to update root folder";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
