#!/usr/bin/env bash
# Lance le pod (API RunPod v2), essaie les GPU un par un, attend /health, écrit .pod_id et .pod_url.
#   deploy/deploy_pod.sh            -> déploiement réel
#   deploy/deploy_pod.sh --dry-run  -> affiche le 1er corps de requête (sans secrets), crée rien
# La v2 n'accepte qu'UN type de GPU par pod : le repli d'un GPU à l'autre est fait ici.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/_lib.sh"

DRY=0; [ "${1:-}" = "--dry-run" ] && DRY=1
POLL_SECONDS="${POLL_SECONDS:-15}"

# ── validation de la config (échoue tôt, avant de payer quoi que ce soit) ──
err=0
chk() { [ -n "${!1:-}" ] || { echo "✗ $1 manquant dans .env" >&2; err=1; }; }
[ "$DRY" = 1 ] || require_key
chk IMAGE; chk LLAMA_API_KEY; chk GPU_TYPE_IDS
[ "${#LLAMA_API_KEY}" -ge 16 ] || { echo "✗ LLAMA_API_KEY trop courte (>=16 car. : openssl rand -hex 24)" >&2; err=1; }
[ -n "${NETWORK_VOLUME_ID:-}" ] || echo "ℹ pas de volume réseau : n'importe quel datacenter, le modèle (~33 Go) est retéléchargé à chaque lancement (5-10 min, disque conteneur ${CONTAINER_DISK_GB:-70} Go)" >&2
[ "$err" = 0 ] || exit 1

gpus=$(printf '%s' "$GPU_TYPE_IDS" | jq -R 'split(",") | map(gsub("^\\s+|\\s+$";"")) | map(select(length>0))')

# variables transmises au pod (RUNPOD_API_KEY/RUNPOD_POD_ID sont injectées par RunPod lui-même)
wdkey=""; [ "${INJECT_API_KEY:-0}" = 1 ] && wdkey="${RUNPOD_API_KEY:-}"
envjson=$(jq -n \
  --arg LLAMA_API_KEY "$LLAMA_API_KEY" --arg HF_TOKEN "${HF_TOKEN:-}" \
  --arg QUANT "${QUANT:-Q8_K_P}" --arg CTX "${CTX:-131072}" --arg FASTMTP "${FASTMTP:-1}" \
  --arg VISION "${VISION:-1}" --arg THINKING "${THINKING:-on}" --arg REASONING_EFFORT "${REASONING_EFFORT:-medium}" \
  --arg IDLE_MINUTES "${IDLE_MINUTES:-15}" --arg MAX_HOURS "${MAX_HOURS:-4}" --arg IDLE_ACTION "${IDLE_ACTION:-stop}" \
  --arg WATCHDOG_API_KEY "$wdkey" --arg HF_REPO "${HF_REPO:-}" --arg MODEL_PREFIX "${MODEL_PREFIX:-}" \
  '$ARGS.named | with_entries(select(.value != ""))')
# variables supplémentaires (second type de pod, ex. génération d'images) : EXTRA_ENV_JSON='{"K":"V"}'
[ -n "${EXTRA_ENV_JSON:-}" ] && envjson=$(printf '%s' "$envjson" | jq -c --argjson x "$EXTRA_ENV_JSON" '. + $x')

# corps de requête pour un GPU donné
make_body() {
  jq -n \
    --arg name "${POD_NAME:-unlimited-qwen38-27b}" --arg image "$IMAGE" --arg gpu "$1" \
    --arg mincuda "${MIN_CUDA_VERSION:-12.8}" --argjson env "$envjson" \
    --arg cloud "${CLOUD_TYPE:-SECURE}" --argjson disk "${CONTAINER_DISK_GB:-70}" \
    --arg dc "${DATACENTER_ID:-}" --arg vol "${NETWORK_VOLUME_ID:-}" \
    '{name:$name, image:$image, cloud:$cloud,
      gpu:{id:$gpu, count:1, minCudaVersion:$mincuda},
      disk:$disk, ports:["8080/http"], env:$env}
     + (if $dc != "" then {dataCenterIds:[$dc]} else {} end)
     + (if $vol != "" then {mounts:{network:[{volumeId:$vol, path:"/workspace"}]}} else {} end)'
}
mask() { jq '.env |= with_entries(if (.key|test("KEY|TOKEN")) then .value="***" else . end)'; }

