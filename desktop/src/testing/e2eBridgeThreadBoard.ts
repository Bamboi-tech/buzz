/**
 * In-memory thread board placements for the e2e bridge.
 *
 * Extracted as a separate module so the fold logic can be unit-tested without a
 * browser, matching `e2eBridgeCustomHarnesses.ts`.
 *
 * The store is keyed the same way the relay is — `(channel, thread)` with the
 * newest write winning — so a drag really persists across the refetch that
 * follows it. A mock that returned a fixed board would make the post-drop
 * screenshot a drawing rather than a result.
 */

type RawThreadBoardCard = {
  thread_id: string;
  column: string;
  position: number;
  updated_at: number;
};

/** channel id → thread id → placement */
const placements = new Map<string, Map<string, RawThreadBoardCard>>();

/** Monotonic stand-in for `created_at`, so ordering is deterministic. */
let writeCounter = 0;

/** Reset the store between tests. */
export function resetMockThreadBoard(): void {
  placements.clear();
  writeCounter = 0;
}

/** Seed placements so a spec can screenshot a board that is already in use. */
export function seedMockThreadBoard(
  channelId: string,
  seeds: ReadonlyArray<{ threadId: string; column: string; position: number }>,
): void {
  for (const seed of seeds) {
    setMockThreadBoardCard({ channelId, ...seed });
  }
}

export function handleGetThreadBoard(payload: { channelId?: string }): {
  cards: RawThreadBoardCard[];
} {
  const channelId = payload.channelId ?? "";
  const byThread = placements.get(channelId);
  return { cards: byThread ? [...byThread.values()] : [] };
}

export function setMockThreadBoardCard(payload: {
  channelId?: string;
  threadId?: string;
  column?: string;
  position?: number;
}): { ok: boolean; event_id: string } {
  const channelId = payload.channelId ?? "";
  const threadId = payload.threadId ?? "";
  if (!channelId || !threadId || !payload.column) {
    throw new Error("thread board placement requires channel, thread, column");
  }

  writeCounter += 1;
  const byThread = placements.get(channelId) ?? new Map();
  // Overwrite rather than append: the relay keeps every event but a read folds
  // them to one placement per thread, and this store models the folded result.
  byThread.set(threadId, {
    thread_id: threadId,
    column: payload.column,
    position: payload.position ?? 0,
    updated_at: writeCounter,
  });
  placements.set(channelId, byThread);

  return { ok: true, event_id: `mock-board-${writeCounter}` };
}
