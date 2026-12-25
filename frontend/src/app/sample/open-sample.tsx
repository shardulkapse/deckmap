"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, ApiError, errorMessage } from "@/lib/api";
import { BoardBar, LoadingBoard } from "../boards/[id]/board-view";

// Public, so it needs no token and doesn't have to wait for Clerk.
const noToken = async () => null;

export function OpenSample() {
  const router = useRouter();
  const [error, setError] = useState<unknown>(null);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    let ignore = false;
    api<{ id: string }>(noToken, "/sample").then(
      ({ id }) => {
        // Replaced, so that the Back button doesn't lead here and forward again.
        if (!ignore) router.replace(`/boards/${id}`);
      },
      (error) => {
        if (!ignore) setError(error);
      },
    );
    return () => {
      ignore = true;
      setError(null); // Next.js keeps a page you leave, and its error with it.
    };
  }, [router, loads]);

  if (!error) return <LoadingBoard />;
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <>
      <BoardBar />
      <div
        role="alert"
        className="m-auto flex max-w-md flex-col items-center gap-4 px-4 text-center"
      >
        <p>{missing ? "There is no sample board yet." : errorMessage(error)}</p>
        <Button
          variant="outline"
          onClick={() => setLoads((count) => count + 1)}
        >
          Try again
        </Button>
      </div>
    </>
  );
}
