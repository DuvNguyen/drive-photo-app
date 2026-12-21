export interface MediaItem {
  id: string;
  driveFileId: string;
  folderId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  takenAt: string | null;
  createdAt: string;
  thumbUrl: string | null;
  previewUrl: string | null;
  isFavorite: boolean;
  syncStatus: string;
}

export interface FolderItem {
  id: string;
  driveFolderId: string;
  name: string;
}

export interface UploadTask {
  id: string;
  file: File;
  progress: number;
  status: "queued" | "checking" | "uploading" | "processing" | "done" | "skipped" | "error";
  error?: string;
}
