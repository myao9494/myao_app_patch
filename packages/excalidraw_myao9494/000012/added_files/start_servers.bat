@echo off
chcp 65001 > nul
setlocal EnableExtensions

REM サーバー一括起動スクリプト（Windows用）
REM バックエンドサーバー1つでAPI＋フロントエンド（PWA）を配信

echo === Excalidraw サーバーの起動を開始します ===

REM プロジェクトディレクトリに移動
cd /d %~dp0
set "ROOT_DIR=%CD%"

REM 変更の反映忘れを防ぐため、ビルド可能な環境では常にフロントエンドをビルドする。
REM npm または node_modules がない環境（ビルドできない社内PCなど）では、
REM git管理されているビルド済み dist\ をそのまま配信する。
set "CAN_BUILD="
where npm > nul 2>&1
if not errorlevel 1 if exist "%ROOT_DIR%\node_modules\" set "CAN_BUILD=1"

if not defined CAN_BUILD goto use_existing_dist

REM Vite は出力先を空にしてから書き込むため、dist\ へ直接ビルドすると、ロック中のファイル
REM （同期ソフト・ウイルス対策など）で途中失敗したとき dist\ のファイルが欠けて 404 になる。
REM 一時フォルダへビルドし、成功したときだけ dist\ へ反映する。
echo フロントエンドのビルドを実行しています...
call npm run build -- --outDir .dist_build --emptyOutDir
if errorlevel 1 (
  echo 警告: ビルドに失敗しました。既存の dist\ を使用します。
  goto use_existing_dist
)

REM robocopy は終了コード 8 以上が失敗。ロック中のファイルは待ってから再試行する
robocopy "%ROOT_DIR%\.dist_build" "%ROOT_DIR%\dist" /MIR /R:10 /W:1 /NFL /NDL /NJH /NJS /NP > nul
if errorlevel 8 (
  echo エラー: ビルド結果を dist\ へ反映できませんでした。dist\ のファイルを開いているアプリを閉じてから再実行してください。
  echo git 管理の dist\ に戻すには: git checkout -- dist
  pause
  exit /b 1
)
rmdir /s /q "%ROOT_DIR%\.dist_build" > nul 2>&1
goto dist_ready

:use_existing_dist
if not exist "%ROOT_DIR%\dist\index.html" (
  echo エラー: ビルド済みの dist\index.html が見つかりません。
  pause
  exit /b 1
)
if not defined CAN_BUILD echo npm または node_modules が見つからないため、ビルド済みの dist\ を使用します。

:dist_ready

REM ビルド成功後にport 3001の既存待受プロセスを終了する
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":3001 " ^| findstr "LISTENING"') do (
  echo Port 3001 の既存プロセスを停止します ^(PID: %%P^)...
  taskkill /PID %%P /T /F > nul 2>&1
)

REM taskkill直後の解放待ち（最大5秒）
REM 1秒待つのは ping で行う。timeout は標準入力が無い起動（Myao Control から）だと、待たずにエラーで終わる
for /L %%I in (1,1,5) do (
  set "PORT_STILL_USED="
  for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":3001 " ^| findstr "LISTENING"') do set "PORT_STILL_USED=%%P"
  if not defined PORT_STILL_USED goto port_free
  ping -n 2 127.0.0.1 > nul
)
echo エラー: Port 3001 を解放できませんでした。
pause
exit /b 1

:port_free

REM 起動は backend\.venv の Python だけを使う。無ければ setup_windows.bat で作る
set "PYTHON_EXE=%ROOT_DIR%\backend\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" (
  echo backend\.venv が無いため setup_windows.bat を実行します...
  call "%ROOT_DIR%\setup_windows.bat" /nopause
)
REM 以前に作った venv には Windows 認証のパッケージが無いことがあるので、そのときもセットアップを流す
if exist "%PYTHON_EXE%" (
  "%PYTHON_EXE%" -c "import requests_negotiate_sspi" > nul 2>&1
  if errorlevel 1 (
    echo Windows 認証用のパッケージが無いため setup_windows.bat を実行します...
    call "%ROOT_DIR%\setup_windows.bat" /nopause
  )
)

REM Pythonと必須モジュールを起動前に確認する
"%PYTHON_EXE%" -c "import fastapi, uvicorn, lzstring, multipart" > nul 2>&1
if errorlevel 1 (
  echo エラー: backend\.venv の Python または必須モジュールを確認できませんでした。
  echo setup_windows.bat を実行してから、もう一度起動してください。
  echo 使用候補: "%PYTHON_EXE%"
  pause
  exit /b 1
)

echo サーバーを起動中... (port 3001)
echo アプリケーション: http://localhost:3001
echo バックエンド API: http://localhost:3001/api/
echo ※ PWA対応: バックエンドからフロントエンドを配信
echo 停止するには、この窓を閉じるか Ctrl+C を押してください
echo.

REM サーバーはこの窓の中で動かす（別の窓は開かない）。
REM 応答の確認は、この窓の裏で Windows 標準の PowerShell が行い、HTTP 応答したら起動完了を表示する（最大30秒）
start "" /b powershell.exe -NoProfile -NonInteractive -Command "for ($i = 0; $i -lt 30; $i++) { try { $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3001/' -TimeoutSec 2; if ($response.StatusCode -eq 200) { Write-Host ''; Write-Host '=== Server is ready: http://localhost:3001 ==='; exit 0 } } catch { }; Start-Sleep -Seconds 1 }; Write-Host 'Error: the server did not respond within 30 seconds.'; exit 1"

REM 引用符により、プロジェクトパスに空白があっても起動できる
cd /d "%ROOT_DIR%\backend"
"%PYTHON_EXE%" -m uvicorn main:app --host 0.0.0.0 --port 3001

echo.
echo サーバーが止まりました。
pause
