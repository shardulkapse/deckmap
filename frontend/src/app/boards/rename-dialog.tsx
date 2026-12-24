"use client";

import { useAuth } from "@clerk/nextjs";
import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { BoardSummary } from "./board-list";

type NamedBoard = Pick<BoardSummary, "id" | "title">;

export function RenameDialog({
  board,
  open,
  onClose,
  onRenamed,
  restoreFocus,
}: {
  board: NamedBoard;
  open: boolean;
  onClose: () => void;
  onRenamed: (board: BoardSummary) => void;
  restoreFocus: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent aria-describedby={undefined} onCloseAutoFocus={restoreFocus}>
        <RenameForm
          board={board}
          onCancel={onClose}
          onRenamed={(renamed) => {
            onClose();
            onRenamed(renamed);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

// Separate so that each opening starts without the last error.
function RenameForm({
  board,
  onCancel,
  onRenamed,
}: {
  board: NamedBoard;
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
