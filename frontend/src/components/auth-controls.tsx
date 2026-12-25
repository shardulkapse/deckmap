"use client";

import { Show, SignInButton, useAuth, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

export function AuthControls() {
  return (
    <>
      <Show when="signed-out">
        <SignInButton mode="modal">
          <Button variant="ghost">Sign in</Button>
        </SignInButton>
      </Show>
      <Show when="signed-in">
        <UserButton />
      </Show>
    </>
  );
}

export function HomeCta() {
  const { userId } = useAuth();

  // Starts waking Django while the visitor reads. Nothing here needs the answer.
  useEffect(() => {
    api(async () => null, "/health").catch(() => {});
  }, []);

  // Visitors shouldn't have to wait for Clerk to load. Only approved accounts can
  // upload, so this offers them the sample rather than signing up.
  return (
    <Button size="lg" className="mt-4 px-4" asChild>
      {userId ? (
        <Link href="/boards">Your boards</Link>
      ) : (
        <Link href="/sample">Open the sample board</Link>
      )}
    </Button>
  );
}
