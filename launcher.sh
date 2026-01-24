#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-}"
if [[ "$MODE" != "native" && "$MODE" != "wasm" ]]; then
  echo "Usage: $0 <native|wasm> [--p2p-port 9000] [--ws-port 3210] [--room default] [--renderer-port 5173] [--two]"
  exit 1
fi
shift

P2P_PORT=9000
WS_PORT=3210
ROOM="default"
RENDERER_PORT=5173
TWO_INSTANCES=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --p2p-port)
      P2P_PORT="$2"
      shift 2
      ;;
    --ws-port)
      WS_PORT="$2"
      shift 2
      ;;
    --room)
      ROOM="$2"
      shift 2
      ;;
    --renderer-port)
      RENDERER_PORT="$2"
      shift 2
      ;;
    --two|--two-instances)
      TWO_INSTANCES=1
      shift 1
      ;;
    --help|-h)
      echo "Usage: $0 <native|wasm> [--p2p-port 9000] [--ws-port 3210] [--room default] [--renderer-port 5173] [--two]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1"
      exit 1
      ;;
  esac
done

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v npm >/dev/null; then
  echo "npm not found. Install Node.js before running the launcher."
  exit 1
fi

if [[ "$MODE" == "native" ]] && ! command -v cargo >/dev/null; then
  echo "cargo not found. Install Rust before running the native backend."
  exit 1
fi

if [[ ! -x "$ROOT_DIR/apps/renderer/node_modules/.bin/vite" ]]; then
  echo "Installing renderer dependencies..."
  npm --prefix "$ROOT_DIR/apps/renderer" install
fi

if [[ ! -x "$ROOT_DIR/apps/electron/node_modules/.bin/electron" ]]; then
  echo "Installing electron dependencies..."
  npm --prefix "$ROOT_DIR/apps/electron" install
fi

