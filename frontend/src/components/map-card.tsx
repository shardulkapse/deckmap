import { cn } from "cn";

/** The tag on anything that came from the PDF. */
export function SlideTag({ slide }: { slide: number }) {
  return (
    <span className="w-fit rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
      Slide {slide}
    </span>
  );
}

/** A card as it looks on the map. It fills its container, which decides the size. */
export function MapCard({
  title,
  slide,
  selected = false,
  className,
}: {
  title: string;
  slide: number;
  selected?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex size-full flex-col justify-between rounded-lg border bg-card p-3 text-left text-card-foreground shadow-xs",
        selected && "border-primary ring-1 ring-primary",
        className,
      )}
    >
      <p className="line-clamp-3 text-sm leading-snug font-medium">{title}</p>
      <SlideTag slide={slide} />
    </div>
  );
}
