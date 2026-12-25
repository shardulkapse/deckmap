"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { ArrowLeft, Pencil } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WakingNotice } from "@/components/waking-notice";
import { api, errorMessage } from "@/lib/api";
import type { Autosave, SaveStatus } from "@/lib/autosave";
import type { Diagram } from "@/lib/diagram";
import type { Note, Source } from "@/lib/note";
import { RenameDialog } from "../rename-dialog";
import { MapPane } from "./map-pane";
import { useMapProgress } from "./map-status";
import { copyScene } from "./scene";
import {
  changeScene,
  discardSession,
  isNotFound,
  isSignedOut,
  keepSession,
  openSession,
  renameSession,
  type Session,
} from "./session";
import { type AddNote, NOTE_DRAG, type ShowSource, type ToNotes } from "./to-notes";

const Canvas = dynamic(() => import("./canvas"), {
  ssr: false,
  loading: () => <Skeleton className="size-full rounded-none" />,
});

export function BoardView() {
  const { id } = useParams<{ id: string }>();
  const { isLoaded, userId } = useAuth();

  if (!isLoaded) return <LoadingBoard />;
  // Signed-out visitors carry on, because anyone can open the sample board.
  const key = `${userId}/${id}`;
  return <OpenBoard key={key} sessionKey={key} boardId={id} />;
}

function OpenBoard({ sessionKey, boardId }: { sessionKey: string; boardId: string }) {
  const { getToken } = useAuth();
  const [opened, setOpened] = useState<
    { session: Session; title: string } | { error: unknown } | null
  >(null);
  const [loads, setLoads] = useState(0);
  const title = opened && "title" in opened ? opened.title : null;
  const isOpen = opened !== null && "session" in opened;
  const { progress, retry } = useMapProgress(boardId, isOpen);
  const addNoteRef = useRef<AddNote>(null);
  const draggedRef = useRef<Note>(null);
  const showSourceRef = useRef<ShowSource>(null);
  const [tab, setTab] = useState("map");
  const [toNotes] = useState<ToNotes>(() => ({
    add: (...args) => addNoteRef.current?.(...args),
    drag: (note) => {
      draggedRef.current = note;
    },
  }));

  // The page's metadata can't do this: only the browser has the board.
  useEffect(() => {
    if (title) document.title = `${title} · Deckmap`;
  }, [title]);

  useEffect(() => {
    let left = false;
    let session: Session | undefined;

    // Often the last chance to save: a phone may close a tab without asking.
    const saveIfHidden = () => {
      if (document.visibilityState === "hidden") void session?.autosave?.flush();
    };
    document.addEventListener("visibilitychange", saveIfHidden);

    // Without this, Ctrl+S offers to save the web page.
    const saveOnShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void session?.autosave?.flush();
    };
    window.addEventListener("keydown", saveOnShortcut);

    openSession(sessionKey, boardId, getToken).then(
      (result) => {
        if (left) return;
        session = result;
        keepSession(sessionKey, result);
        setOpened({ session: result, title: result.board.title });
      },
      (error) => {
        if (!left) setOpened({ error });
      },
    );
    return () => {
      left = true;
      document.removeEventListener("visibilitychange", saveIfHidden);
      window.removeEventListener("keydown", saveOnShortcut);
      void session?.autosave?.flush();
    };
  }, [sessionKey, boardId, getToken, loads]);

  // Next.js hides a page you leave rather than unmounting it. Excalidraw would
  // come back with the notes it first loaded, and autosave would then write them
  // over newer ones. So take it away, and open the board again on return.
  useLayoutEffect(() => () => setOpened(null), []);

  /** Returns what to tell the user if it can't be opened. */
  function openSource(source: Source) {
    if (progress.status !== "none") {
      if (!showSourceRef.current) return "The map isn’t ready, so this slide can’t be opened yet.";
      if (showSourceRef.current(source)) {
        setTab("map");
        return null;
      }
    }
    return "This note came from another board, so its slide isn’t here.";
  }

  function openAgain() {
    setOpened(null);
    setLoads((count) => count + 1);
  }

  if (!opened) return <LoadingBoard />;
  if ("error" in opened) return <OpenError error={opened.error} onRetry={openAgain} />;

  const { session } = opened;
  return (
    <>
      <BoardBar>
        <h1 className="min-w-0 truncate font-heading text-lg">{opened.title}</h1>
        {session.autosave && (
          <Rename
            board={{ id: boardId, title: opened.title }}
            onRenamed={(title) => {
              renameSession(session, title);
              setOpened({ session, title });
            }}
          />
        )}
        <div className="ml-auto shrink-0">
          {session.autosave ? (
            <SaveState autosave={session.autosave} />
          ) : (
            <p className="text-sm text-muted-foreground">View only</p>
          )}
        </div>
      </BoardBar>
      {session.autosave && (
        <SaveProblem
          autosave={session.autosave}
          onLoadNewer={() => {
            discardSession(sessionKey);
            openAgain();
          }}
        />
      )}
      <Panes
        tab={tab}
        onTabChange={setTab}
        map={
          // A board without a PDF is only notes.
          progress.status !== "none" && (
            <MapPane
              boardId={boardId}
              progress={progress}
              onRetry={retry}
              toNotes={session.autosave ? toNotes : undefined}
              showSourceRef={showSourceRef}
            />
          )
        }
        notes={
          <Canvas
            title={opened.title}
            scene={copyScene(session.scene)}
            readOnly={!session.autosave}
            onChange={(scene) => changeScene(session, scene)}
            onReady={(addNote) => {
              addNoteRef.current = addNote;
            }}
            onOpenSource={openSource}
            requestDiagram={
              session.autosave
                ? (body, signal) =>
                    api<Diagram>(getToken, `/boards/${boardId}/diagram`, {
                      method: "POST",
                      body,
                      signal,
                    })
                : undefined
            }
          />
        }
        onDropNote={(at) => {
          if (draggedRef.current) toNotes.add(draggedRef.current, at);
        }}
      />
    </>
  );
}

