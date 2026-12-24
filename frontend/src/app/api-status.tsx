"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useState } from "react";

// Temporary: shows that the browser can reach Django, and that Django accepts
// the Clerk token when signed in. The board list replaces it.
export function ApiStatus() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [status, setStatus] = useState("Checking the API…");

  useEffect(() => {
    if (!isLoaded) return;
    let ignore = false;

    async function check() {
      let result: string;
      try {
        // Tokens are short-lived, so get one for each request. Null if signed out.
        const token = await getToken();
        const response = await fetch(
          `${process.env.NEXT_PUBLIC_API_URL}/api/health`,
          token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
        );
        if (response.ok) {
          result = token ? "API connected, signed in" : "API connected";
        } else if (response.status === 401) {
          result = "Django rejected the sign-in token";
        } else {
          result = `The API returned an error (${response.status})`;
        }
      } catch {
        result = "Can't reach the API. Is Django running?";
      }
      if (!ignore) setStatus(result);
    }

    check();
    return () => {
      ignore = true;
    };
  }, [isLoaded, isSignedIn, getToken]);

  return (
    <p role="status" className="text-sm text-muted-foreground">
      {status}
    </p>
  );
}
