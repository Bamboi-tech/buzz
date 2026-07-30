import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  SetThreadBoardCardInput,
  ThreadBoardResponse,
} from "@/shared/api/tauriThreadBoard";
import {
  getThreadBoard,
  setThreadBoardCard,
} from "@/shared/api/tauriThreadBoard";

export const threadBoardQueryKey = (channelId: string | null) =>
  ["thread-board", channelId] as const;

/**
 * How often a visible board re-reads placements.
 *
 * There is no live subscription for kind:40101 — the channel subscription only
 * carries message kinds — so a card another person or device moved would
 * otherwise sit stale until the channel is remounted. The query only runs while
 * someone is looking at the board, which makes a poll this cheap the honest
 * trade against wiring a new subscription kind.
 */
const BOARD_REFETCH_INTERVAL_MS = 30_000;

export function useThreadBoardQuery(channelId: string | null, enabled = true) {
  return useQuery({
    queryKey: threadBoardQueryKey(channelId),
    queryFn: () => {
      if (!channelId) {
        return Promise.reject(new Error("No channel selected"));
      }
      return getThreadBoard(channelId);
    },
    enabled: enabled && channelId !== null,
    refetchInterval: BOARD_REFETCH_INTERVAL_MS,
    // Overrides the client-wide `refetchOnWindowFocus: false`: coming back to
    // the app is exactly when a board built on another device is out of date.
    refetchOnWindowFocus: true,
  });
}

/**
 * Publish one card move.
 *
 * Writes the new placement into the cache before the relay round-trip so the
 * card stays where it was dropped instead of snapping back for the duration of
 * the publish. On failure the previous cache is restored, which is the honest
 * outcome: the card visibly returns to where it actually still is.
 */
export function useSetThreadBoardCardMutation(channelId: string | null) {
  const queryClient = useQueryClient();
  const queryKey = threadBoardQueryKey(channelId);

  return useMutation({
    mutationFn: (input: Omit<SetThreadBoardCardInput, "channelId">) => {
      if (!channelId) {
        return Promise.reject(new Error("No channel selected"));
      }
      return setThreadBoardCard({ channelId, ...input });
    },
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<ThreadBoardResponse>(queryKey);

      queryClient.setQueryData<ThreadBoardResponse>(queryKey, (current) => {
        const cards = current?.cards ?? [];
        const optimistic = {
          threadId: input.threadId,
          column: input.column,
          position: input.position,
          // Placed a second ahead so a refetch that races this write does not
          // resurrect the placement we just replaced.
          updatedAt: Math.floor(Date.now() / 1000) + 1,
        };
        return {
          cards: [
            ...cards.filter((card) => card.threadId !== input.threadId),
            optimistic,
          ],
        };
      });

      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}
