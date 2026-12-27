# Schema and API design

If the design changes, update this file.

## Tables

IDs are Django's default big integers, except `boards.id`, which is a UUID because it appears in URLs. The UUID is not a security measure; ownership checks are.

### users
Custom Django user model.
- `clerk_user_id`: unique, taken only from the verified token
- `created_at`
- No email, password or last login columns

### boards
- `id`: UUID
- `owner`: FK to users
- `title`
- `scene`: JSONB, the Excalidraw canvas
- `scene_version`: integer, for the save check
- `is_sample`: boolean, with a partial unique index so only one board can be the sample
- `created_at`, `updated_at`
- Index on (`owner`, `updated_at` descending)

### documents
One per board.
- `board`: FK, unique
- `filename`, `storage_key`, `page_count`
- `status`: pending, processing, ready, failed
- `attempt`: integer, incremented on every claim
- `started_at`, `error_code`
- `model`: the Gemini model that made the map

### slides
- `document`: FK
- `number`, `text`
- Unique on (`document`, `number`)

### cards
- `document`: FK
- `slide`: FK, the source slide
- `title`, `explanation`, `order`

### card_links
- `from_card`, `to_card`: FKs to cards
- `label`: supports, leads to, part of, example of, contrasts with, depends on
- Check: `from_card` differs from `to_card`
- Unique on (`from_card`, `to_card`, `label`)

### figures
- `card`: FK
- `slide`: FK, the cited slide
- `label`
- `value`: text, because it is matched against the printed string (e.g. "£4.2m")
- `confirmed`: whether Django found the value in the cited slide's text

### weak_spots
- `document`: FK
- `kind`: no_evidence, figure_mismatch
- `card`: nullable FK
- `figure_a`, `figure_b`: nullable FKs
- `explanation`
- Check: no_evidence needs a card; figure_mismatch needs both figures
- Check: `figure_a` differs from `figure_b`

### ai_calls
Protects the shared Gemini quota.
- `user`: FK
- `kind`: map, diagram
- `created_at`
- Index on (`user`, `created_at`)
- Linked to the user, not the board, so deleting a board does not reset the limit

## Rules the database can't enforce
Django checks these before saving:
- A card's slide, a figure's slide and both ends of a link belong to the same document.
- Whether each key figure appears in the text of its cited slide, stored in `confirmed`.
- The two figures in a mismatch are confirmed, on different slides, and unequal.

## Design reasons
- **Ownership is stored once, on boards.** Documents and everything below reach their owner through the board, so two copies can't disagree.
- **Canvas as JSONB, map as rows.** Excalidraw owns the scene format and it is always loaded and saved whole. The map has real relationships that foreign keys can check.
- **Board lists leave out `scene`.** Django selects every column by default.
- **Saves use optimistic locking.** The update only applies if `scene_version` still matches; otherwise the API returns 409. The check and the write are one SQL statement, so two saves at the same moment can't both succeed.
- **Links from notes to sources live in the scene.** A dragged card or figure stores its card ID and slide number in the Excalidraw element's `customData`. Postgres can't put a foreign key inside JSON, so nothing guarantees that the card exists. That is fine here: card IDs stay stable because a ready map is never regenerated.
- **Image insertion on the canvas is disabled.** It is outside the scope and would bloat autosaves.
- **Autosave (`frontend/src/lib/autosave.ts`).** Saves 3 seconds after the first unsaved change, one save at a time, and again when the page is hidden or left. A 409 may be our own earlier save whose answer was lost, so the browser compares the server's scene with what it sent. If they differ, the user picks a version: nothing is merged or overwritten without asking.
- **The canvas is taken away when you leave its page.** Next.js only hides pages, and Excalidraw would come back with the scene it first loaded, which autosave would then write over newer notes.

