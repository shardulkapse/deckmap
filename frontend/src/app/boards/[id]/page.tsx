import type { Metadata } from "next";
import { Suspense } from "react";
import { BoardView, LoadingBoard } from "./board-view";

export const metadata: Metadata = { title: "Board" };

export default function BoardPage() {
  return (
    // As tall as the window, less the header.
    <main className="flex h-[calc(100dvh-3.5rem)] flex-col">
      {/* The ID isn't known when Next.js builds the page. */}
      <Suspense fallback={<LoadingBoard />}>
        <BoardView />
      </Suspense>
    </main>
  );
}
