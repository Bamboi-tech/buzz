import { invokeTauri } from "@/shared/api/tauri";

/**
 * Thread board (kind:40101) types and calls.
 *
 * A standalone module rather than additions to `types.ts` / `tauri.ts`: both of
 * those are over the desktop file-size ratchet and may not grow. Import from
 * here directly — `tauri.ts` cannot re-export it for the same reason.
 */

/** Where one thread currently sits on its channel's kanban board. */
export type ThreadBoardCard = {
  /** Root event id of the thread this card represents. */
  threadId: string;
  /** Column id the card was last dropped into. */
  column: string;
  /**
   * Sort key within the column. Fractional so that inserting between two
   * neighbours never has to renumber the rest of the column.
   */
  position: number;
  updatedAt: number;
};

export type ThreadBoardResponse = {
  cards: ThreadBoardCard[];
};

export type SetThreadBoardCardInput = {
  channelId: string;
  threadId: string;
  column: string;
  position: number;
};

export type SetThreadBoardCardResult = {
  ok: boolean;
  eventId: string;
};

type RawThreadBoardCard = {
  thread_id: string;
  column: string;
  position: number;
  updated_at: number;
};

type RawThreadBoardResponse = {
  cards: RawThreadBoardCard[] | null;
};

type RawSetThreadBoardCardResult = {
  ok: boolean;
  event_id: string;
};

export async function getThreadBoard(
  channelId: string,
): Promise<ThreadBoardResponse> {
  const response = await invokeTauri<RawThreadBoardResponse>(
    "get_thread_board",
    { channelId },
  );
  return {
    cards: (response.cards ?? []).map((card) => ({
      threadId: card.thread_id,
      column: card.column,
      position: card.position,
      updatedAt: card.updated_at,
    })),
  };
}

export async function setThreadBoardCard(
  input: SetThreadBoardCardInput,
): Promise<SetThreadBoardCardResult> {
  const response = await invokeTauri<RawSetThreadBoardCardResult>(
    "set_thread_board_card",
    {
      channelId: input.channelId,
      threadId: input.threadId,
      column: input.column,
      position: input.position,
    },
  );
  return {
    ok: response.ok,
    eventId: response.event_id,
  };
}
