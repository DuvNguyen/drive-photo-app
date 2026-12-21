import { NextRequest, NextResponse } from "next/server";
import { deleteMediaByIds } from "@/lib/drive-sync";

export async function POST(request: NextRequest) {
  try {
    const { ids } = (await request.json()) as { ids?: string[] };
    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { error: "ids array is required" },
        { status: 400 }
      );
    }

    const deleted = await deleteMediaByIds(ids.slice(0, 100));
    return NextResponse.json({ deleted });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Batch delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