cleanup() {
  if [[ -n "${BACKEND_PID_1:-}" ]]; then
    kill "$BACKEND_PID_1" >/dev/null 2>&1 || true
  fi
  if [[ -n "${BACKEND_PID_2:-}" ]]; then
    kill "$BACKEND_PID_2" >/dev/null 2>&1 || true
  fi
  if [[ -n "${RENDERER_PID_1:-}" ]]; then
    kill "$RENDERER_PID_1" >/dev/null 2>&1 || true
  fi
  if [[ -n "${RENDERER_PID_2:-}" ]]; then
    kill "$RENDERER_PID_2" >/dev/null 2>&1 || true
  fi
  if [[ -n "${ELECTRON_PID_1:-}" ]]; then
    kill "$ELECTRON_PID_1" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

if [[ "$MODE" == "wasm" ]]; then
  if ! command -v wasm-pack >/dev/null; then
    echo "wasm-pack not found. Install with: cargo install wasm-pack"
    exit 1
  fi
  echo "Building wasm backend..."
  wasm-pack build "$ROOT_DIR/backend" \
    --target web \
    --out-dir "$ROOT_DIR/apps/renderer/src/wasm" \
    --out-name fire_moss_backend
  export VITE_WASM_PKG_URL="/src/wasm/fire_moss_backend.js"
fi

export BACKEND_MODE="$MODE"
export APP_ROOM="$ROOM"
export VITE_BACKEND_MODE="$MODE"

if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  P2P_PORT_2=$((P2P_PORT + 1))
  WS_PORT_2=$((WS_PORT + 1))
  RENDERER_PORT_2=$((RENDERER_PORT + 1))
  DIAL_ADDR_2="/ip4/127.0.0.1/tcp/$P2P_PORT"
fi

if [[ "$MODE" == "native" ]]; then
  BACKEND_WS_URL_1="ws://127.0.0.1:$WS_PORT/ws"
  BACKEND_WS_URL_2=""
  if [[ "$TWO_INSTANCES" -eq 1 ]]; then
    BACKEND_WS_URL_2="ws://127.0.0.1:$WS_PORT_2/ws"
  fi

  echo "Starting Rust backend on P2P port $P2P_PORT, WS port $WS_PORT..."
  cargo run --manifest-path "$ROOT_DIR/backend/Cargo.toml" -- \
    --p2p-port "$P2P_PORT" \
    --ws-port "$WS_PORT" \
    --room "$ROOM" &
  BACKEND_PID_1=$!

  if [[ "$TWO_INSTANCES" -eq 1 ]]; then
    echo "Starting second Rust backend on P2P port $P2P_PORT_2, WS port $WS_PORT_2..."
    cargo run --manifest-path "$ROOT_DIR/backend/Cargo.toml" -- \
      --p2p-port "$P2P_PORT_2" \
      --ws-port "$WS_PORT_2" \
      --room "$ROOM" \
      --dial "$DIAL_ADDR_2" &
    BACKEND_PID_2=$!
  fi
fi

echo "Starting Svelte dev server on port $RENDERER_PORT..."
VITE_WASM_PKG_URL="${VITE_WASM_PKG_URL:-}" \
VITE_BACKEND_MODE="$MODE" \
VITE_BACKEND_WS_URL="${BACKEND_WS_URL_1:-}" \
VITE_ROOM="$ROOM" \
npm --prefix "$ROOT_DIR/apps/renderer" run dev -- --host 127.0.0.1 --port "$RENDERER_PORT" &
RENDERER_PID_1=$!

if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  echo "Starting second Svelte dev server on port $RENDERER_PORT_2..."
  VITE_WASM_PKG_URL="${VITE_WASM_PKG_URL:-}" \
  VITE_BACKEND_MODE="$MODE" \
  VITE_BACKEND_WS_URL="${BACKEND_WS_URL_2:-}" \
  VITE_ROOM="$ROOM" \
  npm --prefix "$ROOT_DIR/apps/renderer" run dev -- --host 127.0.0.1 --port "$RENDERER_PORT_2" &
  RENDERER_PID_2=$!
fi

wait_for_port() {
  local port="$1"
  local label="$2"
  local attempts=240
  while (( attempts > 0 )); do
    if (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1; then
      return 0
    fi
    attempts=$((attempts - 1))
    sleep 0.25
  done
  echo "Timed out waiting for $label on port $port"
  return 1
}

if [[ "$MODE" == "native" ]]; then
  wait_for_port "$WS_PORT" "backend ws 1"
  if [[ "$TWO_INSTANCES" -eq 1 ]]; then
    wait_for_port "$WS_PORT_2" "backend ws 2"
  fi
fi

wait_for_port "$RENDERER_PORT" "renderer 1"
if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  wait_for_port "$RENDERER_PORT_2" "renderer 2"
fi

if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  echo "Starting Electron instance 1..."
  BACKEND_MODE="$MODE" \
  BACKEND_WS_URL="${BACKEND_WS_URL_1:-}" \
  APP_ROOM="$ROOM" \
  ELECTRON_DEV_SERVER_URL="http://127.0.0.1:$RENDERER_PORT" \
  npm --prefix "$ROOT_DIR/apps/electron" run dev &
  ELECTRON_PID_1=$!

  sleep 1

  echo "Starting Electron instance 2..."
  BACKEND_MODE="$MODE" \
  BACKEND_WS_URL="${BACKEND_WS_URL_2:-}" \
  APP_ROOM="$ROOM" \
  ELECTRON_DEV_SERVER_URL="http://127.0.0.1:$RENDERER_PORT_2" \
  npm --prefix "$ROOT_DIR/apps/electron" run dev
else
  echo "Starting Electron..."
  BACKEND_MODE="$MODE" \
  BACKEND_WS_URL="${BACKEND_WS_URL_1:-}" \
  APP_ROOM="$ROOM" \
  ELECTRON_DEV_SERVER_URL="http://127.0.0.1:$RENDERER_PORT" \
  npm --prefix "$ROOT_DIR/apps/electron" run dev
fi
