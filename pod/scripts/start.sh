#!/usr/bin/env bash
# Point d'entrée du pod : télécharge le modèle (1ère fois), lance llama-server + watchdog.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
log() { echo "[start] $*"; }

: "${LLAMA_API_KEY:?LLAMA_API_KEY manquant (URL publique du pod : cle obligatoire)}"

export MODELS_DIR="${MODELS_DIR:-/workspace/models}"
export PORT="${PORT:-8080}"
QUANT="${QUANT:-IQ4_XS}"
CTX="${CTX:-32768}"
FASTMTP="${FASTMTP:-1}"
VISION="${VISION:-0}"
THINKING="${THINKING:-on}"
REASONING_EFFORT="${REASONING_EFFORT:-medium}"

PREFIX="${MODEL_PREFIX:-Qwen3.8-27B-Uncensored-HauhauCS-Aggressive}"   # <prefix>-<QUANT>.gguf dans HF_REPO
MODEL_FILE="${PREFIX}-${QUANT}.gguf"
DRAFT_FILE="${PREFIX}-FastMTP-32K.gguf"
MMPROJ_FILE="mmproj-${PREFIX}-BF16.gguf"

# ── 1. binaire llama-server ─────────────────────────────────────────
if [ -z "${LLAMA_SERVER:-}" ]; then
  for c in /opt/llama/bin/llama-server /workspace/llama.cpp/build/bin/llama-server; do
    [ -x "$c" ] && LLAMA_SERVER="$c" && break
  done
fi
if [ -z "${LLAMA_SERVER:-}" ]; then
  log "llama-server introuvable -> compilation sur le volume (une seule fois, ~10-15 min)"
  bash "$HERE/build_llama.sh"
  LLAMA_SERVER=/workspace/llama.cpp/build/bin/llama-server
fi
export LD_LIBRARY_PATH="$(dirname "$LLAMA_SERVER"):${LD_LIBRARY_PATH:-}"
log "binaire : $LLAMA_SERVER"

# ── 2. modèle ───────────────────────────────────────────────────────
if ! python3 -c "import huggingface_hub" 2>/dev/null; then
  pip install -q huggingface_hub || { apt-get update && apt-get install -y python3-pip && pip install -q huggingface_hub; }
fi
files=("$MODEL_FILE")
[ "$FASTMTP" = "1" ] && files+=("$DRAFT_FILE")
[ "$VISION" = "1" ] && files+=("$MMPROJ_FILE")
if [ "${SKIP_DOWNLOAD:-0}" != "1" ]; then python3 "$HERE/download_model.py" "${files[@]}"; fi

# ── 3. arguments llama-server ───────────────────────────────────────
ARGS=(
  --model "$MODELS_DIR/$MODEL_FILE"
  --alias qwen3.8-27b
  --ctx-size "$CTX" --parallel 1
  --batch-size 2048 --ubatch-size 512
  --n-gpu-layers all --split-mode none
  --flash-attn on --no-mmap
  --temp 1.0 --top-k 20 --top-p 0.95 --min-p 0
  --presence-penalty 0 --repeat-penalty 1.0
  --jinja --reasoning-format deepseek
  --metrics
  --host 0.0.0.0 --port "$PORT"
  --api-key "$LLAMA_API_KEY"
)

if [ "$FASTMTP" = "1" ]; then
  ARGS+=(--spec-draft-model "$MODELS_DIR/$DRAFT_FILE" --spec-draft-ngl all
         --spec-type draft-mtp --spec-draft-n-max 3 --spec-draft-p-min 0)
else
  ARGS+=(--spec-type draft-mtp --spec-draft-n-max 2)
fi

[ "$VISION" = "1" ] && ARGS+=(--mmproj "$MODELS_DIR/$MMPROJ_FILE")

if [ "$THINKING" = "off" ]; then
  ARGS+=(--chat-template-kwargs '{"enable_thinking":false}')
else
  ARGS+=(--reasoning on --reasoning-effort "$REASONING_EFFORT")
fi

# Arguments supplémentaires libres (ex: EXTRA_ARGS="--cache-type-k q8_0")
if [ -n "${EXTRA_ARGS:-}" ]; then
  # shellcheck disable=SC2206
  ARGS+=($EXTRA_ARGS)
fi

# ── 4. lancement ────────────────────────────────────────────────────
bash "$HERE/watchdog.sh" &
WATCHDOG_PID=$!
trap 'kill $WATCHDOG_PID 2>/dev/null || true' EXIT

log "llama-server sur :$PORT (quant=$QUANT ctx=$CTX fastmtp=$FASTMTP vision=$VISION thinking=$THINKING)"
"$LLAMA_SERVER" "${ARGS[@]}"
