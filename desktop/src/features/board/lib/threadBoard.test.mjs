import assert from "node:assert/strict";
import test from "node:test";

import {
  BOARD_COLUMNS,
  DEFAULT_COLUMN_ID,
  POSITION_STEP,
  buildBoardColumns,
  computeDropPosition,
  resolveDrop,
} from "./threadBoard.ts";

const thread = (id, createdAt = 100) => ({
  id,
  author: "Author",
  pubkey: "author-pubkey",
  content: `thread ${id}`,
  createdAt,
  replyCount: 0,
  lastReplyAt: null,
});

const placement = (threadId, column, position, updatedAt = 1) => ({
  threadId,
  column,
  position,
  updatedAt,
});

const columnById = (columns, id) =>
  columns.find((column) => column.id === id) ?? assert.fail(`no column ${id}`);

const idsIn = (columns, id) => columnById(columns, id).cards.map((c) => c.id);

test("threads with no placement land in the first column", () => {
  const columns = buildBoardColumns([thread("a"), thread("b")], []);

  assert.deepEqual(idsIn(columns, DEFAULT_COLUMN_ID).sort(), ["a", "b"]);
  assert.equal(
    columns.length,
    BOARD_COLUMNS.length,
    "every column renders even when empty",
  );
  for (const card of columnById(columns, DEFAULT_COLUMN_ID).cards) {
    assert.equal(card.isPlaced, false);
  }
});

test("unplaced threads sort newest first", () => {
  const columns = buildBoardColumns(
    [thread("old", 100), thread("new", 300), thread("mid", 200)],
    [],
  );

  assert.deepEqual(idsIn(columns, DEFAULT_COLUMN_ID), ["new", "mid", "old"]);
});

test("placements move cards to their column and order them by position", () => {
  const columns = buildBoardColumns(
    [thread("a"), thread("b"), thread("c")],
    [
      placement("a", "in_progress", 2048),
      placement("b", "in_progress", 1024),
      placement("c", "done", 0),
    ],
  );

  assert.deepEqual(idsIn(columns, "in_progress"), ["b", "a"]);
  assert.deepEqual(idsIn(columns, "done"), ["c"]);
  assert.deepEqual(idsIn(columns, DEFAULT_COLUMN_ID), []);
});

test("cards sharing a position order deterministically by id", () => {
  const forward = buildBoardColumns(
    [thread("b"), thread("a")],
    [placement("a", "ready", 500), placement("b", "ready", 500)],
  );
  const reversed = buildBoardColumns(
    [thread("a"), thread("b")],
    [placement("b", "ready", 500), placement("a", "ready", 500)],
  );

  assert.deepEqual(idsIn(forward, "ready"), ["a", "b"]);
  assert.deepEqual(
    idsIn(reversed, "ready"),
    idsIn(forward, "ready"),
    "input order must not change the rendered order",
  );
});

test("a placement naming an unknown column falls back instead of vanishing", () => {
  const columns = buildBoardColumns(
    [thread("a")],
    [placement("a", "column_from_a_newer_client", 10)],
  );

  assert.deepEqual(idsIn(columns, DEFAULT_COLUMN_ID), ["a"]);
  assert.equal(
    columnById(columns, DEFAULT_COLUMN_ID).cards[0].isPlaced,
    false,
    "an unrenderable placement is treated as no placement",
  );
});

test("a placement for a thread that is not loaded is ignored", () => {
  const columns = buildBoardColumns(
    [thread("a")],
    [placement("ghost", "done", 1)],
  );

  assert.deepEqual(idsIn(columns, "done"), []);
  assert.deepEqual(idsIn(columns, DEFAULT_COLUMN_ID), ["a"]);
});

test("drop positions bracket, split, and extend a column", () => {
  const cards = [
    { id: "a", position: 1000 },
    { id: "b", position: 2000 },
  ];

  assert.equal(computeDropPosition([], 0), 0, "empty column");
  assert.equal(
    computeDropPosition(cards, 0),
    1000 - POSITION_STEP,
    "before the first card",
  );
  assert.equal(computeDropPosition(cards, 1), 1500, "between two cards");
  assert.equal(
    computeDropPosition(cards, 2),
    2000 + POSITION_STEP,
    "after the last card",
  );
});

test("drop position clamps an out-of-range index instead of returning NaN", () => {
  const cards = [{ id: "a", position: 1000 }];

  assert.equal(computeDropPosition(cards, -5), 1000 - POSITION_STEP);
  assert.equal(computeDropPosition(cards, 99), 1000 + POSITION_STEP);
});

test("drop between neighbours with no midpoint stays in the slot", () => {
  const cards = [
    { id: "a", position: 500 },
    { id: "b", position: 500 },
  ];

  assert.equal(
    computeDropPosition(cards, 1),
    500,
    "identical neighbours leave no midpoint; the id tie-break settles order",
  );
});

test("dropping on another column's card takes that card's slot", () => {
  const columns = buildBoardColumns(
    [thread("a"), thread("b"), thread("c")],
    [
      placement("a", "backlog", 0),
      placement("b", "done", 1000),
      placement("c", "done", 2000),
    ],
  );

  const move = resolveDrop({
    columns,
    activeId: "a",
    overColumnId: "done",
    overCardId: "c",
  });

  assert.deepEqual(move, { threadId: "a", column: "done", position: 1500 });
});

test("dropping on empty column space appends", () => {
  const columns = buildBoardColumns(
    [thread("a"), thread("b")],
    [placement("a", "backlog", 0), placement("b", "done", 1000)],
  );

  const move = resolveDrop({
    columns,
    activeId: "a",
    overColumnId: "done",
    overCardId: null,
  });

  assert.deepEqual(move, {
    threadId: "a",
    column: "done",
    position: 1000 + POSITION_STEP,
  });
});

test("dropping a placed card back on its own slot is a no-op", () => {
  const columns = buildBoardColumns(
    [thread("a"), thread("b")],
    [placement("a", "ready", 1000), placement("b", "ready", 2000)],
  );

  assert.equal(
    resolveDrop({
      columns,
      activeId: "a",
      overColumnId: "ready",
      overCardId: "a",
    }),
    null,
  );
});

test("dropping an unplaced card publishes even without a visible move", () => {
  const columns = buildBoardColumns([thread("a")], []);

  const move = resolveDrop({
    columns,
    activeId: "a",
    overColumnId: DEFAULT_COLUMN_ID,
    overCardId: "a",
  });

  assert.ok(
    move,
    "an unplaced card needs its placement persisted or it resets on reload",
  );
  assert.equal(move.column, DEFAULT_COLUMN_ID);
});

test("reordering within a column splits the gap at the target slot", () => {
  const columns = buildBoardColumns(
    [thread("a"), thread("b"), thread("c")],
    [
      placement("a", "ready", 1000),
      placement("b", "ready", 2000),
      placement("c", "ready", 3000),
    ],
  );

  // Drag `c` up onto `b`: with `c` removed the column is [a, b], and taking
  // b's slot means landing between a and b.
  const move = resolveDrop({
    columns,
    activeId: "c",
    overColumnId: "ready",
    overCardId: "b",
  });

  assert.deepEqual(move, { threadId: "c", column: "ready", position: 1500 });
});

test("a drop onto an unknown column or by an unknown card is rejected", () => {
  const columns = buildBoardColumns([thread("a")], []);

  assert.equal(
    resolveDrop({ columns, activeId: "a", overColumnId: "nope" }),
    null,
  );
  assert.equal(
    resolveDrop({
      columns,
      activeId: "ghost",
      overColumnId: DEFAULT_COLUMN_ID,
    }),
    null,
  );
});
