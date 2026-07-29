import { Columns3, MessageSquare } from "lucide-react";

import {
  setBoardViewEnabled,
  useBoardViewEnabled,
} from "@/features/board/lib/boardViewPreference";
import { Button } from "@/shared/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";

/**
 * Switches a channel between its timeline and its thread board.
 *
 * Follows `ThreadViewModeToggle`: both glyphs depict the destination, never the
 * current state, and the tooltip carries the meaning because a lone toggle
 * showing its target is routinely misread as showing its current state.
 */
export function ChannelBoardToggle() {
  const boardViewEnabled = useBoardViewEnabled();
  const { icon: Icon, label } = boardViewEnabled
    ? { icon: MessageSquare, label: "Show messages" }
    : { icon: Columns3, label: "Show thread board" };

  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          aria-pressed={boardViewEnabled}
          className="shrink-0"
          data-testid="channel-board-toggle"
          onClick={() => setBoardViewEnabled(!boardViewEnabled)}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
