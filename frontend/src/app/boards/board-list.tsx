"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WakingNotice } from "@/components/waking-notice";
import { api, errorMessage } from "@/lib/api";
import { BoardRow } from "./board-row";
import { NewBoard } from "./new-board";

export type BoardSummary = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

/** `can_create` is false for accounts that aren't approved to use the AI. */
type BoardsAnswer = { can_create: boolean; boards: BoardSummary[] };

export function BoardList() {
  const { isLoaded, userId } = useAuth();

  if (!isLoaded) {
    return (
      <>
        <Heading />
        <LoadingRows />
      </>
    );
  }
  if (!userId) {
    return (
      <>
        <Heading />
        <div className="flex flex-col items-start gap-4">
          <p className="text-muted-foreground">Sign in to see your boards.</p>
          <SignInButton mode="modal">
            <Button>Sign in</Button>
          </SignInButton>
        </div>
      </>
    );
  }
  // The key starts afresh for each user, so nobody sees another person's list.
  return <Boards key={userId} />;
}

function Heading({ children }: { children?: ReactNode }) {
  return (
    <div className="mb-6 flex min-h-9 items-center justify-between gap-4">
      <h1 className="font-heading text-3xl font-medium">Your boards</h1>
      {children}
    </div>
  );
}

function Boards() {
  const { getToken } = useAuth();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Also runs when Next.js shows this page again after hiding it.
  useEffect(() => {
    let ignore = false;
    api<BoardsAnswer>(getToken, "/boards").then(
      (loaded) => {
        if (ignore) return;
        setBoards(loaded.boards);
        setCanCreate(loaded.can_create);
        setError(null);
      },
      (error) => {
        if (!ignore) setError(errorMessage(error));
      },
    );
    return () => {
      ignore = true;
    };
  }, [getToken, loads]);

  function change(update: (boards: BoardSummary[]) => BoardSummary[]) {
    setBoards((current) => current && update(current));
    // Load again, in case a load already under way has the list from before.
    setLoads((count) => count + 1);
  }

  function retry() {
    setError(null);
    setLoads((count) => count + 1);
  }

  return (
    <div ref={listRef} tabIndex={-1} className="outline-none">
      <Heading>{canCreate && <NewBoard />}</Heading>
      {error && (
        <div role="alert" className="mb-6 flex flex-col items-start gap-3">
          <p className="text-destructive">{error}</p>
          <Button variant="outline" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      {!boards && !error && <LoadingRows />}
      {boards?.length === 0 && (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-6 py-12 text-center">
          <p className="text-muted-foreground">
            {canCreate ? "No boards yet. Upload a PDF to make your first one." : <NotApproved />}
          </p>
          {canCreate && <NewBoard variant="outline" />}
        </div>
      )}
      {boards && boards.length > 0 && !canCreate && (
        <p className="mb-4 text-muted-foreground">
          <NotApproved />
        </p>
      )}
      {boards && boards.length > 0 && (
        <ul className="divide-y rounded-xl border bg-card">
          {boards.map((board) => (
            <BoardRow
              key={board.id}
              board={board}
              onRenamed={(renamed) =>
                // First, because the list is ordered by last edit.
                change((all) => [renamed, ...all.filter(({ id }) => id !== renamed.id)])
              }
              onDeleted={() => change((all) => all.filter(({ id }) => id !== board.id))}
              focusList={() => listRef.current?.focus()}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function NotApproved() {
  return (
    <>
      Only approved accounts can upload PDFs for now. You can{" "}
      <Link href="/sample" className="text-primary underline underline-offset-4">
        open the sample board
      </Link>
      .
    </>
  );
}

function LoadingRows() {
  return (
    <div role="status" className="divide-y rounded-xl border bg-card">
      <span className="sr-only">Loading your boards</span>
      <WakingNotice />
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-2 px-4 py-4">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-4 w-32" />
        </div>
      ))}
    </div>
  );
}
