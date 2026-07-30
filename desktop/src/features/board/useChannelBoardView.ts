import * as React from "react";

import {
  setBoardViewEnabled,
  useBoardViewEnabled,
} from "@/features/board/lib/boardViewPreference";
import type { TimelineMessage } from "@/features/messages/types";
import type { Channel } from "@/shared/api/types";

/**
 * Whether a channel type can render as a board.
 *
 * The board reads the chat timeline, which the forum query path deliberately
 * does not populate, and a DM has no threads to triage — so the board is a
 * stream-channel view. `ChannelScreenHeader` gates its toggle on the same rule;
 * the two must agree or the toggle would appear with nothing behind it.
 */
export function isBoardViewAvailable(channel: Channel | null): boolean {
  return (
    channel !== null &&
    channel.channelType !== "forum" &&
    channel.channelType !== "dm"
  );
}

/**
 * Resolve whether to render the board for `channel`, and how to leave it.
 *
 * Opening a thread from a card means leaving the board: the thread panel belongs
 * to the timeline view, so the board hands the user back to it rather than
 * rendering a second thread surface of its own.
 */
export function useChannelBoardView(
  channel: Channel | null,
  messages: readonly TimelineMessage[],
  openThread: (message: TimelineMessage) => void,
): {
  showBoardView: boolean;
  openThreadFromBoard: (threadId: string) => void;
} {
  const boardViewEnabled = useBoardViewEnabled();

  // The board deals in thread ids; the timeline's thread opener wants the
  // message itself. Resolving here keeps the board from having to carry timeline
  // types around just to hand one back.
  const openThreadFromBoard = React.useCallback(
    (threadId: string) => {
      const message = messages.find((candidate) => candidate.id === threadId);
      // A card whose message is no longer in the loaded window has nothing to
      // open, so stay on the board rather than dropping the user into an empty
      // timeline with no explanation.
      if (!message) return;
      setBoardViewEnabled(false);
      openThread(message);
    },
    [messages, openThread],
  );

  return {
    showBoardView: boardViewEnabled && isBoardViewAvailable(channel),
    openThreadFromBoard,
  };
}
