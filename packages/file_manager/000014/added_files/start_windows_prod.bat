@echo off
setlocal

REM ============================================================================
REM File Manager - start script for production on Windows
REM backend/app/main.py serves frontend/dist on a single port.
REM   Port: FILE_MANAGER_PORT (default 8001). Example: set FILE_MANAGER_PORT=8011
REM Only this app's previous server is stopped (scripts\stop_own_server.ps1).
REM If another program uses the port, nothing is stopped and the script ends.
REM This file is ASCII only: cmd reads .bat files in the console code page.
REM ============================================================================

if not defined FILE_MANAGER_PORT set "FILE_MANAGER_PORT=8001"
set "BACKEND_PORT=%FILE_MANAGER_PORT%"

REM The backend runs with backend\.venv. Create it with setup_windows.bat if missing.
set "PYTHON_EXE=%~dp0backend\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
    echo backend\.venv was not found. Running setup_windows.bat ...
    call "%~dp0setup_windows.bat" /nopause
)
if not exist "%PYTHON_EXE%" (
    echo Failed to prepare backend\.venv. Run setup_windows.bat and check the messages.
    pause
    exit /b 1
)

echo Stopping this app's previous server...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop_own_server.ps1" -Port %BACKEND_PORT% -Marker "%~dp0backend"
if errorlevel 1 (
    echo Port %BACKEND_PORT% is used by another program. Nothing was started.
    echo Set FILE_MANAGER_PORT to a free port, for example: set FILE_MANAGER_PORT=8011
    pause
    exit /b 1
)

REM Check the frontend\dist folder
if not exist "%~dp0frontend\dist" (
    echo Error: frontend/dist folder not found. Please run 'npm run build' in frontend directory first.
    pause
    exit /b 1
)

REM The server runs in this window (no other window is opened)
echo Starting Backend server (Port %BACKEND_PORT%)...
echo App:         http://localhost:%BACKEND_PORT%
echo Backend API: http://localhost:%BACKEND_PORT%/api
echo Close this window or press Ctrl+C to stop the server.
echo.
cd /d "%~dp0backend"
"%PYTHON_EXE%" -m uvicorn --app-dir "%~dp0backend" app.main:app --host 0.0.0.0 --port %BACKEND_PORT% --workers 1 --log-level info

echo.
echo The server stopped.
pause
