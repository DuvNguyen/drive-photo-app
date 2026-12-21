"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  Loader2,
  Share,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { MediaItem } from "@/types/gallery";

interface LightboxProps {
  items: MediaItem[];
  index: number;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onDelete?: (id: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function Lightbox({
  items,
  index,
  onClose,
  onChangeIndex,
  onDelete,
}: LightboxProps) {
  const item = items[index];
  const [showInfo, setShowInfo] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [imgLoading, setImgLoading] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragStartX = useRef<number | null>(null);

  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  // Preload adjacent preview images so Next/Prev feels instant
  useEffect(() => {
    const candidates = [items[index - 1], items[index + 1], items[index + 2]];
    for (const candidate of candidates) {
      const url = candidate?.previewUrl ?? candidate?.thumbUrl;
      if (url) {
        const preloader = new window.Image();
        preloader.decoding = "async";
        preloader.src = url;
      }
    }
  }, [index, items]);

  // Only show loading spinner if the newly selected image isn't already cached
  useEffect(() => {
    if (imgRef.current && !imgRef.current.complete) {
      setImgLoading(true);
    } else {
      setImgLoading(false);
    }
  }, [index]);

  const goPrev = useCallback(() => {
    if (hasPrev) {
      setZoomed(false);
      setConfirmDelete(false);
      onChangeIndex(index - 1);
    }
  }, [hasPrev, index, onChangeIndex]);

  const goNext = useCallback(() => {
    if (hasNext) {
      setZoomed(false);
      setConfirmDelete(false);
      onChangeIndex(index + 1);
    }
  }, [hasNext, index, onChangeIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") goPrev();
      if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, goPrev, goNext]);

  if (!item) return null;

  const handleSaveToPhotos = async () => {
    setSharing(true);
    try {
      const res = await fetch(`/api/media/${item.id}/download`);
      if (!res.ok) throw new Error("Tải ảnh thất bại");
      const blob = await res.blob();
      const file = new File([blob], item.filename, { type: item.mimeType });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: item.filename,
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = item.filename;
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch {
      // User cancelled share sheet or fallback handled
    } finally {
      setSharing(false);
    }
  };

  const finishDrag = (clientX: number) => {
    if (dragStartX.current === null) return;
    const delta = clientX - dragStartX.current;
    dragStartX.current = null;
    setIsDragging(false);
    setDragOffset(0);
    if (delta > 60 && hasPrev) {
      goPrev();
    } else if (delta < -60 && hasNext) {
      goNext();
    }
  };

  return (
    <div className="animate-apple-fade fixed inset-0 z-50 flex flex-col bg-black text-white">
      {/* Top Bar */}
      <div className="flex items-center justify-between bg-black/80 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 backdrop-blur-md">
        <button
          type="button"
          onClick={onClose}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
          aria-label="Đóng"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="min-w-0 px-3 text-center">
          <p className="truncate text-xs font-medium text-white/90">
            {formatDate(item.takenAt ?? item.createdAt)}
          </p>
          <p className="truncate text-[11px] text-white/55">{item.filename}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            aria-label="Phóng to"
          >
            {zoomed ? (
              <ZoomOut className="h-4 w-4" />
            ) : (
              <ZoomIn className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setShowInfo((s) => !s)}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              showInfo
                ? "bg-white text-[#1C1B19]"
                : "bg-white/10 text-white hover:bg-white/20"
            }`}
            aria-label="Thông tin"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Preview */}
      <div
        className={`relative flex flex-1 items-center justify-center p-2 ${
          zoomed ? "overflow-auto" : "overflow-hidden touch-pan-y select-none"
        }`}
        onPointerDown={(e) => {
          if (zoomed || (e.target as HTMLElement).closest("button")) return;
          dragStartX.current = e.clientX;
          setIsDragging(true);
        }}
        onPointerMove={(e) => {
          if (dragStartX.current === null || zoomed) return;
          const delta = e.clientX - dragStartX.current;
          // Dampen edge drag when there is no prev/next image
          const resisted =
            (delta > 0 && !hasPrev) || (delta < 0 && !hasNext)
              ? delta * 0.25
              : delta;
          setDragOffset(resisted);
        }}
        onPointerUp={(e) => finishDrag(e.clientX)}
        onPointerCancel={(e) => finishDrag(e.clientX)}
      >
        {hasPrev && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className="absolute left-3 z-20 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:bg-white/25 active:scale-95"
            aria-label="Ảnh trước"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {imgLoading && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-white/70" />
          </div>
        )}

        <img
          ref={imgRef}
          key={item.id}
          src={item.previewUrl ?? item.thumbUrl ?? ""}
          alt={item.filename}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onLoad={() => setImgLoading(false)}
          onError={() => setImgLoading(false)}
          onDoubleClick={() => setZoomed((z) => !z)}
          style={
            !zoomed
              ? {
                  transform: `translateX(${dragOffset}px)`,
                  transition: isDragging
                    ? "none"
                    : "transform 0.24s cubic-bezier(0.32, 0.72, 0, 1)",
                }
              : undefined
          }
          className={`animate-apple-lightbox max-h-full select-none ${
            zoomed
              ? "max-w-none scale-150 cursor-zoom-out transition-transform duration-200"
              : "max-w-full cursor-grab object-contain active:cursor-grabbing"
          }`}
        />

        {hasNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className="absolute right-3 z-20 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:bg-white/25 active:scale-95"
            aria-label="Ảnh tiếp theo"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {showInfo && (
          <div className="animate-apple-pill absolute right-4 bottom-4 left-4 mx-auto max-w-sm rounded-2xl border border-[#E6E4DD]/20 bg-white p-4 text-[#1C1B19] shadow-xl">
            <p className="truncate text-sm font-semibold">{item.filename}</p>
            <div className="mt-2 grid grid-cols-2 gap-y-1 text-xs text-[#78756E]">
              <span>Ngày chụp</span>
              <span className="text-right text-[#1C1B19]">
                {formatDate(item.takenAt ?? item.createdAt)}
              </span>
              <span>Dung lượng</span>
              <span className="text-right text-[#1C1B19]">
                {formatBytes(item.sizeBytes)}
              </span>
              <span>Kích thước</span>
              <span className="text-right text-[#1C1B19]">
                {item.width && item.height
                  ? `${item.width} × ${item.height}`
                  : "—"}
              </span>
              <span>Định dạng</span>
              <span className="text-right text-[#1C1B19]">{item.mimeType}</span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="flex items-center justify-around gap-2 border-t border-white/10 bg-black/85 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] backdrop-blur-md">
        <button
          type="button"
          onClick={handleSaveToPhotos}
          disabled={sharing}
          className="flex items-center gap-2 rounded-full bg-[#2997ff] px-4 py-2.5 text-xs font-semibold text-white transition active:scale-95 disabled:opacity-60"
        >
          <Share className="h-4 w-4" />
          {sharing ? "Đang chuẩn bị..." : "Lưu vào Ảnh"}
        </button>

        <a
          href={`/api/media/${item.id}/download`}
          download={item.filename}
          className="flex items-center gap-2 rounded-full bg-white/12 px-4 py-2.5 text-xs font-medium text-white transition hover:bg-white/20 active:scale-95"
        >
          <Download className="h-4 w-4" />
          Tải bản gốc
        </a>

        {onDelete && (
          confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await onDelete(item.id);
                    setConfirmDelete(false);
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="rounded-full bg-white px-3.5 py-2.5 text-xs font-semibold text-[#1C1B19] transition active:scale-95 disabled:opacity-60"
              >
                {deleting ? "Đang xóa..." : "Xác nhận"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-full bg-white/12 px-3 py-2.5 text-xs font-medium text-white/80 hover:bg-white/20"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 text-white/85 transition hover:bg-white/25 active:scale-95"
              aria-label="Xóa ảnh"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )
        )}
      </div>
    </div>
  );
}
