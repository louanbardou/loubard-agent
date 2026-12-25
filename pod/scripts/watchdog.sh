#!/usr/bin/env bash
# Coupe le pod après IDLE_MINUTES sans activité, ou après MAX_HOURS quoi qu'il arrive.
# Activité = compteurs de tokens llama-server (/metrics) qui bougent ou requête en cours.
set -uo pipefail

PORT="${PORT:-8080}"
IDLE_MINUTES="${IDLE_MINUTES:-30}"
MAX_HOURS="${MAX_HOURS:-8}"
ACTION="${IDLE_ACTION:-stop}"        # stop | remove
POLL="${POLL:-30}"
RETRY_SECONDS="${RETRY_SECONDS:-60}"
IDLE_SECONDS="${IDLE_SECONDS:-$(( IDLE_MINUTES * 60 ))}"
MAX_SECONDS="${MAX_SECONDS:-$(( MAX_HOURS * 3600 ))}"
RP_API="${RUNPOD_API_BASE:-https://api.runpod.io/v2}"
RP_KEY="${WATCHDOG_API_KEY:-${RUNPOD_API_KEY:-}}"
BASE="http://127.0.0.1:${PORT}"
AUTH=(-H "Authorization: Bearer ${LLAMA_API_KEY:-}")

log() { echo "[watchdog] $(date '+%F %T') $*"; }

shutdown_pod() {   # 0 = arrêt confirmé par l'API, 1 = échec -> l'appelant réessaie
  log "arrêt demandé (action=$ACTION) : $1"
  if [ -z "${RUNPOD_POD_ID:-}" ]; then
    log "RUNPOD_POD_ID absent (run local ?) -> rien à arrêter"
    return 0
  fi
  local code verb=stop
  [ "$ACTION" = "remove" ] && verb=terminate
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
    -H "Authorization: Bearer ${RP_KEY}" -H 'Content-Type: application/json' \
    -d "{\"action\":\"$verb\"}" "${RP_API}/pods/${RUNPOD_POD_ID}/action")
  log "API RunPod -> HTTP $code"
  case "$code" in 200|202|204) return 0 ;; esac
  if command -v runpodctl >/dev/null; then
    log "fallback runpodctl"
    if [ "$verb" = "terminate" ]; then runpodctl remove pod "$RUNPOD_POD_ID" && return 0
    else runpodctl stop pod "$RUNPOD_POD_ID" && return 0; fi
  fi
  log "ECHEC de l'arrêt (HTTP $code) : le pod tourne encore, nouvelle tentative dans ${RETRY_SECONDS}s"
  sleep "$RETRY_SECONDS"
  return 1
}

# Somme des tokens traités + requêtes en cours (vide si /metrics indisponible)
snapshot() {
  curl -fsS "${AUTH[@]}" "$BASE/metrics" 2>/dev/null | awk '
    /^llamacpp:prompt_tokens_total /    {t+=$2}
    /^llamacpp:tokens_predicted_total / {t+=$2}
    /^llamacpp:requests_processing /    {p=$2}
    END {if (NR>0) printf "%d %d", t, p}'
}

start=$(date +%s)
log "attente du serveur (téléchargement du modèle inclus)..."
until curl -fsS "$BASE/health" >/dev/null 2>&1; do
  sleep 10
  if [ $(( $(date +%s) - start )) -gt "$MAX_SECONDS" ]; then
    shutdown_pod "serveur jamais prêt (durée max)" && exit 0
  fi
done
log "serveur prêt. idle=${IDLE_MINUTES}min max=${MAX_HOURS}h"

last_total=""
last_active=$(date +%s)
while true; do
  sleep "$POLL"
  now=$(date +%s)
  if [ $(( now - start )) -ge "$MAX_SECONDS" ]; then
    shutdown_pod "durée max atteinte" && exit 0
  fi
  snap=$(snapshot)
  if [ -n "$snap" ]; then
    total=${snap% *}; proc=${snap#* }
    if [ "$total" != "$last_total" ] || [ "${proc:-0}" != "0" ]; then
      last_active=$now; last_total=$total
    fi
  fi
  if [ $(( now - last_active )) -ge "$IDLE_SECONDS" ]; then
    shutdown_pod "inactif depuis ${IDLE_SECONDS}s" && exit 0
  fi
done
