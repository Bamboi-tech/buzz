import type { ThreadBoardCard } from "@/shared/api/tauriThreadBoard";

/**
 * A column on the thread kanban board.
 *
 * Columns are fixed in this version. Making them editable needs a second event
 * kind to carry the column set, and a board you can drag is worth more than a
 * column editor you cannot.
 */
export type BoardColumn = {
  id: string;
  title: string;
};

/**
 * Left-to-right column order.
 *
 * The first column is load-bearing: every thread with no placement event falls
 * into it, so a board is never empty and nobody has to seed it by hand.
 */
export const BOARD_COLUMNS: readonly BoardColumn[] = [
  { id: "backlog", title: "Backlog" },
  { id: "ready", title: "Ready" },
  { id: "in_progress", title: "In Progress" },
  { id: "blocked", title: "Blocked" },
  { id: "done", title: "Done" },
] as const;

/** Column that receives threads with no placement, or an unknown placement. */
export const DEFAULT_COLUMN_ID = BOARD_COLUMNS[0].id;

/**
 * Gap left between adjacent cards when assigning positions.
 *
 * Drops land on the midpoint between neighbours, so a wide initial gap keeps
 * midpoints comfortably inside float precision for far more reorders than a
 * board will ever see.
 */
export const POSITION_STEP = 1024;

/** The subset of a thread the board needs to draw a card. */
export type BoardThread = {
  /** Thread root event id — the card's identity and its `e` tag on the wire. */
  id: string;
  /** Display name of the thread starter, as the timeline resolved it. */
  author: string;
  /** Author pubkey of the thread's first message. */
  pubkey: string;
  /** First message's content, shown as the card body. */
  content: string;
  createdAt: number;
  replyCount: number;
  lastReplyAt: number | null;
};

export type BoardCard = BoardThread & {
  column: string;
  position: number;
  /** False when the card sits in the default column with no placement event. */
  isPlaced: boolean;
};

export type BoardColumnView = BoardColumn & {
  cards: BoardCard[];
};

/**
 * Order cards inside a column.
 *
 * Ties on `position` break on `id` so that two clients that folded the same
 * placement events always draw the same order. Without the tie-break, cards
 * that ended up sharing a position (concurrent drops onto the same slot) would
 * render in whatever order the source array happened to have.
 */
function compareCards(a: BoardCard, b: BoardCard): number {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Fold threads plus their placement events into rendered columns.
 *
 * A placement naming a column that no longer exists is treated as no placement
 * at all: the card falls back to the default column rather than vanishing from
 * a board that has no place to draw it.
 */
export function buildBoardColumns(
  threads: readonly BoardThread[],
  cards: readonly ThreadBoardCard[],
  columns: readonly BoardColumn[] = BOARD_COLUMNS,
): BoardColumnView[] {
  const columnIds = new Set(columns.map((column) => column.id));
  const placementByThreadId = new Map(
    cards.map((card) => [card.threadId, card]),
  );

  const views: BoardColumnView[] = columns.map((column) => ({
    ...column,
    cards: [],
  }));
  const viewById = new Map(views.map((view) => [view.id, view]));
  const fallback = viewById.get(DEFAULT_COLUMN_ID) ?? views[0];
  if (!fallback) return views;

  for (const thread of threads) {
    const placement = placementByThreadId.get(thread.id);
    const isPlaced = placement !== undefined && columnIds.has(placement.column);
    const target = isPlaced
      ? (viewById.get(placement.column) ?? fallback)
      : fallback;

    target.cards.push({
      ...thread,
      column: target.id,
      // Unplaced cards sort newest-first in the default column: a negated
      // timestamp puts the freshest thread at the top, which is where someone
      // triaging a backlog looks first.
      position: isPlaced ? placement.position : -thread.createdAt,
      isPlaced,
    });
  }

  for (const view of views) {
    view.cards.sort(compareCards);
  }

  return views;
}

/**
 * Position for a card dropped at `targetIndex` within `columnCards`.
 *
 * `columnCards` must be the destination column's cards in rendered order, with
 * the dragged card already removed — callers that leave it in place would
 * compute a midpoint against the card's own old position.
 */
export function computeDropPosition(
  columnCards: readonly BoardCard[],
  targetIndex: number,
): number {
  const index = Math.max(0, Math.min(targetIndex, columnCards.length));
  const before = index > 0 ? columnCards[index - 1] : undefined;
  const after = index < columnCards.length ? columnCards[index] : undefined;

  if (!before && !after) return 0;
  if (!before && after) return after.position - POSITION_STEP;
  if (before && !after) return before.position + POSITION_STEP;
  if (!before || !after) return 0;

  const midpoint = (before.position + after.position) / 2;
  // Neighbours that already share a position (or sit closer together than a
  // float can split) leave no midpoint to land on. Returning the lower bound
  // keeps the drop inside the intended slot and lets the id tie-break in
  // `compareCards` settle the order deterministically.
  if (midpoint <= before.position || midpoint >= after.position) {
    return before.position;
  }
  return midpoint;
}

/**
 * Resolve a drop onto either a card or a column body into a concrete move.
 *
 * Returns `null` when the drop is a no-op — same column, same slot — so callers
 * can skip publishing an event that would change nothing.
 */
export function resolveDrop({
  columns,
  activeId,
  overColumnId,
  overCardId,
}: {
  columns: readonly BoardColumnView[];
  activeId: string;
  /** Column the pointer released over. */
  overColumnId: string;
  /** Card the pointer released over, when it was a card and not empty space. */
  overCardId?: string | null;
}): { threadId: string; column: string; position: number } | null {
  const destination = columns.find((column) => column.id === overColumnId);
  if (!destination) return null;

  const active = columns
    .flatMap((column) => column.cards)
    .find((card) => card.id === activeId);
  if (!active) return null;

  // Exclude the dragged card so midpoints are computed against its new
  // neighbours rather than against where it used to sit.
  const remaining = destination.cards.filter((card) => card.id !== activeId);

  const currentIndex = destination.cards.findIndex(
    (card) => card.id === activeId,
  );

  const overIndex =
    // Released over itself — the drop targets its own slot. `remaining` cannot
    // find it, so resolve the slot from the unfiltered column instead.
    overCardId === activeId
      ? currentIndex
      : overCardId
        ? remaining.findIndex((card) => card.id === overCardId)
        : -1;
  // Dropping onto a column's empty space appends; dropping onto a card takes
  // that card's slot and pushes it down.
  const targetIndex = overIndex === -1 ? remaining.length : overIndex;

  // Inserting at index `i` of `remaining` reproduces the column's existing
  // order exactly when `i` equals the card's current index, so that drop is a
  // no-op — but only for a card that already has a placement event. An unplaced
  // card dropped where it already appears still needs its event published,
  // otherwise the position it is sitting in never survives a reload.
  if (
    active.isPlaced &&
    active.column === destination.id &&
    targetIndex === currentIndex
  ) {
    return null;
  }

  return {
    threadId: activeId,
    column: destination.id,
    position: computeDropPosition(remaining, targetIndex),
  };
}
