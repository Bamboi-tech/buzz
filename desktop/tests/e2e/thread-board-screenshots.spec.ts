import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { waitForAnimations } from "../helpers/animations";
import { installMockBridge } from "../helpers/bridge";

const OUTDIR = "test-results/thread-board";

/**
 * Threads to triage, written so a screenshot reads as a real board rather than
 * lorem ipsum. Reply counts differ so the card footer is visible on some cards
 * and absent on others.
 */
const THREADS: ReadonlyArray<{ content: string; replies: number }> = [
  { content: "Import existing nsec into Buzz Desktop", replies: 3 },
  {
    content: "Re-attest agent BUZZ_AUTH_TAG on the desktop install",
    replies: 1,
  },
  { content: "Does Buzz Desktop have a QR paired-device flow?", replies: 5 },
  { content: "Decide where the nsec lives long term", replies: 0 },
  { content: "Confirm DM history shows up on device two", replies: 2 },
  { content: "Write the multiple-devices setup guide", replies: 0 },
];

type SeededThread = { id: string; channelId: string };

async function seedThreads(page: Page): Promise<SeededThread[]> {
  await expect
    .poll(() =>
      page.evaluate(
        () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
      ),
    )
    .toBe(true);

  return page.evaluate((threads) => {
    const seeded: SeededThread[] = [];
    let clock = 1_700_900_000;

    for (const thread of threads) {
      const root = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__?.({
        channelName: "general",
        content: thread.content,
        createdAt: clock,
      });
      if (!root) throw new Error(`Failed to seed thread: ${thread.content}`);
      clock += 1;

      for (let index = 0; index < thread.replies; index += 1) {
        window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__?.({
          channelName: "general",
          content: `Reply ${index + 1}`,
          parentEventId: root.id,
          createdAt: clock,
        });
        clock += 1;
      }

      const channelId =
        root.tags.find((tag) => tag[0] === "h")?.[1] ??
        (() => {
          throw new Error("Seeded thread root has no h tag");
        })();
      seeded.push({ id: root.id, channelId });
    }

    return seeded;
  }, THREADS);
}

/**
 * Drive dnd-kit's PointerSensor by hand.
 *
 * `dragTo` sends a single move, which never crosses the 6px activation distance
 * the sensor is configured with, so the drag never starts. Stepping the pointer
 * is required, not stylistic.
 *
 * Leaves the button DOWN when `release` is false so a mid-drag frame can be
 * captured with the overlay on screen and the destination column lit.
 */
async function dragCard(
  page: Page,
  threadId: string,
  targetTestId: string,
  { release = true }: { release?: boolean } = {},
) {
  const card = page.locator(`[data-thread-id="${threadId}"]`);
  const target = page.getByTestId(targetTestId);

  // A column taller than the viewport clips its own overflow, so a card near the
  // bottom has a bounding box that is real but not on screen — the synthetic
  // pointer would then land on whatever is actually painted at those
  // coordinates and the drag would silently do nothing.
  await card.scrollIntoViewIfNeeded();

  const from = await card.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Card or target column is not laid out");

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  // First move clears the activation distance; the second travels to the target.
  await page.mouse.move(
    from.x + from.width / 2 + 12,
    from.y + from.height / 2,
    {
      steps: 4,
    },
  );
  await page.mouse.move(
    to.x + to.width / 2,
    to.y + Math.min(60, to.height / 2),
    {
      steps: 12,
    },
  );

  if (release) {
    await page.mouse.up();
  }
}

test.beforeEach(async ({ page }) => {
  await installMockBridge(page);
});

test("capture: channel timeline, board view, a drag in flight, and the result", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const threads = await seedThreads(page);
  await page.getByTestId("channel-general").click();
  await waitForAnimations(page);
  await page.screenshot({ path: `${OUTDIR}/01-timeline.png` });

  // 1 — every thread unplaced, so the board is useful before anyone seeds it.
  await page.getByTestId("channel-board-toggle").click();
  await page.getByTestId("thread-board").waitFor();
  // At least the seeded threads — the mock channel ships threads of its own, and
  // pinning an exact count would break every time that fixture changes.
  await expect
    .poll(() => page.getByTestId("board-card").count())
    .toBeGreaterThanOrEqual(threads.length);
  await waitForAnimations(page);
  await page.screenshot({ path: `${OUTDIR}/02-board-all-unplaced.png` });

  // 2 — real drags, so the populated board is a result and not a fixture.
  await dragCard(page, threads[0].id, "board-column-in_progress");
  await dragCard(page, threads[1].id, "board-column-blocked");
  await dragCard(page, threads[2].id, "board-column-ready");
  await dragCard(page, threads[4].id, "board-column-done");
  await expect(
    page.getByTestId("board-column-in_progress").getByTestId("board-card"),
  ).toHaveCount(1);
  await waitForAnimations(page);
  await page.screenshot({ path: `${OUTDIR}/03-board-in-use.png` });

  // 3 — the frame that proves it: overlay under the cursor, destination lit.
  await dragCard(page, threads[3].id, "board-column-ready", { release: false });
  await page.screenshot({ path: `${OUTDIR}/04-drag-in-flight.png` });
  await page.mouse.up();

  await expect(
    page.getByTestId("board-column-ready").getByTestId("board-card"),
  ).toHaveCount(2);
  await waitForAnimations(page);
  await page.screenshot({ path: `${OUTDIR}/05-after-drop.png` });
});

test("capture: placements survive leaving and returning to the board", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const threads = await seedThreads(page);
  const { channelId } = threads[0];

  // Seed through the same store a drag writes to, so the board below is read
  // back over `get_thread_board` rather than being in-memory React state left
  // over from a drag.
  await page.evaluate(
    ({ channelId, ids }) => {
      window.__BUZZ_E2E_SEED_THREAD_BOARD__?.(channelId, [
        { threadId: ids[0], column: "done", position: 1024 },
        { threadId: ids[1], column: "in_progress", position: 1024 },
        { threadId: ids[2], column: "in_progress", position: 2048 },
        { threadId: ids[3], column: "ready", position: 1024 },
        { threadId: ids[4], column: "blocked", position: 1024 },
      ]);
    },
    { channelId, ids: threads.map((thread) => thread.id) },
  );

  await page.getByTestId("channel-general").click();
  await page.getByTestId("channel-board-toggle").click();
  await page.getByTestId("thread-board").waitFor();

  // Leave for the timeline and come back: the board is unmounted in between, so
  // what renders on return came from the placement read and not from state that
  // happened to survive.
  await page.getByTestId("channel-board-toggle").click();
  await expect(page.getByTestId("thread-board")).toBeHidden();
  await page.getByTestId("channel-board-toggle").click();
  await page.getByTestId("thread-board").waitFor();

  await expect(
    page.getByTestId("board-column-in_progress").getByTestId("board-card"),
  ).toHaveCount(2);
  await waitForAnimations(page);
  await page.screenshot({ path: `${OUTDIR}/06-restored-from-relay.png` });
});
