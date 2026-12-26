# Deckmap

A personal note-taking workspace for understanding documents. The user uploads a PDF. The right side shows an AI-generated map of how its points relate; the left side is a freeform Excalidraw canvas for their own notes. It is not a presentation tool, a quiz app or a chatbot.

Read `docs/schema-and-api.md` before changing models, endpoints or processing. If a design decision changes, update that file in the same commit.

## Scope

1. Upload a text-based PDF (about 30 pages max). It opens as a new board.
2. Generate a map: cards for the main points, joined by labelled arrows.
3. Click a card to see an explanation, key figures and the source slide.
4. Flag weak spots: claims with no evidence, and figures that don't match across slides.
5. Freeform canvas: type, draw, add shapes and arrows.
6. Drag a card or figure into the notes. It becomes editable and keeps a link to its source slide.
7. Turn selected notes into a clean, editable diagram, added beside the notes.
8. Sign in, save and reopen boards, and export the canvas as an image.
9. Deployed, with a sample board, tests for the validation logic and a README.

Out of scope: live collaboration, PowerPoint upload, scanned PDFs, embeddings or RAG, chat, quizzes, presentation features.

## Stack

- `frontend/`: Next.js, TypeScript, Tailwind, shadcn/ui, Clerk, Excalidraw, React Flow. Deploys to Vercel.
- `backend/`: Python 3.13, Django, Django REST Framework. Deploys to Render's free tier.
- Neon Postgres (direct connection, not pooled) and Neon Object Storage for PDFs
- Google Gemini free tier, with the PDF sent directly to the model

## Rules

- Everything must be free. Don't add paid services.
- Django never stores passwords. Users are identified by the Clerk user ID from the verified token, never from the request body.
- Check board ownership on every request. Someone else's board returns 404. The sample board is public and read-only.
- The AI never changes or deletes notes.
- Django validates the AI's structured output before saving it, and checks that each key figure appears in the text of the slide it cites.
- Generate the map once per document. Never spend quota on reloads.
- No Celery or Redis. Processing must be safe to retry, because Render's free service sleeps and restarts.
- Free limits and model names change. Check them before relying on them.
- Never read, print or commit `.env` or `.env.local`. Add new variables to `.env.example` with a comment.

## UI

- Build with shadcn/ui (`npx shadcn@latest add <component>`), and add only what a screen needs.
- The theme is Pine: colours live in `frontend/src/app/globals.css`. Use its tokens (`bg-card`, `text-muted-foreground`), never raw colours in components.
- Headings use Newsreader (`font-heading`). Everything else uses Geist.
- One accent colour, for main buttons, links and selection. Keep amber for weak spots and red for errors.
- Every screen works in light and dark, and has loading, empty and error states.
- Character: studious, exact, a little warm, like paper and margin notes. Keep the chrome quiet and let the map be the rich part.
- Anything that came from the PDF carries a small "Slide 7" tag.
- Lucide icons use a 1.5 stroke. Name the properties a transition animates instead of `transition-all`.
- The home page preview is built from the real map cards, with invented content. Never put a user's document in it.

## Commands

From `backend/`, with `.venv` active:
- `python manage.py runserver`
- `python manage.py test`
- `python manage.py makemigrations --check`
- `python manage.py set_sample <board_id>` (makes a board the public sample)

