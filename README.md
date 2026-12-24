# Deckmap

Upload a PDF and take notes on a freeform canvas, beside an AI-generated map of how the document fits together.

In progress. So far: project setup, and the user and board tables.

- `frontend/`: Next.js, TypeScript, Tailwind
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

Copy `.env.example` to `.env`. Set `SECRET_KEY` to the string that command printed, `DATABASE_URL` to your Neon connection string and `CLERK_JWKS_URL` to the JWKS URL on Clerk's API keys page. Then:

```
python manage.py migrate
python manage.py test
python manage.py runserver
```

### Frontend

In a second terminal, from `frontend/`, copy `.env.example` to `.env.local`. Then:

```
npm install
npm run dev
```

Open http://localhost:3000. It should say "API connected".
