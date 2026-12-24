import { api, ApiError } from "@/lib/api";
import { type Autosave, createAutosave } from "@/lib/autosave";
import type { BoardSummary } from "../board-list";
import { copyScene, type Scene, sceneKey } from "./scene";

type Board = BoardSummary & { is_sample: boolean; scene: Scene; scene_version: number };

/** A board that is open for editing, or was left with changes still to save. */
export type Session = {
  board: Board;
  /** The scene as last reported by the canvas. */
  scene: Scene;
  /** Null when the board is read-only. */
  autosave: Autosave | null;
};

// Kept outside React, so that changes that couldn't be saved outlast the page.
const sessions = new Map<string, Session>();

const isSaved = ({ autosave }: Session) => !autosave || autosave.status() === "saved";

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => {
    if (![...sessions.values()].every(isSaved)) event.preventDefault();
  });
}

export async function openSession(
  key: string,
  boardId: string,
  getToken: () => Promise<string | null>,
): Promise<Session> {
  // Finish saving first, or the board loaded below could be out of date.
  const kept = sessions.get(key);
  await kept?.autosave?.flush();
  if (kept && !isSaved(kept)) return kept;

  const path = `/boards/${boardId}`;
  const board = await api<Board>(getToken, path);
  const session: Session = { board, scene: board.scene, autosave: null };
  if (!board.is_sample) {
    session.autosave = createAutosave<Scene>({
      version: board.scene_version,
      read: () => copyScene(session.scene),
      keyOf: sceneKey,
      async save(scene, version) {
        const saved = await api<{ scene_version: number }>(getToken, `${path}/scene`, {
          method: "PUT",
          body: { scene, scene_version: version },
        });
        return saved.scene_version;
      },
      async load() {
        const latest = await api<Board>(getToken, path);
        return { scene: latest.scene, version: latest.scene_version };
      },
    });
  }
  return session;
}

/** Excalidraw also reports selecting and panning, which change nothing we save. */
export function changeScene(session: Session, scene: Scene) {
  session.scene = scene;
  session.autosave?.changed(sceneKey(scene));
}

/** A session can outlast the page, so it needs the new title too. */
export function renameSession(session: Session, title: string) {
  session.board.title = title;
}

/** Call when a session goes on screen, so that its changes are looked after. */
export function keepSession(key: string, session: Session) {
  sessions.set(key, session);
}

/** Drops any changes that aren't saved. */
export function discardSession(key: string) {
  sessions.delete(key);
}

export const isNotFound = (error: unknown) =>
  error instanceof ApiError && error.status === 404;

export const isSignedOut = (error: unknown) =>
  error instanceof ApiError && error.status === 401;
