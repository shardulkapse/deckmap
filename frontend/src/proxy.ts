import { clerkMiddleware } from "@clerk/nextjs/server";

// Only makes the session available to the app. It doesn't protect any routes:
// Django checks the token on every request for data.
export default clerkMiddleware();

// Clerk's standard matcher.
export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
    // Always run for Clerk-specific frontend API routes
    "/__clerk/(.*)",
  ],
};
