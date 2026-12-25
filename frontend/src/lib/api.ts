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
 * tokens are short-lived, so each request gets its own. A `FormData` body is sent
 * as a form, and anything else as JSON.
 */
export async function api<T>(
  getToken: () => Promise<string | null>,
  path: string,
  {
    method = "GET",
    body,
    signal,
  }: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const headers = new Headers();
  const token = await getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  // The browser sets a form's Content-Type, because it has to name the boundary.
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers.set("Content-Type", "application/json");

  const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api${path}`, {
    method,
    headers,
    body: isForm ? body : JSON.stringify(body),
    signal,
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
  // Django says what isn't allowed, which daily limit was reached, or what is down.
  const { detail } = (error.body ?? {}) as { detail?: string };
  if ([403, 429, 503].includes(error.status) && detail) return detail;
  return `Something went wrong (error ${error.status}). Try again.`;
}
