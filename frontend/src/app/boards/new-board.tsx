"use client";

import { useAuth } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import {
  type ComponentProps,
  type FormEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { BoardSummary } from "./board-list";
import { pdfProblem } from "./pdf-file";

/** Shown only to people who are signed in. */
export function NewBoard({ variant }: Pick<ComponentProps<typeof Button>, "variant">) {
  const { userId } = useAuth();
  const [open, setOpen] = useState(false);

  // Next.js hides a page you leave rather than unmounting it, which would
  // keep the dialog open for when you come back.
  useLayoutEffect(() => () => setOpen(false), []);

  if (!userId) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant}>New board</Button>
      </DialogTrigger>
      {/* A stray click outside shouldn't cancel an upload. */}
      <DialogContent onInteractOutside={(event) => event.preventDefault()}>
        <UploadForm />
      </DialogContent>
    </Dialog>
  );
}

// Separate so that each opening starts afresh, and closing cancels the upload.
function UploadForm() {
  const { getToken } = useAuth();
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<AbortController>(null);
  const id = useId();

  useEffect(() => () => uploadRef.current?.abort(), []);

  function check() {
    const file = inputRef.current?.files?.[0];
    const problem = file ? pdfProblem(file) : null;
    setError(problem);
    return problem ? undefined : file;
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading) return;
    const file = check();
    if (!file) return;

    const { signal } = (uploadRef.current = new AbortController());
    const body = new FormData();
    body.set("file", file);
    setUploading(true);
    try {
      const board = await api<BoardSummary>(getToken, "/boards", {
        method: "POST",
        body,
        signal,
      });
      // Leaving this page closes the dialog.
      if (!signal.aborted) router.push(`/boards/${board.id}`);
    } catch (error) {
      if (signal.aborted) return;
      setError(uploadError(error));
      setUploading(false);
    }
  }

  return (
    <form onSubmit={upload} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>New board</DialogTitle>
        <DialogDescription>
          Choose a PDF with up to 30 pages and 10 MB. Scanned pages can’t be read.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          aria-label="PDF"
          onChange={check}
          required
          disabled={uploading}
          aria-invalid={error !== null}
          aria-describedby={error ? `${id}-error ${id}-privacy` : `${id}-privacy`}
        />
        {error && (
          <p id={`${id}-error`} role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <p id={`${id}-privacy`} className="text-muted-foreground">
          Google’s AI reads the file to make the map. Google may use it to improve its
          products, and people there may see it, so don’t upload anything confidential.
        </p>
      </div>
      <p role="status" className="text-muted-foreground empty:hidden">
        {uploading && "Uploading and checking your PDF. This can take a minute."}
      </p>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Cancel
          </Button>
        </DialogClose>
        {/* Not disabled while uploading, because that would lose keyboard focus. */}
        <Button type="submit" aria-disabled={uploading} className="aria-disabled:opacity-50">
          {uploading ? "Uploading…" : "Upload"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function uploadError(error: unknown) {
  if (error instanceof ApiError) {
    // Django's reasons: {"file": ["…"]} for a bad PDF, {"detail": "…"} for the rest.
    const body = error.body as { file?: string[]; detail?: string } | null;
    if (error.status === 400 && body?.file) return body.file[0];
    if ((error.status === 413 || error.status === 503) && body?.detail) return body.detail;
  }
  return errorMessage(error);
}
