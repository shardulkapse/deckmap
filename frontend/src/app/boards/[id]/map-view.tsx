"use client";

import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { useMemo, useState } from "react";
import { MapCard } from "@/components/map-card";
import { Button } from "@/components/ui/button";
import { type BoardMap, CARD, curve, layoutMap } from "@/lib/map-layout";

type CardNode = Node<{ title: string; slide: number; faded: boolean }, "card">;
type LinkEdge = Edge<
  { path: string; text: string; x: number; y: number; faded: boolean; strong: boolean },
  "link"
>;

// Outside the component, because React Flow starts over if these change.
const nodeTypes = { card: CardOnMap };
const edgeTypes = { link: LinkOnMap };

/** The cards and arrows. Load this with `ssr: false`, to keep it out of other pages. */
export default function MapView({ map }: { map: BoardMap }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const placed = useMemo(() => layoutMap(map), [map]);

  const { nodes, edges } = useMemo(() => {
    const near = new Set([selectedId]);
    const edges = placed.links.map(({ link, points, label }): LinkEdge => {
      const source = `${link.from_card}`;
      const target = `${link.to_card}`;
      const strong = source === selectedId || target === selectedId;
      if (strong) near.add(source).add(target);
      return {
        id: `${link.id}`,
        type: "link",
        source,
        target,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: strong ? "var(--primary)" : "var(--muted-foreground)",
          width: 18,
          height: 18,
        },
        data: {
          path: curve(points),
          text: link.label,
          ...label,
          strong,
          faded: selectedId !== null && !strong,
        },
      };
    });
    const nodes = placed.cards.map(({ card, x, y }): CardNode => {
      const id = `${card.id}`;
      return {
        id,
        type: "card",
        position: { x, y },
        ...CARD,
        selected: id === selectedId,
        ariaRole: "button",
        ariaLabel: `${card.title}. Slide ${card.slide}`,
        // React Flow would have it read out as a "node" rather than a button.
        domAttributes: { "aria-pressed": id === selectedId, "aria-roledescription": undefined },
        data: {
          title: card.title,
          slide: card.slide,
          faded: selectedId !== null && !near.has(id),
        },
      };
    });
    return { nodes, edges };
  }, [placed, selectedId]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      // Covers the mouse, touch and the keyboard. A click on the background deselects.
      onNodesChange={(changes) => {
        for (const change of changes) {
          if (change.type !== "select") continue;
          setSelectedId((id) => (change.selected ? change.id : id === change.id ? null : id));
        }
      }}
      fitView
      // Starts at a size that can be read, even if some cards are out of view.
      fitViewOptions={{ minZoom: 0.8, maxZoom: 1, padding: 0.05 }}
      minZoom={0.2}
      maxZoom={1.5}
      panOnScroll // As on the notes: scrolling moves, and Ctrl or a pinch zooms.
      nodesDraggable={false} // There is nowhere to save a new position.
      nodesConnectable={false}
      edgesFocusable={false}
      elevateEdgesOnSelect={false} // Raised arrows would cover their labels.
      deleteKeyCode={null}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      ariaLabelConfig={{
        "node.a11yDescription.default": "Press Enter to select this card, and Escape to deselect.",
      }}
      className="[--xy-background-color:var(--background)] [--xy-edge-stroke:var(--muted-foreground)]"
    >
      <Zoom />
    </ReactFlow>
  );
}

function CardOnMap({ data, selected }: NodeProps<CardNode>) {
  return (
    <>
      <Handle type="target" position={Position.Left} className="invisible" />
      <MapCard
        title={data.title}
        slide={data.slide}
        selected={selected}
        className={`transition-opacity in-focus-visible:ring-3 in-focus-visible:ring-ring/50 ${
          data.faded ? "opacity-40" : ""
        }`}
      />
      <Handle type="source" position={Position.Right} className="invisible" />
    </>
  );
}

function LinkOnMap({ data, markerEnd }: EdgeProps<LinkEdge>) {
  if (!data) return null;
  const { path, text, x, y, faded, strong } = data;
  return (
    <>
      <BaseEdge
        path={path}
        markerEnd={markerEnd}
        interactionWidth={0}
        className="transition-opacity"
        style={{
          stroke: strong ? "var(--primary)" : undefined,
          strokeWidth: strong ? 1.5 : 1,
          opacity: faded ? 0.25 : 1,
        }}
      />
      <EdgeLabelRenderer>
        <span
          className={`absolute bg-background px-1 text-xs whitespace-nowrap transition-colors ${
            // Fades the text only: the arrow would show through a faded background.
            strong
              ? "font-medium text-primary"
              : faded
                ? "text-muted-foreground/40"
                : "text-muted-foreground"
          }`}
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
        >
          {text}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}

function Zoom() {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const actions = [
    { label: "Zoom in", Icon: ZoomIn, run: zoomIn },
    { label: "Zoom out", Icon: ZoomOut, run: zoomOut },
    { label: "Show the whole map", Icon: Maximize, run: () => fitView({ maxZoom: 1 }) },
  ];
  return (
    <Panel position="bottom-left" className="flex gap-1 rounded-lg border bg-card p-1">
      {actions.map(({ label, Icon, run }) => (
        <Button
          key={label}
          variant="ghost"
          size="icon"
          aria-label={label}
          title={label}
          onClick={() => void run()}
        >
          <Icon strokeWidth={1.5} />
        </Button>
      ))}
    </Panel>
  );
}
