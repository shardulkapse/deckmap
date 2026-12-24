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

# There are no defaults for these two, so a missing value stops the app at
# startup instead of letting it run with an unsafe or wrong setting.
SECRET_KEY = env("SECRET_KEY")
DATABASES = {"default": env.db("DATABASE_URL")}

# Off unless switched on: debug pages expose settings and source code.
DEBUG = env.bool("DEBUG", default=False)
ALLOWED_HOSTS = env.list("ALLOWED_HOSTS", default=[])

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

CORS_ALLOWED_ORIGINS = env.list("CORS_ALLOWED_ORIGINS", default=[])

REST_FRAMEWORK = {
    # Every endpoint is private unless its view says otherwise.
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    # Empty for now. The Clerk token check goes here next.
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}

LANGUAGE_CODE = "en-gb"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True
