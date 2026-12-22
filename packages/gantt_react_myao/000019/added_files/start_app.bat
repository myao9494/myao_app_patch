@echo off
setlocal

:: Define ports
set BACKEND_PORT=8000

:: ---------------------------------------------------------
:: 0. Python: backend\.venv only (created by setup_windows.bat, no uv needed)
:: ---------------------------------------------------------
cd /d "%~dp0"
set "PYTHON_EXE=%~dp0backend\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
    echo backend\.venv was not found. Running setup_windows.bat ...
    call "%~dp0setup_windows.bat" /nopause
)
:: Windows authentication for the company Redmine (requests-negotiate-sspi) was added later.
:: An existing backend\.venv may not have it yet, so run setup_windows.bat once to install it.
if exist "%PYTHON_EXE%" (
    "%PYTHON_EXE%" -c "import requests_negotiate_sspi" >nul 2>&1 || (
        echo backend\.venv does not have requests-negotiate-sspi yet. Running setup_windows.bat ...
        call "%~dp0setup_windows.bat" /nopause
    )
)
if not exist "%PYTHON_EXE%" (
    echo Failed to prepare backend\.venv. Run setup_windows.bat and check the messages.
    pause
    exit /b 1
)

echo Starting Gantt Chart Application...
echo.

:: ---------------------------------------------------------
:: 1. Cleanup existing processes on ports
:: ---------------------------------------------------------

:: Function-like block to kill process on a specific port
:: Only LISTENING lines. Without it, every process that merely connects to the port
:: (the browser, Myao Control checking the server state) would be killed too.
:: /T also stops the --reload worker process of start_dev.bat.
echo Checking port %BACKEND_PORT%...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :%BACKEND_PORT% ^| findstr LISTENING') do (
    if not "%%a"=="0" (
        echo Killing process on port %BACKEND_PORT% ^(PID: %%a^)...
        taskkill /F /T /PID %%a >nul 2>&1
    )
)

echo.
echo cleanup complete.
echo.

:: ---------------------------------------------------------
:: 2. Start Backend in this window (no extra window)
:: ---------------------------------------------------------
echo Starting Backend...
echo Access URL: http://localhost:%BACKEND_PORT%
echo Close this window or press Ctrl+C to stop the server.
echo.
cd backend
"%PYTHON_EXE%" -m uvicorn main:app --host 0.0.0.0 --port %BACKEND_PORT%
cd ..

echo.
echo The server stopped.
pause
