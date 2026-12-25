import type { Metadata } from "next";
import { OpenSample } from "./open-sample";

export const metadata: Metadata = { title: "Sample board" };

/** A fixed address for the sample, whichever board that is. */
export default function SamplePage() {
  return (
    <main className="flex h-[calc(100dvh-3.5rem)] flex-col">
      <OpenSample />
    </main>
  );
}
