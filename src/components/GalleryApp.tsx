"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Film,
  Folder,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  Settings,
  Share,
  Trash2,
  X,
} from "lucide-react";
import type { FolderItem, MediaItem, UploadTask } from "@/types/gallery";
import {
  clearAllLocalCache,
  clearFeedCache,
  estimateCacheUsage,
  getCachedFeed,
  getCachedMeta,
  setCachedFeed,
  setCachedMeta,
} from "@/lib/idb-cache";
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
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [saveSheetOpen, setSaveSheetOpen] = useState(false);
  const [savingToPhotos, setSavingToPhotos] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [deleteSheetOpen, setDeleteSheetOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [lightboxOriginRect, setLightboxOriginRect] = useState<DOMRect | null>(
    null
  );
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [creatingAlbumLoading, setCreatingAlbumLoading] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<
    "main" | "picker" | "albums" | "trash"
  >("main");
  const [trashItems, setTrashItems] = useState<
    Array<{
      driveFileId: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
      thumbnailLink?: string | null;
      isFolder: boolean;
    }>
  >([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [selectedTrashIds, setSelectedTrashIds] = useState<Set<string>>(
    new Set()
  );
  const [trashDeleteSheet, setTrashDeleteSheet] = useState<
    "selected" | "all" | null
  >(null);
  const [loadingTrash, setLoadingTrash] = useState(false);
  const [trashBusyId, setTrashBusyId] = useState<string | null>(null);
  const [confirmPermDeleteId, setConfirmPermDeleteId] = useState<string | null>(
    null
  );
  const [moveTargetIds, setMoveTargetIds] = useState<string[] | null>(null);
  const [movingAlbum, setMovingAlbum] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 2400);
  }, []);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    allFiles: File[];
    uniqueFiles: File[];
    duplicateFiles: File[];
    existingIds: string[];
  } | null>(null);
  const [overwritingDupes, setOverwritingDupes] = useState(false);
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);
  const [editingAlbumName, setEditingAlbumName] = useState("");
  const [confirmDeleteAlbumId, setConfirmDeleteAlbumId] = useState<
    string | null
  >(null);
  const [albumBusyId, setAlbumBusyId] = useState<string | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingRoot, setSavingRoot] = useState(false);
  const [rootFolder, setRootFolder] = useState<{
    driveFolderId: string;
    name: string;
  } | null>(null);
  const [customRootName, setCustomRootName] = useState("drive-photo-app");
  const [pickerPath, setPickerPath] = useState<
    Array<{ id: string; name: string }>
  >([{ id: "root", name: "My Drive" }]);
  const [pickerFolders, setPickerFolders] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [loadingPicker, setLoadingPicker] = useState(false);
  const [cacheSizeLabel, setCacheSizeLabel] = useState<string | null>(null);
  const [redating, setRedating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderCacheRef = useRef<
    Map<string, { items: MediaItem[]; nextCursor: string | null }>
  >(new Map());
  const mediaAbortRef = useRef<AbortController | null>(null);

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

  // Hydrate cached gallery metadata & top window from IndexedDB on cold open
  useEffect(() => {
    let active = true;
    (async () => {
      const [meta, feed] = await Promise.all([
        getCachedMeta(),
        getCachedFeed("__all__::"),
      ]);
      if (!active) return;
      if (meta) {
        if (meta.folders.length > 0) setFolders(meta.folders);
        if (meta.accountEmail) setAccountEmail(meta.accountEmail);
      }
      if (feed && feed.items.length > 0) {
        folderCacheRef.current.set("__all__::", feed);
        setItems((prev) => (prev.length === 0 ? feed.items : prev));
        setNextCursor((prev) => prev ?? feed.nextCursor);
        setInitialLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const fetchMedia = useCallback(
    async (cursor?: string | null, append = false) => {
      const scopeKey = favoriteOnly
        ? "__favorites__"
        : activeFolderId ?? "__all__";
      const cacheKey = `${scopeKey}::${searchQuery.trim()}`;

      mediaAbortRef.current?.abort();
      const controller = new AbortController();
      mediaAbortRef.current = controller;

      if (!append) {
        const cached = folderCacheRef.current.get(cacheKey);
        if (cached) {
          setItems(cached.items);
          setNextCursor(cached.nextCursor);
          setInitialLoading(false);
        } else {
          if ((activeFolderId || favoriteOnly) && !searchQuery.trim()) {
            const allCached = folderCacheRef.current.get("__all__::");
            if (allCached) {
              const matching = allCached.items.filter((item) =>
                favoriteOnly
                  ? item.isFavorite
                  : item.folderId === activeFolderId
              );
              setItems(matching);
              setInitialLoading(matching.length === 0);
            }
          }
          if (!searchQuery.trim()) {
            void getCachedFeed(cacheKey).then((idbFeed) => {
              if (controller.signal.aborted || !idbFeed) return;
              if (!folderCacheRef.current.has(cacheKey)) {
                folderCacheRef.current.set(cacheKey, idbFeed);
                setItems(idbFeed.items);
                setNextCursor(idbFeed.nextCursor);
                setInitialLoading(false);
              }
            });
          }
        }
      }

      setLoadingMore(true);
      try {
        const params = new URLSearchParams();
        if (favoriteOnly) params.set("favorite", "1");
        else if (activeFolderId) params.set("folderId", activeFolderId);
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (cursor) params.set("cursor", cursor);

        const res = await fetch(`/api/media?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          items: MediaItem[];
          nextCursor: string | null;
        };

        setItems((prev) => {
          const nextItems = append ? [...prev, ...data.items] : data.items;
          folderCacheRef.current.set(cacheKey, {
            items: nextItems,
            nextCursor: data.nextCursor,
          });
          if (!searchQuery.trim() && !append) {
            void setCachedFeed(cacheKey, nextItems, data.nextCursor);
          }
          return nextItems;
        });
        setNextCursor(data.nextCursor);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      } finally {
        setLoadingMore(false);
        setInitialLoading(false);
      }
    },
    [activeFolderId, favoriteOnly, searchQuery]
  );

  const loadInitialState = useCallback(async () => {
    const [statusRes, foldersRes] = await Promise.all([
      fetch("/api/auth/status"),
      fetch("/api/folders"),
    ]);

    let nextEmail: string | null = null;
    if (statusRes.ok) {
      const status = (await statusRes.json()) as {
        connected: boolean;
        email: string | null;
      };
      setConnected(status.connected);
      setAccountEmail(status.email);
      nextEmail = status.email;
    } else {
      setConnected(false);
    }

    if (foldersRes.ok) {
      const folderData = (await foldersRes.json()) as { folders: FolderItem[] };
      const nextFolders = folderData.folders ?? [];
      setFolders(nextFolders);
      void setCachedMeta(nextFolders, nextEmail);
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
      showToast("Đã đồng bộ thư viện");
    } catch {
      setSyncError("Không thể kết nối máy chủ");
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingAlbumLoading) return;
    const trimmed = newAlbumName.trim();
    if (!trimmed) return;
    setCreatingAlbumLoading(true);
    try {
      const res = await fetch("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.ok) {
        const { folder } = (await res.json()) as { folder: FolderItem };
        setFolders((prev) => {
          const withoutDup = prev.filter((f) => f.id !== folder.id);
          return [...withoutDup, folder].sort((a, b) =>
            a.name.localeCompare(b.name)
          );
        });
        setActiveFolderId(folder.driveFolderId);
        setNewAlbumName("");
        setCreatingAlbum(false);
      }
    } finally {
      setCreatingAlbumLoading(false);
    }
  };

  const handleRenameAlbum = async (id: string) => {
    const trimmed = editingAlbumName.trim();
    if (!trimmed) return;
    const prevFolders = folders;
    const prevEditingId = editingAlbumId;
    setFolders((prev) =>
      prev
        .map((f) => (f.id === id ? { ...f, name: trimmed } : f))
        .sort((a, b) => a.name.localeCompare(b.name))
    );
    setEditingAlbumId(null);
    folderCacheRef.current.clear();
    showToast(`Đã đổi tên thành “${trimmed}”`);

    try {
      const res = await fetch(`/api/folders/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) throw new Error("Rename failed");
      const { folder } = (await res.json()) as { folder: FolderItem };
      setFolders((prev) =>
        prev
          .map((f) => (f.id === id ? folder : f))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    } catch {
      setFolders(prevFolders);
      setEditingAlbumId(prevEditingId);
      showToast("Không thể đổi tên album");
    }
  };

  const handleDeleteAlbum = async (folder: FolderItem) => {
    const prevFolders = folders;
    const prevItems = items;
    const prevActiveFolderId = activeFolderId;

    setFolders((prev) => prev.filter((f) => f.id !== folder.id));
    setItems((prev) =>
      prev.filter((item) => item.folderId !== folder.driveFolderId)
    );
    if (activeFolderId === folder.driveFolderId) {
      setActiveFolderId(null);
    }
    setConfirmDeleteAlbumId(null);
    folderCacheRef.current.clear();
    void clearFeedCache();
    showToast(`Đã xóa album “${folder.name}”`);

    try {
      const res = await fetch(`/api/folders/${folder.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete album failed");
    } catch {
      setFolders(prevFolders);
      setItems(prevItems);
      setActiveFolderId(prevActiveFolderId);
      showToast("Không thể xóa album, đã hoàn tác");
    }
  };

  const openTrashView = async () => {
    setSettingsOpen(false);
    setTrashOpen(true);
    setSelectedTrashIds(new Set());
    setTrashDeleteSheet(null);
    setConfirmPermDeleteId(null);
    setLoadingTrash(true);
    try {
      const res = await fetch("/api/trash");
      if (!res.ok) return;
      const data = (await res.json()) as {
        items: Array<{
          driveFileId: string;
          name: string;
          mimeType: string;
          sizeBytes: number;
          thumbnailLink?: string | null;
          isFolder: boolean;
        }>;
      };
      setTrashItems(data.items ?? []);
    } finally {
      setLoadingTrash(false);
    }
  };

  const handleBatchRestoreTrash = async (idsToRestore: string[]) => {
    if (idsToRestore.length === 0) return;
    const restoreSet = new Set(idsToRestore);
    const prevTrash = trashItems;

    setTrashItems((prev) =>
      prev.filter((item) => !restoreSet.has(item.driveFileId))
    );
    setSelectedTrashIds(new Set());
    folderCacheRef.current.clear();
    showToast(
      idsToRestore.length > 1
        ? `Đã khôi phục ${idsToRestore.length} mục`
        : "Đã khôi phục"
    );

    try {
      const res = await fetch("/api/trash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileIds: idsToRestore }),
      });
      if (!res.ok) throw new Error("Restore failed");
      void Promise.all([loadInitialState(), fetchMedia(activeFolderId, false)]);
    } catch {
      setTrashItems(prevTrash);
      showToast("Không thể khôi phục, đã hoàn tác");
    }
  };

  const handleBatchPermanentDeleteTrash = async (idsToDelete: string[]) => {
    if (idsToDelete.length === 0) return;
    const deleteSet = new Set(idsToDelete);
    const prevTrash = trashItems;

    setTrashItems((prev) =>
      prev.filter((item) => !deleteSet.has(item.driveFileId))
    );
    setSelectedTrashIds(new Set());
    setTrashDeleteSheet(null);
    showToast(
      idsToDelete.length > 1
        ? `Đã xóa vĩnh viễn ${idsToDelete.length} mục`
        : "Đã xóa vĩnh viễn"
    );

    try {
      const res = await fetch("/api/trash", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileIds: idsToDelete }),
      });
      if (!res.ok) throw new Error("Permanent delete failed");
    } catch {
      setTrashItems(prevTrash);
      showToast("Không thể xóa vĩnh viễn, đã hoàn tác");
    }
  };

  const handleRestoreTrash = async (driveFileId: string) => {
    const target = trashItems.find((i) => i.driveFileId === driveFileId);
    const prevTrash = trashItems;
    setTrashItems((prev) =>
      prev.filter((item) => item.driveFileId !== driveFileId)
    );
    folderCacheRef.current.clear();
    showToast(target ? `Đã khôi phục “${target.name}”` : "Đã khôi phục");

    try {
      const res = await fetch("/api/trash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileIds: [driveFileId] }),
      });
      if (!res.ok) throw new Error("Restore failed");
      void Promise.all([loadInitialState(), fetchMedia(activeFolderId, false)]);
    } catch {
      setTrashItems(prevTrash);
      showToast("Không thể khôi phục, đã hoàn tác");
    }
  };

  const handlePermanentDeleteTrash = async (driveFileId: string) => {
    const prevTrash = trashItems;
    setTrashItems((prev) =>
      prev.filter((item) => item.driveFileId !== driveFileId)
    );
    setConfirmPermDeleteId(null);
    showToast("Đã xóa vĩnh viễn");

    try {
      const res = await fetch("/api/trash", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileIds: [driveFileId] }),
      });
      if (!res.ok) throw new Error("Permanent delete failed");
    } catch {
      setTrashItems(prevTrash);
      showToast("Không thể xóa vĩnh viễn, đã hoàn tác");
    }
  };

  const handleMoveToAlbum = async (targetFolderId: string) => {
    if (!moveTargetIds || moveTargetIds.length === 0) return;
    const idsToMove = [...moveTargetIds];
    const movedSet = new Set(idsToMove);
    const optimisticFolderId =
      targetFolderId === "__root__"
        ? (rootFolder?.driveFolderId ?? "__root__")
        : targetFolderId;

    // Snapshot for rollback if background request fails
    const prevItems = items;
    const prevLightboxIndex = lightboxIndex;

    // 1. Optimistic UI: close modal & update state immediately (0ms perceived latency)
    setMoveTargetIds(null);
    setSelectionMode(false);
    setSelectedIds(new Set());
    folderCacheRef.current.clear();
    void clearFeedCache();

    const targetAlbumName =
      targetFolderId === "__root__"
        ? null
        : (folders.find((f) => f.driveFolderId === targetFolderId)?.name ??
          "Album");
    const msg =
      targetAlbumName === null
        ? idsToMove.length > 1
          ? `Đã gỡ ${idsToMove.length} mục khỏi album`
          : "Đã gỡ khỏi album"
        : idsToMove.length > 1
          ? `Đã thêm ${idsToMove.length} mục vào “${targetAlbumName}”`
          : `Đã thêm vào “${targetAlbumName}”`;
    showToast(msg);

    const shouldRemoveFromCurrentView =
      Boolean(activeFolderId) && activeFolderId !== optimisticFolderId;

    setItems((prev) =>
      shouldRemoveFromCurrentView
        ? prev.filter((item) => !movedSet.has(item.id))
        : prev.map((item) =>
            movedSet.has(item.id)
              ? { ...item, folderId: optimisticFolderId }
              : item
          )
    );

    if (shouldRemoveFromCurrentView && lightboxIndex !== null) {
      const remainingCount = prevItems.filter(
        (item) => !movedSet.has(item.id)
      ).length;
      if (remainingCount === 0) {
        setLightboxIndex(null);
        setLightboxOriginRect(null);
      } else if (lightboxIndex >= remainingCount) {
        setLightboxIndex(remainingCount - 1);
      }
    }

    // 2. Sync Google Drive & Postgres in background
    try {
      const res = await fetch("/api/media/move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: idsToMove, targetFolderId }),
      });
      if (!res.ok) {
        throw new Error("Move failed");
      }
      const data = (await res.json()) as { targetFolderId?: string };
      const finalFolderId = data.targetFolderId ?? optimisticFolderId;
      if (finalFolderId !== optimisticFolderId) {
        setItems((prev) =>
          prev.map((item) =>
            movedSet.has(item.id)
              ? { ...item, folderId: finalFolderId }
              : item
          )
        );
      }
    } catch {
      // Rollback UI if network or Drive API failed
      setItems(prevItems);
      setLightboxIndex(prevLightboxIndex);
      setSyncError("Không thể chuyển vào album, đã hoàn tác lại.");
    }
  };

  const handleRedate = async () => {
    if (redating) return;
    setRedating(true);
    let after: string | null = null;
    let total = 0;
    try {
      for (let i = 0; i < 2000; i++) {
        const res: Response = await fetch("/api/media/redate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ after }),
        });
        if (!res.ok) throw new Error("redate failed");
        const data = (await res.json()) as {
          updated: number;
          done: boolean;
          next: string | null;
        };
        total += data.updated;
        if (data.done || !data.next) break;
        after = data.next;
      }
      folderCacheRef.current.clear();
      void clearFeedCache();
      await fetchMedia(null, false);
      showToast(total > 0 ? `Đã cập nhật ${total} ảnh` : "Ngày chụp đã chính xác");
    } catch {
      showToast("Không thể cập nhật");
    } finally {
      setRedating(false);
    }
  };

  const openSettings = async () => {
    setSettingsOpen(true);
    setSettingsView("main");
    setEditingAlbumId(null);
    setConfirmDeleteAlbumId(null);
    void estimateCacheUsage().then(setCacheSizeLabel);
    if (!connected) return;
    setLoadingSettings(true);
    try {
      const res = await fetch("/api/settings/root");
      if (!res.ok) return;
      const data = (await res.json()) as {
        root: { driveFolderId: string; name: string };
        availableFolders: Array<{ id: string; name: string }>;
      };
      setRootFolder(data.root);
      setCustomRootName(data.root.name);
      setPickerPath([{ id: "root", name: "My Drive" }]);
      setPickerFolders(data.availableFolders ?? []);
    } finally {
      setLoadingSettings(false);
    }
  };

  const browsePickerFolder = async (folder: { id: string; name: string }) => {
    setLoadingPicker(true);
    try {
      const res = await fetch(
        `/api/settings/root?parentId=${encodeURIComponent(folder.id)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        availableFolders: Array<{ id: string; name: string }>;
      };
      setPickerPath((prev) => [...prev, folder]);
      setPickerFolders(data.availableFolders ?? []);
    } finally {
      setLoadingPicker(false);
    }
  };

  const navigatePickerBack = async () => {
    if (pickerPath.length <= 1) {
      setSettingsView("main");
      return;
    }
    const nextPath = pickerPath.slice(0, -1);
    const parent = nextPath[nextPath.length - 1];
    if (!parent) return;
    setLoadingPicker(true);
    try {
      const res = await fetch(
        `/api/settings/root?parentId=${encodeURIComponent(parent.id)}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        availableFolders: Array<{ id: string; name: string }>;
      };
      setPickerPath(nextPath);
      setPickerFolders(data.availableFolders ?? []);
    } finally {
      setLoadingPicker(false);
    }
  };

  const handleSaveRoot = async (payload: {
    folderName?: string;
    driveFolderId?: string;
  }) => {
    if (savingRoot) return;
    setSavingRoot(true);
    try {
      const res = await fetch("/api/settings/root", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return;
      const { root } = (await res.json()) as {
        root: { driveFolderId: string; name: string };
      };
      setRootFolder(root);
      setCustomRootName(root.name);
      setActiveFolderId(null);
      setSettingsOpen(false);
      await handleSync();
    } finally {
      setSavingRoot(false);
    }
  };

  const updateTask = (id: string, patch: Partial<UploadTask>) => {
    setUploadTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
  };

  const startUploadBatch = async (filesToUpload: File[]) => {
    if (filesToUpload.length === 0) return;

    const queue: UploadTask[] = filesToUpload.map((file) => ({
      id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
      file,
      progress: 0,
      status: "queued",
    }));
    setUploadTasks((prev) => [...queue, ...prev]);

    // Process queue with bounded concurrency (2 files at a time)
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
                lastModified: current.file.lastModified,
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
            form.append("lastModified", String(current.file.lastModified));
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

    fetchMedia(null, false);
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (fileInputRef.current) fileInputRef.current.value = "";

    let existingNames = new Set<string>();
    let existingIds: string[] = [];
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
          duplicates: Array<{ id: string; filename: string; sizeBytes: number }>;
        };
        existingNames = new Set(
          duplicates.map((d) => d.filename.toLowerCase())
        );
        existingIds = duplicates.map((d) => d.id);
      }
    } catch {
      // Proceed if check fails
    }

    const duplicateFiles = files.filter((f) =>
      existingNames.has(f.name.toLowerCase())
    );
    const uniqueFiles = files.filter(
      (f) => !existingNames.has(f.name.toLowerCase())
    );

    if (duplicateFiles.length > 0) {
      setDuplicatePrompt({
        allFiles: files,
        uniqueFiles,
        duplicateFiles,
        existingIds,
      });
      return;
    }

    await startUploadBatch(files);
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
      setSaveSheetOpen(false);
    } finally {
      setZipping(false);
    }
  };

  const handleBatchSaveToPhotos = async () => {
    if (selectedIds.size === 0 || savingToPhotos) return;
    setSavingToPhotos(true);
    try {
      const selectedItems = items.filter((item) => selectedIds.has(item.id));
      const files = await Promise.all(
        selectedItems.map(async (item) => {
          const res = await fetch(`/api/media/${item.id}/download`);
          if (!res.ok) throw new Error("Tải ảnh thất bại");
          const blob = await res.blob();
          return new File([blob], item.filename, { type: item.mimeType });
        })
      );

      if (navigator.canShare && navigator.canShare({ files })) {
        await navigator.share({ files });
      } else {
        for (const file of files) {
          const url = URL.createObjectURL(file);
          const a = document.createElement("a");
          a.href = url;
          a.download = file.name;
          a.click();
          URL.revokeObjectURL(url);
        }
      }
      setSaveSheetOpen(false);
    } catch {
      // User cancelled share sheet or download interrupted
    } finally {
      setSavingToPhotos(false);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.size === 0) return;
    const idsToDelete = Array.from(selectedIds);
    const deletedSet = new Set(idsToDelete);
    const prevItems = items;

    setItems((prev) => prev.filter((item) => !deletedSet.has(item.id)));
    setSelectedIds(new Set());
    setSelectionMode(false);
    setDeleteSheetOpen(false);
    folderCacheRef.current.clear();
    void clearFeedCache();
    showToast(
      idsToDelete.length > 1
        ? `Đã xóa ${idsToDelete.length} mục`
        : "Đã chuyển vào Đã xóa gần đây"
    );

    try {
      const res = await fetch("/api/media/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: idsToDelete }),
      });
      if (!res.ok) throw new Error("Batch delete failed");
    } catch {
      setItems(prevItems);
      showToast("Không thể xóa, đã hoàn tác");
    }
  };

  const handleToggleFavorite = (id: string) => {
    const target = items.find((item) => item.id === id);
    if (!target) return;
    const nextFavorite = !target.isFavorite;

    // Optimistic UI update: instant 0ms response
    const updateList = (list: MediaItem[]) =>
      list.map((item) =>
        item.id === id ? { ...item, isFavorite: nextFavorite } : item
      );

    setItems((prev) =>
      favoriteOnly && !nextFavorite
        ? prev.filter((item) => item.id !== id)
        : updateList(prev)
    );
    showToast(nextFavorite ? "Đã thêm vào Yêu thích" : "Đã bỏ khỏi Yêu thích");

    // Sync in-memory caches optimistically
    for (const [key, cached] of folderCacheRef.current.entries()) {
      const updated = key.startsWith("__favorites__") && !nextFavorite
        ? cached.items.filter((i) => i.id !== id)
        : updateList(cached.items);
      folderCacheRef.current.set(key, { ...cached, items: updated });
    }

    // Async background persistence (silent rollback only if server rejects)
    fetch(`/api/media/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isFavorite: nextFavorite }),
    })
      .then((res) => {
        if (!res.ok) throw new Error("Favorite failed");
      })
      .catch(() => {
        setItems((prev) =>
          prev.map((item) =>
            item.id === id ? { ...item, isFavorite: !nextFavorite } : item
          )
        );
        showToast("Không thể cập nhật Yêu thích");
      });
  };

  const handleDeleteSingle = async (id: string) => {
    const prevItems = items;
    const prevLightboxIndex = lightboxIndex;
    const prevOriginRect = lightboxOriginRect;

    setItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (next.length === 0) {
        setLightboxIndex(null);
      } else if (lightboxIndex !== null && lightboxIndex >= next.length) {
        setLightboxIndex(next.length - 1);
      }
      return next;
    });
    folderCacheRef.current.clear();
    void clearFeedCache();
    showToast("Đã chuyển vào Đã xóa gần đây");

    try {
      const res = await fetch(`/api/media/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
    } catch {
      setItems(prevItems);
      setLightboxIndex(prevLightboxIndex);
      setLightboxOriginRect(prevOriginRect);
      showToast("Không thể xóa ảnh, đã hoàn tác");
    }
  };

  return (
    <div className="min-h-screen bg-white pb-24 dark:bg-black text-[#1d1d1f] dark:text-white">
      {/* Sticky Apple-inspired Header */}
      <header className="safe-top sticky top-0 z-30 border-b border-[#e0e0e0] dark:border-white/12 bg-white/85 dark:bg-black/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-[21px] font-semibold tracking-[-0.022em] text-[#1d1d1f] dark:text-white">
              Thư viện
            </h1>
            {accountEmail && (
              <a
                href="/api/auth/google"
                className="block truncate text-[12px] tracking-[-0.01em] text-[#7a7a7a] dark:text-[#ebebf5]/65 hover:text-[#0066cc] dark:hover:text-[#0a84ff]"
              >
                {accountEmail}
              </a>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen((s) => !s)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white transition hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95"
              aria-label="Tìm kiếm"
            >
              <Search className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handleSync}
              disabled={syncing || !connected}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white transition hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95 disabled:opacity-40"
              aria-label="Đồng bộ Drive"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={openSettings}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white transition hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95"
              aria-label="Cài đặt"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectionMode((m) => !m);
                setSelectedIds(new Set());
                setDeleteSheetOpen(false);
              }}
              className={`h-8 whitespace-nowrap rounded-full px-3.5 text-[13px] font-normal tracking-[-0.016em] transition active:scale-95 ${
                selectionMode
                  ? "bg-[#1d1d1f] text-white dark:bg-[#636366]/75 dark:text-white"
                  : "bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c]"
              }`}
            >
              {selectionMode ? "Xong" : "Chọn"}
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!connected}
              className="h-8 whitespace-nowrap rounded-full bg-[#0066cc] dark:bg-[#0a84ff] px-4 text-[13px] font-normal tracking-[-0.016em] text-white transition hover:bg-[#0071e3] dark:hover:bg-[#409cff] active:scale-95 disabled:opacity-40"
            >
              Tải lên
            </button>
          </div>
        </div>

        {/* Collapsible Search Bar */}
        {searchOpen && (
          <div className="animate-apple-pill mx-auto max-w-7xl px-4 pb-3">
            <div className="flex items-center gap-2 rounded-[11px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 px-3 py-2">
              <Search className="h-4 w-4 text-[#7a7a7a] dark:text-[#ebebf5]/65" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên ảnh..."
                className="w-full bg-transparent text-[14px] text-[#1d1d1f] dark:text-white placeholder:text-[#7a7a7a] dark:placeholder:text-[#ebebf5]/45 focus:outline-none"
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-[#7a7a7a] dark:text-[#ebebf5]/65 hover:text-[#1d1d1f] dark:hover:text-white"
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
              onClick={() => {
                setFavoriteOnly(false);
                setActiveFolderId(null);
              }}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-normal tracking-[-0.01em] transition ${
                !favoriteOnly && activeFolderId === null
                  ? "bg-[#1d1d1f] text-white dark:bg-[#636366]/75 dark:text-white"
                  : "bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#333333] dark:text-[#ebebf5]/90 hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c]"
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              onClick={() => {
                setFavoriteOnly(true);
                setActiveFolderId(null);
              }}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-normal tracking-[-0.01em] transition ${
                favoriteOnly
                  ? "bg-[#1d1d1f] text-white dark:bg-[#636366]/75 dark:text-white"
                  : "bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#333333] dark:text-[#ebebf5]/90 hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c]"
              }`}
            >
              Yêu thích
            </button>
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => {
                  setFavoriteOnly(false);
                  setActiveFolderId(folder.driveFolderId);
                }}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-normal tracking-[-0.01em] transition ${
                  !favoriteOnly && activeFolderId === folder.driveFolderId
                    ? "bg-[#1d1d1f] text-white dark:bg-[#636366]/75 dark:text-white"
                    : "bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#333333] dark:text-[#ebebf5]/90 hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c]"
                }`}
              >
                {folder.name}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                setNewAlbumName("");
                setCreatingAlbum(true);
              }}
              className="shrink-0 whitespace-nowrap rounded-full border border-[#e0e0e0] dark:border-white/12 bg-white px-3.5 dark:bg-[#1c1c1e] py-1.5 text-[12px] font-normal text-[#0066cc] dark:text-[#0a84ff] transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e]"
            >
              + Album mới
            </button>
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
                  className="rounded-full bg-[#0066cc] dark:bg-[#0a84ff] px-3 py-1 font-medium text-white"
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
          <div className="mx-4 my-6 flex items-center justify-between gap-4 rounded-3xl border border-[#e0e0e0] dark:border-white/12 bg-white p-5 dark:bg-[#1c1c1e] shadow-xs sm:mx-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white">
                <Cloud className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#1d1d1f] dark:text-white">
                  Google Drive
                </p>
                <p className="text-xs text-[#7a7a7a] dark:text-[#ebebf5]/65">Chưa kết nối tài khoản</p>
              </div>
            </div>
            <a
              href="/api/auth/google"
              className="shrink-0 rounded-full bg-[#0066cc] dark:bg-[#0a84ff] px-4 py-2 text-xs font-medium text-white transition active:scale-95"
            >
              Kết nối
            </a>
          </div>
        )}

        <PhotoGrid
          items={items}
          initialLoading={initialLoading}
          hasMore={Boolean(nextCursor)}
          loadingMore={loadingMore}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          onLoadMore={() => {
            if (nextCursor && !loadingMore) fetchMedia(nextCursor, true);
          }}
          onSetSelectedIds={setSelectedIds}
          onActivateSelection={(initialId) => {
            setSelectionMode(true);
            setSelectedIds(new Set([initialId]));
            setDeleteSheetOpen(false);
          }}
          onOpenItem={(idx, rect) => {
            setLightboxOriginRect(rect);
            setLightboxIndex(idx);
          }}
        />
      </main>

      {/* Floating Apple Photos-style Multi-Select Bar */}
      {selectionMode && (
        <div className="animate-apple-pill fixed inset-x-0 bottom-5 z-40 mx-auto mb-[env(safe-area-inset-bottom)] flex w-[calc(100%-2rem)] max-w-sm items-center justify-between rounded-full border border-[#e0e0e0] dark:border-white/12 bg-white/92 dark:bg-[#1c1c1e]/92 px-3 py-2 backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setSaveSheetOpen(true)}
            disabled={selectedIds.size === 0}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0066cc] dark:bg-[#0a84ff] text-white transition hover:bg-[#0071e3] dark:hover:bg-[#409cff] active:scale-95 disabled:opacity-35"
            aria-label="Chia sẻ hoặc lưu"
          >
            <Share className="h-4 w-4" />
          </button>

          <span className="whitespace-nowrap text-[13px] font-semibold tracking-[-0.016em] text-[#1d1d1f] dark:text-white">
            {selectedIds.size > 0
              ? `Đã chọn ${selectedIds.size} mục`
              : "Chọn mục"}
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMoveTargetIds(Array.from(selectedIds))}
              disabled={selectedIds.size === 0}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white transition hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95 disabled:opacity-35"
              aria-label="Thêm vào Album"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setDeleteSheetOpen(true)}
              disabled={selectedIds.size === 0}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#1d1d1f] dark:text-white transition hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3c] active:scale-95 disabled:opacity-35"
              aria-label="Xóa"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Apple-style Action Sheet for Batch Delete */}
      {deleteSheetOpen && (
        <div
          className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            if (!deletingBatch) setDeleteSheetOpen(false);
          }}
        >
          <div
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="overflow-hidden rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-xl">
              <div className="border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3 text-center">
                <p className="text-xs font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                  Chuyển {selectedIds.size} mục vào Đã xóa gần đây?
                </p>
              </div>
              <button
                type="button"
                onClick={handleBatchDelete}
                disabled={deletingBatch}
                className="grid w-full place-items-center px-4 py-3.5 text-[15px] font-semibold text-[#1d1d1f] dark:text-white transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
              >
                <span className={`col-start-1 row-start-1 ${deletingBatch ? "invisible" : ""}`}>
                  Xóa {selectedIds.size} mục
                </span>
                {deletingBatch && (
                  <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setDeleteSheetOpen(false)}
              disabled={deletingBatch}
              className="w-full rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 py-3.5 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] backdrop-blur-xl transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Apple-style Action Sheet for Save options */}
      {saveSheetOpen && (
        <div
          className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            if (!savingToPhotos && !zipping) setSaveSheetOpen(false);
          }}
        >
          <div
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="overflow-hidden rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-xl">
              <div className="border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3 text-center">
                <p className="text-xs font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                  Lưu {selectedIds.size} mục đã chọn
                </p>
              </div>

              <button
                type="button"
                onClick={handleBatchSaveToPhotos}
                disabled={savingToPhotos || zipping}
                className="grid w-full place-items-center border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3.5 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
              >
                <span className={`col-start-1 row-start-1 ${savingToPhotos ? "invisible" : ""}`}>
                  Lưu vào Ảnh
                </span>
                {savingToPhotos && (
                  <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                )}
              </button>

              <button
                type="button"
                onClick={handleBatchZip}
                disabled={savingToPhotos || zipping}
                className="grid w-full place-items-center px-4 py-3.5 text-[15px] font-normal text-[#1d1d1f] dark:text-white transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
              >
                <span className={`col-start-1 row-start-1 ${zipping ? "invisible" : ""}`}>
                  Tải file ZIP
                </span>
                {zipping && (
                  <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSaveSheetOpen(false)}
              disabled={savingToPhotos || zipping}
              className="w-full rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 py-3.5 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] backdrop-blur-xl transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Apple-style Settings Modal (Root Folder & Account) */}
      {settingsOpen && (
        <div
          className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            if (!savingRoot) setSettingsOpen(false);
          }}
        >
          <div
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm overflow-hidden rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3">
              {settingsView === "picker" ? (
                <button
                  type="button"
                  onClick={navigatePickerBack}
                  className="flex items-center gap-0.5 text-[14px] font-medium text-[#0066cc] dark:text-[#0a84ff]"
                >
                  <ChevronLeft className="h-4 w-4" />
                  {pickerPath.length > 1
                    ? pickerPath[pickerPath.length - 2]?.name
                    : "Cài đặt"}
                </button>
              ) : settingsView === "albums" || settingsView === "trash" ? (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsView("main");
                    setEditingAlbumId(null);
                    setConfirmDeleteAlbumId(null);
                    setConfirmPermDeleteId(null);
                  }}
                  className="flex items-center gap-0.5 text-[14px] font-medium text-[#0066cc] dark:text-[#0a84ff]"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Cài đặt
                </button>
              ) : (
                <span className="text-[15px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-white">
                  Cài đặt
                </span>
              )}
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 text-[#7a7a7a] dark:text-[#ebebf5]/65 hover:text-[#1d1d1f] dark:hover:text-white"
                aria-label="Đóng"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-4 p-4">
              {connected ? (
                settingsView === "picker" ? (
                  <div
                    key={pickerPath[pickerPath.length - 1]?.id}
                    className="animate-apple-slide-right space-y-3"
                  >
                    <p className="truncate text-[12px] font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                      {pickerPath.map((p) => p.name).join(" / ")}
                    </p>

                    <div className="max-h-56 divide-y divide-[#f0f0f0] dark:divide-white/10 overflow-y-auto rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75">
                      {loadingPicker ? (
                        <div className="py-8 text-center text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          Đang tải thư mục...
                        </div>
                      ) : pickerFolders.length === 0 ? (
                        <div className="py-8 text-center text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          Không có thư mục con
                        </div>
                      ) : (
                        pickerFolders.map((folder) => {
                          const isCurrentRoot =
                            rootFolder?.driveFolderId === folder.id;
                          return (
                            <button
                              key={folder.id}
                              type="button"
                              onClick={() => browsePickerFolder(folder)}
                              className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[13px] text-[#1d1d1f] dark:text-white transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e]"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <Folder className="h-4 w-4 shrink-0 text-[#0066cc] dark:text-[#0a84ff]" />
                                <span className="truncate">{folder.name}</span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1.5">
                                {isCurrentRoot && (
                                  <Check className="h-4 w-4 text-[#0066cc] dark:text-[#0a84ff]" />
                                )}
                                <ChevronRight className="h-4 w-4 text-[#7a7a7a] dark:text-[#ebebf5]/65" />
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>

                    {pickerPath.length > 1 && (
                      <button
                        type="button"
                        disabled={savingRoot}
                        onClick={() => {
                          const current = pickerPath[pickerPath.length - 1];
                          if (current) {
                            handleSaveRoot({ driveFolderId: current.id });
                          }
                        }}
                        className="w-full rounded-full bg-[#0066cc] dark:bg-[#0a84ff] py-2.5 text-[13px] font-medium text-white transition hover:bg-[#0071e3] dark:hover:bg-[#409cff] active:scale-95 disabled:opacity-40"
                      >
                        {savingRoot
                          ? "Đang lưu..."
                          : `Chọn "${pickerPath[pickerPath.length - 1]?.name}" làm Root`}
                      </button>
                    )}
                  </div>
                ) : settingsView === "albums" ? (
                  <div className="animate-apple-slide-right space-y-3">
                    <p className="text-[12px] font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                      Danh sách Album ({folders.length})
                    </p>
                    <div className="max-h-64 divide-y divide-[#f0f0f0] dark:divide-white/10 overflow-y-auto rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75">
                      {folders.length === 0 ? (
                        <div className="py-8 text-center text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          Chưa có album nào
                        </div>
                      ) : (
                        folders.map((folder) => {
                          const isEditing = editingAlbumId === folder.id;
                          const isConfirmingDelete =
                            confirmDeleteAlbumId === folder.id;
                          const isBusy = albumBusyId === folder.id;

                          return (
                            <div
                              key={folder.id}
                              className="flex items-center justify-between gap-2 px-3 py-2.5"
                            >
                              {isEditing ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleRenameAlbum(folder.id);
                                  }}
                                  className="flex w-full items-center gap-1.5"
                                >
                                  <input
                                    type="text"
                                    value={editingAlbumName}
                                    onChange={(e) =>
                                      setEditingAlbumName(e.target.value)
                                    }
                                    className="h-8 w-full rounded-lg bg-white px-2.5 dark:bg-[#2c2c2e] text-[13px] text-[#1d1d1f] dark:text-white ring-1 ring-[#e0e0e0] dark:ring-white/15 focus:outline-none"
                                    autoFocus
                                  />
                                  <button
                                    type="submit"
                                    disabled={isBusy || !editingAlbumName.trim()}
                                    className="h-8 shrink-0 rounded-full bg-[#0066cc] dark:bg-[#0a84ff] px-3 text-[12px] font-medium text-white disabled:opacity-40"
                                  >
                                    Lưu
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingAlbumId(null)}
                                    className="h-8 px-1.5 text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65"
                                  >
                                    Hủy
                                  </button>
                                </form>
                              ) : (
                                <>
                                  <span className="flex min-w-0 items-center gap-2 text-[13px] text-[#1d1d1f] dark:text-white">
                                    <Folder className="h-4 w-4 shrink-0 text-[#7a7a7a] dark:text-[#ebebf5]/65" />
                                    <span className="truncate">
                                      {folder.name}
                                    </span>
                                  </span>

                                  <div className="flex shrink-0 items-center gap-2 text-[12px]">
                                    {isConfirmingDelete ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() =>
                                            handleDeleteAlbum(folder)
                                          }
                                          className="rounded-full bg-[#1d1d1f] px-2.5 py-1 font-medium text-white dark:bg-white dark:text-black disabled:opacity-40"
                                        >
                                          {isBusy ? "..." : "Xác nhận"}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setConfirmDeleteAlbumId(null)
                                          }
                                          className="text-[#7a7a7a] dark:text-[#ebebf5]/65"
                                        >
                                          Hủy
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setConfirmDeleteAlbumId(null);
                                            setEditingAlbumId(folder.id);
                                            setEditingAlbumName(folder.name);
                                          }}
                                          className="font-medium text-[#0066cc] dark:text-[#0a84ff]"
                                        >
                                          Sửa
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingAlbumId(null);
                                            setConfirmDeleteAlbumId(folder.id);
                                          }}
                                          className="font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65 hover:text-[#1d1d1f] dark:hover:text-white"
                                        >
                                          Xóa
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : settingsView === "trash" ? (
                  <div className="animate-apple-slide-right space-y-3">
                    <p className="text-[12px] font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                      Đã xóa gần đây ({trashItems.length})
                    </p>
                    <div className="max-h-64 divide-y divide-[#f0f0f0] dark:divide-white/10 overflow-y-auto rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75">
                      {loadingTrash ? (
                        <div className="py-8 text-center text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          Đang tải thùng rác...
                        </div>
                      ) : trashItems.length === 0 ? (
                        <div className="py-8 text-center text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          Thùng rác trống
                        </div>
                      ) : (
                        trashItems.map((item) => {
                          const isBusy = trashBusyId === item.driveFileId;
                          const isConfirming =
                            confirmPermDeleteId === item.driveFileId;
                          return (
                            <div
                              key={item.driveFileId}
                              className="flex items-center justify-between gap-2 px-3 py-2.5"
                            >
                              <span className="min-w-0 truncate text-[13px] text-[#1d1d1f] dark:text-white">
                                {item.name}
                              </span>
                              <div className="flex shrink-0 items-center gap-2 text-[12px]">
                                {isConfirming ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        handlePermanentDeleteTrash(
                                          item.driveFileId
                                        )
                                      }
                                      className="rounded-full bg-[#1d1d1f] px-2.5 py-1 font-medium text-white dark:bg-white dark:text-black disabled:opacity-40"
                                    >
                                      {isBusy ? "..." : "Xóa hẳn"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setConfirmPermDeleteId(null)
                                      }
                                      className="text-[#7a7a7a] dark:text-[#ebebf5]/65"
                                    >
                                      Hủy
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        handleRestoreTrash(item.driveFileId)
                                      }
                                      className="font-medium text-[#0066cc] dark:text-[#0a84ff] disabled:opacity-40"
                                    >
                                      {isBusy ? "..." : "Khôi phục"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        setConfirmPermDeleteId(item.driveFileId)
                                      }
                                      className="font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65 hover:text-[#1d1d1f] dark:hover:text-white"
                                    >
                                      Xóa
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <p className="mb-1.5 text-[12px] font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                        Thư mục gốc (Root) trên Google Drive
                      </p>
                      <button
                        type="button"
                        disabled={loadingSettings}
                        onClick={() => setSettingsView("picker")}
                        className="mb-2.5 flex w-full items-center justify-between rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75 px-3 py-2.5 text-left text-[13px] text-[#1d1d1f] dark:text-white transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Folder className="h-4 w-4 shrink-0 text-[#0066cc] dark:text-[#0a84ff]" />
                          <span className="truncate font-medium">
                            {rootFolder?.name ?? customRootName}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1 text-[12px] text-[#0066cc] dark:text-[#0a84ff]">
                          Duyệt cây thư mục
                          <ChevronRight className="h-4 w-4" />
                        </span>
                      </button>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (customRootName.trim()) {
                            handleSaveRoot({
                              folderName: customRootName.trim(),
                            });
                          }
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={customRootName}
                          onChange={(e) => setCustomRootName(e.target.value)}
                          placeholder="Hoặc tạo thư mục mới..."
                          className="h-9 w-full rounded-[11px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 px-3 text-[13px] text-[#1d1d1f] dark:text-white placeholder:text-[#7a7a7a] dark:placeholder:text-[#ebebf5]/45 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={savingRoot || !customRootName.trim()}
                          className="inline-grid h-9 shrink-0 place-items-center whitespace-nowrap rounded-full bg-[#0066cc] dark:bg-[#0a84ff] px-4 text-[13px] font-medium text-white transition hover:bg-[#0071e3] dark:hover:bg-[#409cff] active:scale-95 disabled:opacity-40"
                        >
                          <span className={`col-start-1 row-start-1 ${savingRoot ? "invisible" : ""}`}>
                            Lưu
                          </span>
                          {savingRoot && (
                            <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                          )}
                        </button>
                      </form>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSettingsView("albums")}
                      className="flex w-full items-center justify-between rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75 px-3 py-2.5 text-left text-[13px] text-[#1d1d1f] dark:text-white transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e]"
                    >
                      <span className="font-medium">Quản lý Album</span>
                      <span className="flex items-center gap-1 text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                        {folders.length}
                        <ChevronRight className="h-4 w-4" />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={openTrashView}
                      className="flex w-full items-center justify-between rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75 px-3 py-2.5 text-left text-[13px] text-[#1d1d1f] dark:text-white transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e]"
                    >
                      <span className="font-medium">Đã xóa gần đây</span>
                      <ChevronRight className="h-4 w-4 text-[#7a7a7a] dark:text-[#ebebf5]/65" />
                    </button>

                    <div className="flex items-center justify-between rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75 px-3 py-2.5 text-[13px]">
                      <span className="font-medium text-[#1d1d1f] dark:text-white">
                        Bộ nhớ đệm
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          {cacheSizeLabel ?? "—"}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await clearAllLocalCache();
                            folderCacheRef.current.clear();
                            setCacheSizeLabel("0 MB");
                            showToast("Đã xóa bộ nhớ đệm");
                          }}
                          className="font-medium text-[#0066cc] transition active:opacity-60 dark:text-[#0a84ff]"
                        >
                          Xóa
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-[11px] border border-[#e0e0e0] dark:border-white/12 bg-[#fafafc] dark:bg-[#2c2c2e]/75 px-3 py-2.5 text-[13px]">
                      <span className="font-medium text-[#1d1d1f] dark:text-white">
                        Ngày chụp
                      </span>
                      <button
                        type="button"
                        onClick={handleRedate}
                        disabled={redating}
                        className="inline-grid place-items-center font-medium text-[#0066cc] transition active:opacity-60 dark:text-[#0a84ff]"
                      >
                        <span className={`col-start-1 row-start-1 ${redating ? "invisible" : ""}`}>
                          Cập nhật
                        </span>
                        {redating && (
                          <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#f0f0f0] dark:border-white/10 pt-3 text-[12px]">
                      <span className="truncate text-[#7a7a7a] dark:text-[#ebebf5]/65">
                        {accountEmail}
                      </span>
                      <a
                        href="/api/auth/google"
                        className="shrink-0 font-medium text-[#0066cc] dark:text-[#0a84ff] hover:underline"
                      >
                        Cấp quyền lại
                      </a>
                    </div>
                  </>
                )
              ) : (
                <div className="py-4 text-center">
                  <a
                    href="/api/auth/google"
                    className="inline-block rounded-full bg-[#0066cc] dark:bg-[#0a84ff] px-5 py-2 text-[13px] font-medium text-white"
                  >
                    Kết nối Google Drive
                  </a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Apple-style New Album Modal */}
      {creatingAlbum && (
        <div
          className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            setCreatingAlbum(false);
            setNewAlbumName("");
          }}
        >
          <form
            onSubmit={handleCreateAlbum}
            onClick={(e) => e.stopPropagation()}
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm overflow-hidden rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-xl"
          >
            <div className="border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3 text-center">
              <p className="text-[15px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-white">
                Album mới
              </p>
            </div>
            <div className="p-4">
              <input
                type="text"
                value={newAlbumName}
                onChange={(e) => setNewAlbumName(e.target.value)}
                placeholder="Nhập tên album..."
                className="h-10 w-full rounded-[11px] bg-[#f5f5f7] dark:bg-[#2c2c2e]/85 px-3.5 text-[14px] text-[#1d1d1f] dark:text-white placeholder:text-[#7a7a7a] dark:placeholder:text-[#ebebf5]/45 focus:outline-none"
                autoFocus
              />
            </div>
            <div className="grid grid-cols-2 border-t border-[#f0f0f0] dark:border-white/10">
              <button
                type="button"
                onClick={() => {
                  setCreatingAlbum(false);
                  setNewAlbumName("");
                }}
                className="border-r border-[#f0f0f0] dark:border-white/10 py-3 text-[15px] font-normal text-[#7a7a7a] dark:text-[#ebebf5]/65 transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e]"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creatingAlbumLoading || !newAlbumName.trim()}
                className="grid place-items-center py-3 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-40"
              >
                <span className={`col-start-1 row-start-1 ${creatingAlbumLoading ? "invisible" : ""}`}>
                  Tạo
                </span>
                {creatingAlbumLoading && (
                  <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Apple-style Move to Album Modal */}
      {moveTargetIds && (
        <div
          className="animate-apple-fade fixed inset-0 z-[60] flex items-end justify-center bg-black/35 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            if (!movingAlbum) setMoveTargetIds(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm overflow-hidden rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-xl"
          >
            <div className="border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3 text-center">
              <p className="text-[15px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-white">
                Thêm {moveTargetIds.length} mục vào Album
              </p>
            </div>
            <div className="max-h-60 divide-y divide-[#f0f0f0] dark:divide-white/10 overflow-y-auto">
              {activeFolderId && (
                <button
                  type="button"
                  disabled={movingAlbum}
                  onClick={() => handleMoveToAlbum("__root__")}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-[14px] font-medium text-[#0066cc] dark:text-[#0a84ff] transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e] disabled:opacity-40"
                >
                  <span>Gỡ khỏi Album (về Thư viện gốc)</span>
                </button>
              )}
              {folders.length === 0 && !activeFolderId ? (
                <div className="py-8 text-center text-[13px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                  Chưa có album nào
                </div>
              ) : (
                folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    disabled={movingAlbum}
                    onClick={() => handleMoveToAlbum(folder.driveFolderId)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-[14px] text-[#1d1d1f] dark:text-white transition hover:bg-[#f5f5f7] dark:hover:bg-[#2c2c2e] disabled:opacity-40"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Folder className="h-4 w-4 shrink-0 text-[#0066cc] dark:text-[#0a84ff]" />
                      <span className="truncate">{folder.name}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#7a7a7a] dark:text-[#ebebf5]/65" />
                  </button>
                ))
              )}
            </div>
            <button
              type="button"
              disabled={movingAlbum}
              onClick={() => setMoveTargetIds(null)}
              className="w-full border-t border-[#f0f0f0] dark:border-white/10 py-3 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e]"
            >
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Apple-style Duplicate Upload Confirmation Modal */}
      {duplicatePrompt && (
        <div
          className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/35 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => setDuplicatePrompt(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm space-y-2"
          >
            <div className="overflow-hidden rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 backdrop-blur-xl">
              <div className="border-b border-[#f0f0f0] dark:border-white/10 px-4 py-3 text-center">
                <p className="text-[15px] font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-white">
                  Phát hiện {duplicatePrompt.duplicateFiles.length} ảnh trùng tên
                </p>
              </div>

              <div className="max-h-40 divide-y divide-[#f0f0f0] dark:divide-white/10 overflow-y-auto px-4 py-1">
                {duplicatePrompt.duplicateFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="truncate py-2 text-[12px] text-[#7a7a7a] dark:text-[#ebebf5]/65"
                  >
                    {file.name}
                  </div>
                ))}
              </div>

              {duplicatePrompt.uniqueFiles.length > 0 && (
                <button
                  type="button"
                  disabled={overwritingDupes}
                  onClick={() => {
                    const next = duplicatePrompt.uniqueFiles;
                    setDuplicatePrompt(null);
                    startUploadBatch(next);
                  }}
                  className="flex w-full items-center justify-center border-t border-[#f0f0f0] dark:border-white/10 px-4 py-3.5 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
                >
                  Chỉ tải {duplicatePrompt.uniqueFiles.length} ảnh mới
                </button>
              )}

              <button
                type="button"
                disabled={overwritingDupes}
                onClick={async () => {
                  const { allFiles, existingIds } = duplicatePrompt;
                  setOverwritingDupes(true);
                  try {
                    if (existingIds.length > 0) {
                      await fetch("/api/media/delete", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ ids: existingIds }),
                      });
                      const deletedSet = new Set(existingIds);
                      setItems((prev) =>
                        prev.filter((item) => !deletedSet.has(item.id))
                      );
                    }
                    setDuplicatePrompt(null);
                    await startUploadBatch(allFiles);
                  } finally {
                    setOverwritingDupes(false);
                  }
                }}
                className="grid w-full place-items-center border-t border-[#f0f0f0] dark:border-white/10 px-4 py-3.5 text-[15px] font-normal text-[#1d1d1f] dark:text-white transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
              >
                <span className={`col-start-1 row-start-1 ${overwritingDupes ? "invisible" : ""}`}>
                  Ghi đè ảnh trùng (thay bản cũ)
                </span>
                {overwritingDupes && (
                  <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                )}
              </button>

              <button
                type="button"
                disabled={overwritingDupes}
                onClick={() => {
                  const next = duplicatePrompt.allFiles;
                  setDuplicatePrompt(null);
                  startUploadBatch(next);
                }}
                className="flex w-full items-center justify-center border-t border-[#f0f0f0] dark:border-white/10 px-4 py-3.5 text-[15px] font-normal text-[#1d1d1f] dark:text-white transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
              >
                Vẫn tải tất cả (giữ cả 2)
              </button>
            </div>

            <button
              type="button"
              disabled={overwritingDupes}
              onClick={() => setDuplicatePrompt(null)}
              className="w-full rounded-[18px] border border-[#e0e0e0] dark:border-white/12 bg-white/95 dark:bg-[#1c1c1e]/95 py-3.5 text-[15px] font-semibold text-[#0066cc] dark:text-[#0a84ff] backdrop-blur-xl transition active:bg-[#f5f5f7] dark:active:bg-[#2c2c2e] disabled:opacity-50"
            >
              Hủy
            </button>
          </div>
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
          originRect={lightboxOriginRect}
          onClose={() => {
            setLightboxIndex(null);
            setLightboxOriginRect(null);
          }}
          onChangeIndex={(nextIdx) => {
            setLightboxOriginRect(null);
            setLightboxIndex(nextIdx);
          }}
          onDelete={handleDeleteSingle}
          onAddToAlbum={(id) => setMoveTargetIds([id])}
          onToggleFavorite={handleToggleFavorite}
        />
      )}

      {/* Fullscreen iPhone Photos-style Recently Deleted View */}
      {trashOpen && (
        <div className="animate-apple-fade fixed inset-0 z-40 flex flex-col bg-white text-[#1d1d1f] dark:bg-black dark:text-white">
          <header className="safe-top sticky top-0 z-20 flex items-center justify-between border-b border-[#e0e0e0] bg-white/85 px-4 py-3 backdrop-blur-xl dark:border-white/12 dark:bg-black/85">
            <button
              type="button"
              onClick={() => {
                setTrashOpen(false);
                setSelectedTrashIds(new Set());
                setSettingsOpen(true);
              }}
              className="flex items-center gap-0.5 text-[14px] font-medium text-[#0066cc] dark:text-[#0a84ff]"
            >
              <ChevronLeft className="h-4 w-4" />
              Cài đặt
            </button>

            <div className="text-center">
              <p className="text-[15px] font-semibold tracking-[-0.02em]">
                Đã xóa gần đây
              </p>
              <p className="text-[11px] text-[#7a7a7a] dark:text-[#ebebf5]/65">
                {trashItems.length} mục
              </p>
            </div>

            <button
              type="button"
              disabled={trashItems.length === 0}
              onClick={() => {
                if (selectedTrashIds.size === trashItems.length) {
                  setSelectedTrashIds(new Set());
                } else {
                  setSelectedTrashIds(
                    new Set(trashItems.map((i) => i.driveFileId))
                  );
                }
              }}
              className="text-[14px] font-medium text-[#0066cc] disabled:opacity-35 dark:text-[#0a84ff]"
            >
              {selectedTrashIds.size === trashItems.length &&
              trashItems.length > 0
                ? "Bỏ chọn"
                : "Chọn tất cả"}
            </button>
          </header>

          <div className="flex-1 overflow-y-auto pb-24">
            {loadingTrash ? (
              <div className="flex min-h-[50vh] items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-[#7a7a7a] dark:text-[#ebebf5]/65" />
              </div>
            ) : trashItems.length === 0 ? (
              <div className="flex min-h-[50vh] flex-col items-center justify-center px-6 text-center">
                <Trash2
                  className="mb-3 h-9 w-9 text-[#7a7a7a] dark:text-[#ebebf5]/65"
                  strokeWidth={1.25}
                />
                <p className="text-[16px] font-semibold">Thùng rác trống</p>
              </div>
            ) : (
              <div className="mx-auto grid max-w-7xl grid-cols-3 gap-0.5 sm:grid-cols-4 md:grid-cols-6">
                {trashItems.map((item) => {
                  const selected = selectedTrashIds.has(item.driveFileId);
                  const isVid = item.mimeType.startsWith("video/");
                  return (
                    <button
                      key={item.driveFileId}
                      type="button"
                      onClick={() => {
                        setSelectedTrashIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.driveFileId)) {
                            next.delete(item.driveFileId);
                          } else {
                            next.add(item.driveFileId);
                          }
                          return next;
                        });
                      }}
                      className="group relative aspect-square overflow-hidden bg-[#f5f5f7] text-left dark:bg-[#1c1c1e]"
                    >
                      {item.thumbnailLink ? (
                        <img
                          src={item.thumbnailLink}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className={`h-full w-full object-cover transition duration-150 ${
                            selected ? "scale-92 opacity-85" : ""
                          }`}
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-[#7a7a7a] dark:text-[#ebebf5]/65">
                          {item.isFolder ? (
                            <Folder className="h-6 w-6" />
                          ) : (
                            <Film className="h-6 w-6" />
                          )}
                          <span className="line-clamp-2 text-center text-[10px]">
                            {item.name}
                          </span>
                        </div>
                      )}

                      {isVid && (
                        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                          <Film className="h-2.5 w-2.5" />
                        </span>
                      )}

                      <span
                        className={`absolute right-1.5 bottom-1.5 flex h-5 w-5 items-center justify-center rounded-full border-[1.5px] transition ${
                          selected
                            ? "border-white bg-[#0066cc] text-white dark:bg-[#0a84ff]"
                            : "border-white/90 bg-black/25 text-transparent"
                        }`}
                      >
                        <Check className="h-3 w-3 stroke-[2.75]" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {trashItems.length > 0 && (
            <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 flex items-center justify-between border-t border-[#e0e0e0] bg-white/90 px-5 py-3 backdrop-blur-xl dark:border-white/12 dark:bg-[#1c1c1e]/90">
              <button
                type="button"
                onClick={() =>
                  setTrashDeleteSheet(
                    selectedTrashIds.size > 0 ? "selected" : "all"
                  )
                }
                className="text-[14px] font-medium text-[#1d1d1f] transition active:opacity-60 dark:text-white"
              >
                {selectedTrashIds.size > 0
                  ? `Xóa (${selectedTrashIds.size})`
                  : "Xóa tất cả"}
              </button>

              <button
                type="button"
                onClick={() =>
                  handleBatchRestoreTrash(
                    selectedTrashIds.size > 0
                      ? Array.from(selectedTrashIds)
                      : trashItems.map((i) => i.driveFileId)
                  )
                }
                className="text-[14px] font-semibold text-[#0066cc] transition active:opacity-60 dark:text-[#0a84ff]"
              >
                {selectedTrashIds.size > 0
                  ? `Khôi phục (${selectedTrashIds.size})`
                  : "Khôi phục tất cả"}
              </button>
            </div>
          )}

          {trashDeleteSheet && (
            <div
              className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/40 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
              onClick={() => setTrashDeleteSheet(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm space-y-2"
              >
                <div className="overflow-hidden rounded-[18px] border border-[#e0e0e0] bg-white/95 backdrop-blur-xl dark:border-white/12 dark:bg-[#1c1c1e]/95">
                  <div className="border-b border-[#f0f0f0] px-4 py-3 text-center dark:border-white/10">
                    <p className="text-xs font-medium text-[#7a7a7a] dark:text-[#ebebf5]/65">
                      {trashDeleteSheet === "selected"
                        ? `Xóa vĩnh viễn ${selectedTrashIds.size} mục? Thao tác này không thể hoàn tác.`
                        : `Xóa vĩnh viễn tất cả ${trashItems.length} mục? Thao tác này không thể hoàn tác.`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleBatchPermanentDeleteTrash(
                        trashDeleteSheet === "selected"
                          ? Array.from(selectedTrashIds)
                          : trashItems.map((i) => i.driveFileId)
                      )
                    }
                    className="w-full px-4 py-3.5 text-[15px] font-semibold text-[#1d1d1f] transition active:bg-[#f5f5f7] dark:text-white dark:active:bg-[#2c2c2e]"
                  >
                    Xóa vĩnh viễn
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setTrashDeleteSheet(null)}
                  className="w-full rounded-[18px] border border-[#e0e0e0] bg-white/95 py-3.5 text-[15px] font-semibold text-[#0066cc] backdrop-blur-xl transition active:bg-[#f5f5f7] dark:border-white/12 dark:bg-[#1c1c1e]/95 dark:text-[#0a84ff] dark:active:bg-[#2c2c2e]"
                >
                  Hủy
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Subtle Apple-style Pill Toast */}
      {toastMessage && (
        <div
          className={`pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-4 ${
            lightboxIndex !== null
              ? "bottom-[calc(env(safe-area-inset-bottom)+132px)]"
              : "bottom-[calc(env(safe-area-inset-bottom)+84px)]"
          }`}
        >
          <div className="animate-apple-pill inline-flex max-w-xs items-center gap-2 rounded-full border border-black/8 bg-white/90 px-4 py-2 text-[13px] font-medium text-[#1d1d1f] shadow-[0_8px_28px_rgba(0,0,0,0.12)] backdrop-blur-xl dark:border-white/15 dark:bg-[#1c1c1e]/92 dark:text-white dark:shadow-[0_8px_28px_rgba(0,0,0,0.5)]">
            <Check className="h-3.5 w-3.5 shrink-0 text-[#0066cc] dark:text-[#0a84ff]" />
            <span className="truncate">{toastMessage}</span>
          </div>
        </div>
      )}
    </div>
  );
}
