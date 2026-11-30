import { useSyncExternalStore } from "react";

// v2: what v1 holds was mostly not chosen by the viewer but written by the world switcher's old
// default, the competition's first (= oldest) world (data/defaultWorld.ts). Kept, it would go on
// opening that world -- in the live week, a practice segment whose files are ~75 MB -- so every
// viewer starts again from "latest".
const STORAGE_KEY = "eris.selectedRun.v2";
const LEGACY_STORAGE_KEY = "eris.selectedRun";

let selectedRunId: string | null = (() => {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
})();

const listeners = new Set<() => void>();

/** null means "latest run" — resolved by the provider against the run index. */
export function getSelectedRunId(): string | null {
  return selectedRunId;
}

export function setSelectedRunId(id: string | null): void {
  if (id === selectedRunId) return;
  selectedRunId = id;
  try {
    if (id === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // per-viewer convenience only; selection still works for this session
  }
  for (const listener of [...listeners]) listener();
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/** Data hooks depend on this so a run change refetches every snapshot. */
export function useSelectedRunId(): string | null {
  return useSyncExternalStore(subscribe, getSelectedRunId, () => null);
}
