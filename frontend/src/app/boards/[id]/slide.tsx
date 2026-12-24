"use client";

import { useAuth } from "@clerk/nextjs";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

type OpenPdf = () => Promise<PDFDocumentProxy>;

/**
 * Opens the board's PDF the first time a slide is needed, and keeps it until the board
 * is left. Every download uses Neon's monthly transfer, so there is only one.
 */
export function usePdf(boardId: string): OpenPdf {
  const { getToken } = useAuth();
  const pdfRef = useRef<Promise<PDFDocumentProxy>>(null);

  useEffect(
    () => () => {
      pdfRef.current?.then(
        (pdf) => pdf.loadingTask.destroy(),
        () => {},
      );
      pdfRef.current = null;
    },
    [boardId],
  );

  return useCallback(() => {
    async function open() {
      const [pdfjs, data] = await Promise.all([
        import("pdfjs-dist"),
        // The link soon expires, so each try gets a new one.
        api<{ url: string }>(getToken, `/boards/${boardId}/pdf-url`).then(async ({ url }) => {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`Storage returned ${response.status}`);
          return response.arrayBuffer();
        }),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      // shortcut: JPEG 2000 and JBIG2 images, and Asian fonts that aren't embedded, may be
      // missing. If a real PDF needs them, serve pdfjs-dist's wasm and cmaps folders.
      return pdfjs.getDocument({ data }).promise;
    }

    if (!pdfRef.current) {
      const opening = open();
      pdfRef.current = opening;
      // Lets the next slide try again.
      opening.catch(() => {
        if (pdfRef.current === opening) pdfRef.current = null;
      });
    }
    return pdfRef.current;
  }, [boardId, getToken]);
}

/** One page of the PDF, as wide as its container. Give it a `key` for each slide. */
export function Slide({
  openPdf,
  number,
  className = "",
}: {
  openPdf: OpenPdf;
  number: number;
  className?: string;
}) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  const [tries, setTries] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let left = false;
    let task: RenderTask | undefined;

    async function draw() {
      const pdf = await openPdf();
      const page = await pdf.getPage(number);
      const canvas = canvasRef.current;
      if (left || !canvas || !boxRef.current) return;
      const width = boxRef.current.clientWidth * window.devicePixelRatio;
      const viewport = page.getViewport({
        scale: width / page.getViewport({ scale: 1 }).width,
      });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
      if (!left) setState("shown");
    }

    draw().catch((error) => {
      if (left) return; // Cancelled below.
      console.error(error);
      setState("failed");
    });
    return () => {
      left = true;
      task?.cancel();
    };
  }, [openPdf, number, tries]);

  return (
    <div ref={boxRef} className="w-full">
      {state === "loading" && (
        <div role="status">
          <span className="sr-only">Loading slide {number}</span>
          <Skeleton className="h-72 w-full" />
        </div>
      )}
      {state === "failed" && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border p-4">
          <p>Slide {number} couldn’t be loaded.</p>
          <Button
            variant="outline"
            onClick={() => {
              setState("loading");
              setTries((count) => count + 1);
            }}
          >
            Load it again
          </Button>
        </div>
      )}
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Slide ${number}`}
        className={`mx-auto rounded-sm border ${className}`}
        hidden={state !== "shown"}
      />
    </div>
  );
}
