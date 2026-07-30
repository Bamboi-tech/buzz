import * as React from "react";

import {
  useSetThreadBoardCardMutation,
  useThreadBoardQuery,
} from "@/features/board/hooks";
import type { BoardThread } from "@/features/board/lib/threadBoard";
import { buildBoardColumns } from "@/features/board/lib/threadBoard";
import { ThreadBoardView } from "@/features/board/ui/ThreadBoardView";
import type { ThreadBoardMove } from "@/features/board/ui/ThreadBoardView";
import { buildMainTimelineEntries } from "@/features/messages/lib/threadPanel";
import type { TimelineMessage } from "@/features/messages/types";
import type { Channel } from "@/shared/api/types";
import {
  KIND_HUDDLE_STARTED,
  KIND_SYSTEM_MESSAGE,
} from "@/shared/constants/kinds";

/**
 * Kinds that are channel events rather than something a person can triage.
 *
 * A join notice or a huddle-started marker is a fact about the channel, not a
 * unit of work, and the timeline renders them as chrome rather than as messages.
 * On a board they arrive as full cards — a raw `member_joined` JSON blob sitting
 * in Backlog next to real threads — so they are filtered here.
 */
const NON_CARD_KINDS: ReadonlySet<number> = new Set([
  KIND_SYSTEM_MESSAGE,
  KIND_HUDDLE_STARTED,
]);

/**
 * Turn the channel timeline into board cards.
 *
 * `buildMainTimelineEntries` already reduces the timeline to its top-level
 * entries with reply summaries attached — exactly one entry per thread — so the
 * board reuses the timeline's own definition of a thread rather than inventing
 * a second one that could disagree with the chat view.
 */
export function buildBoardThreads(
  messages: readonly TimelineMessage[],
): BoardThread[] {
  return (
    buildMainTimelineEntries([...messages])
      // `kind` is optional on TimelineMessage (optimistic rows are created before
      // the event exists), and an unsent row is a real message the moment it lands.
      .filter(({ message }) => !NON_CARD_KINDS.has(message.kind ?? -1))
      .map(({ message, summary }) => ({
        id: message.id,
        pubkey: message.pubkey ?? "",
        content: message.body,
        createdAt: message.createdAt,
        replyCount: summary?.replyCount ?? 0,
        lastReplyAt: summary?.lastReplyAt ?? null,
        author: message.author,
      }))
  );
}

/**
 * A channel rendered as a kanban board of its threads.
 *
 * Cards come from the channel timeline; their column placements come from the
 * relay, so a card dragged on one device is in its new column on every other
 * device and for every agent reading the channel.
 */
export function ChannelBoardContent({
  channel,
  header,
  messages,
  onOpenThread,
}: {
  channel: Channel;
  header: React.ReactNode;
  messages: readonly TimelineMessage[];
  /** Opens a thread in the timeline view; the board is left behind. */
  onOpenThread?: (threadId: string) => void;
}) {
  const boardQuery = useThreadBoardQuery(channel.id);
  const moveCard = useSetThreadBoardCardMutation(channel.id);

  const threads = React.useMemo(() => buildBoardThreads(messages), [messages]);

  // Hold the cards back until placements are known. Rendering them early would
  // put every thread in Backlog — indistinguishable from a real, empty board —
  // and then rearrange itself once the placements arrive. An empty board that
  // fills in is a wait; a wrong board that corrects itself is a lie.
  const placementsKnown = boardQuery.isSuccess;
  const columns = React.useMemo(
    () =>
      buildBoardColumns(
        placementsKnown ? threads : [],
        boardQuery.data?.cards ?? [],
      ),
    [boardQuery.data?.cards, placementsKnown, threads],
  );

  const handleMoveCard = React.useCallback(
    (move: ThreadBoardMove) => {
      moveCard.mutate(move);
    },
    [moveCard],
  );

  // A drop we cannot persist is worse than a drop that does not happen: the card
  // would sit in a column it will leave on the next reload. Archived channels
  // are read-only, and a failed board read means we do not know the current
  // placements to move from.
  const readOnly = Boolean(channel.archivedAt) || boardQuery.isError;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {header}
      {boardQuery.isError ? (
        <div className="px-4 pt-2 text-sm text-destructive">
          Could not load board placements, so cards are read-only.{" "}
          {boardQuery.error instanceof Error
            ? boardQuery.error.message
            : "Unknown error."}
        </div>
      ) : null}
      {moveCard.isError ? (
        <div className="px-4 pt-2 text-sm text-destructive">
          That move did not save — the card is back where it was.
        </div>
      ) : null}
      <ThreadBoardView
        columns={columns}
        emptyMessage={
          boardQuery.isPending
            ? "Loading board…"
            : channel.archivedAt
              ? "This channel is archived — there is nothing left to triage."
              : "No threads in this channel yet. Start one in the message view and it will appear in Backlog."
        }
        onMoveCard={readOnly ? noop : handleMoveCard}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}

/** Swallows drops when the board cannot be written to. */
function noop() {}
