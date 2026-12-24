// Has no React and no Excalidraw in it, so that `npm test` can run it in Node.

export type SaveStatus =
  | "saved"
  | "unsaved"
  | "saving"
  | "retrying" // The last save failed. Another try is on its way.
  | "too-large" // Waits for the next change, since the same scene would fail again.
  | "conflict" // Someone saved a newer scene. Waits for keepMine().
  | "gone"; // The board was deleted.

const SAVE_DELAY = 3_000;
const RETRY_DELAY = 10_000;

type Options<Scene> = {
  /** The version of the scene that was loaded. */
  version: number;
  /** A copy of the scene as it is now, which later edits can't alter. */
  read: () => Scene;
  /** Equal for two scenes only if they have the same content. */
  keyOf: (scene: Scene) => string;
  /** Saves over `version` and returns the new one. Errors carry an HTTP `status`. */
  save: (scene: Scene, version: number) => Promise<number>;
  /** The scene the server has now. */
  load: () => Promise<{ scene: Scene; version: number }>;
};

export type Autosave = ReturnType<typeof createAutosave>;

export function createAutosave<Scene>({ version, read, keyOf, save, load }: Options<Scene>) {
  let status: SaveStatus = "saved";
  let savedKey: string | null = null;
  let currentKey: string | null = null;
  // Sent, but with no answer yet. A save whose answer was lost may have worked.
  const unconfirmed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  function setStatus(next: SaveStatus) {
    if (next === status) return;
    status = next;
    listeners.forEach((listener) => listener());
  }

  const isDirty = () => currentKey !== savedKey;
  const isStopped = () => status === "conflict" || status === "gone";

  function schedule(delay: number) {
    timer ??= setTimeout(() => {
      timer = undefined;
      void run();
    }, delay);
  }

  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }

  function confirm(key: string, newVersion: number) {
    version = newVersion;
    savedKey = key;
    unconfirmed.clear();
  }

  /** Works out why the version didn't match. Returns whether saving can go on. */
  async function resolveConflict() {
    const latest = await load();
    const key = keyOf(latest.scene);
    if (unconfirmed.has(key)) {
      confirm(key, latest.version); // It was our own save, whose answer was lost.
      return true;
    }
    version = latest.version; // For keepMine().
    return false;
  }

  async function attempt() {
    const scene = read();
    const key = keyOf(scene);
    currentKey = key;
    unconfirmed.add(key);
    setStatus("saving");
    try {
      confirm(key, await save(scene, version));
    } catch (error) {
      const code = statusOf(error);
      if (code === 404) return setStatus("gone");
      if (code === 413) {
        unconfirmed.delete(key);
        // A change made meanwhile may have fixed it, so that is worth another try.
        if (currentKey !== key) schedule(SAVE_DELAY);
        return setStatus("too-large");
      }
      try {
        if (code !== 409) throw error;
        if (!(await resolveConflict())) return setStatus("conflict");
      } catch {
        schedule(RETRY_DELAY);
        return setStatus("retrying");
      }
    }
    if (isDirty()) {
      schedule(SAVE_DELAY);
      setStatus("unsaved");
    } else {
      setStatus("saved");
    }
  }

  function run() {
    // Not isDirty(): undoing a change by hand still has to clear its status.
    if (!running && status !== "saved" && !isStopped()) {
      running = attempt().finally(() => {
        running = null;
      });
    }
    return running;
  }

  return {
    status: () => status,

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** Call with the scene's key when it may have changed. The first call sets the saved state. */
    changed(key: string) {
      savedKey ??= key;
      if (key === currentKey) return;
      currentKey = key;
      if (isStopped() || (!isDirty() && status === "saved")) return;
      if (!running) {
        // A failed save keeps its message until one works.
        if (status === "saved") setStatus("unsaved");
        schedule(SAVE_DELAY);
      }
    },

    /** Saves now, including anything changed during a save already under way. */
    async flush() {
      await running;
      cancelTimer();
      await run();
    },

    /** After a conflict: replaces the newer scene with this one. */
    keepMine() {
      if (status !== "conflict") return;
      setStatus("unsaved");
      return run();
    },
  };
}

function statusOf(error: unknown) {
  return (error as { status?: number } | null)?.status;
}
