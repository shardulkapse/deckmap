"""
Settings for the Deckmap API.

Anything secret, or different between your laptop and Render, comes from
environment variables. Locally they are read from backend/.env.
"""

from pathlib import Path

import environ

BASE_DIR = Path(__file__).resolve().parent.parent

env = environ.Env()
environ.Env.read_env(BASE_DIR / ".env")

# There are no defaults for these, so a missing value stops the app at
# startup instead of letting it run with an unsafe or wrong setting.
SECRET_KEY = env("SECRET_KEY")
DATABASES = {"default": env.db("DATABASE_URL")}
CLERK_JWKS_URL = env("CLERK_JWKS_URL")
AWS_ENDPOINT_URL_S3 = env("AWS_ENDPOINT_URL_S3")
AWS_ACCESS_KEY_ID = env("AWS_ACCESS_KEY_ID")
AWS_SECRET_ACCESS_KEY = env("AWS_SECRET_ACCESS_KEY")
AWS_REGION = env("AWS_REGION")
STORAGE_BUCKET = env("STORAGE_BUCKET")
GEMINI_API_KEY = env("GEMINI_API_KEY")

# Off unless switched on: debug pages expose settings and source code.
DEBUG = env.bool("DEBUG", default=False)
ALLOWED_HOSTS = env.list("ALLOWED_HOSTS", default=[])

# Clerk user IDs that may upload PDFs and use the AI. Google's free tier can't serve
# users in the UK, the EEA or Switzerland, so nobody can unless listed.
AI_ALLOWED_USERS = env.list("AI_ALLOWED_USERS", default=[])

if not DEBUG:
    # Without this, Django's own errors, such as the reason for a 500, are only emailed to
    # admins, and there are none. Render keeps what is printed.
    LOGGING = {
        "version": 1,
        "disable_existing_loggers": False,
        "handlers": {"console": {"class": "logging.StreamHandler"}},
        "loggers": {"django": {"handlers": ["console"], "level": "ERROR"}},
    }

# Reuse a connection for up to a minute rather than opening one per request.
# Neon closes connections when it sleeps, so check each one before reusing it.
DATABASES["default"]["CONN_MAX_AGE"] = 60
DATABASES["default"]["CONN_HEALTH_CHECKS"] = True

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "corsheaders",
    "rest_framework",
    "users",
    "boards",
]

# No sessions, messages or admin: Clerk handles sign-in and this is only an API.
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    # Must come before CommonMiddleware so that every response gets CORS headers.
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

# Must be set before the first migration. Other tables point at the user table,
# so changing it later means rebuilding those foreign keys by hand.
AUTH_USER_MODEL = "users.User"

# Our frontends. The token check also only accepts tokens issued to these sites.
CORS_ALLOWED_ORIGINS = env.list("CORS_ALLOWED_ORIGINS", default=[])

REST_FRAMEWORK = {
    # Every endpoint is private unless its view says otherwise.
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_AUTHENTICATION_CLASSES": ["users.authentication.ClerkAuthentication"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}

# 2 MB, mainly for autosaved canvases. Uploaded files don't count towards it:
# boards/pdf.py has their limit.
DATA_UPLOAD_MAX_MEMORY_SIZE = 2 * 1024 * 1024

LANGUAGE_CODE = "en-gb"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True
