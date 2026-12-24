"use client";

import { useAuth } from "@clerk/nextjs";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, errorMessage } from "@/lib/api";
import type { BoardMap } from "@/lib/map-layout";
import type { MapProgress } from "@/lib/map-progress";
import { MapStatus } from "./map-status";

const MapView = dynamic(() => import("./map-view"), { ssr: false, loading: LoadingMap });

/** The map, or what is happening with it. */
export function MapPane({
  boardId,
  progress,
  onRetry,
}: {
  boardId: string;
  progress: MapProgress;
  onRetry: () => void;
}) {
  if (progress.status === "checking") return <LoadingMap />;
  if (progress.status === "ready") return <ReadyMap boardId={boardId} />;
  return <MapStatus progress={progress} onRetry={onRetry} />;
}

function ReadyMap({ boardId }: { boardId: string }) {
  const { getToken } = useAuth();
  const [loaded, setLoaded] = useState<{ map: BoardMap } | { error: unknown } | null>(null);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    let ignore = false;
    api<BoardMap>(getToken, `/boards/${boardId}/map`).then(
      (map) => {
        if (!ignore) setLoaded({ map });
      },
      (error) => {
        if (!ignore) setLoaded({ error });
      },
    );
    return () => {
      ignore = true;
    };
  }, [boardId, getToken, loads]);

  if (!loaded) return <LoadingMap />;
  if ("map" in loaded) return <MapView boardId={boardId} map={loaded.map} />;
  return (
    <div
      role="alert"
      className="flex size-full flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <p>{errorMessage(loaded.error)}</p>
      <Button
        variant="outline"
        onClick={() => {
          setLoaded(null);
          setLoads((count) => count + 1);
        }}
      >
        Load the map again
      </Button>
    </div>
  );
}

function LoadingMap() {
  return (
    <div role="status" className="size-full">
      <span className="sr-only">Loading the map</span>
      <Skeleton className="size-full rounded-none" />
    </div>
  );
}
