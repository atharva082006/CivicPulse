"""ASGI entry point so `uvicorn main:app --reload --port 8000` works from backend/."""

from app.main import app

__all__ = ["app"]
