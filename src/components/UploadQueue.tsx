"use client";

import { CheckCircle2, AlertCircle, Loader2, X, SkipForward } from "lucide-react";
import type { UploadTask } from "@/types/gallery";

interface UploadQueueProps {
  tasks: UploadTask[];
  onClearCompleted: () => void;
}

export function UploadQueue({ tasks, onClearCompleted }: UploadQueueProps) {
  if (tasks.length === 0) return null;

  const activeCount = tasks.filter(
    (t) =>
      t.status === "queued" ||
      t.status === "checking" ||
      t.status === "uploading" ||
      t.status === "processing"
  ).length;

  const doneCount = tasks.filter(
    (t) => t.status === "done" || t.status === "skipped"
  ).length;

  return (
    <div className="fixed right-4 bottom-20 left-4 z-40 mx-auto max-w-md rounded-3xl border border-[#E6E4DD] bg-white/95 p-4 shadow-lg backdrop-blur-xl sm:right-6 sm:bottom-6 sm:left-auto sm:w-96">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold text-[#1C1B19]">
            {activeCount > 0
              ? `Đang tải lên (${doneCount}/${tasks.length})`
              : `Hoàn tất (${doneCount}/${tasks.length})`}
          </p>
        </div>
        {activeCount === 0 && (
          <button
            type="button"
            onClick={onClearCompleted}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-[#F7F6F2] text-[#78756E] hover:text-[#1C1B19]"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="max-h-52 space-y-2.5 overflow-y-auto pr-1">
        {tasks.map((task) => (
          <div key={task.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-medium text-[#1C1B19]">
                {task.file.name}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#78756E]">
                {task.status === "uploading" && `${task.progress}%`}
                {task.status === "processing" && (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    WebP
                  </>
                )}
                {task.status === "checking" && "Kiểm tra..."}
                {task.status === "queued" && "Chờ"}
                {task.status === "done" && (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#1C1B19]" />
                )}
                {task.status === "skipped" && (
                  <>
                    <SkipForward className="h-3.5 w-3.5" />
                    Trùng
                  </>
                )}
                {task.status === "error" && (
                  <AlertCircle className="h-3.5 w-3.5 text-red-600" />
                )}
              </span>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-[#ECEAE4]">
              <div
                className={`h-full transition-all duration-200 ${
                  task.status === "error" ? "bg-red-500" : "bg-[#1C1B19]"
                }`}
                style={{
                  width: `${
                    task.status === "done" || task.status === "skipped"
                      ? 100
                      : task.status === "processing"
                        ? 95
                        : task.progress
                  }%`,
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
