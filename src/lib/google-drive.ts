import { google } from "googleapis";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { authTokens } from "@/db/schema";
import { decryptText, encryptText } from "./crypto";

const PRIMARY_TOKEN_ID = "primary";

export const DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/userinfo.email",
];

export function createOAuth2Client() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("Google OAuth environment variables are not configured");
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function getGoogleAuthUrl(): string {
  const oauth2Client = createOAuth2Client();
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: DRIVE_SCOPES,
  });
}

/** Stores or updates the encrypted Google OAuth refresh token in Neon. */
export async function saveGoogleTokens(params: {
  email?: string | null;
  refreshToken: string;
  accessToken?: string | null;
  expiresAt?: Date | null;
}) {
  const db = getDb();
  const encryptedRefreshToken = encryptText(params.refreshToken);

  await db
    .insert(authTokens)
    .values({
      id: PRIMARY_TOKEN_ID,
      email: params.email ?? null,
      encryptedRefreshToken,
      accessToken: params.accessToken ?? null,
      expiresAt: params.expiresAt ?? null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: authTokens.id,
      set: {
        email: params.email ?? null,
        encryptedRefreshToken,
        accessToken: params.accessToken ?? null,
        expiresAt: params.expiresAt ?? null,
        updatedAt: new Date(),
      },
    });
}

/** Returns an authenticated OAuth2Client using the stored refresh token. */
export async function getAuthenticatedOAuthClient() {
  const db = getDb();
  const [record] = await db
    .select()
    .from(authTokens)
    .where(eq(authTokens.id, PRIMARY_TOKEN_ID))
    .limit(1);

  if (!record) {
    throw new Error("Google Drive is not connected yet");
  }

  const refreshToken = decryptText(record.encryptedRefreshToken);
  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials({
    refresh_token: refreshToken,
    access_token: record.accessToken ?? undefined,
    expiry_date: record.expiresAt ? record.expiresAt.getTime() : undefined,
  });

  // Persist refreshed access tokens when Google issues a new one
  oauth2Client.on("tokens", async (tokens) => {
    if (tokens.access_token) {
      await db
        .update(authTokens)
        .set({
          accessToken: tokens.access_token,
          expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
          updatedAt: new Date(),
        })
        .where(eq(authTokens.id, PRIMARY_TOKEN_ID));
    }
  });

  return oauth2Client;
}

/** Returns an authenticated Google Drive v3 client using the stored refresh token. */
export async function getDriveClient() {
  const oauth2Client = await getAuthenticatedOAuthClient();
  return google.drive({ version: "v3", auth: oauth2Client });
}