## File storage
PDFs go in Neon Object Storage, in a private bucket, through its S3 API.
- Free plan: 5 GB of storage, plus 5 GB of monthly transfer shared with Postgres (checked December 2026).
- Upload: check the file, store it, then create the board, document and slides in one transaction. If the rows fail, Django tries to delete the file. A crash in between leaves an unused file rather than a row pointing to nothing.
- Delete: remove the rows first, then the file. If the file can't be deleted, the error is logged and the board is still gone.
- Keys are `pdfs/<random uuid>.pdf`. The user's filename is only stored in the table.

### What can be uploaded
Checked in `backend/boards/pdf.py`. A rejected file returns 400 with the reason, or 413 if it is too large.
- Up to 10 MB, because each download uses the shared monthly transfer. Django has no file size limit of its own, so the view checks `Content-Length` before the body is read.
- 1 to 30 pages, and not password-protected.
- At least half of the pages have text. This rejects scans but allows a few slides that are only pictures.

## Processing
Runs inside a normal request while the browser polls for status.
1. One atomic UPDATE claims the document, sets it to processing, sets `started_at` and increments `attempt`. The same short transaction checks the daily limits and adds the `ai_calls` row.
2. Download the PDF and call Gemini with no database transaction open. The slide text was already saved at upload, because it is needed there to reject scans.
3. Validate the result, then save the whole map in one transaction, only if `attempt` still matches.

The code is in `backend/boards/processing.py`.

- A claim older than 5 minutes can be retried. That must stay longer than the 3-minute Gemini timeout plus the download and the save.
- A ready document is never processed again.
- Gunicorn has 4 threads, so a map doesn't block other requests, and a timeout above its 30-second default.

A failed document can be retried. `error_code` is one of:
- `pdf_unavailable`: the PDF couldn't be loaded from storage
- `ai_busy`: Gemini answered 429 or 503
- `ai_timeout`: Gemini took too long
- `ai_failed`: any other problem with the call
- `map_rejected`: the answer didn't pass the checks below
- `internal_error`: a fault in our code or the database
- `interrupted`: never saved. The API shows it for a claim older than 5 minutes, such as after a restart, so the browser doesn't need to know that rule.

### In the browser
`frontend/src/lib/map-progress.ts` decides what to do, and `map-status.tsx` shows it on the board.
- The board page starts processing, not the upload, so the upload can finish straight away. Opening a board whose PDF is still pending makes a Gemini call.
- A failed map waits for "Try again", because each try uses up a daily call.
- While the map is being made elsewhere, the page checks every 3 seconds. The tab that started it waits for the answer to `POST /process` instead.
- Leaving the page doesn't stop anything: Django finishes without the browser.

### The map on screen
`frontend/src/lib/map-layout.ts` places the cards, and `map-view.tsx` draws them with React Flow.
- **No positions are stored.** dagre works them out in the browser, in columns that follow the arrows. The same map always gives the same layout, so cards can't be moved by hand. A tree wouldn't work, because links can form loops.
- **Arrows never go behind a card.** They run level past a column of cards and only bend in the gaps between columns.
- **It opens at a size that can be read**, even if some cards are out of view. A button shows the whole map. Selecting a card fades everything it isn't linked to.
- **Notes and map are side by side from 1280px, and tabs below that.** The notes keep at least 730px, because Excalidraw switches to its phone layout under that. Both panes stay in place when hidden, so switching tabs resets neither.

The home page preview (`frontend/src/components/map-preview.tsx`) uses the same cards and layout with invented content. It is drawn on the server, so visitors don't download React Flow or dagre.

### Card details, slides and weak spots
Selecting a card opens `card-details.tsx` over the map, never over the notes. On a phone it fills the Map tab.
- **The PDF is downloaded once per visit to a board**, when the first card is opened, and kept in memory (`slide.tsx`). Every download counts towards Neon's 5 GB monthly transfer. A failed download asks for a new link, because the old one may have expired.
- **Limit:** JPEG 2000 and JBIG2 images, and Asian fonts that aren't embedded, may be missing from a slide. Showing them means serving the extra files that come with `pdfjs-dist`.
- **A figure's slide tag switches the slide shown**, because a figure can come from another slide than its card.
- **Weak spots are amber:** an icon on the card, and the explanation in its details. A button fades every other card. A mismatch is listed on both cards its figures belong to (`frontend/src/lib/weak-spots.ts`), with the two values side by side.
- **An unconfirmed figure is not a weak spot.** The slide may say "Forty" where the AI wrote "40", so the details only say, in grey, that it wasn't found word for word.

