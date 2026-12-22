#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"
RUN_DIR="${ROOT_DIR}/.run"
BACKEND_PORT="${BACKEND_PORT:-8079}"
DEFAULT_OPEN_HUB_BASE_URL="http://127.0.0.1:8001"
OPEN_HUB_BASE_URL="${OPEN_HUB_BASE_URL:-${DEFAULT_OPEN_HUB_BASE_URL}}"
# 既定は自端末からのみ接続可能にする（API に認証が無いため）。
# 他の端末から使う場合だけ BACKEND_HOST=0.0.0.0 ./start_dev.sh のように明示する。
BACKEND_HOST="${BACKEND_HOST:-127.0.0.1}"

mkdir -p "${RUN_DIR}"

kill_port() {
  local port="$1"
  local pids

  pids="$(lsof -tiTCP:"${port}" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -z "${pids}" ]]; then
    return 0
  fi

  echo "Stopping processes on port ${port}: ${pids}"
  kill ${pids} 2>/dev/null || true
  sleep 1

  pids="$(lsof -tiTCP:"${port}" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "${pids}" ]]; then
    kill -9 ${pids} 2>/dev/null || true
  fi
}

kill_launcher() {
  local pids
  pids="$(pgrep -fl "launcher_app.main" | awk '{print $1}' || true)"
  if [[ -z "${pids}" ]]; then
    return 0
  fi

  echo "Stopping existing launcher processes: ${pids}"
  kill ${pids} 2>/dev/null || true
  sleep 0.5

  pids="$(pgrep -fl "launcher_app.main" | awk '{print $1}' || true)"
  if [[ -n "${pids}" ]]; then
    kill -9 ${pids} 2>/dev/null || true
  fi
}

# backend/.venv（Python 3.14）を用意する。Windows の setup_windows.bat と同じく、版固定の requirements-lock.txt を pip で入れる。
# - venv の Python が動かない・3.14 でないときは python3（3.14）で作り直す（消すのは .venv の中身だけ）
# - requirements-lock.txt が前回入れたときより新しければ入れ直す（.venv/.requirements-lock.installed で判定）
ensure_backend_env() {
  local venv_python="${BACKEND_DIR}/.venv/bin/python"
  local lock_file="${BACKEND_DIR}/requirements-lock.txt"
  local marker="${BACKEND_DIR}/.venv/.requirements-lock.installed"
  local is_314='import sys; sys.exit(0 if sys.version_info[:2] == (3, 14) else 1)'

  if ! "${venv_python}" -c "${is_314}" >/dev/null 2>&1; then
    if ! python3 -c "${is_314}" >/dev/null 2>&1; then
      echo "Python 3.14 の python3 が見つかりません（現在: $(python3 -V 2>&1 || echo なし)）" >&2
      exit 1
    fi
    echo "Creating backend/.venv with $(python3 -V 2>&1)"
    python3 -m venv --clear "${BACKEND_DIR}/.venv"
    rm -f "${marker}"
  fi

  if [[ ! -f "${marker}" || "${lock_file}" -nt "${marker}" ]]; then
    echo "Installing backend/requirements-lock.txt into backend/.venv"
    "${venv_python}" -m pip install --upgrade pip
    "${venv_python}" -m pip install -r "${lock_file}"
    touch "${marker}"
  fi

  if [[ "$(uname -s)" == "Darwin" ]] && ! "${BACKEND_DIR}/.venv/bin/python" -c "import AppKit" >/dev/null 2>&1; then
    "${BACKEND_DIR}/.venv/bin/pip" install -r "${ROOT_DIR}/launcher/requirements.txt"
  fi
}

ensure_frontend_env() {
  if [[ ! -d "${FRONTEND_DIR}/node_modules" ]]; then
    (cd "${FRONTEND_DIR}" && npm install)
  fi
}

build_frontend() {
  echo "Building frontend for backend delivery"
  (
    cd "${FRONTEND_DIR}"
    # 既定の接続先はフロントエンドのコードが持つ。変えたときだけ渡し、ただの npm run build と同じ dist になるようにする
    if [[ "${OPEN_HUB_BASE_URL}" != "${DEFAULT_OPEN_HUB_BASE_URL}" ]]; then
      export VITE_OPEN_HUB_BASE_URL="${VITE_OPEN_HUB_BASE_URL:-${OPEN_HUB_BASE_URL}}"
    fi
    npm run build > "${RUN_DIR}/frontend-build.log" 2>&1
  )
}

start_backend() {
  echo "Starting backend on ${BACKEND_HOST}:${BACKEND_PORT}"

  (
    cd "${BACKEND_DIR}"
    SEARCH_APP_HOST="${BACKEND_HOST}" SEARCH_APP_PORT="${BACKEND_PORT}" SEARCH_APP_LAUNCHER_AUTOSTART="${SEARCH_APP_LAUNCHER_AUTOSTART:-1}" \
      nohup "${BACKEND_DIR}/.venv/bin/python" run.py > "${RUN_DIR}/backend.log" 2>&1 &
    echo $! > "${RUN_DIR}/backend.pid"
  )
}

kill_launcher
kill_port "${BACKEND_PORT}"
ensure_backend_env
ensure_frontend_env
build_frontend
start_backend

echo "Backend log: ${RUN_DIR}/backend.log"
echo "Frontend build log: ${RUN_DIR}/frontend-build.log"
echo "Web/Search API URL: http://${BACKEND_HOST}:${BACKEND_PORT}"
echo "External Open hub URL: ${OPEN_HUB_BASE_URL}"
echo "API health: http://127.0.0.1:${BACKEND_PORT}/api/health"
