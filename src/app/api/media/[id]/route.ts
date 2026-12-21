import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { mediaItems } from "@/db/schema";
import { deleteMediaByIds } from "@/lib/drive-sync";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { isFavorite } = (await request.json()) as { isFavorite?: boolean };
    if (typeof isFavorite !== "boolean") {
      return NextResponse.json(
        { error: "isFavorite boolean is required" },
        { status: 400 }
      );
    }

    const db = getDb();
    const [updated] = await db
      .update(mediaItems)
      .set({ isFavorite })
      .where(eq(mediaItems.id, id))
      .returning({ id: mediaItems.id, isFavorite: mediaItems.isFavorite });

    if (!updated) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }

    return NextResponse.json(updated);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Update failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const deleted = await deleteMediaByIds([id]);
    if (deleted === 0) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }
    return NextResponse.json({ deleted });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
