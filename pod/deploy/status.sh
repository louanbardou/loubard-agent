#!/usr/bin/env bash
# Statut + coût du pod courant (ou de tous les pods du compte avec "all").
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
require_key

if [ "${1:-}" = "all" ]; then
  api GET /pods; resp="$API_BODY"; [ "$API_CODE" = 200 ] || die_api "list pods" "$resp"
  echo "$resp" | jq -r '(.pods // [])[] | "\(.id)  \(.status)  \(.cost)$/h  \(.name)"'
  exit 0
fi
id="${POD_ID:-$(cat "$ROOT/${STATE_PREFIX:-.}pod_id" 2>/dev/null || true)}"
[ -n "$id" ] || { echo "Aucun pod (.pod_id absent). Essaie : deploy/status.sh all" >&2; exit 1; }
api GET "/pods/$id"; resp="$API_BODY"; [ "$API_CODE" = 200 ] || die_api "get pod" "$resp"
echo "$resp" | jq '{id, name, status, cost, gpu, dataCenterId, startedAt}'
