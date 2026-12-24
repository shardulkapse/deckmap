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
  type ReactFlowInstance,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { Maximize, TriangleAlert, ZoomIn, ZoomOut } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { MapCard } from "@/components/map-card";
import { Button } from "@/components/ui/button";
import { type BoardMap, CARD, curve, layoutMap } from "@/lib/map-layout";
import { cardNote, type Source } from "@/lib/note";
import { weakSpotsByCard } from "@/lib/weak-spots";
import { CardDetails } from "./card-details";
import { usePdf } from "./slide";
import { draggableNote, type ShowSource, type ToNotes, useCanDrag } from "./to-notes";

type CardNode = Node<
  {
    title: string;
    slide: number;
    weak: boolean;
    faded: boolean;
    drag?: ReturnType<typeof draggableNote>;
  },
  "card"
>;
type LinkEdge = Edge<
  { path: string; text: string; x: number; y: number; faded: boolean; strong: boolean },
  "link"
>;

// Outside the component, because React Flow starts over if these change.
const nodeTypes = { card: CardOnMap };
const edgeTypes = { link: LinkOnMap };

/** The cards and arrows. Load this with `ssr: false`, to keep it out of other pages. */
export default function MapView({
  boardId,
  map,
  toNotes,
  showSourceRef,
}: {
  boardId: string;
  map: BoardMap;
  toNotes?: ToNotes;
  showSourceRef: Ref<ShowSource>;
}) {
  const canDrag = useCanDrag();
  const [selection, setSelection] = useState<{ id: string; source?: Source } | null>(null);
  const [visits, setVisits] = useState(0); // Opens the details afresh for each link clicked.
  const selectedId = selection?.id ?? null;
  const [showWeak, setShowWeak] = useState(false);
  const placed = useMemo(() => layoutMap(map), [map]);
  const weakSpots = useMemo(() => weakSpotsByCard(map), [map]);
  const openPdf = usePdf(boardId);
  const flowRef = useRef<ReactFlowInstance<CardNode, LinkEdge>>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const selected = placed.cards.find(({ card }) => `${card.id}` === selectedId);

  useImperativeHandle(
    showSourceRef,
    () => (source) => {
      if (!map.cards.some((card) => card.id === source.card)) return false;
      setSelection({ id: `${source.card}`, source });
      setVisits((count) => count + 1);
      return true;
    },
    [map],
  );

  // Moves the map if the card is out of view, or would be covered by its details.
  useEffect(() => {
    if (!selected || !flowRef.current || !paneRef.current || !detailsRef.current) return;
    const pane = paneRef.current.getBoundingClientRect();
    const free = detailsRef.current.getBoundingClientRect().left - pane.left;
    const { x, y, zoom } = flowRef.current.getViewport();
    if (free <= 0) return; // On a phone the details take the whole pane.
    // How far to move so that it fits. The first edge wins if there isn't room for both.
    const shift = (start: number, size: number, room: number, margin: number) =>
      Math.max(margin, Math.min(start, room - margin - size * zoom)) - start;
    const right = shift(x + selected.x * zoom, CARD.width, free, 16);
    // Clear of the buttons in the corners.
    const down = shift(y + selected.y * zoom, CARD.height, pane.height, 72);
    if (right || down) void flowRef.current.setViewport({ x: x + right, y: y + down, zoom });
  }, [selected, visits]);

  function close() {
    paneRef.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${selectedId}"]`)?.focus();
    setSelection(null);
  }

  const { nodes, edges } = useMemo(() => {
    const near = new Set([selectedId]);
    const outgoing = new Map<string, string[]>(); // For screen readers.
    const titles = new Map(placed.cards.map(({ card }) => [card.id, card.title]));
    const edges = placed.links.map(({ link, points, label }): LinkEdge => {
      const source = `${link.from_card}`;
      const target = `${link.to_card}`;
      const strong = source === selectedId || target === selectedId;
      if (strong) near.add(source).add(target);
      const sentence = `${link.label} “${titles.get(link.to_card)}”`;
      outgoing.set(source, [...(outgoing.get(source) ?? []), sentence]);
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
          faded: selectedId === null ? showWeak : !strong,
        },
      };
    });
    const nodes = placed.cards.map(({ card, x, y }): CardNode => {
      const id = `${card.id}`;
      const weak = weakSpots.has(card.id);
      return {
        id,
        type: "card",
        position: { x, y },
        ...CARD,
        selected: id === selectedId,
        ariaRole: "button",
        ariaLabel: [
          card.title,
          `Slide ${card.slide}`,
          ...(weak ? ["Has a weak spot"] : []),
          ...(outgoing.get(id) ?? []),
        ].join(". "),
        // React Flow would have it read out as a "node" rather than a button.
        domAttributes: { "aria-pressed": id === selectedId, "aria-roledescription": undefined },
        data: {
          title: card.title,
          slide: card.slide,
          weak,
          faded: selectedId === null ? showWeak && !weak : !near.has(id),
          drag: toNotes && canDrag ? draggableNote(toNotes, cardNote(card)) : undefined,
        },
      };
    });
    return { nodes, edges };
  }, [placed, weakSpots, selectedId, showWeak, toNotes, canDrag]);

  return (
    <div ref={paneRef} className="relative size-full overflow-hidden">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={(flow) => {
          flowRef.current = flow;
        }}
        // Covers the mouse, touch and the keyboard. A click on the background deselects.
        onNodesChange={(changes) => {
          for (const change of changes) {
            if (change.type !== "select") continue;
            setSelection((current) =>
              change.selected ? { id: change.id } : current?.id === change.id ? null : current,
            );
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
        {map.weak_spots.length > 0 && (
          <Panel position="top-left">
            <Button
              variant="outline"
              aria-pressed={showWeak}
              className="bg-card aria-pressed:border-warning"
              onClick={() => {
                setShowWeak(!showWeak);
                setSelection(null);
              }}
            >
              <TriangleAlert strokeWidth={1.5} className="text-warning" />
              {map.weak_spots.length} {map.weak_spots.length === 1 ? "weak spot" : "weak spots"}
            </Button>
          </Panel>
        )}
        <Zoom />
      </ReactFlow>
      {selected && (
        <CardDetails
          key={`${selectedId}/${visits}`}
          ref={detailsRef}
          card={selected.card}
          openAt={selection?.source?.slide ?? selected.card.slide}
          weakSpots={weakSpots.get(selected.card.id) ?? []}
          openPdf={openPdf}
          toNotes={toNotes}
          onClose={close}
        />
      )}
    </div>
  );
}

function CardOnMap({ data, selected }: NodeProps<CardNode>) {
  return (
    // `nopan` stops React Flow from moving the map as well.
    <div {...data.drag} className={data.drag ? "nopan size-full" : "size-full"}>
      <Handle type="target" position={Position.Left} className="invisible" />
      <MapCard
        title={data.title}
        slide={data.slide}
        weak={data.weak}
        selected={selected}
        className={`transition-opacity in-focus-visible:ring-3 in-focus-visible:ring-ring/50 ${
          data.faded ? "opacity-40" : ""
        }`}
      />
      <Handle type="source" position={Position.Right} className="invisible" />
    </div>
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
