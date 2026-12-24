"use client";

import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function AuthControls() {
  return (
    <>
      <Show when="signed-out">
        <SignInButton mode="modal">
          <Button variant="ghost">Sign in</Button>
        </SignInButton>
        <SignUpButton mode="modal">
          <Button>Sign up</Button>
        </SignUpButton>
      </Show>
      <Show when="signed-in">
        <UserButton />
      </Show>
    </>
  );
}

export function HomeCta() {
  return (
    <>
      <Show when="signed-out">
        <SignUpButton mode="modal">
          <Button size="lg" className="mt-4 px-4">
            Sign up
          </Button>
        </SignUpButton>
      </Show>
      <Show when="signed-in">
        <Button size="lg" className="mt-4 px-4" asChild>
          <Link href="/boards">Your boards</Link>
        </Button>
      </Show>
    </>
  );
}
