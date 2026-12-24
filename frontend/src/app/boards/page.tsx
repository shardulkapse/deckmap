import type { Metadata } from "next";
import { BoardList } from "./board-list";
import { NewBoard } from "./new-board";

export const metadata: Metadata = { title: "Your boards" };

export default function BoardsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="font-heading text-3xl font-medium">Your boards</h1>
        <NewBoard />
      </div>
      <BoardList />
    </main>
  );
}
