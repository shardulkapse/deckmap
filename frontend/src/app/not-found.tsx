import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="m-auto flex max-w-md flex-col items-center gap-4 px-4 py-12 text-center">
      <h1 className="font-heading text-3xl font-medium">Page not found</h1>
      <p className="text-muted-foreground">Check the address, or go back to your boards.</p>
      <Button variant="outline" asChild>
        <Link href="/boards">Your boards</Link>
      </Button>
    </main>
  );
}
