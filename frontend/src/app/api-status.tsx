"use client";

import { useEffect, useState } from "react";

// Temporary: shows that the browser can reach Django. The board list replaces it.
export function ApiStatus() {
  const [status, setStatus] = useState("Checking the API…");

  useEffect(() => {
    fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/health`)
      .then((response) => {
        if (!response.ok) throw new Error(`Status ${response.status}`);
        setStatus("API connected");
      })
      .catch(() => setStatus("Can't reach the API. Is Django running?"));
  }, []);

  return <p role="status">{status}</p>;
}
