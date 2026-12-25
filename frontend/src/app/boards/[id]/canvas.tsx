"use client";

import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  MainMenu,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useTheme } from "next-themes";
import { useLayoutEffect, useRef } from "react";
import { freeSpot, noteBox, noteSource, type Source } from "@/lib/note";
import { type RequestDiagram, useDiagram } from "./make-diagram";
import type { Scene } from "./scene";
import type { AddNote } from "./to-notes";

/** Load this with `ssr: false`: Excalidraw needs a browser even to be imported. */
export default function Canvas({
  title,
  scene,
  readOnly,
  onChange,
  onReady,
  onOpenSource,
  requestDiagram,
}: {
  title: string;
  scene: Scene;
  readOnly: boolean;
  onChange: (scene: Scene) => void;
  onReady: (addNote: AddNote) => void;
  /** Returns what to tell the user if the source can't be opened. */
  onOpenSource: (source: Source) => string | null;
  /** There is none on a read-only board. */
  requestDiagram?: RequestDiagram;
}) {
  const { resolvedTheme } = useTheme();
  const apiRef = useRef<ExcalidrawImperativeAPI>(null);
  const diagram = useDiagram(apiRef, requestDiagram);

  // The browser's Back button leaves without ending a note that is being typed.
  // Excalidraw would then end it after shutting down, and throw an error. A
  // popstate listener is too late. In development React warns about flushSync here.
  useLayoutEffect(
    () => () => {
      if (document.activeElement instanceof HTMLTextAreaElement) document.activeElement.blur();
    },
    [],
  );

  return (
    <Excalidraw
      // The name of exported images, without characters that Windows refuses.
      name={title.replace(/[\\/:*?"<>|]/g, "-")}
      initialData={{ ...scene, scrollToContent: true }}
      onChange={(elements, appState) => {
        onChange({ elements, appState });
        diagram.follow(elements, appState.selectedElementIds);
      }}
      renderTopRightUI={() => diagram.button ?? null}
      excalidrawAPI={(api) => {
        apiRef.current = api;
        onReady((note, at) => void addNote(api, note, at));
      }}
      onLinkOpen={(element, event) => {
        const source = noteSource(element);
        if (!source) return;
        event.preventDefault(); // "Slide 7" isn't a web address.
        const problem = onOpenSource(source);
        if (problem) apiRef.current?.setToast({ message: problem, closable: true });
      }}
      viewModeEnabled={readOnly}
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      langCode="en"
      // Outside the scope: images, web embeds, AI, and opening files over the notes.
      aiEnabled={false}
      validateEmbeddable={false}
      onPaste={(data) => !data.elements?.some(({ type }) => type === "image")}
      UIOptions={{
        tools: { image: false },
        canvasActions: {
          export: false,
          loadScene: false,
          saveToActiveFile: false,
          toggleTheme: false,
        },
      }}
    >
      <MainMenu>
        <MainMenu.DefaultItems.SaveAsImage />
        <MainMenu.DefaultItems.SearchMenu />
        <MainMenu.DefaultItems.Help />
        <MainMenu.DefaultItems.ClearCanvas />
        <MainMenu.Separator />
        <MainMenu.DefaultItems.ChangeCanvasBackground />
      </MainMenu>
    </Excalidraw>
  );
}

async function addNote(
  api: ExcalidrawImperativeAPI,
  ...[note, at]: Parameters<AddNote>
) {
  const appState = api.getAppState();
  const { offsetLeft, offsetTop, width, height } = appState;
  const centre = viewportCoordsToSceneCoords(
    at ?? { clientX: offsetLeft + width / 2, clientY: offsetTop + height / 2 },
    appState,
  );
  const box = noteBox(note);
  // The first text on a board would otherwise be measured in another font, and not fit
  // its box. If the font can't be loaded, the note still goes in.
  await document.fonts.load("16px Excalifont", box.label.text).catch(() => {});

  const [container, ...text] = convertToExcalidrawElements([box]);
  const elements = api.getSceneElementsIncludingDeleted();
  const { width: boxWidth, height: boxHeight } = container;
  const spot = { x: centre.x - boxWidth / 2, y: centre.y - boxHeight / 2 };
  // A dropped note stays where it was let go.
  const { x, y } = at
    ? spot
    : freeSpot(
        { ...spot, width: boxWidth, height: boxHeight },
        elements.filter((element) => !element.isDeleted),
      );
  api.updateScene({
    elements: [
      ...elements,
      ...[container, ...text].map((element) => ({
        ...element,
        x: element.x + x,
        y: element.y + y,
      })),
    ],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY, // One step to undo.
  });
}
