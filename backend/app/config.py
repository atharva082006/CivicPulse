"""Runtime configuration loaded from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent

# Load root .env first, then backend/.env if present (without overriding real env vars)
load_dotenv(REPO_ROOT / ".env", override=False)
load_dotenv(BACKEND_DIR / ".env", override=False)


def _resolve_path(raw: str, default_name: str) -> Path:
    value = raw.strip() or default_name
    path = Path(value)
    if not path.is_absolute():
        path = BACKEND_DIR / path
    return path.resolve()


def _parse_cors_origins(raw: str, is_dev: bool) -> list[str]:
    items = [item.strip() for item in raw.split(",") if item.strip()]
    if items:
        return items
    defaults = ["http://localhost:5173", "http://127.0.0.1:5173"]
    if is_dev:
        defaults.append("*")
    return defaults


@dataclass(frozen=True)
class Settings:
    env: str
    is_dev: bool
    cors_origins: list[str]
    public_base_url: str
    jwt_secret: str
    database_path: Path
    upload_dir: Path
    static_dir: Path


def get_settings() -> Settings:
    env = os.getenv("ENV", "development").strip().lower() or "development"
    is_dev = env in {"dev", "development", "local"}
    cors_origins = _parse_cors_origins(os.getenv("CORS_ORIGINS", ""), is_dev)
    public_base_url = os.getenv("PUBLIC_BASE_URL", "http://localhost:8000").strip().rstrip("/")
    if not public_base_url:
        public_base_url = "http://localhost:8000"

    jwt_secret = (
        os.getenv("JWT_SECRET", "").strip()
        or os.getenv("CIVICPULSE_JWT_SECRET", "").strip()
        or "civicpulse-dev-secret-key-kolhapur-2026"
    )
    database_path = _resolve_path(os.getenv("DATABASE_PATH", ""), "civicpulse.db")
    upload_dir = _resolve_path(os.getenv("UPLOAD_DIR", ""), "uploads")
    static_dir = (BACKEND_DIR / "static").resolve()

    return Settings(
        env=env,
        is_dev=is_dev,
        cors_origins=cors_origins,
        public_base_url=public_base_url,
        jwt_secret=jwt_secret,
        database_path=database_path,
        upload_dir=upload_dir,
        static_dir=static_dir,
    )


settings = get_settings()


def build_public_url(path_or_url: str | None) -> str | None:
    """Convert a relative media path (e.g. /uploads/x.jpg) into an absolute URL."""
    if not path_or_url:
        return None
    cleaned = path_or_url.strip()
    if not cleaned:
        return None
    if cleaned.startswith("http://") or cleaned.startswith("https://"):
        return cleaned
    if not cleaned.startswith("/"):
        cleaned = f"/{cleaned}"
    return f"{settings.public_base_url}{cleaned}"
