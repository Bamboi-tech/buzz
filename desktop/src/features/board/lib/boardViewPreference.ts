import * as React from "react";

/**
 * Whether channels render as a kanban board of their threads instead of a
 * chronological timeline.
 *
 * Device-level, not community-scoped: it is a way of looking at a channel, the
 * same class of preference as the thread focus/split layout, so it survives a
 * community switch and is deliberately not synced. Board *placements* do sync —
 * they are events on the relay — so two devices agree about where cards are even
 * when only one of them is showing the board.
 */
const STORAGE_KEY = "buzz.channels.boardView";

const listeners = new Set<() => void>();

let boardViewEnabled = readStoredBoardView();

function readStoredBoardView(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return boardViewEnabled;
}

function getServerSnapshot(): boolean {
  return false;
}

/** Read the persisted board-view preference outside of React. */
export function getBoardViewEnabled(): boolean {
  return boardViewEnabled;
}

/** Turn the board view on or off and notify every subscribed component. */
export function setBoardViewEnabled(enabled: boolean): void {
  boardViewEnabled = enabled;

  try {
    if (enabled) {
      globalThis.localStorage?.setItem(STORAGE_KEY, "1");
    } else {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
    }
  } catch {
    // Persistence is best-effort; the in-memory value still applies.
  }

  for (const listener of listeners) {
    listener();
  }
}

/** Whether the active channel should render as a board. */
export function useBoardViewEnabled(): boolean {
  return React.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
