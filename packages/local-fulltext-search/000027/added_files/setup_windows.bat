@echo off
setlocal
rem ==============================================================================
rem Local Fulltext Search - setup for Windows (creates backend\.venv)
rem
rem For company PCs and other plain PCs (no uv, pip only):
rem 1. Find Python 3.14 (py -3.14, then python). Stop if 3.14 is not found
rem 2. Create backend\.venv. Reuse it if it already runs with Python 3.14;
rem    recreate it when broken or a different version (for example an old 3.12 venv).
rem    Only the contents of .venv are removed
rem 3. Upgrade pip and install the pinned backend\requirements-lock.txt
rem    With /cuda, install requirements-cuda.txt (CUDA 12.6 torch + the same pins)
rem 4. Check that the main packages can be imported
rem
rem Usage: double-click setup_windows.bat. Safe to run many times.
rem   PCs with a GPU (CUDA) use setup_windows_cuda.bat (= setup_windows.bat /cuda)
rem   start_windows.bat calls it with /nopause (no pause at the end)
rem   If a company proxy is needed, configure pip first (pip.ini or HTTPS_PROXY)
rem After that, start the app with start_windows.bat
rem This file is ASCII only: cmd reads .bat files in the console code page.
rem ==============================================================================

set "APP_ROOT=%~dp0"
set "BACKEND_DIR=%APP_ROOT%backend"
set "VENV_PY=%BACKEND_DIR%\.venv\Scripts\python.exe"
set "REQ_FILE=requirements-lock.txt"
set "NOPAUSE="
for %%A in (%*) do (
    if /i "%%~A"=="/nopause" set "NOPAUSE=1"
    if /i "%%~A"=="/cuda" set "REQ_FILE=requirements-cuda.txt"
)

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
echo [Setup] Installing backend\%REQ_FILE% ...
"%VENV_PY%" -m pip install -r "%REQ_FILE%" || goto :fail

echo [Setup] Verifying installation ...
"%VENV_PY%" -c "import fastapi, uvicorn, faiss, fugashi, sentence_transformers, torch, sys; print('[Setup] Python', sys.version.split()[0], '/ torch', torch.__version__)" || goto :fail

echo [Setup] Setup completed. Start the application with start_windows.bat
if not defined NOPAUSE pause
exit /b 0

:fail
echo [Setup] Setup failed. See the messages above.
if not defined NOPAUSE pause
exit /b 1
