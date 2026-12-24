"use client";

import { Excalidraw, MainMenu } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useTheme } from "next-themes";
import type { Scene } from "./scene";

/** Load this with `ssr: false`: Excalidraw needs a browser even to be imported. */
export default function Canvas({
  scene,
  readOnly,
  onChange,
}: {
  scene: Scene;
  readOnly: boolean;
  onChange: (scene: Scene) => void;
}) {
  const { resolvedTheme } = useTheme();

  return (
    <Excalidraw
      initialData={{ ...scene, scrollToContent: true }}
      onChange={(elements, appState) => onChange({ elements, appState })}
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
