"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage } from "@/lib/api";
import { BoardRow } from "./board-row";
import { NewBoard } from "./new-board";

export type BoardSummary = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

export function BoardList() {
  const { isLoaded, userId } = useAuth();

  if (!isLoaded) return <LoadingRows />;
  if (!userId) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p className="text-muted-foreground">Sign in to see your boards.</p>
        <SignInButton mode="modal">
          <Button>Sign in</Button>
        </SignInButton>
      </div>
    );
  }
  // The key starts afresh for each user, so nobody sees another person's list.
  return <Boards key={userId} />;
}

function Boards() {
  const { getToken } = useAuth();
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loads, setLoads] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Also runs when Next.js shows this page again after hiding it.
  useEffect(() => {
    let ignore = false;
    api<BoardSummary[]>(getToken, "/boards").then(
      (loaded) => {
        if (ignore) return;
        setBoards(loaded);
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
            No boards yet. Upload a PDF to make your first one.
          </p>
          <NewBoard variant="outline" />
        </div>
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

function LoadingRows() {
  return (
    <div role="status" className="divide-y rounded-xl border bg-card">
      <span className="sr-only">Loading your boards</span>
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex flex-col gap-2 px-4 py-4">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-4 w-32" />
        </div>
      ))}
    </div>
  );
}
