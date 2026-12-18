# CivicPulse

CivicPulse is a civic problem intelligence web application where multiple citizen complaints about the same real-world problem are merged into one trackable issue.

Demo city: **Kolhapur, Maharashtra** (`lat: 16.705`, `lng: 74.243`).

## Repository Layout

- `backend/` — Python FastAPI + SQLite backend serving `http://localhost:8000` (API base: `http://localhost:8000/api`)
- `frontend/` — React + Vite frontend running on `http://localhost:5173` (exported from Google AI Studio)
- `API_CONTRACT.md` — Source-of-truth API specification for Milestone 0
- `run_dev.bat` — Windows development script to start the FastAPI backend on port `8000` with `--reload`

## Environment Configuration

Copy `.env.example` to `.env` in the repo root (or `backend/.env`) and adjust as needed:

- `CORS_ORIGINS` — Defaults to `http://localhost:5173,http://127.0.0.1:5173,*` in dev mode
- `PUBLIC_BASE_URL` — Defaults to `http://localhost:8000` (used for absolute `image_url` and `cover_image_url`)
- `JWT_SECRET` — Secret used to sign Bearer JWT tokens
- `DATABASE_PATH` — SQLite file path (auto-created and seeded on startup if empty)
- `UPLOAD_DIR` — Local directory for uploaded report photos

## Running the Backend (Windows)

```bat
run_dev.bat
```

Or manually:

```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Verify:

```powershell
curl http://localhost:8000/health
curl http://localhost:8000/api/issues
```