From `frontend/`:
- `npm run dev`
- `npm run lint`
- `npm test` (Node's own test runner, for `src/**/*.test.ts`)
- `npm run build`

Run the backend and frontend tests, the lint and the build before calling a change finished.

## Build order

1. Done: schema and API design
2. Done: Clerk sign-in with token checks in Django, and a canvas that saves and reopens
3. Done: PDF upload, map generation and validation
4. Done: map view, card details, source slides and weak spots
5. Done: dragging cards into notes
6. Done: notes to diagram, and image export
7. Tests, deployment, sample board and README

### Step 7 in detail

- Done: approved accounts and the sample's backend. Only accounts in `AI_ALLOWED_USERS` can upload or use the AI. `GET /api/sample`, and `set_sample` to choose the board.
- Done: the sample's screens: the `/sample` page (`frontend/src/app/sample/`), the home page button, and a message while Render wakes up (`frontend/src/components/waking-notice.tsx`).
- Done: the sample's PDF (`docs/sample/`).
- Done: the sample's map, which has both planted problems, and its notes.
- Next: its diagram, then `set_sample`.
- Done: deployed to https://deckmap.vercel.app and https://deckmap-api.onrender.com. Uploads and the AI are off there. The steps are under "Deployment" in `docs/schema-and-api.md`.
- Done: `README.md`, without a screenshot of the sample.
- Then: add the screenshot, give local work its own Neon branch, and finish the checks on the live site.
- To check on the live site: what the browser's requests get while Render wakes up. Render doesn't document it.

### Step 6 in detail

- Done: diagram backend. `POST /api/boards/{id}/diagram` checks the notes and the daily limits, calls Gemini and validates the answer (`backend/boards/diagram_output.py`, `make_diagram` in `backend/boards/processing.py`). Tried twice with the real Gemini, on 6 notes.
- Done: "Make diagram" on the canvas, with layout and slide links (`frontend/src/lib/diagram.ts`, `frontend/src/app/boards/[id]/make-diagram.tsx`). Checked in light, dark and at phone width.
- Done: image export, with Excalidraw's own "Export image" in the canvas menu. No code of ours.

### Step 5 in detail

- Done: dragging a card or figure into the notes, "Add to notes", and storing the link to its slide (`frontend/src/lib/note.ts`, `frontend/src/app/boards/[id]/to-notes.tsx`, `addNote` in `canvas.tsx`).
- Done: clicking a note's link opens its card at that slide (`openSource` in `board-view.tsx`, `showSourceRef` in `map-view.tsx`).

### Step 4 in detail

- Done: `GET /api/boards/{id}/map` and `GET /api/boards/{id}/pdf-url`, with ownership and sample tests.
- Done: split screen, and the map laid out with dagre in the browser (`frontend/src/lib/map-layout.ts`, `frontend/src/app/boards/[id]/map-view.tsx`). No positions are stored. `frontend/src/components/map-card.tsx` is the card itself, for the home page to reuse.
- Done: card details, source slides with pdf.js and weak spots (`card-details.tsx` and `slide.tsx` in `frontend/src/app/boards/[id]/`, and `frontend/src/lib/weak-spots.ts`).
- Done: home page preview (`frontend/src/components/map-preview.tsx`).

### Step 3 in detail

- Done: upload backend. `POST /api/boards` checks the PDF (`backend/boards/pdf.py`), stores it (`backend/boards/storage.py`) and creates the board, document and slides.
- Done: upload screen on `/boards` (`frontend/src/app/boards/new-board.tsx`). Closing the dialog cancels the upload.
- Done: map tables, and validation of the AI's output (`backend/boards/map_output.py`).
- Done: processing. `POST /api/boards/{id}/process` claims the document, checks the daily limits, calls Gemini and saves the map (`backend/boards/processing.py`, `backend/boards/gemini.py`). Tried once with the real Gemini, on a PDF without figures.
- Done: processing status on the board. Opening a board starts its map (`frontend/src/lib/map-progress.ts`, `frontend/src/app/boards/[id]/map-status.tsx`).

Gemini's free tier can't serve users in the EEA, Switzerland or the UK (terms checked December 2026). So only approved accounts can use the AI, and the public demo is the sample board.

### Step 2 in detail

- Done: project setup, and the `users` and `boards` tables
- Done: Clerk token check in Django (`backend/users/authentication.py`; rules in `docs/schema-and-api.md`)
- Done: Clerk sign-in in Next.js, sending the token to Django
- Done: board endpoints (list, open, rename, delete, save scene) with ownership tests (`backend/boards/views.py`).
- Done: the board list at `/boards`, with rename and delete. `frontend/src/lib/api.ts` makes every call to Django.
- Done: the Excalidraw canvas at `/boards/[id]`, with autosave and handling for the 409 conflict (`frontend/src/lib/autosave.ts`). A new board's scene is `{}`.