/**
 * Notes and map side by side, or as tabs where there isn't room. Both always stay in
 * place and keep their size, so switching tabs resets neither of them.
 */
function Panes({
  tab,
  onTabChange,
  notes,
  map,
  onDropNote,
}: {
  tab: string;
  onTabChange: (tab: string) => void;
  notes: ReactNode;
  map: ReactNode;
  onDropNote: (at: { clientX: number; clientY: number }) => void;
}) {
  // Some of Excalidraw's buttons ignore `invisible`, which content-visibility hides.
  const pane =
    "col-start-1 row-start-1 min-h-0 min-w-0 max-xl:data-[state=inactive]:invisible max-xl:data-[state=inactive]:[content-visibility:hidden]";
  return (
    <Tabs value={tab} onValueChange={onTabChange} className="min-h-0 flex-1 gap-0">
      {map && (
        <TabsList className="mx-4 my-2 w-auto sm:mx-6 xl:hidden">
          <TabsTrigger value="map">Map</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>
      )}
      <div
        className={`grid min-h-0 flex-1 grid-cols-1 grid-rows-1 ${
          // Under 730px, Excalidraw switches to its phone layout.
          map ? "xl:grid-cols-[minmax(730px,1fr)_minmax(0,1fr)]" : ""
        }`}
      >
        <TabsContent
          forceMount
          value="notes"
          className={map ? pane : "min-h-0 min-w-0"}
          onDropCapture={(event) => {
            const { types } = event.dataTransfer;
            const isNote = types.includes(NOTE_DRAG);
            // Excalidraw's settings don't cover files: a dropped drawing would replace the notes.
            if (!isNote && !types.includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            if (isNote) onDropNote({ clientX: event.clientX, clientY: event.clientY });
          }}
        >
          {notes}
        </TabsContent>
        {map && (
          <TabsContent forceMount value="map" className={`${pane} xl:col-start-2 xl:border-l`}>
            {map}
          </TabsContent>
        )}
      </div>
    </Tabs>
  );
}

/** Shown in every state of the page, so there is always a way back. */
export function BoardBar({ children }: { children?: ReactNode }) {
  const { isLoaded, userId } = useAuth();
  // Visitors to the sample have no boards of their own.
  const [href, label] = isLoaded && !userId ? ["/", "Home"] : ["/boards", "Your boards"];
  return (
    <div className="flex min-h-12 items-center gap-2 border-b bg-card px-4 sm:px-6">
      <Button variant="ghost" size="icon" className="-ml-2" asChild>
        <Link href={href} aria-label={label}>
          <ArrowLeft strokeWidth={1.5} />
        </Link>
      </Button>
      {children}
    </div>
  );
}

function Rename({
  board,
  onRenamed,
}: {
  board: { id: string; title: string };
  onRenamed: (title: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <Button
        ref={buttonRef}
        variant="ghost"
        size="icon"
        aria-label="Rename board"
        onClick={() => setOpen(true)}
      >
        <Pencil strokeWidth={1.5} />
      </Button>
      <RenameDialog
        board={board}
        open={open}
        onClose={() => setOpen(false)}
        onRenamed={(renamed) => onRenamed(renamed.title)}
        restoreFocus={() => buttonRef.current?.focus()}
      />
    </>
  );
}

const useSaveStatus =(autosave: Autosave) =>
  useSyncExternalStore(autosave.subscribe, autosave.status, autosave.status);

const statusText: Record<SaveStatus, string> = {
  saved: "Saved",
  unsaved: "Not saved yet",
  saving: "Saving…",
  retrying: "Couldn’t save. Trying again…",
  "too-large": "Not saved",
  conflict: "Not saved",
  gone: "Not saved",
};

function SaveState({ autosave }: { autosave: Autosave }) {
  const status = useSaveStatus(autosave);
  return (
    <p
      className={
        status === "retrying" ? "text-sm text-destructive" : "text-sm text-muted-foreground"
      }
    >
      {statusText[status]}
    </p>
  );
}

/** The problems that need the user to do something. */
function SaveProblem({
  autosave,
  onLoadNewer,
}: {
  autosave: Autosave;
  onLoadNewer: () => void;
}) {
  const status = useSaveStatus(autosave);

  if (status === "too-large") {
    return <Problem>This board is too large to save. Remove something to save it again.</Problem>;
  }
  if (status === "gone") {
    return (
      <Problem>This board has been deleted, so your changes can’t be saved.</Problem>
    );
  }
  if (status !== "conflict") return null;
  return (
    <Problem>
      <span className="flex-1">
        This board was changed somewhere else, so your latest changes aren’t saved. Which
        version do you want? The other one will be lost.
      </span>
      <Button variant="outline" onClick={onLoadNewer}>
        Load the newer version
      </Button>
      <Button variant="outline" onClick={() => void autosave.keepMine()}>
        Keep this version
      </Button>
    </Problem>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 border-b bg-destructive/10 px-4 py-2 text-sm sm:px-6"
    >
      {children}
    </div>
  );
}

function OpenError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const pathname = usePathname();
  let message = errorMessage(error);
  let action = (
    <Button variant="outline" onClick={onRetry}>
      Try again
    </Button>
  );
  if (isNotFound(error)) {
    message = "This board doesn’t exist, or it belongs to someone else.";
    action = (
      <Button variant="outline" asChild>
        <Link href="/boards">Your boards</Link>
      </Button>
    );
  } else if (isSignedOut(error)) {
    message = "Sign in to open this board.";
    action = (
      <SignInButton mode="modal" fallbackRedirectUrl={pathname}>
        <Button>Sign in</Button>
      </SignInButton>
    );
  }
  return (
    <>
      <BoardBar />
      <div
        role="alert"
        className="m-auto flex max-w-md flex-col items-center gap-4 px-4 text-center"
      >
        <p>{message}</p>
        {action}
      </div>
    </>
  );
}

export function LoadingBoard() {
  return (
    <>
      <BoardBar>
        <Skeleton className="h-5 w-48" />
      </BoardBar>
      <div role="status" className="flex flex-1 flex-col">
        <span className="sr-only">Loading the board</span>
        <WakingNotice />
        <Skeleton className="flex-1 rounded-none" />
      </div>
    </>
  );
}
