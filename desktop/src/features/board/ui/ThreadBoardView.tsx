import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { MessageSquare } from "lucide-react";
import * as React from "react";

import type {
  BoardCard,
  BoardColumnView,
} from "@/features/board/lib/threadBoard";
import { resolveDrop } from "@/features/board/lib/threadBoard";
import { channelChrome } from "@/shared/layout/chromeLayout";
import { cn } from "@/shared/lib/cn";

type DndCardData = { type: "board-card"; cardId: string; columnId: string };
type DndColumnData = { type: "board-column"; columnId: string };

export type ThreadBoardMove = {
  threadId: string;
  column: string;
  position: number;
};

function CardBody({
  card,
  isOverlay = false,
}: {
  card: BoardCard;
  isOverlay?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-border bg-card p-2.5 text-left",
        isOverlay ? "cursor-grabbing shadow-lg" : "hover:border-primary/40",
      )}
      data-buzz-flat={isOverlay ? true : undefined}
    >
      <div className="mb-1 truncate text-xs font-medium text-muted-foreground">
        {card.author}
      </div>
      {/*
        Three lines is the useful ceiling for a card: enough to tell two threads
        apart at a glance, not enough for one long message to push the rest of
        its column off screen.
      */}
      <div className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-foreground">
        {card.content || "(no text)"}
      </div>
      {card.replyCount > 0 ? (
        <div className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
          <MessageSquare className="h-3 w-3" />
          {card.replyCount}
        </div>
      ) : null}
    </div>
  );
}

function DraggableCard({
  card,
  onOpen,
}: {
  card: BoardCard;
  onOpen?: (threadId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.id,
    data: {
      type: "board-card",
      cardId: card.id,
      columnId: card.column,
    } satisfies DndCardData,
  });

  return (
    <div
      className={cn("touch-none", isDragging && "opacity-30")}
      data-testid="board-card"
      data-thread-id={card.id}
      ref={setNodeRef}
      {...attributes}
      {...listeners}
    >
      {/*
        A button inside the drag handle, not instead of it: the PointerSensor's
        6px activation distance means a click that never moves stays a click and
        opens the thread, while a drag never fires onClick.
      */}
      <button
        className="w-full cursor-grab text-left active:cursor-grabbing"
        onClick={onOpen ? () => onOpen(card.id) : undefined}
        type="button"
      >
        <CardBody card={card} />
      </button>
    </div>
  );
}

function BoardColumnBody({
  column,
  onOpenThread,
}: {
  column: BoardColumnView;
  onOpenThread?: (threadId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `board-column:${column.id}`,
    data: { type: "board-column", columnId: column.id } satisfies DndColumnData,
  });

  return (
    // `flex-1 basis-0` with a floor rather than a fixed width: five fixed 16rem
    // columns overflow a normal window once the sidebar is accounted for, which
    // pushed Done off screen behind a horizontal scrollbar. Columns now share
    // the available width and only start scrolling below the floor.
    <div className="flex min-h-0 min-w-44 flex-1 basis-0 flex-col">
      <div className="mb-2 flex items-center gap-1.5 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <span>{column.title}</span>
        <span className="text-muted-foreground/60">{column.cards.length}</span>
      </div>
      <div
        className={cn(
          // min-h keeps an empty column a visible drop target rather than a
          // 0px sliver nothing can be dragged onto. The column scrolls itself
          // so a tall column never stretches the board's horizontal scroller.
          "flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-md p-1 transition-all",
          isOver ? "ring-2 ring-primary/30" : "bg-muted/30",
        )}
        data-testid={`board-column-${column.id}`}
        ref={setNodeRef}
      >
        {column.cards.map((card) => (
          <DraggableCard card={card} key={card.id} onOpen={onOpenThread} />
        ))}
      </div>
    </div>
  );
}

/**
 * The board surface: columns of thread cards, dragged with the same dnd-kit
 * setup the sidebar uses.
 *
 * Stateless by design — it reports a resolved move and re-renders from whatever
 * columns the caller hands back, so the optimistic cache update is the single
 * source of truth for where a card sits mid-publish.
 */
export function ThreadBoardView({
  columns,
  onMoveCard,
  onOpenThread,
  emptyMessage,
}: {
  columns: BoardColumnView[];
  onMoveCard: (move: ThreadBoardMove) => void;
  onOpenThread?: (threadId: string) => void;
  emptyMessage?: string;
}) {
  const [activeCard, setActiveCard] = React.useState<BoardCard | null>(null);
  // Columns are width-flexible, so a fixed-width overlay is wider than its own
  // column at most window sizes and hangs over the neighbour it is not going to.
  // Matching the card it was lifted from keeps the drag reading as one object
  // moving rather than a second, larger card appearing.
  const [activeWidthPx, setActiveWidthPx] = React.useState<number | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const cardCount = columns.reduce(
    (total, column) => total + column.cards.length,
    0,
  );

  const handleDragStart = React.useCallback(
    (event: DragStartEvent) => {
      const cardId = event.active.data.current?.cardId;
      if (typeof cardId !== "string") return;
      const card = columns
        .flatMap((column) => column.cards)
        .find((candidate) => candidate.id === cardId);
      setActiveCard(card ?? null);
      setActiveWidthPx(event.active.rect.current.initial?.width ?? null);
    },
    [columns],
  );

  const handleDragEnd = React.useCallback(
    (event: DragEndEvent) => {
      setActiveCard(null);
      setActiveWidthPx(null);
      const { active, over } = event;
      if (!over) return;

      const overData = over.data.current;
      // Released over a card → that card's column and slot. Released over a
      // column body → the end of that column.
      const overColumnId =
        overData?.type === "board-card" || overData?.type === "board-column"
          ? (overData.columnId as string)
          : null;
      if (!overColumnId) return;

      const move = resolveDrop({
        columns,
        activeId: active.id as string,
        overColumnId,
        overCardId:
          overData?.type === "board-card" ? (overData.cardId as string) : null,
      });
      if (move) onMoveCard(move);
    },
    [columns, onMoveCard],
  );

  return (
    <DndContext
      collisionDetection={pointerWithin}
      onDragEnd={handleDragEnd}
      onDragStart={handleDragStart}
      sensors={sensors}
    >
      {/*
        A stream channel's header is transparent chrome overlaid on the content
        area, so content that does not clear it renders underneath the channel
        title and its action buttons. `channelChrome.contentPadding` is the same
        measured offset ForumView uses.
      */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden",
          channelChrome.contentPadding,
        )}
      >
        {cardCount === 0 && emptyMessage ? (
          <div className="px-4 pb-2 text-sm text-muted-foreground">
            {emptyMessage}
          </div>
        ) : null}
        <div
          className="flex min-h-0 flex-1 gap-3 overflow-x-auto overflow-y-hidden p-4"
          data-testid="thread-board"
        >
          {columns.map((column) => (
            <BoardColumnBody
              column={column}
              key={column.id}
              onOpenThread={onOpenThread}
            />
          ))}
        </div>
      </div>
      <DragOverlay>
        {activeCard ? (
          <div style={activeWidthPx ? { width: activeWidthPx } : undefined}>
            <CardBody card={activeCard} isOverlay />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