if [ "$DRY" = 1 ]; then
  echo "GPU par ordre : $(echo "$gpus" | jq -r 'join(" > ")')"
  make_body "$(echo "$gpus" | jq -r '.[0]')" | mask
  echo "✓ config valide (dry-run, rien n'a été créé)"; exit 0
fi

# ── création : un GPU après l'autre jusqu'à ce qu'un soit dispo ──
id=""; resp=""; tried=""
while IFS= read -r gpu; do
  echo "→ essai GPU : $gpu"
  api POST /pods "$(make_body "$gpu")"; resp="$API_BODY"
  case "$API_CODE" in
    200|201|202) id=$(echo "$resp" | jq -r '.id // empty'); [ -n "$id" ] && break
                 die_api "create pod (id absent)" "$resp" ;;
    401|403|429) die_api "create pod ($gpu)" "$resp" ;;           # clé/droits/quota : inutile d'essayer les autres
    *) detail=$(echo "$resp" | jq -r '.detail // .title // .' 2>/dev/null | head -c 200)
       echo "  ✗ HTTP $API_CODE : $detail" >&2; tried="$tried\n  - $gpu (HTTP $API_CODE) $detail" ;;
  esac
done < <(echo "$gpus" | jq -r '.[]')

if [ -z "$id" ]; then
  echo "✗ aucun GPU disponible. Essayés :$(printf '%b' "$tried")" >&2
  echo "  Disponibilité actuelle : voir README (catalogue) ou change GPU_TYPE_IDS / DATACENTER_ID." >&2
  exit 1
fi

url="${POD_URL_OVERRIDE:-https://${id}-8080.proxy.runpod.net}"
echo "$id"  > "$ROOT/${STATE_PREFIX:-.}pod_id"
echo "$url" > "$ROOT/${STATE_PREFIX:-.}pod_url"

echo "Pod $id créé. GPU: $(echo "$resp" | jq -r '.gpu.id // .gpu.name // "?"')  coût: $(echo "$resp" | jq -r '.cost // "?"') \$/h (facturé à la seconde)"
echo "URL : $url"
echo "Attente du serveur (1er lancement : téléchargement ~35 Go, compte 5-15 min)..."

deadline=$(( $(date +%s) + 2400 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$url/health" || true)
  if [ "$code" = "200" ]; then
    echo "✓ prêt : $url  (clé = LLAMA_API_KEY de .env)"
    echo "Pour couper :  deploy/stop_pod.sh remove"
    exit 0
  fi
  api GET "/pods/$id"; st=$(echo "$API_BODY" | jq -r '.status // "?"' 2>/dev/null || echo "?")
  case "$st" in
    ERROR|TERMINATED|EXITED)
      echo; echo "✗ le pod est passé en $st avant d'être prêt (logs : console RunPod). Libération : deploy/stop_pod.sh remove" >&2
      exit 1 ;;
    404|"?")   # pod supprimé (bouton Arrêter, ou supprimé côté RunPod) : inutile d'attendre
      echo; echo "✗ le pod n'existe plus (supprimé ou arrêté pendant le démarrage)." >&2
      exit 1 ;;
  esac
  printf '  [%s] health=%s pod=%s\r' "$(date +%T)" "$code" "$st"
  sleep "$POLL_SECONDS"
done
echo; echo "✗ délai dépassé. Regarde les logs dans la console RunPod. Pour ne pas payer : deploy/stop_pod.sh remove" >&2
exit 1
