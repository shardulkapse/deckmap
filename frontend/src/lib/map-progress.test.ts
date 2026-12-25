import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { type DocumentState, followMap, type MapProgress } from "./map-progress.ts";

type Reply = DocumentState["status"] | "lost" | number;

function answer(reply: Reply): DocumentState {
  if (reply === "lost") throw new TypeError("Failed to fetch");
  if (typeof reply === "number") throw { status: reply };
  return { status: reply, error_code: reply === "failed" ? "ai_busy" : "" };
}

/** `loads` and `starts` are the server's answers in order. The last one repeats. */
function setUp({ loads, starts = [] }: { loads: Reply[]; starts?: Reply[] }) {
  const seen: MapProgress["status"][] = [];
  const calls = { load: 0, start: 0 };
  let hold: Promise<void> | null = null;
  const next = (replies: Reply[]) => (replies.length > 1 ? replies.shift()! : replies[0]);
  const map = followMap({
    async load() {
      calls.load += 1;
      return answer(next(loads));
    },
    async start() {
      calls.start += 1;
      await hold;
      return answer(next(starts));
    },
    onChange: (progress) => seen.push(progress.status),
  });
  return {
    map,
    seen,
    calls,
    /** Makes `start` wait until the returned function is called. */
    pause() {
      let release = () => {};
      hold = new Promise((resolve) => {
        release = resolve;
      });
      return () => release();
    },
  };
}

/** Lets promises that are ready to continue do so. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function wait(ms: number) {
  mock.timers.tick(ms);
  await settle();
}

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout"] });
});

test("a new PDF is started once, without being asked", async () => {
  const { seen, calls } = setUp({ loads: ["pending"], starts: ["ready"] });
  await settle();
  await wait(60_000);
  assert.deepEqual(seen, ["working", "ready"]);
  assert.deepEqual(calls, { load: 1, start: 1 });
});

test("a map being made elsewhere is checked every 3 seconds until it is ready", async () => {
  const { seen, calls } = setUp({ loads: ["processing", "processing", "ready"] });
  await settle();
  await wait(2_999);
  assert.equal(calls.load, 1);
  await wait(1);
  await wait(3_000);
  await wait(60_000);
  assert.equal(seen.at(-1), "ready");
  assert.deepEqual(calls, { load: 3, start: 0 });
});

test("if another tab claims it first, this one follows along", async () => {
  const { seen, calls } = setUp({ loads: ["pending", "ready"], starts: ["processing"] });
  await settle();
  await wait(3_000);
  assert.equal(seen.at(-1), "ready");
  assert.equal(calls.start, 1);
});

test("a failed map waits for retry, which ignores a second click", async () => {
  const { map, seen, calls } = setUp({ loads: ["failed"], starts: ["ready"] });
  await settle();
  await wait(60_000);
  assert.deepEqual(seen, ["failed"]);
  assert.equal(calls.start, 0);
  map.retry();
  map.retry();
  await settle();
  assert.deepEqual(seen, ["failed", "working", "ready"]);
  assert.equal(calls.start, 1);
});

test("the daily limit is reported and not tried again", async () => {
  const { seen, calls } = setUp({ loads: ["pending"], starts: [429] });
  await settle();
  await wait(60_000);
  assert.deepEqual(seen, ["working", "not-started"]);
  assert.equal(calls.start, 1);
});

for (const status of [403, 429]) {
  test(`a retry refused with ${status} reports that, not the earlier failure`, async () => {
    const { map, seen } = setUp({ loads: ["failed"], starts: [status] });
    await settle();
    map.retry();
    await settle();
    assert.deepEqual(seen, ["failed", "working", "not-started"]);
  });
}

test("a lost answer doesn't hide a map that is still being made", async () => {
  const { seen, calls } = setUp({
    loads: ["pending", "processing", "ready"],
    starts: ["lost"],
  });
  await settle();
  await wait(3_000);
  assert.equal(seen.at(-1), "ready");
  assert.ok(!seen.includes("not-started"));
  assert.equal(calls.start, 1);
});

test("checking survives a lost connection, but the first check reports it", async () => {
  const during = setUp({ loads: ["processing", "lost", 500, "ready"] });
  await settle();
  for (let i = 0; i < 3; i++) await wait(3_000);
  assert.equal(during.seen.at(-1), "ready");

  const first = setUp({ loads: ["lost"] });
  await settle();
  assert.deepEqual(first.seen, ["not-started"]);
});

test("a board without a PDF is left alone", async () => {
  const { seen, calls } = setUp({ loads: [404] });
  await settle();
  await wait(60_000);
  assert.deepEqual(seen, ["none"]);
  assert.deepEqual(calls, { load: 1, start: 0 });
});

test("nothing happens after stop", async () => {
  const early = setUp({ loads: ["pending"], starts: ["ready"] });
  early.map.stop(); // React does this in development, before the first answer.
  const polling = setUp({ loads: ["processing"] });
  const starting = setUp({ loads: ["pending"], starts: ["processing"] });
  const release = starting.pause();
  await settle();
  polling.map.stop();
  starting.map.stop();
  release();
  await settle();
  await wait(60_000);
  assert.deepEqual([early.seen, early.calls.start], [[], 0]);
  assert.equal(polling.calls.load, 1);
  assert.deepEqual([starting.seen, starting.calls.load], [["working"], 1]);
});
