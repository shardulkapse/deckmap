"use client";

import { useAuth } from "@clerk/nextjs";
import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { BoardSummary } from "./board-list";
import { RenameDialog } from "./rename-dialog";

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });

export function BoardRow({
  board,
  onRenamed,
  onDeleted,
  focusList,
}: {
  board: BoardSummary;
  onRenamed: (board: BoardSummary) => void;
  onDeleted: () => void;
  focusList: () => void;
}) {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  // Next.js hides a page you leave rather than unmounting it, which would
  // keep the dialog open for when you come back.
  useLayoutEffect(() => () => setDialog(null), []);

  const close = () => setDialog(null);
  // The menu item that opened the dialog is gone, so focus the menu button. If
  // the row has been deleted, that is gone too.
  const restoreFocus = () => (menuRef.current ? menuRef.current.focus() : focusList());

  return (
    <li className="flex items-center gap-4 px-4 py-4">
      <div className="min-w-0 flex-1">
        <h2 className="font-heading text-lg wrap-anywhere">
          <Link
            href={`/boards/${board.id}`}
            className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {board.title}
          </Link>
        </h2>
        <p className="text-sm text-muted-foreground">
          Edited{" "}
          <time dateTime={board.updated_at}>
            {dateFormat.format(new Date(board.updated_at))}
          </time>
        </p>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={menuRef}
            variant="ghost"
            size="icon"
            aria-label={`Options for ${board.title}`}
          >
            <Ellipsis strokeWidth={1.5} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("rename")}>Rename</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <RenameDialog
        board={board}
        open={dialog === "rename"}
        onClose={close}
        onRenamed={onRenamed}
        restoreFocus={restoreFocus}
      />

      <AlertDialog open={dialog === "delete"} onOpenChange={close}>
        <AlertDialogContent onCloseAutoFocus={restoreFocus}>
          <DeleteConfirmation board={board} onDeleted={onDeleted} />
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

// Separate so that each opening starts without the last error.
function DeleteConfirmation({
  board,
  onDeleted,
}: {
  board: BoardSummary;
  onDeleted: () => void;
}) {
  const { getToken } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setDeleting(true);
    setError(null);
    try {
      await api(getToken, `/boards/${board.id}`, { method: "DELETE" });
    } catch (error) {
      // 404 means it is already gone, which is what was asked for.
      if (!(error instanceof ApiError && error.status === 404)) {
        setError(errorMessage(error));
        setDeleting(false);
        return;
      }
    }
    onDeleted();
  }

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this board?</AlertDialogTitle>
        <AlertDialogDescription className="wrap-anywhere">
          “{board.title}” and its notes will be deleted. You can’t get them back.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <Button variant="destructive" onClick={remove} disabled={deleting}>
          {deleting ? "Deleting…" : "Delete"}
        </Button>
      </AlertDialogFooter>
    </>
  );
}
