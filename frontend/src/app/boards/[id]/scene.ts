import type { ExcalidrawProps } from "@excalidraw/excalidraw/types";

type OnChange = NonNullable<ExcalidrawProps["onChange"]>;
export type SceneElements = Parameters<OnChange>[0];
type AppState = Parameters<OnChange>[1];

/** What is saved. A board that has never been saved is `{}`. */
export type Scene = {
  elements?: SceneElements;
  appState?: Pick<
    AppState,
    "viewBackgroundColor" | "gridSize" | "gridStep" | "gridModeEnabled"
  >;
};

/** A copy, because Excalidraw changes its elements in place. */
export function copyScene({ elements = [], appState }: Scene): Scene {
  return structuredClone({
    elements: elements.filter((element) => !element.isDeleted),
    appState: appState && {
      viewBackgroundColor: appState.viewBackgroundColor,
      gridSize: appState.gridSize,
      gridStep: appState.gridStep,
      gridModeEnabled: appState.gridModeEnabled,
    },
  });
}

/** Equal for two scenes only if they have the same content. */
export function sceneKey({ elements = [], appState }: Scene) {
  return JSON.stringify([
    // Excalidraw gives an element a new random versionNonce on every edit.
    elements
      .filter((element) => !element.isDeleted)
      .map((element) => [element.id, element.versionNonce]),
    appState?.viewBackgroundColor,
    appState?.gridSize,
    appState?.gridStep,
    appState?.gridModeEnabled,
  ]);
}
