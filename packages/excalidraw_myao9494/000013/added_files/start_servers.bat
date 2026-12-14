@echo off
chcp 65001 > nul
setlocal EnableExtensions

REM Excalidraw - start the server (Windows)
REM One backend server serves both the API and the frontend (PWA).
REM Keep this file ASCII-only: cmd.exe reads .bat files in the current code page
REM (cp932 or 65001) and misreads multi-byte text (comments run as commands).

echo === Starting the Excalidraw server ===

REM Move to the project folder
cd /d %~dp0
set "ROOT_DIR=%CD%"

REM Always build the frontend when possible, so changes are never forgotten.
REM Without npm or node_modules (company PCs that cannot build),
REM serve the prebuilt dist\ that is tracked by git.
set "CAN_BUILD="
where npm > nul 2>&1
if not errorlevel 1 if exist "%ROOT_DIR%\node_modules\" set "CAN_BUILD=1"

if not defined CAN_BUILD goto use_existing_dist

REM Vite empties the output folder first. Building straight into dist\ can leave it
REM half empty (404) when a locked file (sync tools, antivirus) breaks the build.
REM Build into a temporary folder and copy to dist\ only on success.
echo Building the frontend ...
call npm run build -- --outDir .dist_build --emptyOutDir
if errorlevel 1 (
  echo Warning: the build failed. Using the existing dist\ instead.
  goto use_existing_dist
)

REM robocopy fails at exit code 8 or higher. Locked files are retried after a wait.
robocopy "%ROOT_DIR%\.dist_build" "%ROOT_DIR%\dist" /MIR /R:10 /W:1 /NFL /NDL /NJH /NJS /NP > nul
if errorlevel 8 (
  echo Error: could not copy the build to dist\. Close apps that have files in dist\ open, then run this again.
  echo To go back to the dist\ tracked by git: git checkout -- dist
  pause
  exit /b 1
)
rmdir /s /q "%ROOT_DIR%\.dist_build" > nul 2>&1
goto dist_ready

:use_existing_dist
if not exist "%ROOT_DIR%\dist\index.html" (
  echo Error: the prebuilt dist\index.html was not found.
  pause
  exit /b 1
)
if not defined CAN_BUILD echo npm or node_modules was not found. Using the existing dist\ prebuilt files.

:dist_ready

REM After a successful build, stop the process that listens on port 3001
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":3001 " ^| findstr "LISTENING"') do (
  echo Stopping the process on port 3001 ^(PID: %%P^) ...
  taskkill /PID %%P /T /F > nul 2>&1
)

REM Wait until the port is free (up to 5 seconds)
REM Wait 1 second with ping. timeout ends at once without standard input (started from Myao Control).
for /L %%I in (1,1,5) do (
  set "PORT_STILL_USED="
  for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":3001 " ^| findstr "LISTENING"') do set "PORT_STILL_USED=%%P"
  if not defined PORT_STILL_USED goto port_free
  ping -n 2 127.0.0.1 > nul
)
echo Error: port 3001 could not be freed.
pause
exit /b 1

:port_free

REM Start only with the Python in backend\.venv. Create it with setup_windows.bat when missing.
set "PYTHON_EXE=%ROOT_DIR%\backend\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
  echo backend\.venv was not found. Running setup_windows.bat ...
  call "%ROOT_DIR%\setup_windows.bat" /nopause
)
REM An older venv may lack the Windows authentication package. Run the setup again then.
if exist "%PYTHON_EXE%" (
  "%PYTHON_EXE%" -c "import requests_negotiate_sspi" > nul 2>&1
  if errorlevel 1 (
    echo The Windows authentication package is missing. Running setup_windows.bat ...
    call "%ROOT_DIR%\setup_windows.bat" /nopause
  )
)

REM Check Python and the required modules before starting
"%PYTHON_EXE%" -c "import fastapi, uvicorn, lzstring, multipart" > nul 2>&1
if errorlevel 1 (
  echo Error: could not check the Python in backend\.venv or its required modules.
  echo Run setup_windows.bat, then start again.
  echo Python used: "%PYTHON_EXE%"
  pause
  exit /b 1
)

echo Starting the server ... (port 3001)
echo App: http://localhost:3001
echo Backend API: http://localhost:3001/api/
echo PWA: the backend serves the frontend
echo To stop, close this window or press Ctrl+C
echo.

REM The server runs in this window (no extra window).
REM A Windows PowerShell behind this window checks the HTTP response and reports when ready (up to 30 seconds).
start "" /b powershell.exe -NoProfile -NonInteractive -Command "for ($i = 0; $i -lt 30; $i++) { try { $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3001/' -TimeoutSec 2; if ($response.StatusCode -eq 200) { Write-Host ''; Write-Host '=== Server is ready: http://localhost:3001 ==='; exit 0 } } catch { }; Start-Sleep -Seconds 1 }; Write-Host 'Error: the server did not respond within 30 seconds.'; exit 1"

REM Quoted so that a project path with spaces also works
cd /d "%ROOT_DIR%\backend"
"%PYTHON_EXE%" -m uvicorn main:app --host 0.0.0.0 --port 3001

echo.
echo The server stopped.
pause
