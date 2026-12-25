import { NextRequest, NextResponse } from "next/server";
import { ensureRootGalleryFolder } from "@/lib/drive-sync";
import { getAuthenticatedOAuthClient } from "@/lib/google-drive";

export async function POST(request: NextRequest) {
  try {
    const { filename, mimeType, sizeBytes, folderId, lastModified } =
      (await request.json()) as {
        filename?: string;
        mimeType?: string;
        sizeBytes?: number;
        folderId?: string;
        lastModified?: number;
      };

    if (!filename || !mimeType) {
      return NextResponse.json(
        { error: "filename and mimeType are required" },
        { status: 400 }
      );
    }

    const oauth2Client = await getAuthenticatedOAuthClient();
    const { token } = await oauth2Client.getAccessToken();

    if (!token) {
      return NextResponse.json(
        { error: "Failed to acquire Google access token" },
        { status: 401 }
      );
    }

    const targetFolder = folderId || (await ensureRootGalleryFolder());
    const origin = request.headers.get("origin");

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mimeType,
    };

    if (typeof sizeBytes === "number" && sizeBytes > 0) {
      headers["X-Upload-Content-Length"] = String(sizeBytes);
    }
    if (origin) {
      headers["Origin"] = origin;
    }

    const driveRes = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: filename,
          ...(targetFolder ? { parents: [targetFolder] } : {}),
          // Keep the device's own file date (videos / Live Photo MOV have no EXIF here)
          ...(typeof lastModified === "number" &&
          lastModified > 0 &&
          lastModified <= Date.now() + 86_400_000
            ? { createdTime: new Date(lastModified).toISOString() }
            : {}),
        }),
      }
    );

    if (!driveRes.ok) {
      const detail = await driveRes.text();
      return NextResponse.json(
        { error: "Google Drive rejected upload session", detail },
        { status: driveRes.status }
      );
    }

    const uploadUrl = driveRes.headers.get("location");
    if (!uploadUrl) {
      return NextResponse.json(
        { error: "Missing resumable upload location from Google Drive" },
        { status: 502 }
      );
    }

    return NextResponse.json({ uploadUrl });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to create upload session";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