### From the map to the notes
`frontend/src/lib/note.ts` decides what a note is, `to-notes.tsx` handles the drag and the button, and `canvas.tsx` puts the note on the canvas.
- **A note is one box with text in it:** the card's title, or the figure's value and label, and then "Slide 7". A separate tag would need a group, which is harder to edit, and the box would grow over it.
- **The source is stored twice.** `customData` holds `{ card, slide }`, on the box and on its text. Excalidraw's own `link` is "Slide 7", which makes the box clickable. Both survive editing, copying and saving, and don't depend on the visible text.
- **A figure keeps its own slide**, which can differ from its card's.
- **Dragging uses the browser's own drag and drop**, with a mouse and from 1280px. There, dragging a card no longer pans the map, but dragging the background does. On touch screens, cards still pan it.
- **"Add to notes" does the same without dragging**, for phones and the keyboard. The note goes in the middle of the notes, or below anything already there.
- **Clicking a note's link opens its card's details at the note's slide.** Below 1280px it also switches to the Map tab. If the user has pointed the link somewhere else, it opens as an ordinary link.
- **The card must be in this board's map.** A note can be pasted from another board, where "Slide 7" is a different PDF's slide. Card IDs are unique across all boards, so the ID is enough to tell, and the user gets a message instead of the wrong slide.
- A read-only board has no dragging and no "Add to notes", but its links work.

### Calling Gemini
`request_map` and `request_diagram` in `backend/boards/gemini.py`. Facts checked in December 2026.
- **Model:** `gemini-helium`. It is stable and free, and Google recommends it over the other free models. It was released on 18 December 2026.
- **API:** the Interactions API, v1. Google calls `generateContent` legacy. `store` is false, so Google doesn't keep the request for later retrieval.
- **Client:** plain HTTP with `urllib3`, which `boto3` already installs. Google's SDK retries on its own, which would use quota we haven't counted.
- **PDF:** sent inline, as page images and embedded text. This model reads only the images by default, and the text helps it copy figures exactly.
- **Diagrams:** the thinking level is low, because the default (high) is slower than a few notes need. The timeout is 60 seconds.
- On the free tier, Google may use the content to improve its products, and people may read it.

### Daily limits
- 5 calls per user and 15 across all users, in any 24 hours. Google's quota is shared by the whole project, so a limit per user isn't enough.
- Diagrams can use at most 3 of the 5 and 10 of the 15, so they always leave some for new maps.
- 15 is a guess, because Google only shows the real quota in AI Studio. Keep it below that number.
- 24 hours, not a calendar day: if no such window goes over the limit, neither can Google's day, which starts at midnight Pacific.
- Every request sent to Gemini counts, even if it fails. If the PDF can't be loaded, nothing was sent, so the row is removed.
- A Postgres advisory lock makes requests take turns to count and insert. Otherwise two could both take the last call.
- Over the limit, the API returns 429, and a map's claim is undone.

### Approved accounts
Google's free tier can't be used to serve people in the UK, the EEA or Switzerland (terms checked December 2026). So only accounts listed in `AI_ALLOWED_USERS` can upload a PDF, make a map or make a diagram.
- It is a list of Clerk user IDs in an environment variable. An empty list means nobody.
- One permission class, `MayUseAiOrReadOnly` in `backend/boards/views.py`, guards the three endpoints. Anyone else gets a 403 with a `detail` to show. It runs before the body is read.
- Making a map needs its own check, because opening a board with an unprocessed PDF calls Gemini.
- Other accounts can still open, edit, rename and delete boards they already have.
- **Limit:** the terms don't say how they treat a developer who lives in one of those places and uses their own app. The strict choice is an empty list on the live site.

