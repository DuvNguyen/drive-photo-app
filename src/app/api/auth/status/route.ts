import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authTokens } from "@/db/schema";

export async function GET() {
  try {
    const db = getDb();
    const [token] = await db
      .select({
        email: authTokens.email,
        updatedAt: authTokens.updatedAt,
      })
      .from(authTokens)
      .where(eq(authTokens.id, "primary"))
      .limit(1);

    return NextResponse.json({
      connected: Boolean(token),
      email: token?.email ?? null,
      updatedAt: token?.updatedAt ?? null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database check failed";
    return NextResponse.json({ connected: false, error: message }, { status: 500 });
  }
}
