import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createAutosave } from "./autosave.ts";

// The scene is a string here, and is its own key.

type Reply = "ok" | "lost" | number;

/** A server that checks versions as Django does. */
function setUp({ version = 1, stored = "start" } = {}) {
  const server = { version, stored };
  const replies: Reply[] = [];
  const sent: string[] = [];
  let hold: Promise<void> | null = null;
  let scene = stored;

  const autosave = createAutosave<string>({
    version,
    read: () => scene,
    keyOf: (value) => value,
    async save(value, base) {
      sent.push(value);
      await hold;
      const reply = replies.shift() ?? "ok";
      if (typeof reply === "number") throw { status: reply };
      if (base !== server.version) throw { status: 409 };
      server.version += 1;
      server.stored = value;
      if (reply === "lost") throw new TypeError("Failed to fetch");
      return server.version;
    },
    load: async () => ({ scene: server.stored, version: server.version }),
  });
  autosave.changed(scene);

  return {
    autosave,
    server,
    replies,
    sent,
    draw(value: string) {
      scene = value;
      autosave.changed(value);
    },
    /** Makes saves wait until the returned function is called. */
    pause() {
      let release = () => {};
      hold = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        hold = null;
        release();
      };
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

test("opening a board and panning it saves nothing", async () => {
  const { autosave, draw, sent } = setUp();
  draw("start");
  await wait(60_000);
  assert.deepEqual(sent, []);
  assert.equal(autosave.status(), "saved");
});

test("changing something and changing it back ends up saved", async () => {
  const { autosave, draw } = setUp();
  draw("a");
  draw("start");
  await wait(3_000);
  assert.equal(autosave.status(), "saved");
});

test("a change is saved after 3 seconds", async () => {
  const { autosave, draw, sent, server } = setUp();
  draw("a");
  assert.equal(autosave.status(), "unsaved");
  await wait(2_999);
  assert.deepEqual(sent, []);
  await wait(1);
  assert.deepEqual(server, { version: 2, stored: "a" });
  assert.equal(autosave.status(), "saved");
});

test("drawing without a break doesn't put off saving", async () => {
  const { draw, sent } = setUp();
  for (const value of ["a", "b", "c", "d"]) {
    draw(value);
    await wait(1_000);
  }
  assert.deepEqual(sent, ["c"]);
});

test("changes made during a save go in the next one, never alongside it", async () => {
  const { autosave, draw, pause, sent, server } = setUp();
  const release = pause();
  draw("a");
  await wait(3_000);
  draw("b");
  await wait(10_000);
  assert.deepEqual(sent, ["a"]);
  assert.equal(autosave.status(), "saving");
  release();
  await settle();
  assert.equal(autosave.status(), "unsaved");
  await wait(3_000);
  assert.deepEqual(sent, ["a", "b"]);
  assert.deepEqual(server, { version: 3, stored: "b" });
});

test("a failed save is tried again, with the latest scene", async () => {
  const { autosave, draw, replies, sent, server } = setUp();
  replies.push(500);
  draw("a");
  await wait(3_000);
  assert.equal(autosave.status(), "retrying");
  draw("b");
  assert.equal(autosave.status(), "retrying");
  await wait(10_000);
  assert.deepEqual(sent, ["a", "b"]);
  assert.equal(server.stored, "b");
  assert.equal(autosave.status(), "saved");
});

test("a conflict with our own save, whose answer was lost, goes unnoticed", async () => {
  const { autosave, draw, replies, server } = setUp();
  replies.push("lost");
  draw("a");
  await wait(3_000);
  assert.equal(server.stored, "a");
  await wait(10_000);
  assert.equal(autosave.status(), "saved");
  assert.equal(server.version, 2);
});

test("the same, when more was drawn before the retry", async () => {
  const { autosave, draw, replies, server } = setUp();
  replies.push("lost");
  draw("a");
  await wait(3_000);
  draw("b");
  await wait(10_000); // 409: the server has "a", which we sent.
  await wait(3_000);
  assert.equal(autosave.status(), "saved");
  assert.deepEqual(server, { version: 3, stored: "b" });
});

test("a conflict with another tab stops saving and keeps the newer scene", async () => {
  const { autosave, draw, sent, server } = setUp();
  Object.assign(server, { version: 2, stored: "theirs" });
  draw("mine");
  await wait(3_000);
  assert.equal(autosave.status(), "conflict");
  draw("mine again");
  await wait(60_000);
  await autosave.flush();
  assert.deepEqual(sent, ["mine"]);
  assert.equal(server.stored, "theirs");
});

test("keepMine replaces the newer scene", async () => {
  const { autosave, draw, server } = setUp();
  Object.assign(server, { version: 5, stored: "theirs" });
  draw("mine");
  await wait(3_000);
  draw("mine again");
  await autosave.keepMine();
  assert.deepEqual(server, { version: 6, stored: "mine again" });
  assert.equal(autosave.status(), "saved");
});

test("keepMine conflicts again if the other tab saved in the meantime", async () => {
  const { autosave, draw, server } = setUp();
  Object.assign(server, { version: 2, stored: "theirs" });
  draw("mine");
  await wait(3_000);
  Object.assign(server, { version: 3, stored: "theirs again" });
  await autosave.keepMine();
  assert.equal(autosave.status(), "conflict");
  assert.equal(server.stored, "theirs again");
});

test("a scene that is too large waits for a change", async () => {
  const { autosave, draw, replies, sent, server } = setUp();
  replies.push(413);
  draw("huge");
  await wait(3_000);
  await wait(60_000);
  assert.equal(autosave.status(), "too-large");
  assert.deepEqual(sent, ["huge"]);
  draw("smaller");
  await wait(3_000);
  assert.equal(server.stored, "smaller");
  assert.equal(autosave.status(), "saved");
});

test("a deleted board stops saving", async () => {
  const { autosave, draw, replies, sent } = setUp();
  replies.push(404);
  draw("a");
  await wait(3_000);
  assert.equal(autosave.status(), "gone");
  draw("b");
  await wait(60_000);
  assert.deepEqual(sent, ["a"]);
});

test("flush saves at once, including changes made during a save", async () => {
  const { autosave, draw, pause, sent, server } = setUp();
  const release = pause();
  draw("a");
  await wait(3_000);
  draw("b");
  const flushed = autosave.flush();
  release();
  await flushed;
  assert.deepEqual(sent, ["a", "b"]);
  assert.equal(server.stored, "b");
  assert.equal(autosave.status(), "saved");
});
