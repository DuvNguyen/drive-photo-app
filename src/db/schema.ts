import {
  pgTable,
  uuid,
  text,
  bigint,
  integer,
  timestamp,
  boolean,
  index,
} from "drizzle-orm/pg-core";

export const authTokens = pgTable("auth_tokens", {
  id: text("id").primaryKey(), // e.g., "primary" for single-owner mode
  email: text("email"),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  accessToken: text("access_token"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  driveChangesPageToken: text("drive_changes_page_token"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const folders = pgTable("folders", {
  id: uuid("id").defaultRandom().primaryKey(),
  driveFolderId: text("drive_folder_id").notNull().unique(),
  name: text("name").notNull(),
  parentDriveId: text("parent_drive_id"),
  isRootGallery: boolean("is_root_gallery").default(false).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const mediaItems = pgTable(
  "media_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    driveFileId: text("drive_file_id").notNull().unique(),
    folderId: text("folder_id"),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    md5Checksum: text("md5_checksum"),
    width: integer("width"),
    height: integer("height"),
    takenAt: timestamp("taken_at", { withTimezone: true }),
    r2ThumbKey: text("r2_thumb_key"),
    r2PreviewKey: text("r2_preview_key"),
    isFavorite: boolean("is_favorite").default(false).notNull(),
    syncStatus: text("sync_status").default("pending").notNull(), // pending | ready | error
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("media_items_taken_at_idx").on(table.takenAt),
    index("media_items_folder_id_idx").on(table.folderId),
    index("media_items_md5_idx").on(table.md5Checksum),
    index("media_items_favorite_idx").on(table.isFavorite),
  ]
);
