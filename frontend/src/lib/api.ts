/** An answer from Django that wasn't a success. `body` is its JSON, if it sent any. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`The API returned ${status}`);
  }
}

/**
 * Calls Django as the signed-in user. Pass `getToken` from Clerk's `useAuth`:
 * tokens are short-lived, so each request gets its own.
 */
export async function api<T>(
  getToken: () => Promise<string | null>,
  path: string,
  { method = "GET", body }: { method?: string; body?: unknown } = {},
): Promise<T> {
  const headers = new Headers();
  const token = await getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
  // Some answers have no JSON: a delete, or an error page.
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

export function errorMessage(error: unknown) {
  if (!(error instanceof ApiError)) {
    return "Can't reach Deckmap. Check your connection and try again.";
  }
  if (error.status === 401) return "Your sign-in wasn't accepted. Sign in again.";
  return `Something went wrong (error ${error.status}). Try again.`;
}
