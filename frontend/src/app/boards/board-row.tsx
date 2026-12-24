"use client";

import { useAuth } from "@clerk/nextjs";
import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { BoardSummary } from "./board-list";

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

      <Dialog open={dialog === "rename"} onOpenChange={close}>
        <DialogContent aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
          <RenameForm
            board={board}
            onCancel={close}
            onRenamed={(renamed) => {
              close();
              onRenamed(renamed);
            }}
          />
        </DialogContent>
      </Dialog>

      <AlertDialog open={dialog === "delete"} onOpenChange={close}>
        <AlertDialogContent onCloseAutoFocus={restoreFocus}>
          <DeleteConfirmation board={board} onDeleted={onDeleted} />
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

// These two are separate so that each opening starts without the last error.

function RenameForm({
  board,
  onCancel,
  onRenamed,
}: {
  board: BoardSummary;
  onCancel: () => void;
  onRenamed: (board: BoardSummary) => void;
}) {
  const { getToken } = useAuth();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = new FormData(event.currentTarget).get("title");
    setSaving(true);
    setError(null);
    try {
      onRenamed(
        await api<BoardSummary>(getToken, `/boards/${board.id}`, {
          method: "PATCH",
          body: { title },
        }),
      );
    } catch (error) {
      setError(titleError(error));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={rename} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Rename board</DialogTitle>
      </DialogHeader>
      <div className="grid gap-2">
        <Input
          name="title"
          aria-label="Title"
          defaultValue={board.title}
          onFocus={(event) => event.currentTarget.select()}
          required
          maxLength={200}
          autoComplete="off"
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
        />
        {error && (
          <p id={errorId} role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function titleError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 404) return "This board no longer exists.";
    // Django's validation errors look like {"title": ["This field may not be blank."]}
    const body = error.body as { title?: string[] } | null;
    if (error.status === 400 && body?.title) return body.title[0];
  }
  return errorMessage(error);
}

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
