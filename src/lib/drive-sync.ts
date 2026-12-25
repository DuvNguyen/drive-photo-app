import { and, eq, ilike, inArray } from "drizzle-orm";
import type { drive_v3 } from "googleapis";
import { getDb } from "@/db";
import { authTokens, folders, mediaItems } from "@/db/schema";
import { getDriveClient } from "./google-drive";
import { generateWebpVariants, isImageMime, isSupportedMediaMime } from "./media";
import { deleteFromR2, isR2Configured, uploadToR2 } from "./r2";
import {
  EXIF_HEAD_BYTES,
  filenameStem,
  parseDriveExifTime,
  readExifTakenAt,
} from "./taken-at";

const ROOT_GALLERY_FOLDER_NAME = "drive-photo-app";
const MAX_INLINE_IMAGE_BYTES = 35 * 1024 * 1024; // 35MB cap for full-buffer sharp conversion
const DRIVE_FILE_FIELDS =
  "id, name, mimeType, size, md5Checksum, createdTime, parents, thumbnailLink, imageMediaMetadata, trashed";

/**
 * Ensures the root `drive-photo-app` folder exists in Google Drive and Neon.
 * Uses GOOGLE_DRIVE_FOLDER_ID if set, otherwise finds or creates `drive-photo-app` in My Drive.
 */
export async function ensureRootGalleryFolder(
  existingDrive?: drive_v3.Drive
): Promise<string> {
  const db = getDb();
  const [cachedRoot] = await db
    .select()
    .from(folders)
    .where(eq(folders.isRootGallery, true))
    .limit(1);

  if (cachedRoot) {
    return cachedRoot.driveFolderId;
  }

  const drive = existingDrive ?? (await getDriveClient());
  let rootId = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim() || "";
  let rootName = ROOT_GALLERY_FOLDER_NAME;

  if (!rootId) {
    const searchRes = await drive.files.list({
      q: `name = '${ROOT_GALLERY_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`,
      fields: "files(id, name)",
      pageSize: 1,
    });

    const found = searchRes.data.files?.[0];
    if (found?.id) {
      rootId = found.id;
      rootName = found.name || ROOT_GALLERY_FOLDER_NAME;
    } else {
      const created = await drive.files.create({
        requestBody: {
          name: ROOT_GALLERY_FOLDER_NAME,
          mimeType: "application/vnd.google-apps.folder",
        },
        fields: "id, name",
      });
      if (!created.data.id) {
        throw new Error("Failed to create drive-photo-app folder in Google Drive");
      }
      rootId = created.data.id;
      rootName = created.data.name || ROOT_GALLERY_FOLDER_NAME;
    }
  }

  await db
    .insert(folders)
    .values({
      driveFolderId: rootId,
      name: rootName,
      parentDriveId: "root",
      isRootGallery: true,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: folders.driveFolderId,
      set: {
        isRootGallery: true,
        updatedAt: new Date(),
      },
    });

  return rootId;
}

