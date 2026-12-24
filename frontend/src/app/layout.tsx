import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { ThemeProvider } from "next-themes";
import { Newsreader } from "next/font/google";
import Link from "next/link";
import { AuthControls } from "@/components/auth-controls";
import { ThemeToggle } from "@/components/theme-toggle";
import "./globals.css";

const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-newsreader",
});

export const metadata: Metadata = {
  title: { default: "Deckmap", template: "%s · Deckmap" },
  description: "Notes beside a map of your document",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en-GB"
      className={`${GeistSans.variable} ${GeistMono.variable} ${newsreader.variable} h-full antialiased`}
      // next-themes sets the theme class before React loads.
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <ThemeProvider attribute="class" disableTransitionOnChange>
          <ClerkProvider
            appearance={{ theme: shadcn }}
            signInFallbackRedirectUrl="/boards"
            signUpFallbackRedirectUrl="/boards"
          >
            <header className="flex h-14 items-center gap-2 border-b bg-card px-4 sm:px-6">
              <Link href="/" className="mr-auto font-heading text-xl font-medium">
                Deckmap
              </Link>
              <ThemeToggle />
              <AuthControls />
            </header>
            {children}
          </ClerkProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
