@echo off
setlocal

set "ROOT_DIR=%~dp0"
set "BACKEND_DIR=%ROOT_DIR%backend"

if not exist "%BACKEND_DIR%\venv\Scripts\python.exe" (
    echo Creating Python virtual environment in backend\venv...
    python -m venv "%BACKEND_DIR%\venv"
    if errorlevel 1 exit /b 1
    echo Installing backend dependencies...
    "%BACKEND_DIR%\venv\Scripts\python.exe" -m pip install -r "%BACKEND_DIR%\requirements.txt"
    if errorlevel 1 exit /b 1
)

cd /d "%BACKEND_DIR%"
echo Starting CivicPulse FastAPI backend on http://localhost:8000 ...
"%BACKEND_DIR%\venv\Scripts\python.exe" -m uvicorn main:app --reload --port 8000