/** Lists folders inside a given Google Drive parent folder for the Root tree picker. */
export async function listDriveTopFolders(parentId = "root") {
  const drive = await getDriveClient();
  const safeParent = parentId.replace(/'/g, "\\'");
  const res = await drive.files.list({
    q: `mimeType = 'application/vnd.google-apps.folder' and '${safeParent}' in parents and trashed = false`,
    fields: "files(id, name)",
    orderBy: "name",
    pageSize: 100,
  });
  return (res.data.files ?? []).filter(
    (f): f is { id: string; name: string } => Boolean(f.id && f.name)
  );
}

/** Gets current root folder metadata, auto-creating `drive-photo-app` if missing. */
export async function getCurrentRootFolder() {
  const drive = await getDriveClient();
  const rootId = await ensureRootGalleryFolder(drive);
  const db = getDb();
  const [row] = await db
    .select()
    .from(folders)
    .where(eq(folders.driveFolderId, rootId))
    .limit(1);

  return {
    driveFolderId: rootId,
    name: row?.name ?? ROOT_GALLERY_FOLDER_NAME,
  };
}

/**
 * Switches the root gallery folder by folderName (finds or creates in My Drive)
 * or by an existing driveFolderId, then resets delta sync token.
 */
export async function setRootGalleryFolder(params: {
  folderName?: string;
  driveFolderId?: string;
}) {
  const drive = await getDriveClient();
  const db = getDb();

  let targetId = params.driveFolderId?.trim() || "";
  let targetName = params.folderName?.trim() || "";

  if (targetId) {
    const { data } = await drive.files.get({
      fileId: targetId,
      fields: "id, name, trashed",
    });
    if (!data.id || data.trashed) {
      throw new Error("Thư mục không tồn tại hoặc đã bị xóa trên Drive");
    }
    targetId = data.id;
    targetName = data.name || targetName || ROOT_GALLERY_FOLDER_NAME;
  } else {
    const desiredName = targetName || ROOT_GALLERY_FOLDER_NAME;
    const searchRes = await drive.files.list({
      q: `name = '${desiredName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`,
      fields: "files(id, name)",
      pageSize: 1,
    });
    const found = searchRes.data.files?.[0];
    if (found?.id) {
      targetId = found.id;
      targetName = found.name || desiredName;
    } else {
      const created = await drive.files.create({
        requestBody: {
          name: desiredName,
          mimeType: "application/vnd.google-apps.folder",
        },
        fields: "id, name",
      });
      if (!created.data.id) {
        throw new Error("Không thể tạo thư mục mới trên Google Drive");
      }
      targetId = created.data.id;
      targetName = created.data.name || desiredName;
    }
  }

  // Clear previous root flag and reset delta token so next sync indexes the new root
  await db.update(folders).set({ isRootGallery: false });
  await db
    .insert(folders)
    .values({
      driveFolderId: targetId,
      name: targetName,
      parentDriveId: "root",
      isRootGallery: true,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: folders.driveFolderId,
      set: {
        name: targetName,
        isRootGallery: true,
        updatedAt: new Date(),
      },
    });

  await db
    .update(authTokens)
    .set({ driveChangesPageToken: null, updatedAt: new Date() })
    .where(eq(authTokens.id, "primary"));

  return { driveFolderId: targetId, name: targetName };
}

export type DriveFileRecord = drive_v3.Schema$File;

/** Downloads only the head of a file — enough to read EXIF without the full image. */
export async function downloadDriveHead(
  drive: drive_v3.Drive,
  fileId: string
): Promise<Buffer | null> {
  try {
    const response = await drive.files.get(
      { fileId, alt: "media" },
      {
        responseType: "arraybuffer",
        headers: { Range: `bytes=0-${EXIF_HEAD_BYTES - 1}` },
      }
    );
    return Buffer.from(response.data as ArrayBuffer);
  } catch {
    return null;
  }
}

function parseCreatedTime(file: DriveFileRecord): Date | null {
  if (!file.createdTime) return null;
  const parsed = new Date(file.createdTime);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Capture-time priority:
 * 1. EXIF read from the image bytes (with timezone offset when present)
 * 2. Drive's parsed EXIF time
 * 3. Live Photo sibling (same name stem, image) for the paired video
 * 4. Drive createdTime (set from the device's file date on upload)
 */
async function resolveTakenAt(
  file: DriveFileRecord,
  folderId: string | null,
  exifDate: Date | null
): Promise<Date> {
  if (exifDate) return exifDate;

  const driveExif = parseDriveExifTime(file.imageMediaMetadata?.time);
  if (driveExif) return driveExif;

  if (file.name && file.mimeType?.startsWith("video/")) {
    const stem = filenameStem(file.name);
    const db = getDb();
    const siblings = await db
      .select({
        takenAt: mediaItems.takenAt,
        mimeType: mediaItems.mimeType,
      })
      .from(mediaItems)
      .where(
        and(
          ilike(mediaItems.filename, `${stem.replace(/[%_]/g, "\\$&")}.%`),
          folderId ? eq(mediaItems.folderId, folderId) : undefined
        )
      );
    const image = siblings.find(
      (s) => s.mimeType.startsWith("image/") && s.takenAt
    );
    if (image?.takenAt) return image.takenAt;
  }

  return parseCreatedTime(file) ?? new Date();
}

async function downloadDriveFileBuffer(
  drive: drive_v3.Drive,
  fileId: string
): Promise<Buffer> {
  const response = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "arraybuffer" }
  );
  return Buffer.from(response.data as ArrayBuffer);
}

async function fetchDriveThumbnailBuffer(
  thumbnailLink: string
): Promise<Buffer | null> {
  try {
    const highResLink = thumbnailLink.replace(/=s\d+$/, "=s1600");
    const res = await fetch(highResLink);
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Generates WebP thumb + preview for a Drive file, uploads them to R2,
 * and upserts the item into Neon Postgres.
 */
export async function indexDriveFile(
  drive: drive_v3.Drive,
  file: DriveFileRecord,
  overrideBuffer?: Buffer
) {
  if (!file.id || !file.name || !file.mimeType) return null;
  if (!isSupportedMediaMime(file.mimeType)) return null;

  const sizeBytes = Number(file.size ?? overrideBuffer?.length ?? 0);
  const folderId = file.parents?.[0] ?? null;

  let sourceBuffer: Buffer | null = overrideBuffer ?? null;
  let hasOriginalBuffer = Boolean(overrideBuffer);
  if (!sourceBuffer) {
    if (isImageMime(file.mimeType) && sizeBytes <= MAX_INLINE_IMAGE_BYTES && isR2Configured()) {
      try {
        sourceBuffer = await downloadDriveFileBuffer(drive, file.id);
        hasOriginalBuffer = true;
      } catch {
        sourceBuffer = null;
      }
    }
    if (!sourceBuffer && file.thumbnailLink) {
      sourceBuffer = await fetchDriveThumbnailBuffer(file.thumbnailLink);
    }
  }

  let exifDate: Date | null = null;
  if (isImageMime(file.mimeType)) {
    const head =
      hasOriginalBuffer && sourceBuffer
        ? sourceBuffer
        : await downloadDriveHead(drive, file.id);
    if (head) exifDate = await readExifTakenAt(head);
  }
  const takenAt = await resolveTakenAt(file, folderId, exifDate);

  let r2ThumbKey: string | null = null;
  let r2PreviewKey: string | null = null;
  let width = file.imageMediaMetadata?.width ?? null;
  let height = file.imageMediaMetadata?.height ?? null;
  let syncStatus: "ready" | "pending" = "pending";

  if (sourceBuffer) {
    const variants = await generateWebpVariants(sourceBuffer);
    if (variants) {
      width = width ?? variants.width;
      height = height ?? variants.height;
      if (isR2Configured()) {
        r2ThumbKey = `thumbs/${file.id}.webp`;
        r2PreviewKey = `previews/${file.id}.webp`;
        await Promise.all([
          uploadToR2(r2ThumbKey, variants.thumb),
          uploadToR2(r2PreviewKey, variants.preview),
        ]);
      }
      syncStatus = "ready";
    }
  } else if (!isR2Configured()) {
    syncStatus = "ready";
  }

  const db = getDb();
  const [saved] = await db
    .insert(mediaItems)
    .values({
      driveFileId: file.id,
      folderId,
      filename: file.name,
      mimeType: file.mimeType,
      sizeBytes,
      md5Checksum: file.md5Checksum ?? null,
      width,
      height,
      takenAt,
      r2ThumbKey,
      r2PreviewKey,
      syncStatus,
    })
    .onConflictDoUpdate({
      target: mediaItems.driveFileId,
      set: {
        folderId,
        filename: file.name,
        mimeType: file.mimeType,
        sizeBytes,
        md5Checksum: file.md5Checksum ?? null,
        width,
        height,
        takenAt,
        ...(r2ThumbKey ? { r2ThumbKey } : {}),
        ...(r2PreviewKey ? { r2PreviewKey } : {}),
        syncStatus,
      },
    })
    .returning();

  // Live Photo: keep the paired video on the same capture time as its still
  if (saved && isImageMime(file.mimeType) && folderId) {
    const stem = filenameStem(file.name).replace(/[%_]/g, "\\$&");
    await db
      .update(mediaItems)
      .set({ takenAt })
      .where(
        and(
          eq(mediaItems.folderId, folderId),
          ilike(mediaItems.filename, `${stem}.%`),
          ilike(mediaItems.mimeType, "video/%")
        )
      )
      .catch(() => {});
  }

  return saved;
}

/** Removes a deleted/trashed Drive file from Neon and R2. */
export async function removeIndexedFile(driveFileId: string) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(mediaItems)
    .where(eq(mediaItems.driveFileId, driveFileId))
    .limit(1);

  if (!existing) return false;

  await Promise.all([
    existing.r2ThumbKey ? deleteFromR2(existing.r2ThumbKey).catch(() => {}) : Promise.resolve(),
    existing.r2PreviewKey ? deleteFromR2(existing.r2PreviewKey).catch(() => {}) : Promise.resolve(),
  ]);

  await db.delete(mediaItems).where(eq(mediaItems.driveFileId, driveFileId));
  return true;
}

/** Moves files to Google Drive Trash and removes them from S3/R2 and Neon. */
export async function deleteMediaByIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const db = getDb();
  const items = await db
    .select()
    .from(mediaItems)
    .where(inArray(mediaItems.id, ids));

  if (items.length === 0) return 0;

  const drive = await getDriveClient();
  const r2Enabled = isR2Configured();

  await Promise.all(
    items.map(async (item) => {
      // Move to Google Drive Trash (safer than permanent delete; ignore 404 if already gone)
      await drive.files
        .update({
          fileId: item.driveFileId,
          requestBody: { trashed: true },
        })
        .catch(() => {});

      if (r2Enabled) {
        await Promise.all([
          item.r2ThumbKey
            ? deleteFromR2(item.r2ThumbKey).catch(() => {})
            : Promise.resolve(),
          item.r2PreviewKey
            ? deleteFromR2(item.r2PreviewKey).catch(() => {})
            : Promise.resolve(),
        ]);
      }
    })
  );

  await db.delete(mediaItems).where(
    inArray(
      mediaItems.id,
      items.map((i) => i.id)
    )
  );
  return items.length;
}

/**
 * Syncs folders and media items from Google Drive.
 * Uses Drive changes.list if a page token exists, or performs a full folder scan.
 */
export async function syncDriveGallery(targetFolderId?: string) {
  const drive = await getDriveClient();
  const db = getDb();
  const rootFolderId =
    targetFolderId || (await ensureRootGalleryFolder(drive));

  const [tokenRow] = await db
    .select()
    .from(authTokens)
    .where(eq(authTokens.id, "primary"))
    .limit(1);

  let syncedCount = 0;
  let deletedCount = 0;
  let folderCount = 0;

  // Always sync subfolders under the root gallery folder
  const folderRes = await drive.files.list({
    q: `'${rootFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: "files(id, name, parents)",
    pageSize: 200,
  });

  const driveFolders = folderRes.data.files ?? [];
  for (const folder of driveFolders) {
    if (!folder.id || !folder.name) continue;
    await db
      .insert(folders)
      .values({
        driveFolderId: folder.id,
        name: folder.name,
        parentDriveId: folder.parents?.[0] ?? rootFolderId,
        isRootGallery: false,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: folders.driveFolderId,
        set: {
          name: folder.name,
          parentDriveId: folder.parents?.[0] ?? rootFolderId,
          updatedAt: new Date(),
        },
      });
    folderCount++;
  }

  // Delta sync via changes.list if we already have a page token
  if (tokenRow?.driveChangesPageToken && !targetFolderId) {
    let pageToken: string | undefined = tokenRow.driveChangesPageToken;
    while (pageToken) {
      const changesRes: { data: drive_v3.Schema$ChangeList } =
        await drive.changes.list({
          pageToken,
          fields: `nextPageToken, newStartPageToken, changes(fileId, removed, file(${DRIVE_FILE_FIELDS}))`,
          pageSize: 100,
        });

      for (const change of changesRes.data.changes ?? []) {
        if (!change.fileId) continue;
        if (change.removed || change.file?.trashed) {
          const removed = await removeIndexedFile(change.fileId);
          if (removed) deletedCount++;
        } else if (change.file) {
          const indexed = await indexDriveFile(drive, change.file);
          if (indexed) syncedCount++;
        }
      }

      if (changesRes.data.newStartPageToken) {
        await db
          .update(authTokens)
          .set({
            driveChangesPageToken: changesRes.data.newStartPageToken,
            updatedAt: new Date(),
          })
          .where(eq(authTokens.id, "primary"));
      }
      pageToken = changesRes.data.nextPageToken ?? undefined;
    }

    return { mode: "delta", synced: syncedCount, deleted: deletedCount, folders: folderCount };
  }

  // Initial full scan of root folder + immediate child folders
  const folderIdsToScan = [
    rootFolderId,
    ...driveFolders.map((f) => f.id).filter((id): id is string => Boolean(id)),
  ];

  for (const fId of folderIdsToScan) {
    let pageToken: string | undefined;
    do {
      const listRes = await drive.files.list({
        q: `'${fId}' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')`,
        fields: `nextPageToken, files(${DRIVE_FILE_FIELDS})`,
        pageSize: 100,
        pageToken,
      });

      for (const file of listRes.data.files ?? []) {
        const indexed = await indexDriveFile(drive, file);
        if (indexed) syncedCount++;
      }

      pageToken = listRes.data.nextPageToken ?? undefined;
    } while (pageToken);
  }

  // Save initial changes startPageToken for future delta syncs
  const startTokenRes = await drive.changes.getStartPageToken();
  if (startTokenRes.data.startPageToken) {
    await db
      .update(authTokens)
      .set({
        driveChangesPageToken: startTokenRes.data.startPageToken,
        updatedAt: new Date(),
      })
      .where(eq(authTokens.id, "primary"));
  }

  return { mode: "full", synced: syncedCount, deleted: deletedCount, folders: folderCount };
}
