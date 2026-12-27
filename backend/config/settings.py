"""Post4Planet settings. All deployment-specific values come from the environment."""
from pathlib import Path
import os
import secrets
import sys

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BASE_DIR.parent
load_dotenv(REPO_DIR / ".env")


def env_bool(name, default=False):
    return os.environ.get(name, str(default)).lower() in {"1", "true", "yes", "on"}


DEBUG = env_bool("DJANGO_DEBUG", False)
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    # Fail closed in production. An ephemeral key is acceptable only for development, tests and image builds.
    if not (DEBUG or env_bool("ALLOW_EPHEMERAL_SECRET_KEY") or "pytest" in sys.modules):
        raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is false")
    SECRET_KEY = secrets.token_urlsafe(50)

ALLOWED_HOSTS = [h.strip() for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,testserver").split(",") if h.strip()]
CSRF_TRUSTED_ORIGINS = [o.strip() for o in os.environ.get("DJANGO_CSRF_TRUSTED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000").split(",") if o.strip()]

PRODUCT_NAME = "Post4Planet"
PRODUCT_CODE = "p4p"
RESEARCH_SOURCE = REPO_DIR / "research"

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "apps.core",
    "apps.accounts",
    "apps.evidence",
    "apps.operations",
    "apps.esg",
    "apps.finance",
    "apps.decisions",
    "apps.delivery",
    "apps.impact",
    "apps.care",
    "apps.network",
    "apps.brsr",
    "apps.fleet",
    "apps.resilience",
    "apps.research",
    "apps.assistant",
    "apps.reports",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "apps.core.demo.DemoGuardMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.middleware.SecurityHeadersMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    }
]

DATABASES = {
    "default": dj_database_url.config(
        default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}", conn_max_age=int(os.environ.get("DB_CONN_MAX_AGE", "60"))
    )
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 10}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en"
TIME_ZONE = os.environ.get("TIME_ZONE", "Asia/Kolkata")
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
WEB_DIST = Path(os.environ.get("WEB_DIST", REPO_DIR / "web" / "dist"))
STATICFILES_DIRS = [p for p in [WEB_DIST / "assets"] if p.exists()]
WHITENOISE_ROOT = WEB_DIST if WEB_DIST.exists() else None

# Evidence storage. Originals are private: they are only served through authorised API views.
MEDIA_ROOT = Path(os.environ.get("EVIDENCE_ROOT", BASE_DIR / "private_storage"))
STORAGES = {
    "default": {"BACKEND": os.environ.get("EVIDENCE_STORAGE_BACKEND", "django.core.files.storage.FileSystemStorage")},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedStaticFilesStorage"},
}
EVIDENCE_MAX_BYTES = int(os.environ.get("EVIDENCE_MAX_BYTES", str(15 * 1024 * 1024)))
DATA_UPLOAD_MAX_MEMORY_SIZE = EVIDENCE_MAX_BYTES + 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
EVIDENCE_RETENTION_DAYS = int(os.environ.get("EVIDENCE_RETENTION_DAYS", "30"))
OCR_ENABLED = env_bool("OCR_ENABLED", True)

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_AGE = int(os.environ.get("SESSION_COOKIE_AGE", str(60 * 60 * 12)))
CSRF_COOKIE_SAMESITE = "Lax"
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
if not DEBUG and env_bool("DJANGO_SECURE_COOKIES", True):
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_HSTS_SECONDS = int(os.environ.get("SECURE_HSTS_SECONDS", "0"))
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", False)

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "apps.accounts.authentication.BearerTokenAuthentication",
        "apps.accounts.authentication.CsrfSessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.Pagination",
    "PAGE_SIZE": 50,
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.ScopedRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {
        "auth": os.environ.get("THROTTLE_AUTH", "20/min"),
        "upload": os.environ.get("THROTTLE_UPLOAD", "60/min"),
        "assistant": os.environ.get("THROTTLE_ASSISTANT", "30/min"),
        "public": os.environ.get("THROTTLE_PUBLIC", "60/min"),
    },
    "EXCEPTION_HANDLER": "apps.core.exceptions.handler",
    "URL_FORMAT_OVERRIDE": None,  # ?format=csv|pdf selects export formats in our own views
}

CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}

# Optional assistant provider. Core workflows never depend on it.
ASSISTANT_PROVIDER = os.environ.get("ASSISTANT_PROVIDER", "")  # "" | "openai_compatible" | "anthropic"
ASSISTANT_API_BASE = os.environ.get("ASSISTANT_API_BASE", "")
ASSISTANT_API_KEY = os.environ.get("ASSISTANT_API_KEY", "")
ASSISTANT_MODEL = os.environ.get("ASSISTANT_MODEL", "")

# Public sample workspace. Off unless explicitly enabled (or in DEBUG). When enabled outside DEBUG it is
# read-only by default; see apps/core/demo.py for the sandbox limits.
DEMO_WORKSPACE_ENABLED = env_bool("DEMO_WORKSPACE_ENABLED", DEBUG)
DEMO_READ_ONLY = env_bool("DEMO_READ_ONLY", not DEBUG)
DEMO_UPLOAD_MAX_BYTES = int(os.environ.get("DEMO_UPLOAD_MAX_BYTES", 2 * 1024 * 1024))
DEMO_MAX_EVIDENCE_FILES = int(os.environ.get("DEMO_MAX_EVIDENCE_FILES", 400))
DEMO_WRITES_PER_HOUR = int(os.environ.get("DEMO_WRITES_PER_HOUR", 600))
DEMO_SESSION_SECONDS = int(os.environ.get("DEMO_SESSION_SECONDS", 2 * 3600))
# Rebuild the sample from scratch (records and stored files) once it is this many hours old; 0 disables.
DEMO_RESET_HOURS = int(os.environ.get("DEMO_RESET_HOURS", 0))

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {"redact": {"()": "apps.core.logging.RedactFilter"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "filters": ["redact"]}},
    "root": {"handlers": ["console"], "level": os.environ.get("LOG_LEVEL", "INFO")},
    "loggers": {"RapidOCR": {"level": "WARNING"}},
}