### Checking the AI's answer
`validate_map` in `backend/boards/map_output.py` takes the answer and the slide text, and uses no network or database. The answer is four flat lists (cards, links, figures, weak spots) joined by the AI's own temporary IDs.

- The whole answer is rejected only if it is broken JSON or has fewer than 3 valid cards. Otherwise each invalid item is dropped on its own, along with anything that refers to it.
- An item is invalid if a field is missing, empty or too long for its column, if it names a slide or card that doesn't exist, or if it repeats an ID or a link.
- A figure that isn't in the text of its cited slide is kept with `confirmed` set to false.
- A bracket left open in a figure's label is closed, because Gemini sometimes leaves off the last one.
- A figure mismatch needs two confirmed figures on different slides with unequal values. "1,200" equals "1200", and "4.20" equals "4.2". "£4.2m" and "£4.2 million" count as unequal for now.
- Matching ignores case, Unicode variants and the space between a number and its unit. A number must match whole, including its minus sign: 12 isn't found in 112, 12.5 or -12.
- Matching looks for the printed string, so "1200" isn't found in "1,200", and "£4.2" is found in "£4.2m".

### Notes to diagram
`make_diagram` in `backend/boards/processing.py`, and `validate_diagram` in `backend/boards/diagram_output.py`.

- **The browser sends the notes**, not Django from the saved scene, because autosave can be a few seconds behind. It sends each selected note's text under a short temporary ID, and the arrows drawn between them.
- **Limits:** 2 to 30 notes of up to 1,000 characters, and 60 arrows. A request over them returns 400 and uses no call.
- **Nothing is saved**, so there is no claim or attempt number as there is for a map. A lost answer costs one call and leaves nothing to repair.
- The answer is `nodes` (`id`, `text` and `notes`, the IDs of the notes it came from) and `links` (`from_node`, `to_node`, and a `label` that can be empty). The browser gets the same shape, after these checks.
- Invalid items are dropped one at a time, as for a map. Fewer than 2 valid boxes rejects the answer.
- A box must name at least one real note. If it has a number that isn't in the notes it names, its text is replaced by those notes' own words: dropping it would also lose its arrows. A link's label is emptied if it has a number that was in nothing we sent. Units aren't compared, so "62 percent" passes for "62%", but so would a wrong unit.
- The AI is never told a note's slide. The browser copies the source from the notes a box names, so the AI can't invent one.

In the browser, `frontend/src/lib/diagram.ts` reads the selection and places the boxes, and `make-diagram.tsx` has the button and adds the result to the canvas.
- **A note is any selected text**, in a box or on its own. Arrows between two selected notes are sent even if they aren't selected. Freehand drawings are ignored.
- **A box keeps the "Slide 7" link** if its notes share one card and slide. With several, it only names the slides, because an Excalidraw element has one link.
- **dagre places the boxes**, with the same function as the map. The arrows are attached, so they follow a box that is moved.
- **The diagram goes to the right of the notes**, lower if something is in the way. It is one step to undo. The canvas moves to it, unless the user is typing or drawing. It isn't selected, because Excalidraw's style panel would open over it.
- **Cancel only stops waiting.** Django finishes, and the call still counts. Leaving the board does the same.
- Notes that ended up in no box are named in a message.
- A read-only board has no button.

