# Deckmap

Upload a PDF and take notes on a freeform canvas, beside an AI-generated map of how the document fits together.

In progress. So far: project setup, the user and board tables, and sign-in.

- `frontend/`: Next.js, TypeScript, Tailwind, shadcn/ui
- `backend/`: Django REST Framework, Postgres on Neon

## Run it locally

You need Python 3.12 or newer, Node 22, a Neon database and a Clerk application.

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

Copy `.env.example` to `.env`. Set `SECRET_KEY` to the string that command printed, `DATABASE_URL` to your Neon connection string and `CLERK_JWKS_URL` to the JWKS URL on Clerk's API keys page. For uploads, create a private bucket in Neon Object Storage and fill in the `AWS_` values and `STORAGE_BUCKET`. For maps, create a Gemini API key in Google AI Studio, in a project without billing, and set `GEMINI_API_KEY`. After you first sign in, add your Clerk user ID to `AI_ALLOWED_USERS` and restart Django: only the accounts listed there can upload. Then:

```
python manage.py migrate
python manage.py test
python manage.py runserver
```

### Frontend

In a second terminal, from `frontend/`, copy `.env.example` to `.env.local` and add the two keys from Clerk's API keys page. Then:

```
npm install
npm run dev
```

Open http://localhost:3000. It should say "API connected", then "API connected, signed in" once you sign in. Use `localhost`, not `127.0.0.1`: Django only accepts tokens from the sites in `CORS_ALLOWED_ORIGINS`.
