import { cn } from "cn";
import { TriangleAlert } from "lucide-react";

/** The tag on anything that came from the PDF. */
export function SlideTag({ slide }: { slide: number }) {
  return (
    <span className="w-fit rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground in-aria-pressed:bg-secondary in-aria-pressed:text-secondary-foreground">
      Slide {slide}
    </span>
  );
}

/** A card as it looks on the map. It fills its container, which decides the size. */
export function MapCard({
  title,
  slide,
  weak = false,
  selected = false,
  className,
}: {
  title: string;
  slide: number;
  /** Marks a card with a weak spot. */
  weak?: boolean;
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
      <div className="flex items-center justify-between">
        <SlideTag slide={slide} />
        {weak && <TriangleAlert strokeWidth={1.5} className="size-4 text-warning" />}
      </div>
    </div>
  );
}
