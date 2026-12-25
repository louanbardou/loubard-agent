#!/usr/bin/env bash
# deploy/stop_pod.sh [stop|remove]   (défaut : stop)
#   stop   = GPU libéré, disque du pod toujours facturé, reprise possible
#   remove = pod supprimé (le network volume reste ; coût GPU = 0)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"
require_key

action="${1:-stop}"
id="${POD_ID:-$(cat "$ROOT/${STATE_PREFIX:-.}pod_id" 2>/dev/null || true)}"
[ -n "$id" ] || { echo "Aucun pod (.pod_id absent). POD_ID=... deploy/stop_pod.sh" >&2; exit 1; }

case "$action" in
  stop)   api POST "/pods/$id/action" '{"action":"stop"}';      resp="$API_BODY" ;;
  remove) api POST "/pods/$id/action" '{"action":"terminate"}'; resp="$API_BODY" ;;
  *) echo "usage: stop_pod.sh [stop|remove]" >&2; exit 1 ;;
esac
case "$API_CODE" in 200|202|204) echo "✓ $action pod $id (HTTP $API_CODE)";; *) die_api "$action" "$resp" ;; esac
[ "$action" = remove ] && rm -f "$ROOT/${STATE_PREFIX:-.}pod_id" "$ROOT/${STATE_PREFIX:-.}pod_url"
exit 0