## The sample board
An ordinary board with `is_sample` set, made from an invented PDF through the app itself. Its map isn't edited by hand, because it should show what the app really does.
- The PDF is `docs/sample/Bike share in Port Ellery.pdf`, printed from `bike-share.html` beside it. It has two problems on purpose, for the map to find: first-year trips are 712,000 on slide 8 and 790,000 on slide 9, and slide 11 has no evidence.
- `python manage.py set_sample <board_id>` makes a board the sample. It refuses a board whose map isn't ready.
- The previous sample goes back to being an ordinary board of its owner. Both changes are in one transaction, and the old one is cleared first, because Postgres checks the unique index on every statement.
- Close the board before running it. The sample refuses saves, so notes that weren't saved yet would be lost.
- `/sample` is its fixed address. It asks `GET /api/sample` for the ID, without a token, and then opens the ordinary board page.
- The home page calls `GET /api/health` when it opens, so Django starts waking while the visitor reads. That endpoint doesn't use the database.
- Signed-out visitors get it as the main button on the home page. There is no "Sign up" there or in the header, because a new account can't upload. Clerk's sign-in window can still create one.
- Render stops Django after 15 minutes without a visit, and waking it takes about a minute. After 5 seconds of loading, `frontend/src/components/waking-notice.tsx` explains the wait on `/sample`, on a board and on `/boards`.
- Keep its PDF small, about 300 KB. Anyone can download it, and there is no limit on requests.

## Sign-in
The browser sends Clerk's session token as `Authorization: Bearer <token>`. Django checks it in `users/authentication.py`, then finds or creates the user from `sub`.

- **Signature:** RS256 only, with Clerk's public keys from `CLERK_JWKS_URL`. The keys are cached for 5 minutes, so a key change in Clerk needs no update here.
- **Time:** `exp` and `nbf`, with 5 seconds of leeway.
- **Site:** `azp` must be in `CORS_ALLOWED_ORIGINS`.
- `exp`, `nbf`, `sub` and `azp` must all be present. Clerk allows a missing `azp`; we don't, because the only client is a browser app.
- A missing or bad token returns 401. If Clerk's keys can't be fetched, the API returns 503, so an outage doesn't look like being signed out.
- A bad token is rejected even on public endpoints. Send a valid one or none.
- Tokens are not checked with Clerk on each request, so one still works after sign-out until it expires.
- Next.js protects no routes. Client components get a fresh token for each request, and Django guards the data.
- Clerk production instances need a domain we own and don't work on `*.vercel.app` (checked December 2026). The free choice is the development instance, limited to 100 users. We use the development instance.

## Deployment
Django runs on Render's free plan and Next.js on Vercel's. Facts checked in December 2026.

`render.yaml` holds Render's settings, without the secrets.
- **Region:** Frankfurt, beside Neon. It can't be changed later.
- **Memory:** 512 MB and a tenth of a CPU, so there is one Gunicorn process with 4 threads.
- **Migrations run in the build command**, because the free plan has no pre-deploy command and no shell. The old version is still serving then, so a migration must not break it: add a column in one deploy, and remove an old one in a later deploy.
- **Commands such as `set_sample` run from a laptop**, with `DATABASE_URL` pointing at the live database.
- **Errors:** with `DEBUG` off, `settings.py` sends Django's own errors to Render's logs. By default they would be lost.
- `manage.py check --deploy` gives three warnings that we leave. Render already redirects HTTP to HTTPS, we use tokens and no cookies, and HSTS adds little to an API that only our site calls.
- A push to GitHub deploys both, even if tests fail. Run them first.

