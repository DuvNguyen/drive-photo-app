"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckSquare,
  Cloud,
  Download,
  FolderPlus,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type { FolderItem, MediaItem, UploadTask } from "@/types/gallery";
import { PhotoGrid } from "./PhotoGrid";
import { Lightbox } from "./Lightbox";
import { UploadQueue } from "./UploadQueue";

const MAX_CONCURRENT_UPLOADS = 2;

function uploadViaResumableUrl(
  uploadUrl: string,
  file: File,
  onProgress: (pct: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader(
      "Content-Type",
      file.type || "application/octet-stream"
    );

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as { id?: string };
          if (parsed.id) {
            resolve(parsed.id);
            return;
          }
        } catch {
          // fall through
        }
        reject(new Error("Thiếu fileId từ Google Drive"));
      } else {
        reject(new Error(`Drive trả về mã ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Lỗi kết nối khi upload trực tiếp"));
    xhr.send(file);
  });
}

export function GalleryApp() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [zipping, setZipping] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Register Service Worker only in production; unregister in dev to avoid stale Turbopack chunks
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    } else {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => reg.unregister());
      });
    }
  }, []);

  const fetchMedia = useCallback(
    async (cursor?: string | null, append = false) => {
      setLoadingMore(true);
      try {
        const params = new URLSearchParams();
        if (activeFolderId) params.set("folderId", activeFolderId);
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (cursor) params.set("cursor", cursor);

        const res = await fetch(`/api/media?${params.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          items: MediaItem[];
          nextCursor: string | null;
        };

        setItems((prev) => (append ? [...prev, ...data.items] : data.items));
        setNextCursor(data.nextCursor);
      } finally {
        setLoadingMore(false);
      }
    },
    [activeFolderId, searchQuery]
  );

  const loadInitialState = useCallback(async () => {
    const [statusRes, foldersRes] = await Promise.all([
      fetch("/api/auth/status"),
      fetch("/api/folders"),
    ]);

    if (statusRes.ok) {
      const status = (await statusRes.json()) as {
        connected: boolean;
        email: string | null;
      };
      setConnected(status.connected);
      setAccountEmail(status.email);
    } else {
      setConnected(false);
    }

    if (foldersRes.ok) {
      const folderData = (await foldersRes.json()) as { folders: FolderItem[] };
      setFolders(folderData.folders ?? []);
    }
  }, []);

  useEffect(() => {
    loadInitialState();
  }, [loadInitialState]);

  useEffect(() => {
    fetchMedia(null, false);
  }, [fetchMedia]);

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch("/api/sync", { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setSyncError(data.error || `Đồng bộ thất bại (${res.status})`);
        return;
      }
      await Promise.all([loadInitialState(), fetchMedia(null, false)]);
    } catch {
      setSyncError("Không thể kết nối máy chủ");
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newAlbumName.trim();
    if (!trimmed) return;
    const res = await fetch("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: trimmed }),
    });
    if (res.ok) {
      const { folder } = (await res.json()) as { folder: FolderItem };
      setFolders((prev) =>
        [...prev, folder].sort((a, b) => a.name.localeCompare(b.name))
      );
      setActiveFolderId(folder.driveFolderId);
      setNewAlbumName("");
      setCreatingAlbum(false);
    }
  };

  const updateTask = (id: string, patch: Partial<UploadTask>) => {
    setUploadTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (fileInputRef.current) fileInputRef.current.value = "";

    const newTasks: UploadTask[] = files.map((file) => ({
      id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
      file,
      progress: 0,
      status: "checking",
    }));
    setUploadTasks((prev) => [...newTasks, ...prev]);

    // 1. Pre-check duplicates against Neon
    let duplicateSet = new Set<string>();
    try {
      const checkRes = await fetch("/api/upload/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          files: files.map((f) => ({ filename: f.name, sizeBytes: f.size })),
        }),
      });
      if (checkRes.ok) {
        const { duplicates } = (await checkRes.json()) as {
          duplicates: Array<{ filename: string; sizeBytes: number }>;
        };
        duplicateSet = new Set(
          duplicates.map((d) => `${d.filename}:${d.sizeBytes}`)
        );
      }
    } catch {
      // Proceed if check fails
    }

    const queue: UploadTask[] = [];
    for (const task of newTasks) {
      if (duplicateSet.has(`${task.file.name}:${task.file.size}`)) {
        updateTask(task.id, { status: "skipped", progress: 100 });
      } else {
        updateTask(task.id, { status: "queued" });
        queue.push(task);
      }
    }

    // 2. Process queue with bounded concurrency (2 files at a time)
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        const current = queue[cursor++];
        if (!current) break;

        updateTask(current.id, { status: "uploading", progress: 5 });
        try {
          let driveFileId: string | null = null;
          const mimeType = current.file.type || "application/octet-stream";

          try {
            const sessionRes = await fetch("/api/upload/session", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                filename: current.file.name,
                mimeType,
                sizeBytes: current.file.size,
                folderId: activeFolderId ?? undefined,
              }),
            });

            if (sessionRes.ok) {
              const { uploadUrl } = (await sessionRes.json()) as {
                uploadUrl: string;
              };
              driveFileId = await uploadViaResumableUrl(
                uploadUrl,
                current.file,
                (pct) => updateTask(current.id, { progress: pct })
              );
            }
          } catch {
            // Fallback to server upload for smaller files
          }

          if (driveFileId) {
            updateTask(current.id, { status: "processing", progress: 95 });
            const completeRes = await fetch("/api/upload/complete", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ driveFileId }),
            });
            if (!completeRes.ok) throw new Error("Xử lý ảnh thất bại");
          } else {
            const form = new FormData();
            form.append("file", current.file);
            if (activeFolderId) form.append("folderId", activeFolderId);
            const directRes = await fetch("/api/upload/direct", {
              method: "POST",
              body: form,
            });
            if (!directRes.ok) throw new Error("Upload thất bại");
          }

          updateTask(current.id, { status: "done", progress: 100 });
        } catch (err) {
          updateTask(current.id, {
            status: "error",
            error: err instanceof Error ? err.message : "Lỗi",
          });
        }
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(MAX_CONCURRENT_UPLOADS, queue.length) },
        () => worker()
      )
    );

    if (queue.length > 0) {
      fetchMedia(null, false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchZip = async () => {
    if (selectedIds.size === 0 || zipping) return;
    setZipping(true);
    try {
      const res = await fetch("/api/media/zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Array.from(selectedIds) }),
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `photos-${Date.now()}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setZipping(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F6F2] pb-24 text-[#1C1B19]">
      {/* Sticky Apple Photos-style Header */}
      <header className="safe-top sticky top-0 z-30 border-b border-[#E6E4DD]/80 bg-[#F7F6F2]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#1C1B19]">
              Thư viện
            </h1>
            {accountEmail && (
              <p className="text-[11px] text-[#78756E]">
                {accountEmail}{" "}
                <a
                  href="/api/auth/google"
                  className="underline underline-offset-2 hover:text-[#1C1B19]"
                >
                  · Cấp quyền lại
                </a>
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen((s) => !s)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E6E4DD] bg-white text-[#1C1B19] transition active:scale-95"
              aria-label="Tìm kiếm"
            >
              <Search className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleSync}
              disabled={syncing || !connected}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E6E4DD] bg-white text-[#1C1B19] transition active:scale-95 disabled:opacity-40"
              aria-label="Đồng bộ Drive"
            >
              <RefreshCw
                className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectionMode((m) => !m);
                setSelectedIds(new Set());
              }}
              className={`flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition active:scale-95 ${
                selectionMode
                  ? "border-[#1C1B19] bg-[#1C1B19] text-white"
                  : "border-[#E6E4DD] bg-white text-[#1C1B19]"
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              {selectionMode ? "Xong" : "Chọn"}
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!connected}
              className="flex h-9 items-center gap-1.5 rounded-full bg-[#1C1B19] px-4 text-xs font-medium text-white transition active:scale-95 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              Tải lên
            </button>
          </div>
        </div>

        {/* Collapsible Search Bar */}
        {searchOpen && (
          <div className="mx-auto max-w-7xl px-4 pb-3">
            <div className="flex items-center gap-2 rounded-2xl border border-[#E6E4DD] bg-white px-3 py-2">
              <Search className="h-4 w-4 text-[#78756E]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên ảnh..."
                className="w-full bg-transparent text-sm text-[#1C1B19] placeholder:text-[#78756E] focus:outline-none"
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-[#78756E] hover:text-[#1C1B19]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Album / Folder Filter Pills */}
        {connected && (
          <div className="mx-auto flex max-w-7xl items-center gap-2 overflow-x-auto px-4 pb-3 no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveFolderId(null)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                activeFolderId === null
                  ? "bg-[#1C1B19] text-white"
                  : "border border-[#E6E4DD] bg-white text-[#78756E] hover:text-[#1C1B19]"
              }`}
            >
              Tất cả
            </button>
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => setActiveFolderId(folder.driveFolderId)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  activeFolderId === folder.driveFolderId
                    ? "bg-[#1C1B19] text-white"
                    : "border border-[#E6E4DD] bg-white text-[#78756E] hover:text-[#1C1B19]"
                }`}
              >
                {folder.name}
              </button>
            ))}

            {creatingAlbum ? (
              <form
                onSubmit={handleCreateAlbum}
                className="flex shrink-0 items-center gap-1 rounded-full border border-[#E6E4DD] bg-white px-2.5 py-1"
              >
                <input
                  type="text"
                  value={newAlbumName}
                  onChange={(e) => setNewAlbumName(e.target.value)}
                  placeholder="Tên album..."
                  className="w-28 bg-transparent text-xs text-[#1C1B19] placeholder:text-[#78756E] focus:outline-none"
                  autoFocus
                />
                <button
                  type="submit"
                  className="rounded-full bg-[#1C1B19] px-2 py-0.5 text-[11px] font-medium text-white"
                >
                  Tạo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingAlbum(false);
                    setNewAlbumName("");
                  }}
                  className="text-[#78756E] hover:text-[#1C1B19]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setCreatingAlbum(true)}
                className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-[#D2CFC6] bg-white/70 px-3 py-1.5 text-xs font-medium text-[#78756E] transition hover:border-[#1C1B19] hover:text-[#1C1B19]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Album mới
              </button>
            )}
          </div>
        )}
      </header>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => handleFilesSelected(e.target.files)}
      />

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-0 sm:px-4 sm:pt-3">
        {syncError && (
          <div className="mx-4 my-3 flex items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 sm:mx-0">
            <span className="truncate">{syncError}</span>
            <div className="flex shrink-0 items-center gap-2">
              {syncError.toLowerCase().includes("scope") && (
                <a
                  href="/api/auth/google"
                  className="rounded-full bg-[#1C1B19] px-3 py-1 font-medium text-white"
                >
                  Cấp quyền lại
                </a>
              )}
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="text-red-700 hover:text-red-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {connected === false && (
          <div className="mx-4 my-6 flex items-center justify-between gap-4 rounded-3xl border border-[#E6E4DD] bg-white p-5 shadow-xs sm:mx-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#F7F6F2] text-[#1C1B19]">
                <Cloud className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#1C1B19]">
                  Google Drive
                </p>
                <p className="text-xs text-[#78756E]">Chưa kết nối tài khoản</p>
              </div>
            </div>
            <a
              href="/api/auth/google"
              className="shrink-0 rounded-full bg-[#1C1B19] px-4 py-2 text-xs font-medium text-white transition active:scale-95"
            >
              Kết nối
            </a>
          </div>
        )}

        <PhotoGrid
          items={items}
          hasMore={Boolean(nextCursor)}
          loadingMore={loadingMore}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onLoadMore={() => {
            if (nextCursor && !loadingMore) fetchMedia(nextCursor, true);
          }}
          onToggleSelect={toggleSelect}
          onOpenItem={(idx) => setLightboxIndex(idx)}
        />
      </main>

      {/* Floating Multi-Select Action Bar */}
      {selectionMode && (
        <div className="safe-bottom fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit items-center gap-3 rounded-full border border-[#E6E4DD] bg-white/95 px-5 py-2.5 shadow-lg backdrop-blur-xl">
          <span className="text-xs font-medium text-[#1C1B19]">
            Đã chọn {selectedIds.size}
          </span>
          <button
            type="button"
            onClick={handleBatchZip}
            disabled={selectedIds.size === 0 || zipping}
            className="flex items-center gap-1.5 rounded-full bg-[#1C1B19] px-4 py-1.5 text-xs font-medium text-white transition active:scale-95 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {zipping ? "Đang nén..." : "Tải ZIP"}
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectionMode(false);
              setSelectedIds(new Set());
            }}
            className="text-xs font-medium text-[#78756E] hover:text-[#1C1B19]"
          >
            Hủy
          </button>
        </div>
      )}

      {/* Upload Queue Drawer */}
      <UploadQueue
        tasks={uploadTasks}
        onClearCompleted={() => setUploadTasks([])}
      />

      {/* Fullscreen Apple Photos-style Lightbox */}
      {lightboxIndex !== null && (
        <Lightbox
          items={items}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onChangeIndex={setLightboxIndex}
        />
      )}
    </div>
  );
}
