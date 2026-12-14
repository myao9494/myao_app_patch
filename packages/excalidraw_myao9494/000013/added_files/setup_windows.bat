@echo off
chcp 65001 > nul
setlocal EnableExtensions

REM ==============================================================================
REM Excalidraw - Windows setup (creates backend\.venv)
REM Keep this file ASCII-only: cmd.exe reads .bat files in the current code page
REM (cp932 or 65001) and misreads multi-byte text (comments run as commands).
REM
REM For company PCs (no uv, pip only):
REM 1. Find Python 3.14 (py -3.14, then python). Stop if 3.14 is missing.
REM 2. Create backend\.venv. Reuse it when it runs on Python 3.14; recreate it
REM    when it is broken or another version (e.g. a venv made on a Mac).
REM    Only the contents of .venv are removed.
REM 3. Upgrade pip and install backend\requirements-lock.txt (pinned versions).
REM 4. Check that fastapi / uvicorn / lzstring / multipart can be imported.
REM 5. Check Windows authentication for the WIP board
REM    (requests-negotiate-sspi / pywin32).
REM
REM Usage: double-click setup_windows.bat. Safe to run many times.
REM   start_servers.bat calls it with /nopause (does not stop at the end).
REM   Behind a company proxy, configure pip first (pip.ini or HTTPS_PROXY).
REM ==============================================================================

set "BACKEND_DIR=%~dp0backend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"
set "NOPAUSE="
if /i "%~1"=="/nopause" set "NOPAUSE=1"

cd /d "%BACKEND_DIR%" || goto :fail

REM --- Find Python 3.14 ---
set "PY_CMD="
py -3.14 -c "import sys" > nul 2>&1 && set "PY_CMD=py -3.14"
if not defined PY_CMD (
  python -c "import sys; sys.exit(0 if sys.version_info[:2] == (3, 14) else 1)" > nul 2>&1 && set "PY_CMD=python"
)
if not defined PY_CMD (
  echo Error: Python 3.14 was not found. Install Python 3.14 and add it to PATH.
  goto :fail
)
for /f "delims=" %%V in ('%PY_CMD% -V 2^>^&1') do echo Python: %%V [%PY_CMD%]

REM --- Prepare backend\.venv ---
set "VENV_OK="
if exist "%VENV_PY%" (
  "%VENV_PY%" -c "import sys; sys.exit(0 if sys.version_info[:2] == (3, 14) else 1)" > nul 2>&1 && set "VENV_OK=1"
)
if defined VENV_OK (
  echo Using the existing backend\.venv.
) else (
  echo Creating backend\.venv ...
  %PY_CMD% -m venv --clear .venv || goto :fail
)

REM --- Install packages ---
echo Upgrading pip ...
"%VENV_PY%" -m pip install --upgrade pip
echo Installing backend\requirements-lock.txt ...
"%VENV_PY%" -m pip install -r requirements-lock.txt || goto :fail

"%VENV_PY%" -c "import fastapi, uvicorn, lzstring, multipart, sys; print('Python', sys.version.split()[0], '/ fastapi', fastapi.__version__)" || goto :fail
REM Without this, the WIP board talks to Redmine without Windows authentication and gets 401, so stop here
"%VENV_PY%" -c "from requests_negotiate_sspi import HttpNegotiateAuth; HttpNegotiateAuth(); print('requests-negotiate-sspi OK')" || goto :fail

echo Setup finished. Start the server with start_servers.bat.
if not defined NOPAUSE pause
exit /b 0

:fail
echo Error: setup failed. Check the messages above.
if not defined NOPAUSE pause
exit /b 1
