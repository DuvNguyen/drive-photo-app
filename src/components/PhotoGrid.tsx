"use client";

import { useEffect, useRef, useState } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { Check, Film, Image as ImageIcon } from "lucide-react";
import type { MediaItem } from "@/types/gallery";

interface PhotoGridProps {
  items: MediaItem[];
  hasMore: boolean;
  loadingMore: boolean;
  selectionMode: boolean;
  selectedIds: Set<string>;
  onLoadMore: () => void;
  onToggleSelect: (id: string) => void;
  onOpenItem: (index: number) => void;
}

function getColumnCount(width: number): number {
  if (width >= 1280) return 6;
  if (width >= 1024) return 5;
  if (width >= 640) return 4;
  return 3;
}

export function PhotoGrid({
  items,
  hasMore,
  loadingMore,
  selectionMode,
  selectedIds,
  onLoadMore,
  onToggleSelect,
  onOpenItem,
}: PhotoGridProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(3);
  const [rowHeight, setRowHeight] = useState(130);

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

  const rowCount = Math.ceil(items.length / cols);

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => rowHeight,
    overscan: 5,
  });

  const virtualRows = virtualizer.getVirtualItems();

  useEffect(() => {
    const lastRow = virtualRows[virtualRows.length - 1];
    if (!lastRow) return;
    if (lastRow.index >= rowCount - 2 && hasMore && !loadingMore) {
      onLoadMore();
    }
  }, [virtualRows, rowCount, hasMore, loadingMore, onLoadMore]);

  if (items.length === 0) {
    return (
      <div className="mx-auto mt-12 max-w-sm rounded-3xl border border-[#E6E4DD] bg-white p-8 text-center shadow-xs">
        <ImageIcon className="mx-auto mb-3 h-8 w-8 text-[#78756E]" strokeWidth={1.5} />
        <p className="text-sm font-medium text-[#1C1B19]">Chưa có ảnh nào</p>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="w-full">
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualRows.map((virtualRow) => {
          const startIndex = virtualRow.index * cols;
          const rowItems = items.slice(startIndex, startIndex + cols);

          return (
            <div
              key={virtualRow.key}
              className="absolute top-0 left-0 grid w-full gap-[3px]"
              style={{
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {rowItems.map((item, offset) => {
                const itemIndex = startIndex + offset;
                const isSelected = selectedIds.has(item.id);
                const isVideo = item.mimeType.startsWith("video/");

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      selectionMode
                        ? onToggleSelect(item.id)
                        : onOpenItem(itemIndex)
                    }
                    className="group relative aspect-square w-full overflow-hidden bg-[#ECEAE4] focus:outline-none"
                  >
                    {item.thumbUrl ? (
                      <img
                        src={item.thumbUrl}
                        alt={item.filename}
                        loading="lazy"
                        decoding="async"
                        className={`h-full w-full object-cover transition-transform duration-200 ${
                          isSelected ? "scale-[0.88] rounded-xl" : "group-active:scale-95"
                        }`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#78756E]">
                        <ImageIcon className="h-6 w-6" strokeWidth={1.5} />
                      </div>
                    )}

                    {isVideo && (
                      <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-[#1C1B19]/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                        <Film className="h-3 w-3" />
                        Video
                      </span>
                    )}

                    {selectionMode && (
                      <span
                        className={`absolute right-1.5 bottom-1.5 flex h-6 w-6 items-center justify-center rounded-full border transition-colors ${
                          isSelected
                            ? "border-[#1C1B19] bg-[#1C1B19] text-white"
                            : "border-white/90 bg-[#1C1B19]/30 text-transparent"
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
    </div>
  );
}
