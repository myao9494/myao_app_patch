@echo off
setlocal

REM ============================================================================
REM File Manager - start script for development (Windows)
REM   Backend : FastAPI on FILE_MANAGER_PORT (default 8001)
REM   Frontend: Vite dev server on 5173 (proxies /api to FILE_MANAGER_PORT)
REM Only this app's previous servers are stopped (scripts\stop_own_server.ps1).
REM If another program uses the port, nothing is stopped and the script ends.
REM   Example: run "set FILE_MANAGER_PORT=8011" first, then start.bat
REM This file is ASCII only: cmd reads .bat files in the console code page.
REM ============================================================================

if not defined FILE_MANAGER_PORT set "FILE_MANAGER_PORT=8001"
set "BACKEND_PORT=%FILE_MANAGER_PORT%"
set "FRONTEND_PORT=5173"
set "STOP_OWN=powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop_own_server.ps1""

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

echo Stopping this app's previous servers...
%STOP_OWN% -Port %BACKEND_PORT% -Marker "%~dp0backend"
if errorlevel 1 goto :port_busy
%STOP_OWN% -Port %FRONTEND_PORT% -Marker "%~dp0frontend"
if errorlevel 1 goto :port_busy

echo Starting Backend server (Port %BACKEND_PORT%)...
start "File Manager Backend" cmd /c "cd /d %~dp0backend && "%PYTHON_EXE%" -m uvicorn --app-dir %~dp0backend app.main:app --reload --port %BACKEND_PORT%"

echo Starting Frontend server (Port %FRONTEND_PORT%)...
cd /d "%~dp0frontend"
echo Building Frontend...
call npm run build
start "File Manager Frontend" cmd /c "npm run dev"
cd /d "%~dp0"

echo Servers are starting up.
echo Backend: http://localhost:%BACKEND_PORT%
echo Frontend: http://localhost:%FRONTEND_PORT%

pause
exit /b 0

:port_busy
echo The port is used by another program. Nothing was started.
echo Set FILE_MANAGER_PORT to a free port, for example: set FILE_MANAGER_PORT=8011
pause
exit /b 1
