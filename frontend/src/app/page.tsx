import { HomeCta } from "@/components/auth-controls";
import { MapPreview } from "@/components/map-preview";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center px-4 py-6 text-center sm:px-6">
      <div className="my-auto flex w-full flex-col items-center gap-4 py-12">
        <h1 className="max-w-xl font-heading text-4xl font-medium text-balance sm:text-5xl/13">
          Take notes beside a map of your PDF
        </h1>
        <p className="max-w-md text-balance text-muted-foreground">
          Deckmap links the main points and flags claims with no evidence
        </p>
        <HomeCta />
        <div className="mt-8 flex w-full justify-center">
          <MapPreview />
        </div>
      </div>
    </main>
  );
}
