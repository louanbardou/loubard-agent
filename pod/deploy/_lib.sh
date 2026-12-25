#!/usr/bin/env bash
# Fonctions communes. La clé API n'est JAMAIS affichée.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Lecture de .env SANS "source" (valeurs avec espaces, commentaires en fin de ligne, guillemets).
# Une variable déjà présente dans l'environnement garde la priorité sur .env.
load_env_file() {
  local line key val
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    key="${line%%=*}"; val="${line#*=}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    val="$(printf '%s' "$val" | sed -E 's/(^|[[:space:]])#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')"
    case "$val" in
      \"*\") val="${val#\"}"; val="${val%\"}" ;;
      \'*\') val="${val#\'}"; val="${val%\'}" ;;
    esac
    [ -n "${!key+x}" ] || export "$key=$val"
  done < "$1"
}
[ -f "$ROOT/.env" ] && load_env_file "$ROOT/.env"

API="${RUNPOD_API_BASE:-https://api.runpod.io/v2}"   # API REST v2 (rest.runpod.io/v1 n'existe plus)

need() { command -v "$1" >/dev/null || { echo "Manque '$1' (brew install $1)" >&2; exit 1; }; }
need curl; need jq

require_key() {
  [ -n "${RUNPOD_API_KEY:-}" ] || { echo "RUNPOD_API_KEY manquant dans .env" >&2; exit 1; }
}

# api METHOD PATH [json]  -> positionne API_CODE et API_BODY (PAS de sous-shell : ne pas l'appeler dans $(...))
api() {
  local method="$1" path="$2" body="${3:-}" tmp
  tmp="$(mktemp)"
  local args=(-sS -o "$tmp" -w '%{http_code}' -X "$method" "$API$path" -H "Authorization: Bearer $RUNPOD_API_KEY")
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' -d "$body")
  API_CODE=$(curl "${args[@]}") || API_CODE=000
  API_BODY="$(cat "$tmp")"; rm -f "$tmp"
}

die_api() { # die_api "contexte" "corps"
  echo "Erreur RunPod ($1) HTTP $API_CODE :" >&2
  echo "$2" | jq . 2>/dev/null >&2 || echo "$2" >&2
  exit 1
}
