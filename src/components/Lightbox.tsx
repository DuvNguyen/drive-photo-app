"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FolderPlus,
  Heart,
  Info,
  Loader2,
  MoreHorizontal,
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
  originRect?: DOMRect | null;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onDelete?: (id: string) => Promise<void>;
  onAddToAlbum?: (id: string) => void;
  onToggleFavorite?: (id: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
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
  originRect,
  onClose,
  onChangeIndex,
  onDelete,
  onAddToAlbum,
  onToggleFavorite,
}: LightboxProps) {
  const item = items[index];
  const [showInfo, setShowInfo] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [sharing, setSharing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [imgLoading, setImgLoading] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [closing, setClosing] = useState(false);
  const [flipTransform, setFlipTransform] = useState<string | null>(() => {
    if (!originRect || typeof window === "undefined") return null;
    const viewCx = window.innerWidth / 2;
    const viewCy = window.innerHeight / 2;
    const rectCx = originRect.left + originRect.width / 2;
    const rectCy = originRect.top + originRect.height / 2;
    const scale = Math.max(
      0.15,
      Math.min(0.9, originRect.width / Math.min(window.innerWidth, window.innerHeight))
    );
    return `translate3d(${rectCx - viewCx}px, ${rectCy - viewCy}px, 0) scale(${scale})`;
  });
  const [backdropVisible, setBackdropVisible] = useState(() => !originRect);

  useEffect(() => {
    if (!originRect) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setFlipTransform("translate3d(0, 0, 0) scale(1)");
        setBackdropVisible(true);
      });
    });
    const timer = setTimeout(() => setFlipTransform(null), 340);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearTimeout(timer);
    };
  }, [originRect]);

  const handleClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    setBackdropVisible(false);
    if (originRect && typeof window !== "undefined") {
      const viewCx = window.innerWidth / 2;
      const viewCy = window.innerHeight / 2;
      const rectCx = originRect.left + originRect.width / 2;
      const rectCy = originRect.top + originRect.height / 2;
      const scale = Math.max(
        0.15,
        Math.min(0.9, originRect.width / Math.min(window.innerWidth, window.innerHeight))
      );
      setFlipTransform(
        `translate3d(${rectCx - viewCx}px, ${rectCy - viewCy}px, 0) scale(${scale})`
      );
      setTimeout(onClose, 220);
    } else {
      setTimeout(onClose, 180);
    }
  }, [closing, originRect, onClose]);

  const previewRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didDragOrSwipeRef = useRef(false);
  const dragStartX = useRef<number | null>(null);
  const pinchStartDist = useRef<number | null>(null);
  const pinchStartScale = useRef(1);
  const panStart = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const touchSwipeStartX = useRef<number | null>(null);
  const zoomScaleRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    zoomScaleRef.current = zoomScale;
  }, [zoomScale]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  const isVideo = item?.mimeType.startsWith("video/") ?? false;
  const zoomed = zoomScale > 1.02;
  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  const resetTransform = useCallback(() => {
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
    setDragOffset(0);
    setIsDragging(false);
  }, []);

  // Preload adjacent preview images so Next/Prev feels instant
  useEffect(() => {
    const candidates = [items[index - 1], items[index + 1], items[index + 2]];
    for (const candidate of candidates) {
      if (candidate?.mimeType.startsWith("video/")) continue;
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
    if (isVideo) {
      setImgLoading(false);
      return;
    }
    if (imgRef.current && !imgRef.current.complete) {
      setImgLoading(true);
    } else {
      setImgLoading(false);
    }
  }, [index, isVideo]);

  const goPrev = useCallback(() => {
    if (hasPrev) {
      resetTransform();
      setConfirmDelete(false);
      setMenuOpen(false);
      onChangeIndex(index - 1);
    }
  }, [hasPrev, index, onChangeIndex, resetTransform]);

  const goNext = useCallback(() => {
    if (hasNext) {
      resetTransform();
      setConfirmDelete(false);
      setMenuOpen(false);
      onChangeIndex(index + 1);
    }
  }, [hasNext, index, onChangeIndex, resetTransform]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
      if (e.key === "ArrowLeft") goPrev();
      if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleClose, goPrev, goNext]);

  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;

    const getDist = (touches: TouchList) => {
      const t1 = touches[0];
      const t2 = touches[1];
      if (!t1 || !t2) return 0;
      return Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
    };

    const isVideoControlArea = (target: EventTarget | null, clientY: number) => {
      if (!(target instanceof HTMLVideoElement)) return false;
      const rect = target.getBoundingClientRect();
      // Leave bottom 52px of <video> for native play/scrub controls
      return clientY >= rect.bottom - 52;
    };

    const onGesture = (e: Event) => {
      if (!isVideo) e.preventDefault();
    };

    const onTouchStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement).closest("button")) return;
      if (e.touches.length === 2 && !isVideo) {
        e.preventDefault();
        touchSwipeStartX.current = null;
        panStart.current = null;
        pinchStartDist.current = getDist(e.touches);
        pinchStartScale.current = zoomScaleRef.current;
        setIsDragging(true);
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        if (!t) return;
        if (isVideo && isVideoControlArea(e.target, t.clientY)) return;
        if (!isVideo && zoomScaleRef.current > 1.02) {
          panStart.current = {
            x: t.clientX,
            y: t.clientY,
            px: panRef.current.x,
            py: panRef.current.y,
          };
          setIsDragging(true);
        } else {
          touchSwipeStartX.current = t.clientX;
          setIsDragging(true);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist.current && !isVideo) {
        e.preventDefault();
        const dist = getDist(e.touches);
        const nextScale = Math.min(
          4,
          Math.max(1, pinchStartScale.current * (dist / pinchStartDist.current))
        );
        setZoomScale(nextScale);
        if (nextScale <= 1.02) {
          setPan({ x: 0, y: 0 });
        }
      } else if (
        !isVideo &&
        e.touches.length === 1 &&
        zoomScaleRef.current > 1.02 &&
        panStart.current
      ) {
        e.preventDefault();
        const t = e.touches[0];
        if (t) {
          setPan({
            x: panStart.current.px + (t.clientX - panStart.current.x),
            y: panStart.current.py + (t.clientY - panStart.current.y),
          });
        }
      } else if (
        e.touches.length === 1 &&
        (isVideo || zoomScaleRef.current <= 1.02) &&
        touchSwipeStartX.current !== null
      ) {
        const t = e.touches[0];
        if (t) {
          const delta = t.clientX - touchSwipeStartX.current;
          if (Math.abs(delta) > 8) didDragOrSwipeRef.current = true;
          const resisted =
            (delta > 0 && !hasPrev) || (delta < 0 && !hasNext)
              ? delta * 0.25
              : delta;
          setDragOffset(resisted);
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStartDist.current = null;
      }
      if (e.touches.length === 0) {
        panStart.current = null;
        if (
          touchSwipeStartX.current !== null &&
          (isVideo || zoomScaleRef.current <= 1.02)
        ) {
          const endX = e.changedTouches[0]?.clientX ?? touchSwipeStartX.current;
          const delta = endX - touchSwipeStartX.current;
          touchSwipeStartX.current = null;
          setIsDragging(false);
          setDragOffset(0);
          if (delta > 60 && hasPrev) goPrev();
          else if (delta < -60 && hasNext) goNext();
        } else {
          touchSwipeStartX.current = null;
          setIsDragging(false);
          if (zoomScaleRef.current <= 1.05) {
            resetTransform();
          }
        }
      }
    };

    el.addEventListener("gesturestart", onGesture, { passive: false });
    el.addEventListener("gesturechange", onGesture, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);

    return () => {
      el.removeEventListener("gesturestart", onGesture);
      el.removeEventListener("gesturechange", onGesture);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [isVideo, hasPrev, hasNext, goPrev, goNext, resetTransform]);

  if (!item) return null;

  const handleCopyImage = async () => {
    const src = item.previewUrl ?? item.thumbUrl;
    if (!src || isVideo) return;
    try {
      // Pass a Promise<Blob> to ClipboardItem so Safari preserves the user gesture
      const pngPromise = (async () => {
        const res = await fetch(src);
        const blob = await res.blob();
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.drawImage(bitmap, 0, 0);
        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error("PNG conversion failed"))),
            "image/png"
          );
        });
      })();

      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": pngPromise }),
      ]);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unsupported or denied
    }
  };

  const handleSaveToPhotos = async () => {
    setSharing(true);
    try {
      const res = await fetch(`/api/media/${item.id}/download?download=1`);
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

  const toggleZoomButton = () => {
    if (zoomed) {
      resetTransform();
    } else {
      setZoomScale(2.2);
      setPan({ x: 0, y: 0 });
    }
  };

  const finishSwipeDrag = (clientX: number) => {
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

  const glassCircleClass =
    "border border-black/8 bg-white/80 text-[#1d1d1f] shadow-[0_4px_20px_rgba(0,0,0,0.08)] backdrop-blur-xl transition hover:bg-white active:scale-95 dark:border-white/15 dark:bg-[#1c1c1e]/80 dark:text-white dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)] dark:hover:bg-[#2c2c2e]/90";

  const glassPillClass =
    "border border-black/8 bg-white/80 text-[#1d1d1f] shadow-[0_4px_20px_rgba(0,0,0,0.08)] backdrop-blur-xl dark:border-white/15 dark:bg-[#1c1c1e]/80 dark:text-white dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)]";

  const scrubStart = Math.max(0, index - 10);
  const scrubEnd = Math.min(items.length, index + 11);
  const scrubItems = items.slice(scrubStart, scrubEnd);

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col transition-colors duration-250 ${
        !backdropVisible
          ? "bg-black/0"
          : chromeHidden
            ? "bg-black text-white"
            : "bg-white text-[#1d1d1f] dark:bg-black dark:text-white"
      }`}
    >
      {/* Top Bar (floating Liquid Glass pills) */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-2 transition-opacity duration-200 ${
          backdropVisible && !chromeHidden
            ? "opacity-100"
            : "opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={handleClose}
          className={`pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${glassCircleClass}`}
          aria-label="Đóng"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <div
          className={`pointer-events-auto min-w-0 max-w-[62%] rounded-full px-4 py-1.5 text-center ${glassPillClass}`}
        >
          <p className="truncate text-[13px] font-semibold tracking-[-0.016em]">
            {item.filename}
          </p>
          <p className="truncate text-[11px] text-[#7a7a7a] dark:text-white/60">
            {formatDate(item.takenAt ?? item.createdAt)}
          </p>
        </div>

        <div className="pointer-events-auto relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((m) => !m)}
            className={`flex h-10 w-10 items-center justify-center rounded-full ${glassCircleClass}`}
            aria-label="Tùy chọn"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>

          {menuOpen && (
            <div className="animate-apple-pill absolute right-0 mt-2 w-52 overflow-hidden rounded-[16px] border border-[#e0e0e0] bg-white/95 text-[#1d1d1f] shadow-2xl backdrop-blur-xl dark:border-white/15 dark:bg-[#1c1c1e]/95 dark:text-white">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  handleSaveToPhotos();
                }}
                className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-medium transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
              >
                <span>Chia sẻ / Lưu vào Ảnh</span>
                <Share className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
              </button>

              {!isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    handleCopyImage();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
                >
                  <span>{copied ? "Đã sao chép" : "Sao chép ảnh"}</span>
                  <Copy className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
                </button>
              )}

              <a
                href={`/api/media/${item.id}/download?download=1`}
                download={item.filename}
                onClick={() => setMenuOpen(false)}
                className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
              >
                <span>Tải bản gốc</span>
                <Download className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
              </a>

              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleFavorite(item.id);
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
                >
                  <span>{item.isFavorite ? "Bỏ yêu thích" : "Yêu thích"}</span>
                  <Heart
                    className={`h-4 w-4 ${
                      item.isFavorite
                        ? "fill-[#0066cc] text-[#0066cc] dark:fill-[#0a84ff] dark:text-[#0a84ff]"
                        : "text-[#7a7a7a] dark:text-white/70"
                    }`}
                  />
                </button>
              )}

              {onAddToAlbum && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onAddToAlbum(item.id);
                  }}
                  className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
                >
                  <span>Thêm vào Album</span>
                  <FolderPlus className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
                </button>
              )}

              {!isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    toggleZoomButton();
                  }}
                  className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
                >
                  <span>{zoomed ? "Thu nhỏ" : "Phóng to"}</span>
                  {zoomed ? (
                    <ZoomOut className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
                  ) : (
                    <ZoomIn className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setShowInfo((s) => !s);
                }}
                className="flex w-full items-center justify-between border-b border-[#f0f0f0] px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:border-white/10 dark:hover:bg-white/10"
              >
                <span>Thông tin</span>
                <Info className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
              </button>

              {onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmDelete(true);
                  }}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-normal transition hover:bg-[#f5f5f7] dark:hover:bg-white/10"
                >
                  <span>Xóa</span>
                  <Trash2 className="h-4 w-4 text-[#7a7a7a] dark:text-white/70" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Preview (full edge-to-edge 100% viewport) */}
      <div
        ref={previewRef}
        className="relative flex h-full w-full flex-1 touch-none items-center justify-center overflow-hidden select-none"
        onPointerDown={(e) => {
          didDragOrSwipeRef.current = false;
          if (e.pointerType === "touch") return;
          if ((e.target as HTMLElement).closest("button")) return;
          if (
            e.target instanceof HTMLVideoElement &&
            e.clientY >= e.target.getBoundingClientRect().bottom - 52
          ) {
            return;
          }
          if (!isVideo && zoomed) {
            panStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            setIsDragging(true);
            return;
          }
          dragStartX.current = e.clientX;
          setIsDragging(true);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") return;
          if (!isVideo && zoomed && panStart.current) {
            setPan({
              x: panStart.current.px + (e.clientX - panStart.current.x),
              y: panStart.current.py + (e.clientY - panStart.current.y),
            });
            return;
          }
          if (dragStartX.current === null || (!isVideo && zoomed)) return;
          const delta = e.clientX - dragStartX.current;
          if (Math.abs(delta) > 8) didDragOrSwipeRef.current = true;
          const resisted =
            (delta > 0 && !hasPrev) || (delta < 0 && !hasNext)
              ? delta * 0.25
              : delta;
          setDragOffset(resisted);
        }}
        onPointerUp={(e) => {
          if (e.pointerType === "touch") return;
          if (zoomed) {
            panStart.current = null;
            setIsDragging(false);
            return;
          }
          finishSwipeDrag(e.clientX);
        }}
        onPointerCancel={(e) => {
          if (e.pointerType === "touch") return;
          panStart.current = null;
          finishSwipeDrag(e.clientX);
        }}
      >
        {hasPrev && !zoomed && !closing && backdropVisible && !chromeHidden && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            className={`absolute left-3 z-20 hidden h-10 w-10 cursor-pointer items-center justify-center rounded-full sm:flex ${glassCircleClass}`}
            aria-label="Ảnh trước"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {imgLoading && !isVideo && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-[#7a7a7a] dark:text-white/70" />
          </div>
        )}

        {isVideo ? (
          <div
            style={{
              transform: `translate3d(${dragOffset}px, 0, 0)`,
              transition: isDragging
                ? "none"
                : "transform 0.24s cubic-bezier(0.32, 0.72, 0, 1)",
            }}
            className="flex h-full w-full items-center justify-center"
          >
            <video
              key={item.id}
              src={`/api/media/${item.id}/download`}
              poster={item.previewUrl ?? item.thumbUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              className="animate-apple-lightbox max-h-full max-w-full rounded-lg bg-black"
            />
          </div>
        ) : (
          <div
            style={{
              transform: flipTransform
                ? flipTransform
                : zoomed
                  ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomScale})`
                  : `translate3d(${dragOffset}px, 0, 0)`,
              opacity: closing ? 0 : 1,
              transition:
                isDragging || pinchStartDist.current
                  ? "none"
                  : "transform 0.3s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.2s ease",
            }}
            className="flex h-full w-full items-center justify-center"
          >
            <img
              ref={imgRef}
              key={item.id}
              src={item.previewUrl ?? item.thumbUrl ?? ""}
              alt={item.filename}
              draggable={false}
              onDragStart={(e) => e.preventDefault()}
              onLoad={() => setImgLoading(false)}
              onError={() => setImgLoading(false)}
              onClick={() => {
                if (didDragOrSwipeRef.current) {
                  didDragOrSwipeRef.current = false;
                  return;
                }
                if (tapTimerRef.current) {
                  clearTimeout(tapTimerRef.current);
                  tapTimerRef.current = null;
                  toggleZoomButton();
                } else {
                  tapTimerRef.current = setTimeout(() => {
                    tapTimerRef.current = null;
                    setMenuOpen(false);
                    setChromeHidden((h) => !h);
                  }, 220);
                }
              }}
              className={`max-h-full max-w-full object-contain select-none ${
                zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
              }`}
            />
          </div>
        )}

        {hasNext && !zoomed && !closing && backdropVisible && !chromeHidden && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            className={`absolute right-3 z-20 hidden h-10 w-10 cursor-pointer items-center justify-center rounded-full sm:flex ${glassCircleClass}`}
            aria-label="Ảnh tiếp theo"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {showInfo && !chromeHidden && (
          <div className="animate-apple-pill absolute right-4 bottom-36 left-4 z-30 mx-auto mb-[env(safe-area-inset-bottom)] max-w-sm rounded-[18px] border border-[#e0e0e0] bg-white/95 p-4 text-[#1d1d1f] shadow-xl backdrop-blur-xl dark:border-white/15 dark:bg-[#1c1c1e]/95 dark:text-[#f5f5f7]">
            <p className="truncate text-sm font-semibold">{item.filename}</p>
            <div className="mt-2 grid grid-cols-2 gap-y-1 text-xs text-[#7a7a7a] dark:text-[#98989d]">
              <span>Ngày chụp</span>
              <span className="text-right text-[#1d1d1f] dark:text-[#f5f5f7]">
                {formatDate(item.takenAt ?? item.createdAt)}
              </span>
              <span>Dung lượng</span>
              <span className="text-right text-[#1d1d1f] dark:text-[#f5f5f7]">
                {formatBytes(item.sizeBytes)}
              </span>
              <span>Kích thước</span>
              <span className="text-right text-[#1d1d1f] dark:text-[#f5f5f7]">
                {item.width && item.height
                  ? `${item.width} × ${item.height}`
                  : "—"}
              </span>
              <span>Định dạng</span>
              <span className="text-right text-[#1d1d1f] dark:text-[#f5f5f7]">
                {item.mimeType}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Scrubber Strip + Floating Liquid Glass Toolbar */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2.5 px-4 pt-2 pb-[calc(env(safe-area-inset-bottom)+12px)] transition-opacity duration-200 ${
          backdropVisible && !chromeHidden ? "opacity-100" : "opacity-0"
        }`}
      >
        {items.length > 1 && !zoomed && (
          <div className="pointer-events-auto flex max-w-full items-center justify-center gap-1 overflow-hidden px-2 py-1">
            {scrubItems.map((thumb, offset) => {
              const realIdx = scrubStart + offset;
              const active = realIdx === index;
              return (
                <button
                  key={thumb.id}
                  type="button"
                  onClick={() => {
                    if (realIdx !== index) {
                      resetTransform();
                      setConfirmDelete(false);
                      setMenuOpen(false);
                      onChangeIndex(realIdx);
                    }
                  }}
                  className={`relative shrink-0 overflow-hidden rounded-[4px] bg-[#f5f5f7] transition-all duration-200 dark:bg-[#2c2c2e] ${
                    active
                      ? "mx-1 h-10 w-8 scale-105 ring-2 ring-[#1d1d1f]/25 dark:ring-white/45"
                      : "h-8 w-5 opacity-80 hover:opacity-100"
                  }`}
                  aria-label={thumb.filename}
                >
                  {thumb.thumbUrl && (
                    <img
                      src={thumb.thumbUrl}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="pointer-events-auto flex w-full max-w-md items-center justify-between gap-3">
          {/* Left: Share circle */}
          <button
            type="button"
            onClick={handleSaveToPhotos}
            disabled={sharing}
            className={`inline-grid h-11 w-11 shrink-0 place-items-center rounded-full disabled:opacity-60 ${glassCircleClass}`}
            aria-label="Chia sẻ"
          >
            <Share
              className={`col-start-1 row-start-1 h-5 w-5 ${sharing ? "invisible" : ""}`}
            />
            {sharing && (
              <Loader2 className="col-start-1 row-start-1 h-5 w-5 animate-spin" />
            )}
          </button>

          {/* Center: Liquid Glass Action Pill */}
          <div
            className={`flex h-11 items-center gap-1 rounded-full px-2 ${glassPillClass}`}
          >
            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(item.id)}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition active:scale-90 ${
                  item.isFavorite
                    ? "text-[#0066cc] dark:text-[#0a84ff]"
                    : "hover:bg-black/5 dark:hover:bg-white/10"
                }`}
                aria-label="Yêu thích"
              >
                <Heart
                  className={`h-[19px] w-[19px] transition-transform ${
                    item.isFavorite ? "scale-110 fill-current" : ""
                  }`}
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowInfo((s) => !s)}
              className={`flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95 ${
                showInfo
                  ? "bg-[#1d1d1f] text-white dark:bg-white dark:text-[#1d1d1f]"
                  : "hover:bg-black/5 dark:hover:bg-white/10"
              }`}
              aria-label="Thông tin"
            >
              <Info className="h-[19px] w-[19px]" />
            </button>

            {!isVideo && (
              <button
                type="button"
                onClick={handleCopyImage}
                className="inline-grid h-9 w-9 place-items-center rounded-full transition hover:bg-black/5 active:scale-95 dark:hover:bg-white/10"
                aria-label="Sao chép ảnh"
              >
                <Copy
                  className={`col-start-1 row-start-1 h-[18px] w-[18px] ${copied ? "invisible" : ""}`}
                />
                {copied && (
                  <Check className="col-start-1 row-start-1 h-[18px] w-[18px] text-[#0066cc] dark:text-[#0a84ff]" />
                )}
              </button>
            )}

            {onAddToAlbum && (
              <button
                type="button"
                onClick={() => onAddToAlbum(item.id)}
                className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-black/5 active:scale-95 dark:hover:bg-white/10"
                aria-label="Thêm vào Album"
              >
                <FolderPlus className="h-[19px] w-[19px]" />
              </button>
            )}
          </div>

          {/* Right: Trash circle */}
          {onDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${glassCircleClass}`}
              aria-label="Xóa ảnh"
            >
              <Trash2 className="h-5 w-5" />
            </button>
          ) : (
            <div className="h-11 w-11 shrink-0" />
          )}
        </div>
      </div>

      {/* Apple-style Delete Action Sheet inside Lightbox */}
      {confirmDelete && onDelete && (
        <div
          className="animate-apple-fade fixed inset-0 z-[60] flex items-end justify-center bg-black/45 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            if (!deleting) setConfirmDelete(false);
          }}
        >
          <div
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="overflow-hidden rounded-[18px] border border-[#e0e0e0] bg-white/95 backdrop-blur-xl dark:border-white/15 dark:bg-[#1c1c1e]/95">
              <div className="border-b border-[#f0f0f0] px-4 py-3 text-center dark:border-white/10">
                <p className="text-xs font-medium text-[#7a7a7a] dark:text-white/65">
                  Chuyển vào Đã xóa gần đây?
                </p>
              </div>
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
                className="grid w-full place-items-center px-4 py-3.5 text-[15px] font-semibold text-[#1d1d1f] transition active:bg-[#f5f5f7] disabled:opacity-50 dark:text-white dark:active:bg-white/10"
              >
                <span className={`col-start-1 row-start-1 ${deleting ? "invisible" : ""}`}>
                  Xóa
                </span>
                {deleting && (
                  <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
                )}
              </button>
            </div>
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
              className="w-full rounded-[18px] border border-[#e0e0e0] bg-white/95 py-3.5 text-[15px] font-semibold text-[#0066cc] backdrop-blur-xl transition active:bg-[#f5f5f7] disabled:opacity-50 dark:border-white/15 dark:bg-[#1c1c1e]/95 dark:text-[#0a84ff] dark:active:bg-white/10"
            >
              Hủy
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
