import { NextResponse } from "next/server";
import { getGoogleAuthUrl } from "@/lib/google-drive";

export async function GET() {
  try {
    const url = getGoogleAuthUrl();
    return NextResponse.redirect(url);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to initialize OAuth";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
