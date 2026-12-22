"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { Check, Film, Heart, Image as ImageIcon, Loader2 } from "lucide-react";
import type { MediaItem } from "@/types/gallery";

interface PhotoGridProps {
  items: MediaItem[];
  initialLoading?: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  selectionMode: boolean;
  selectedIds: Set<string>;
  onLoadMore: () => void;
  onSetSelectedIds: (next: Set<string>) => void;
  onActivateSelection: (initialId: string) => void;
  onOpenItem: (index: number, rect: DOMRect) => void;
}

type VirtualRow =
  | { type: "header"; key: string; label: string }
  | {
      type: "photos";
      key: string;
      cells: Array<{ item: MediaItem; globalIndex: number }>;
    };

function getColumnCount(width: number): number {
  if (width >= 1280) return 6;
  if (width >= 1024) return 5;
  if (width >= 640) return 4;
  return 3;
}

function formatDateHeading(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const toDayKey = (d: Date) =>
    `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

  if (toDayKey(date) === toDayKey(now)) return "Hôm nay";

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (toDayKey(date) === toDayKey(yesterday)) return "Hôm qua";

  return new Intl.DateTimeFormat("vi-VN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function getDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function GridThumb({
  src,
  alt,
  isSelected,
}: {
  src: string;
  alt: string;
  isSelected: boolean;
}) {
  const [loaded, setLoaded] = useState(false);

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      onLoad={() => setLoaded(true)}
      className={`pointer-events-none h-full w-full object-cover select-none transition-all duration-200 ${
        loaded ? "opacity-100" : "opacity-0"
      } ${isSelected ? "scale-[0.88] rounded-xl" : "group-active:scale-95"}`}
    />
  );
}

export function PhotoGrid({
  items,
  initialLoading = false,
  hasMore,
  loadingMore,
  selectionMode,
  selectedIds,
  onLoadMore,
  onSetSelectedIds,
  onActivateSelection,
  onOpenItem,
}: PhotoGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(3);
  const [rowHeight, setRowHeight] = useState(130);
  const dragStartRef = useRef<number | null>(null);
  const dragActionRef = useRef<"select" | "deselect">("select");
  const baseSelectionRef = useRef<Set<string>>(new Set());
  const dragSelectActiveRef = useRef(false);
  const [isDragSelecting, setIsDragSelecting] = useState(false);
  const selectTapCandidateRef = useRef<{
    idx: number;
    id: string;
    x: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const dragHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  const clearDragHold = () => {
    if (dragHoldTimerRef.current) {
      clearTimeout(dragHoldTimerRef.current);
      dragHoldTimerRef.current = null;
    }
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  };

  const applyRange = (startIdx: number, endIdx: number) => {
    const low = Math.min(startIdx, endIdx);
    const high = Math.max(startIdx, endIdx);
    const next = new Set(baseSelectionRef.current);
    for (let i = low; i <= high; i++) {
      const target = items[i];
      if (!target) continue;
      if (dragActionRef.current === "select") {
        next.add(target.id);
      } else {
        next.delete(target.id);
      }
    }
    onSetSelectedIds(next);
  };

  const applyRangeRef = useRef(applyRange);
  applyRangeRef.current = applyRange;

  // Non-passive touchmove so iOS Safari does not fire pointercancel when dragging diagonally/down
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !selectionMode) return;

    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;

      if (!dragSelectActiveRef.current) {
        if (selectTapCandidateRef.current) {
          const dx = t.clientX - selectTapCandidateRef.current.x;
          const dy = t.clientY - selectTapCandidateRef.current.y;
          // Vertical movement -> user is scrolling, cancel drag-select hold immediately
          if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) {
            selectTapCandidateRef.current.moved = true;
            clearDragHold();
            return;
          }
          // Intentional horizontal swipe -> activate drag-select right away
          if (Math.abs(dx) > 16 && Math.abs(dx) > Math.abs(dy) * 1.6) {
            clearDragHold();
            dragSelectActiveRef.current = true;
            setIsDragSelecting(true);
            if (dragStartRef.current !== null) {
              applyRangeRef.current(dragStartRef.current, dragStartRef.current);
            }
          } else if (Math.hypot(dx, dy) > 10) {
            selectTapCandidateRef.current.moved = true;
            clearDragHold();
          }
        }
        return;
      }

      e.preventDefault();
      if (dragStartRef.current === null) return;
      const targetEl = document.elementFromPoint(t.clientX, t.clientY);
      const cell = targetEl?.closest<HTMLElement>("[data-photo-index]");
      if (!cell) return;
      const idx = Number(cell.dataset.photoIndex);
      if (!Number.isNaN(idx)) {
        applyRangeRef.current(dragStartRef.current, idx);
      }
    };

    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, [selectionMode]);

  useEffect(() => {
    const endDrag = () => {
      dragStartRef.current = null;
      dragSelectActiveRef.current = false;
      setIsDragSelecting(false);
      selectTapCandidateRef.current = null;
      clearDragHold();
      clearLongPress();
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("touchend", endDrag);
    window.addEventListener("touchcancel", endDrag);
    return () => {
      clearDragHold();
      clearLongPress();
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      window.removeEventListener("touchend", endDrag);
      window.removeEventListener("touchcancel", endDrag);
    };
  }, []);

  useEffect(() => {
    const updateLayout = () => {
      const width = containerRef.current?.clientWidth ?? window.innerWidth;
      const nextCols = getColumnCount(width);
      const gap = 3;
      const cellSize = Math.floor((width - gap * (nextCols - 1)) / nextCols);
      setCols(nextCols);
      setRowHeight(Math.max(cellSize, 80) + gap);
    };

    updateLayout();
    window.addEventListener("resize", updateLayout);
    return () => window.removeEventListener("resize", updateLayout);
  }, []);

  const rows = useMemo<VirtualRow[]>(() => {
    const grouped: VirtualRow[] = [];
    let currentDayKey = "";
    let currentBucket: Array<{ item: MediaItem; globalIndex: number }> = [];

    const flushBucket = () => {
      for (let i = 0; i < currentBucket.length; i += cols) {
        const slice = currentBucket.slice(i, i + cols);
        grouped.push({
          type: "photos",
          key: `${currentDayKey}-row-${i}`,
          cells: slice,
        });
      }
      currentBucket = [];
    };

    items.forEach((item, idx) => {
      const iso = item.takenAt ?? item.createdAt;
      const dayKey = getDayKey(iso);
      if (dayKey !== currentDayKey) {
        flushBucket();
        currentDayKey = dayKey;
        grouped.push({
          type: "header",
          key: `header-${dayKey}`,
          label: formatDateHeading(iso),
        });
      }
      currentBucket.push({ item, globalIndex: idx });
    });

    flushBucket();
    return grouped;
  }, [items, cols]);

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (i) => (rows[i]?.type === "header" ? 38 : rowHeight),
    overscan: 5,
  });

  const virtualRows = virtualizer.getVirtualItems();

  useEffect(() => {
    const lastRow = virtualRows[virtualRows.length - 1];
    if (!lastRow) return;
    if (lastRow.index >= rows.length - 2 && hasMore && !loadingMore) {
      onLoadMore();
    }
  }, [virtualRows, rows.length, hasMore, loadingMore, onLoadMore]);

  if (items.length === 0) {
    if (initialLoading || loadingMore) {
      return (
        <div className="flex min-h-[45vh] items-center justify-center text-[#7a7a7a] dark:text-[#98989d]">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      );
    }

    return (
      <div className="mx-auto flex min-h-[45vh] max-w-sm flex-col items-center justify-center px-6 text-center">
        <ImageIcon
          className="mb-3 h-9 w-9 text-[#7a7a7a] dark:text-[#98989d]"
          strokeWidth={1.25}
        />
        <p className="text-[17px] font-semibold tracking-[-0.022em] text-[#1d1d1f] dark:text-[#f5f5f7]">
          Chưa có ảnh nào
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`w-full ${selectionMode ? "select-none" : ""}`}
      onPointerMove={(e) => {
        if (e.pointerType === "touch") return;
        if (!selectionMode) {
          if (longPressOriginRef.current) {
            const dx = e.clientX - longPressOriginRef.current.x;
            const dy = e.clientY - longPressOriginRef.current.y;
            if (Math.hypot(dx, dy) > 8) {
              clearLongPress();
            }
          }
          return;
        }

        // Before the 160ms hesitation completes, movement means the user wants to scroll
        if (!dragSelectActiveRef.current) {
          if (selectTapCandidateRef.current) {
            const dx = e.clientX - selectTapCandidateRef.current.x;
            const dy = e.clientY - selectTapCandidateRef.current.y;
            if (Math.hypot(dx, dy) > 10) {
              selectTapCandidateRef.current.moved = true;
              clearDragHold();
            }
          }
          return;
        }

        if (dragStartRef.current === null) return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const cell = el?.closest<HTMLElement>("[data-photo-index]");
        if (!cell) return;
        const idx = Number(cell.dataset.photoIndex);
        if (!Number.isNaN(idx)) {
          applyRange(dragStartRef.current, idx);
        }
      }}
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualRows.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (!row) return null;

          if (row.type === "header") {
            return (
              <div
                key={row.key}
                className="absolute top-0 left-0 flex w-full items-end px-3 pb-1.5 sm:px-0"
                style={{
                  height: "38px",
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                <span className="text-[13px] font-semibold tracking-[-0.016em] text-[#7a7a7a] dark:text-[#98989d]">
                  {row.label}
                </span>
              </div>
            );
          }

          return (
            <div
              key={row.key}
              className="absolute top-0 left-0 grid w-full gap-[3px]"
              style={{
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {row.cells.map(({ item, globalIndex }) => {
                const isSelected = selectedIds.has(item.id);
                const isVideo = item.mimeType.startsWith("video/");

                return (
                  <button
                    key={item.id}
                    type="button"
                    data-photo-index={globalIndex}
                    style={{ WebkitTouchCallout: "none" }}
                    onContextMenu={(e) => e.preventDefault()}
                    onPointerDown={(e) => {
                      if (!selectionMode) {
                        longPressFiredRef.current = false;
                        clearLongPress();
                        longPressOriginRef.current = {
                          x: e.clientX,
                          y: e.clientY,
                        };
                        longPressTimerRef.current = setTimeout(() => {
                          longPressFiredRef.current = true;
                          longPressOriginRef.current = null;
                          if (typeof navigator !== "undefined" && navigator.vibrate) {
                            navigator.vibrate(15);
                          }
                          onActivateSelection(item.id);
                        }, 380);
                        return;
                      }

                      clearDragHold();
                      dragSelectActiveRef.current = false;
                      selectTapCandidateRef.current = {
                        idx: globalIndex,
                        id: item.id,
                        x: e.clientX,
                        y: e.clientY,
                        moved: false,
                      };
                      dragStartRef.current = globalIndex;
                      dragActionRef.current = isSelected ? "deselect" : "select";
                      baseSelectionRef.current = new Set(selectedIds);

                      // 300ms hold (or horizontal swipe) activates drag-select so vertical scrolling never locks
                      dragHoldTimerRef.current = setTimeout(() => {
                        dragSelectActiveRef.current = true;
                        setIsDragSelecting(true);
                        if (typeof navigator !== "undefined" && navigator.vibrate) {
                          navigator.vibrate(10);
                        }
                        applyRange(globalIndex, globalIndex);
                      }, 300);
                    }}
                    onClick={(e) => {
                      if (longPressFiredRef.current) {
                        longPressFiredRef.current = false;
                        return;
                      }
                      if (selectionMode) {
                        if (dragSelectActiveRef.current) return;
                        if (selectTapCandidateRef.current?.moved) return;
                        const next = new Set(selectedIds);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        onSetSelectedIds(next);
                        return;
                      }
                      onOpenItem(
                        globalIndex,
                        e.currentTarget.getBoundingClientRect()
                      );
                    }}
                    className={`group relative aspect-square w-full overflow-hidden touch-pan-y focus:outline-none ${
                      isSelected ? "bg-transparent" : "bg-[#f5f5f7] dark:bg-[#1c1c1e]"
                    }`}
                  >
                    {item.thumbUrl ? (
                      <GridThumb
                        src={item.thumbUrl}
                        alt={item.filename}
                        isSelected={isSelected}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#7a7a7a] dark:text-[#98989d]">
                        <ImageIcon className="h-6 w-6" strokeWidth={1.5} />
                      </div>
                    )}

                    {isVideo && (
                      <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                        <Film className="h-3 w-3" />
                        Video
                      </span>
                    )}

                    {item.isFavorite && !isVideo && (
                      <Heart className="absolute bottom-1.5 left-1.5 h-3.5 w-3.5 fill-white text-white drop-shadow-xs" />
                    )}

                    {selectionMode && (
                      <span
                        className={`absolute right-1.5 bottom-1.5 flex h-6 w-6 items-center justify-center rounded-full border transition-colors ${
                          isSelected
                            ? "border-white bg-[#0066cc] text-white dark:bg-[#0a84ff]"
                            : "border-white/90 bg-black/25 text-transparent"
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      {loadingMore && (
        <div className="flex items-center justify-center py-6 text-[#7a7a7a] dark:text-[#98989d]">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      )}
    </div>
  );
}
