#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-}"
if [[ "$MODE" != "native" ]]; then
  echo "Usage: $0 <native> [--p2p-port 9000] [--ws-port 3210] [--room default] [--renderer-port 5173] [--ticket <doc-ticket>] [--two]"
  exit 1
fi
shift

P2P_PORT=9000
WS_PORT=3210
ROOM="default"
RENDERER_PORT=5173
TWO_INSTANCES=0
DOC_TICKET=""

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
    --ticket)
      DOC_TICKET="$2"
      shift 2
      ;;
    --two|--two-instances)
      TWO_INSTANCES=1
      shift 1
      ;;
    --help|-h)
      echo "Usage: $0 <native> [--p2p-port 9000] [--ws-port 3210] [--room default] [--renderer-port 5173] [--ticket <doc-ticket>] [--two]"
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

if [[ ! -x "$ROOT_DIR/apps/renderer/node_modules/.bin/vite" || ! -d "$ROOT_DIR/apps/renderer/node_modules/yjs" ]]; then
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

is_port_open() {
  local port="$1"
  (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1
}

find_free_port() {
  local port="$1"
  while is_port_open "$port"; do
    port=$((port + 1))
  done
  echo "$port"
}

export BACKEND_MODE="$MODE"
export APP_ROOM="$ROOM"
export VITE_BACKEND_MODE="$MODE"

P2P_PORT="$(find_free_port "$P2P_PORT")"
WS_PORT="$(find_free_port "$WS_PORT")"
RENDERER_PORT="$(find_free_port "$RENDERER_PORT")"

if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  P2P_PORT_2="$(find_free_port $((P2P_PORT + 1)))"
  WS_PORT_2="$(find_free_port $((WS_PORT + 1)))"
  RENDERER_PORT_2="$(find_free_port $((RENDERER_PORT + 1)))"
fi

BACKEND_WS_URL_1="ws://127.0.0.1:$WS_PORT/ws"
BACKEND_WS_URL_2=""
if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  BACKEND_WS_URL_2="ws://127.0.0.1:$WS_PORT_2/ws"
fi

BACKEND_LOG_1="$(mktemp /tmp/fire-moss-backend-1.XXXX.log)"
BACKEND_ARGS=(--p2p-port "$P2P_PORT" --ws-port "$WS_PORT" --room "$ROOM")
if [[ -n "$DOC_TICKET" ]]; then
  BACKEND_ARGS+=(--ticket "$DOC_TICKET")
fi

echo "Starting Rust backend on P2P port $P2P_PORT, WS port $WS_PORT..."
stdbuf -oL -eL cargo run --manifest-path "$ROOT_DIR/backend/Cargo.toml" -- "${BACKEND_ARGS[@]}" > "$BACKEND_LOG_1" 2>&1 &
BACKEND_PID_1=$!

if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  if [[ -z "$DOC_TICKET" ]]; then
    echo "Waiting for doc ticket from backend 1..."
    for _ in {1..240}; do
      DOC_TICKET="$(sed -n 's/.*Doc ticket (share this with peers): //p' "$BACKEND_LOG_1" | tail -n 1)"
      if [[ -n "$DOC_TICKET" ]]; then
        break
      fi
      sleep 0.25
    done
    if [[ -z "$DOC_TICKET" ]]; then
      echo "Failed to read doc ticket from backend 1 (log: $BACKEND_LOG_1)"
      exit 1
    fi
    echo "Doc ticket: $DOC_TICKET"
  fi

  echo "Starting second Rust backend on P2P port $P2P_PORT_2, WS port $WS_PORT_2..."
  cargo run --manifest-path "$ROOT_DIR/backend/Cargo.toml" -- \
    --p2p-port "$P2P_PORT_2" \
    --ws-port "$WS_PORT_2" \
    --room "$ROOM" \
    --ticket "$DOC_TICKET" &
  BACKEND_PID_2=$!
fi

echo "Starting Svelte dev server on port $RENDERER_PORT..."
VITE_BACKEND_MODE="$MODE" \
VITE_BACKEND_WS_URL="${BACKEND_WS_URL_1:-}" \
VITE_ROOM="$ROOM" \
npm --prefix "$ROOT_DIR/apps/renderer" run dev -- --host 127.0.0.1 --port "$RENDERER_PORT" --strictPort &
RENDERER_PID_1=$!

if [[ "$TWO_INSTANCES" -eq 1 ]]; then
  echo "Starting second Svelte dev server on port $RENDERER_PORT_2..."
  VITE_BACKEND_MODE="$MODE" \
  VITE_BACKEND_WS_URL="${BACKEND_WS_URL_2:-}" \
  VITE_ROOM="$ROOM" \
  npm --prefix "$ROOT_DIR/apps/renderer" run dev -- --host 127.0.0.1 --port "$RENDERER_PORT_2" --strictPort &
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
  ELECTRON_USER_DATA_DIR="/tmp/fire-moss-userdata-1" \
  ELECTRON_DEV_SERVER_URL="http://127.0.0.1:$RENDERER_PORT" \
  npm --prefix "$ROOT_DIR/apps/electron" run dev &
  ELECTRON_PID_1=$!

  sleep 1

  echo "Starting Electron instance 2..."
  BACKEND_MODE="$MODE" \
  BACKEND_WS_URL="${BACKEND_WS_URL_2:-}" \
  APP_ROOM="$ROOM" \
  ELECTRON_USER_DATA_DIR="/tmp/fire-moss-userdata-2" \
  ELECTRON_DEV_SERVER_URL="http://127.0.0.1:$RENDERER_PORT_2" \
  npm --prefix "$ROOT_DIR/apps/electron" run dev
else
  echo "Starting Electron..."
  BACKEND_MODE="$MODE" \
  BACKEND_WS_URL="${BACKEND_WS_URL_1:-}" \
  APP_ROOM="$ROOM" \
  ELECTRON_USER_DATA_DIR="/tmp/fire-moss-userdata-1" \
  ELECTRON_DEV_SERVER_URL="http://127.0.0.1:$RENDERER_PORT" \
  npm --prefix "$ROOT_DIR/apps/electron" run dev
fi
