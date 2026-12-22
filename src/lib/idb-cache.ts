import type { FolderItem, MediaItem } from "@/types/gallery";

const DB_NAME = "drive-photos-idb";
const DB_VERSION = 1;
const STORE_FEEDS = "feeds";
const STORE_META = "meta";

const MAX_ITEMS_PER_FEED = 72;
const MAX_FEED_KEYS = 10;

interface FeedEntry {
  key: string;
  items: MediaItem[];
  nextCursor: string | null;
  savedAt: number;
}

interface MetaEntry {
  key: "gallery-meta";
  folders: FolderItem[];
  accountEmail: string | null;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FEEDS)) {
          db.createObjectStore(STORE_FEEDS, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedFeed(
  key: string
): Promise<{ items: MediaItem[]; nextCursor: string | null } | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FEEDS, "readonly");
      const req = tx.objectStore(STORE_FEEDS).get(key);
      req.onsuccess = () => {
        const entry = req.result as FeedEntry | undefined;
        if (!entry || !Array.isArray(entry.items)) {
          resolve(null);
          return;
        }
        resolve({ items: entry.items, nextCursor: entry.nextCursor ?? null });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedFeed(
  key: string,
  items: MediaItem[],
  nextCursor: string | null
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FEEDS, "readwrite");
      const store = tx.objectStore(STORE_FEEDS);
      const entry: FeedEntry = {
        key,
        items: items.slice(0, MAX_ITEMS_PER_FEED),
        nextCursor,
        savedAt: Date.now(),
      };
      store.put(entry);

      // Keep total cached feed keys bounded (Hard Cap)
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const all = (allReq.result as FeedEntry[]) ?? [];
        if (all.length > MAX_FEED_KEYS) {
          all
            .sort((a, b) => a.savedAt - b.savedAt)
            .slice(0, all.length - MAX_FEED_KEYS)
            .forEach((old) => store.delete(old.key));
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearFeedCache(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_FEEDS, "readwrite");
      tx.objectStore(STORE_FEEDS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedMeta(): Promise<{
  folders: FolderItem[];
  accountEmail: string | null;
} | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).get("gallery-meta");
      req.onsuccess = () => {
        const entry = req.result as MetaEntry | undefined;
        if (!entry) {
          resolve(null);
          return;
        }
        resolve({
          folders: entry.folders ?? [],
          accountEmail: entry.accountEmail ?? null,
        });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedMeta(
  folders: FolderItem[],
  accountEmail: string | null
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, "readwrite");
      const entry: MetaEntry = {
        key: "gallery-meta",
        folders,
        accountEmail,
        savedAt: Date.now(),
      };
      tx.objectStore(STORE_META).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function estimateCacheUsage(): Promise<string> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      const { usage } = await navigator.storage.estimate();
      if (typeof usage === "number") {
        const mb = usage / (1024 * 1024);
        return mb < 0.1 ? "0 MB" : `${mb.toFixed(1)} MB`;
      }
    }
  } catch {
    // Fallback below
  }
  return "0 MB";
}

export async function clearAllLocalCache(): Promise<void> {
  try {
    localStorage.removeItem("drive-photos-snapshot-v1");
  } catch {
    // Ignore
  }
  await clearFeedCache();
  try {
    if (typeof window !== "undefined" && "caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith("drive-photos-thumbs"))
          .map((k) => window.caches.delete(k))
      );
    }
  } catch {
    // Ignore
  }
}
