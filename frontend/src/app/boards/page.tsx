import type { Metadata } from "next";
import { BoardList } from "./board-list";

export const metadata: Metadata = { title: "Your boards" };

export default function BoardsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6">
      <BoardList />
    </main>
  );
}
