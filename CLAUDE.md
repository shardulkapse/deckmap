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

## Commands

From `backend/`, with `.venv` active:
- `python manage.py runserver`
- `python manage.py test`
- `python manage.py makemigrations --check`

From `frontend/`:
- `npm run dev`
- `npm run lint`
- `npm run build`

Run the backend tests, the lint and the build before calling a change finished.

## Build order

1. Done: schema and API design
2. In progress: Clerk sign-in with token checks in Django, and a canvas that saves and reopens
3. PDF upload, map generation and validation
4. Map view, card details, source slides and weak spots
5. Dragging cards into notes
6. Notes to diagram, and image export
7. Tests, deployment, sample board and README

### Step 2 in detail

- Done: project setup, and the `users` and `boards` tables
- Next: Clerk token check. Plan, awaiting final approval: a DRF authentication class using PyJWT. It verifies the signature with Clerk's PEM public key from an environment variable, allows only RS256, checks expiry and that `azp` is a known frontend origin, then finds or creates the user from `sub`. Tests cover forged, expired and wrong-origin tokens.
- Then: board endpoints (list, open, rename, delete, save scene) with ownership tests. The API only creates boards from a PDF, so until step 3 a management command creates test boards.
- Then: the Excalidraw canvas with autosave and handling for the 409 conflict
- `frontend/src/app/api-status.tsx` is temporary. Remove it when the board list exists.
