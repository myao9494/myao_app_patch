@echo off
setlocal

rem Windows launcher for Local Fulltext Search.
rem Stops the process listening on the configured port, then starts backend/run.py.
rem This file is ASCII only: cmd reads .bat files in the console code page.

set "APP_ROOT=%~dp0"
set "BACKEND_DIR=%APP_ROOT%backend"
set "SEARCH_APP_HOST=127.0.0.1"
if "%SEARCH_APP_PORT%"=="" set "SEARCH_APP_PORT=8079"
set "SEARCH_APP_LAUNCHER_AUTOSTART=1"

echo [Local Fulltext Search] Checking port %SEARCH_APP_PORT%...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $listeners = @(Get-NetTCPConnection -LocalPort ([int]$env:SEARCH_APP_PORT) -State Listen -ErrorAction SilentlyContinue); $processIds = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique); foreach ($processId in $processIds) { if ($processId -and $processId -ne $PID) { $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue; if ($proc) { Write-Host ('[Local Fulltext Search] Stop PID {0}: {1}' -f $processId, $proc.ProcessName); Stop-Process -Id $processId -Force -ErrorAction Stop } } }; $launchers = @(Get-Process -Name 'LocalSearchLauncher' -ErrorAction SilentlyContinue); foreach ($launcher in $launchers) { Write-Host ('[Local Fulltext Search] Stop old WPF launcher PID {0}' -f $launcher.Id); Stop-Process -Id $launcher.Id -Force -ErrorAction Stop }; exit 0 } catch { Write-Error ('[Local Fulltext Search] Process cleanup failed: ' + $_.Exception.Message); exit 1 }"

if errorlevel 1 (
  echo [Local Fulltext Search] Failed to check or release the port.
  pause
  exit /b 1
)

if not exist "%BACKEND_DIR%\run.py" (
  echo [Local Fulltext Search] backend\run.py was not found: "%BACKEND_DIR%"
  pause
  exit /b 1
)

rem Use only backend\.venv (never the system python). Create it with setup_windows.bat if missing
set "PYTHON_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
  echo [Local Fulltext Search] backend\.venv was not found. Running setup_windows.bat ...
  call "%APP_ROOT%setup_windows.bat" /nopause
)
if not exist "%PYTHON_EXE%" (
  echo [Local Fulltext Search] Failed to prepare backend\.venv. Run setup_windows.bat and check the messages.
  pause
  exit /b 1
)

cd /d "%BACKEND_DIR%"

rem Show which device (GPU or CPU) will be used
"%PYTHON_EXE%" -c "import torch; print('[Local Fulltext Search] Execution Device: ' + ('NVIDIA GPU (' + torch.cuda.get_device_name(0) + ')' if torch.cuda.is_available() else 'CPU'))" 2>nul

echo [Local Fulltext Search] Starting http://127.0.0.1:%SEARCH_APP_PORT%/
echo [Local Fulltext Search] External Open hub expected at http://127.0.0.1:8001/
"%PYTHON_EXE%" run.py


echo.
echo [Local Fulltext Search] Stopped.
pause