First deployment:
1. Render: New > Blueprint, and choose this repository. Fill in the values it asks for. Use `http://localhost:3000` as `CORS_ALLOWED_ORIGINS` for now. Don't add a payment card: without one, going over a free limit stops the service instead of costing money.
2. Open `/api/health` on the address Render gives. It should say `ok`.
3. Vercel: Add New > Project, choose this repository, and set the root directory to `frontend`. Add `NEXT_PUBLIC_API_URL` (Render's address, without a slash at the end) and the two Clerk keys. `NEXT_PUBLIC_` values are fixed when the site is built, so redeploy after changing one.
4. Render: change `CORS_ALLOWED_ORIGINS` to Vercel's address, with `https://` and no slash at the end. Vercel's preview deployments have other addresses, so they can't call Django.
5. Neon: make a branch for local work and put its connection string in `backend/.env`, so that local tests and migrations stay away from the live data.

Checked signed out on the live site on 27 December 2026: the sample opens, with its map and slides, and refuses changes.

Still to check there: the sample on an iPhone, the first visit after 15 idle minutes, and uploading a 30-page PDF. If reading a PDF blocks the health check for 60 seconds, Render restarts Django.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/boards` | List boards, without scenes, and whether the user can create one |
| `POST /api/boards` | Upload a PDF as `file` in a multipart form; creates the board, document and slides |
| `GET /api/boards/{id}` | Open a board |
| `PATCH /api/boards/{id}` | Rename |
| `DELETE /api/boards/{id}` | Delete the board, its document and its PDF |
| `PUT /api/boards/{id}/scene` | Autosave with a version check |
| `POST /api/boards/{id}/process` | Start or retry processing |
| `GET /api/boards/{id}/document` | Status for polling |
| `GET /api/boards/{id}/map` | Cards, links, figures and weak spots |
| `GET /api/boards/{id}/pdf-url` | Link to the PDF that works for 5 minutes |
| `POST /api/boards/{id}/diagram` | Turn selected notes into a diagram; saves nothing |
| `GET /api/sample` | The sample board's ID |

- Every request needs a verified Clerk token, except `GET /api/health`, `GET /api/sample` and `GET` requests for the sample board.
- `GET /api/boards` returns `can_create` and `boards`. They come together so that the page needs one request, which matters while Render wakes up.
- `GET /api/sample` returns `id`, or 404 if there is no sample.
- `POST /api/boards`, `/process` and `/diagram` return 403 to an account that isn't approved, whether or not the board exists.
- Someone else's board returns 404, not 403, with the same body as a missing one.
- Without a token, any board but the sample returns 401, whether or not it exists.
- The sample board rejects all writes with 403, even from its owner, and is left out of their board list.
- Saving a scene sends `scene` and `scene_version` (the version it was based on) and returns the new version.
- A scene must be an object with an `elements` list. Django doesn't check the elements, because Excalidraw owns that format.
- Request bodies are limited to 2 MB, not counting uploaded files. A larger scene returns 413. The figure is a starting point: test it with a large drawing.
- Slides are rendered with pdf.js and image export uses Excalidraw, both in the browser.
- Processing returns 200 with the document's `status` and `error_code`, also when it failed or another request is already working on it. A board without a PDF returns 404.
- `GET /api/boards/{id}/document` returns the same two fields, and changes nothing. It also returns 404 for a board without a PDF.
- `GET /api/boards/{id}/map` returns `cards`, `links` and `weak_spots`. Each card holds its figures, and slides are given by number. Links and weak spots refer to cards and figures by ID. It returns 409 until the map is ready.
- `POST /api/boards/{id}/diagram` takes `notes` (`id`, `text`) and `arrows` (`from_note`, `to_note`, `label`), and returns `nodes` and `links`. If Gemini fails or its answer is unusable, it returns 503 with a `detail` to show the user. The board doesn't need a PDF.
- `GET /api/boards/{id}/pdf-url` returns `url`. Django signs it without asking Neon, and the browser downloads the PDF straight from storage. Until it expires, anyone who has the link can open the PDF without signing in.

## Still open
- How good the diagrams are at the low thinking level. Two real calls on 24 December 2026 sent the same 6 notes and 1 arrow. The first (15 seconds) lost a box and every arrow, probably to the number check, so we changed the check and the prompt. The second (7 seconds) kept every note and drew 4 sensible arrows. On the sample's 7 notes and 2 arrows (27 December), it kept both arrows and added none, so the diagram is nearly a copy of the notes. Not tried with many notes.
- How well the real model copies figures and finds mismatches. The first real call (24 December 2026, 5 pages, 37 seconds) accepted our schema and made a good map, but that document had no figures. On the sample (26 December), all 35 figures matched their slides and it found both planted problems, but four labels had lost their closing bracket, which Django now adds.
- How long a 30-page PDF takes, against the 3-minute timeout
- The project's real daily quota for `gemini-helium`
