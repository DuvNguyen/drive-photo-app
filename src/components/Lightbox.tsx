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

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col text-white transition-colors duration-250 ${
        backdropVisible ? "bg-black" : "bg-black/0"
      }`}
    >
      {/* Top Bar (floating overlay so photo can fill 100% screen) */}
      <div
        className={`absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-black/75 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3 backdrop-blur-md transition-opacity duration-200 ${
          backdropVisible && !chromeHidden
            ? "opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={handleClose}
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

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((m) => !m)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            aria-label="Tùy chọn"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>

          {menuOpen && (
            <div className="animate-apple-pill absolute right-0 mt-2 w-52 overflow-hidden rounded-[16px] border border-white/15 bg-[#1d1d1f]/95 shadow-2xl backdrop-blur-xl">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  handleSaveToPhotos();
                }}
                className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-medium text-white transition hover:bg-white/10"
              >
                <span>Chia sẻ / Lưu vào Ảnh</span>
                <Share className="h-4 w-4 text-white/70" />
              </button>

              {!isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    handleCopyImage();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-normal text-white transition hover:bg-white/10"
                >
                  <span>{copied ? "Đã sao chép" : "Sao chép ảnh"}</span>
                  <Copy className="h-4 w-4 text-white/70" />
                </button>
              )}

              <a
                href={`/api/media/${item.id}/download?download=1`}
                download={item.filename}
                onClick={() => setMenuOpen(false)}
                className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-normal text-white transition hover:bg-white/10"
              >
                <span>Tải bản gốc</span>
                <Download className="h-4 w-4 text-white/70" />
              </a>

              {onToggleFavorite && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleFavorite(item.id);
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-normal text-white transition hover:bg-white/10"
                >
                  <span>{item.isFavorite ? "Bỏ yêu thích" : "Yêu thích"}</span>
                  <Heart
                    className={`h-4 w-4 ${
                      item.isFavorite
                        ? "fill-[#2997ff] text-[#2997ff]"
                        : "text-white/70"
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
                  className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-normal text-white transition hover:bg-white/10"
                >
                  <span>Thêm vào Album</span>
                  <FolderPlus className="h-4 w-4 text-white/70" />
                </button>
              )}

              {!isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    toggleZoomButton();
                  }}
                  className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-normal text-white transition hover:bg-white/10"
                >
                  <span>{zoomed ? "Thu nhỏ" : "Phóng to"}</span>
                  {zoomed ? (
                    <ZoomOut className="h-4 w-4 text-white/70" />
                  ) : (
                    <ZoomIn className="h-4 w-4 text-white/70" />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setShowInfo((s) => !s);
                }}
                className="flex w-full items-center justify-between border-b border-white/10 px-4 py-3 text-left text-[13px] font-normal text-white transition hover:bg-white/10"
              >
                <span>Thông tin</span>
                <Info className="h-4 w-4 text-white/70" />
              </button>

              {onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirmDelete(true);
                  }}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-[13px] font-normal text-white/85 transition hover:bg-white/10"
                >
                  <span>Xóa</span>
                  <Trash2 className="h-4 w-4 text-white/70" />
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
            className="absolute left-3 z-20 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:bg-white/25 active:scale-95"
            aria-label="Ảnh trước"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        {imgLoading && !isVideo && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <Loader2 className="h-7 w-7 animate-spin text-white/70" />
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
            className="absolute right-3 z-20 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition hover:bg-white/25 active:scale-95"
            aria-label="Ảnh tiếp theo"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

        {showInfo && !chromeHidden && (
          <div className="animate-apple-pill absolute right-4 bottom-24 left-4 z-30 mx-auto mb-[env(safe-area-inset-bottom)] max-w-sm rounded-2xl border border-[#E6E4DD]/20 bg-white p-4 text-[#1C1B19] shadow-xl">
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

      {/* Bottom Action Bar (floating overlay) */}
      <div
        className={`absolute inset-x-0 bottom-0 z-30 flex items-center justify-between border-t border-white/10 bg-black/75 px-6 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] backdrop-blur-md transition-opacity duration-200 ${
          backdropVisible && !chromeHidden
            ? "opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={handleSaveToPhotos}
          disabled={sharing}
          className="inline-grid place-items-center rounded-full bg-[#2997ff] px-4 py-2 text-xs font-semibold text-white transition active:scale-95 disabled:opacity-60"
        >
          <span className={`col-start-1 row-start-1 flex items-center gap-2 ${sharing ? "invisible" : ""}`}>
            <Share className="h-4 w-4" />
            Chia sẻ
          </span>
          {sharing && (
            <Loader2 className="col-start-1 row-start-1 h-4 w-4 animate-spin" />
          )}
        </button>

        {!isVideo && (
          <button
            type="button"
            onClick={handleCopyImage}
            className="inline-grid place-items-center rounded-full bg-white/12 px-3.5 py-2 text-xs font-medium text-white/90 transition hover:bg-white/20 active:scale-95"
          >
            <span className={`col-start-1 row-start-1 flex items-center gap-1.5 ${copied ? "invisible" : ""}`}>
              <Copy className="h-3.5 w-3.5" />
              Sao chép
            </span>
            {copied && (
              <Check className="col-start-1 row-start-1 h-4 w-4 text-white" />
            )}
          </button>
        )}

        {onToggleFavorite && (
          <button
            type="button"
            onClick={() => onToggleFavorite(item.id)}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition active:scale-90 ${
              item.isFavorite
                ? "bg-[#2997ff]/20 text-[#2997ff]"
                : "bg-white/12 text-white/85 hover:bg-white/20"
            }`}
            aria-label="Yêu thích"
          >
            <Heart
              className={`h-4 w-4 transition-transform ${
                item.isFavorite ? "scale-110 fill-[#2997ff]" : ""
              }`}
            />
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowInfo((s) => !s)}
          className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
            showInfo
              ? "bg-white text-[#1d1d1f]"
              : "bg-white/12 text-white/85 hover:bg-white/20"
          }`}
          aria-label="Thông tin"
        >
          <Info className="h-4 w-4" />
        </button>

        {onDelete && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-white/85 transition hover:bg-white/25 active:scale-95"
            aria-label="Xóa ảnh"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Apple-style Delete Action Sheet inside Lightbox */}
      {confirmDelete && onDelete && (
        <div
          className="animate-apple-fade fixed inset-0 z-50 flex items-end justify-center bg-black/50 px-3 pt-3 pb-4 backdrop-blur-xs sm:items-center sm:pb-3"
          onClick={() => {
            if (!deleting) setConfirmDelete(false);
          }}
        >
          <div
            className="animate-apple-sheet mb-[env(safe-area-inset-bottom)] w-full max-w-sm space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="overflow-hidden rounded-[18px] border border-white/15 bg-[#1d1d1f]/95 backdrop-blur-xl">
              <div className="border-b border-white/10 px-4 py-3 text-center">
                <p className="text-xs font-medium text-white/65">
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
                className="grid w-full place-items-center px-4 py-3.5 text-[15px] font-semibold text-white transition active:bg-white/10 disabled:opacity-50"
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
              className="w-full rounded-[18px] border border-white/15 bg-[#1d1d1f]/95 py-3.5 text-[15px] font-semibold text-[#2997ff] backdrop-blur-xl transition active:bg-white/10 disabled:opacity-50"
            >
              Hủy
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
