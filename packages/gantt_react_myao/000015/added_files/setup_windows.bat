@echo off
setlocal
rem ==============================================================================
rem Gantt - setup for Windows (creates backend\.venv)
rem
rem For company PCs (no uv, pip only):
rem 1. Find Python 3.14 (py -3.14, then python). Stop if 3.14 is not found
rem 2. Create backend\.venv. Reuse it if it already runs with Python 3.14;
rem    recreate it when broken or a different version (for example a venv made
rem    on a Mac). Only the contents of .venv are removed
rem 3. Upgrade pip and install backend\requirements-lock.txt (pinned to the same
rem    versions as uv.lock). requirements.txt is not used: it has lower bounds only
rem 4. Check that fastapi / uvicorn / sqlalchemy can be imported
rem
rem Usage: double-click setup_windows.bat. Safe to run many times.
rem   start_app.bat / start_dev.bat call it with /nopause (no pause at the end)
rem   If a company proxy is needed, configure pip first (pip.ini or HTTPS_PROXY)
rem This file is ASCII only: cmd reads .bat files in the console code page.
rem ==============================================================================

set "BACKEND_DIR=%~dp0backend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"
set "NOPAUSE="
if /i "%~1"=="/nopause" set "NOPAUSE=1"

cd /d "%BACKEND_DIR%" || goto :fail

rem --- Find Python 3.14 ---
set "PY_CMD="
py -3.14 -c "import sys" >nul 2>&1 && set "PY_CMD=py -3.14"
if not defined PY_CMD (
    python -c "import sys; sys.exit(0 if sys.version_info[:2] == (3, 14) else 1)" >nul 2>&1 && set "PY_CMD=python"
)
if not defined PY_CMD (
    echo [Setup] ERROR: Python 3.14 was not found. Install Python 3.14 and add it to PATH.
    goto :fail
)
for /f "delims=" %%v in ('%PY_CMD% -V 2^>^&1') do echo [Setup] Using %%v [%PY_CMD%]

rem --- Prepare backend\.venv ---
set "VENV_OK="
if exist "%VENV_PY%" (
    "%VENV_PY%" -c "import sys; sys.exit(0 if sys.version_info[:2] == (3, 14) else 1)" >nul 2>&1 && set "VENV_OK=1"
)
if defined VENV_OK (
    echo [Setup] Reusing backend\.venv
) else (
    echo [Setup] Creating backend\.venv ...
    %PY_CMD% -m venv --clear .venv || goto :fail
)

rem --- Install dependencies ---
echo [Setup] Upgrading pip ...
"%VENV_PY%" -m pip install --upgrade pip
echo [Setup] Installing backend\requirements-lock.txt ...
"%VENV_PY%" -m pip install -r requirements-lock.txt || goto :fail

echo [Setup] Verifying installation ...
"%VENV_PY%" -c "import fastapi, uvicorn, sqlalchemy, multipart, sys; print('[Setup] Python', sys.version.split()[0], '/ fastapi', fastapi.__version__, '/ sqlalchemy', sqlalchemy.__version__)" || goto :fail
echo [Setup] Verifying Windows authentication for Redmine (requests-negotiate-sspi, pywin32) ...
"%VENV_PY%" -c "from requests_negotiate_sspi import HttpNegotiateAuth; HttpNegotiateAuth(); print('[Setup] requests-negotiate-sspi OK')" || goto :fail

echo [Setup] Done. Start the app with start_app.bat or start_dev.bat.
if not defined NOPAUSE pause
exit /b 0

:fail
echo [Setup] Setup failed. See the messages above.
if not defined NOPAUSE pause
exit /b 1
