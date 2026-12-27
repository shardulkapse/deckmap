# Deckmap

A note-taking workspace for understanding a document. Upload a PDF, and take notes on a freeform canvas beside an AI-generated map of how its points relate.

**[Open the sample board](https://deckmap.vercel.app/sample)**. It needs no sign-in. If nobody has visited for a while, the free server takes about a minute to wake up.

![The sample board. Notes and a diagram are on the left. On the right, an open card on the map shows its slide and warns that two slides give different trip counts, 712,000 and 790,000.](docs/sample/board.png)

## What it does

- **Map:** cards for the document's main points, joined by labelled arrows such as "supports" and "depends on".
- **Sources:** a card opens to an explanation, its key figures and the slide it came from.
- **Weak spots:** the map flags claims with no evidence, and figures that don't match across slides. The sample is a report on an invented city's bike share scheme, with one of each planted in it. Slide 8 says the first year had 712,000 trips and slide 9 says 790,000, and the map points it out.
- **Notes:** drag a card or figure onto the canvas. It becomes an ordinary editable box that still links to its slide.
- **Diagrams:** select some notes, and the AI arranges them into a diagram beside them. It never changes the notes themselves.

The sample is read-only, so dragging, uploading and making diagrams need an approved account ([why](#limits)).

## How it works

```mermaid
flowchart LR
  Browser["Browser<br>Next.js on Vercel"] -->|"requests with a Clerk token"| Django["Django REST Framework<br>on Render"]
  Browser -->|"signs in"| Clerk
  Browser -->|"downloads the PDF from a signed link"| Storage["Neon Object Storage"]
  Django --> Postgres["Neon Postgres"]
  Django --> Storage
  Django -->|"PDF or notes"| Gemini["Google Gemini"]
```

1. Django checks the PDF, stores it, and saves the text of each slide.
2. Opening the board starts the map. Django sends the PDF to Gemini and asks for cards, links, figures and weak spots as JSON.
3. Django checks the answer and saves what passes. A document's map is only made once.
4. The browser lays the map out with dagre and draws it with React Flow. The notes are an Excalidraw canvas that saves itself.

## Design decisions

**The AI's answer is checked before it is saved.** Items that are malformed or refer to something that doesn't exist are dropped one at a time, so one bad item doesn't lose the map. Django looks for every key figure in the text of the slide it cites, and the app says so when it isn't there. A mismatch only counts if both figures were found, on different slides, with different values.

**There is no job queue.** Everything runs on free plans, and Render's free server sleeps and restarts, so a map is made inside an ordinary request while the browser polls for its status. One atomic `UPDATE` claims the document, so two requests can't both process it. A claim older than 5 minutes can be taken over, and each has an attempt number, so a slow old attempt can't overwrite a newer one.

**The daily AI limits hold when requests arrive together.** Counting the calls and adding one are separate steps, so two requests could both take the last call. A Postgres advisory lock makes them take turns. The lock is released before the slow call to Gemini starts.

**Someone else's board returns 404, not 403.** A 403 would confirm that the board exists. Django takes the user from the verified Clerk token, never from the request body.

**An old tab can't overwrite newer notes.** Each save sends the version it started from. If the board has moved on, Django returns 409 and the user chooses which version to keep.

[docs/schema-and-api.md](docs/schema-and-api.md) has the full design, with the reasons and the known gaps.

## Limits

- **Only approved accounts can upload or use the AI.** Google's free Gemini tier can't be used to serve people in the UK, the EEA or Switzerland, and its quota is shared by the whole app.
- **PDFs need text in them**, and can have up to 30 pages and 10 MB. Scans are rejected.
- **The figure check is narrow.** It proves that a number is printed on the slide, not that the AI described it correctly.
- **Gemini can be busy or slow.** A failed call can be retried, but it still counts towards the day's limit.

## Run it locally

You need Python 3.12 or newer, Node 22.18 or newer, a [Neon](https://neon.com) database and a [Clerk](https://clerk.com) application.

### Backend

From `backend/`:

```
python -m venv .venv
```

Activate it with `source .venv/bin/activate` (Mac, Linux) or `.venv\Scripts\Activate.ps1` (Windows PowerShell). Then:

```
pip install -r requirements.txt
python -c "import secrets; print(secrets.token_urlsafe(50))"
```

Copy `.env.example` to `.env` and fill it in. Its comments say where to find each value, and `SECRET_KEY` is the string that command printed. Then:

```
python manage.py migrate
python manage.py runserver
```

### Frontend

In a second terminal, from `frontend/`, copy `.env.example` to `.env.local` and add the two keys from Clerk's API keys page. Then:

```
npm install
npm run dev
```

Open http://localhost:3000 and sign in. Use `localhost`, not `127.0.0.1`: Django only accepts tokens from the sites in `CORS_ALLOWED_ORIGINS`.

To upload PDFs, add your Clerk user ID to `AI_ALLOWED_USERS` in `backend/.env` and restart Django.

## Tests

From `backend/`, `python manage.py test`. From `frontend/`, `npm test` and `npm run lint`.

They cover the checks on the AI's answers, who can open what, the daily limits, and what happens when two requests arrive at the same moment. None of them call Gemini.

## Deployment

Django runs on Render from [render.yaml](render.yaml), and Next.js on Vercel. The steps are under [Deployment](docs/schema-and-api.md#deployment) in the design document.
