"use client";

import { useEffect, useState } from "react";

const DELAY = 5_000;

/** Explains a long wait: Render's free tier stops Django after 15 minutes without a visit. */
export function WakingNotice() {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), DELAY);
    return () => {
      clearTimeout(timer);
      // Next.js hides a page you leave rather than unmounting it, which would keep this.
      setSlow(false);
    };
  }, []);

  if (!slow) return null;
  return (
    <p className="mx-auto max-w-md p-4 text-center text-balance text-muted-foreground">
      The server sleeps when nobody is using it. Waking it takes about a minute.
    </p>
  );
}
