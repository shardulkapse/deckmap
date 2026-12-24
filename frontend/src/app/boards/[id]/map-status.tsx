"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, ApiError, errorMessage } from "@/lib/api";
import { type DocumentState, followMap, type MapProgress } from "@/lib/map-progress";

/** Follows the board's map, starting it if needed. Leave `enabled` off for read-only boards. */
export function useMapProgress(boardId: string, enabled: boolean) {
  const { getToken } = useAuth();
  const [progress, setProgress] = useState<MapProgress>({ status: "checking" });
  const mapRef = useRef<ReturnType<typeof followMap>>(null);

  // Also runs when Next.js shows this page again after hiding it.
  useEffect(() => {
    if (!enabled) return;
    const path = `/boards/${boardId}`;
    const map = followMap({
      load: () => api<DocumentState>(getToken, `${path}/document`),
      start: () => api<DocumentState>(getToken, `${path}/process`, { method: "POST" }),
      onChange: setProgress,
    });
    mapRef.current = map;
    return () => map.stop();
  }, [boardId, enabled, getToken]);

  return { progress, retry: () => mapRef.current?.retry() };
}

/** The bar shown while there is no map yet. */
export function MapStatus({ progress, onRetry }: { progress: MapProgress; onRetry: () => void }) {
  const barRef = useRef<HTMLDivElement>(null);

  if (["checking", "none", "ready"].includes(progress.status)) return null;
  const problem = problemText(progress);
  return (
    <div
      ref={barRef}
      tabIndex={-1}
      className={`flex flex-wrap items-center gap-2 border-b px-4 py-2 text-sm outline-none sm:px-6 ${
        problem ? "bg-destructive/10" : "bg-muted"
      }`}
    >
      {problem ? (
        <>
          <p role="alert" className="flex-1">
            {problem}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              onRetry();
              // The button is about to go, which would lose keyboard focus.
              barRef.current?.focus();
            }}
          >
            Try again
          </Button>
        </>
      ) : (
        <p role="status">
          Reading your PDF and making the map. This can take a few minutes. You can start
          your notes, or leave and come back.
        </p>
      )}
    </div>
  );
}

function problemText(progress: MapProgress) {
  if (progress.status === "failed") {
    return errorText[progress.errorCode] ?? "Something went wrong while making the map.";
  }
  if (progress.status === "not-started") {
    const { error } = progress;
    if (error instanceof ApiError && error.status === 429) {
      // Django says whose daily limit it was.
      const body = error.body as { detail?: string } | null;
      if (body?.detail) return body.detail;
    }
    return errorMessage(error);
  }
  return null;
}

/** For the error codes in docs/schema-and-api.md. The others get a general message. */
const errorText: Record<string, string> = {
  pdf_unavailable: "Your PDF couldn’t be loaded, so there is no map yet.",
  ai_busy: "Google’s AI is busy, so there is no map yet. Wait a few minutes, then try again.",
  ai_timeout: "Google’s AI took too long to read your PDF.",
  map_rejected: "The AI’s answer couldn’t be used to make a map.",
  interrupted: "Making the map was interrupted.",
};
