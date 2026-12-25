// Has no React in it, so that `npm test` can run it in Node.

/** What Django says about a board's PDF. */
export type DocumentState = {
  status: "pending" | "processing" | "ready" | "failed";
  error_code: string;
};

export type MapProgress =
  | { status: "checking" | "none" | "working" | "ready" } // "none" is a board without a PDF.
  | { status: "failed"; errorCode: string }
  | { status: "not-started"; error: unknown }; // A request failed, or the daily limit is used up.

const CHECK_DELAY = 3_000;

type Options = {
  /** Asks for the state. Errors carry an HTTP `status`. */
  load: () => Promise<DocumentState>;
  /** Makes the map and returns the final state, which can take minutes. */
  start: () => Promise<DocumentState>;
  onChange: (progress: MapProgress) => void;
};

/** Follows a board's map until it is ready, and starts making it if nobody has yet. */
export function followMap({ load, start, onChange }: Options) {
  let stopped = false;
  let working = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function report(progress: MapProgress) {
    working = progress.status === "working";
    if (!stopped) onChange(progress);
  }

  function show(state: DocumentState) {
    if (state.status === "ready") return report({ status: "ready" });
    if (state.status === "failed") {
      // Not tried again unasked, because each try uses up a daily AI request.
      return report({ status: "failed", errorCode: state.error_code });
    }
    report({ status: "working" });
    if (!stopped) timer = setTimeout(check, CHECK_DELAY);
  }

  async function check() {
    try {
      const state = await load();
      if (stopped) return;
      if (state.status === "pending") await begin();
      else show(state);
    } catch (error) {
      if (stopped) return;
      if (statusOf(error) === 404) report({ status: "none" });
      // Django carries on without us, so a lost connection says nothing about the map.
      else if (working) timer = setTimeout(check, CHECK_DELAY);
      else report({ status: "not-started", error });
    }
  }

  async function begin() {
    report({ status: "working" });
    try {
      show(await start());
    } catch (error) {
      if (stopped) return;
      // Not approved, or over the daily limit. Looking again would show an earlier
      // failure instead.
      const status = statusOf(error);
      if (status === 403 || status === 429) return report({ status: "not-started", error });
      // The answer may have been lost after the work began, so look before giving up.
      const state = await load().catch(() => null);
      if (state && state.status !== "pending") show(state);
      else report({ status: "not-started", error });
    }
  }

  void check();

  return {
    /** Safe in any state: Django won't make a map twice. */
    retry() {
      if (!working) void begin();
    },
    /** Stops following. Django still finishes a map that was started. */
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

function statusOf(error: unknown) {
  return (error as { status?: number } | null)?.status;
}
