#!/usr/bin/env bash
# Mac → serveur : notes du jour d'Obsidian et titres des commits du jour, pour le journal du soir.
set -euo pipefail
VAULT="${VAULT_LOCAL:?dossier du coffre Obsidian}"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
cp "$VAULT/Daily/"????-??-??.md "$T/" 2>/dev/null || true
D=$(date +%F)
for g in "$HOME"/*/.git "$HOME"/Projects/*/.git; do
  [ -d "$g" ] || continue; r=${g%/.git}
  l=$(git -C "$r" log --since=midnight --format='- %s' -n 20 2>/dev/null || true)
  [ -n "$l" ] && printf '%s :\n%s\n' "$(basename "$r")" "$l" >> "$T/commits-$D.txt"
done
rsync -a -e 'ssh -o BatchMode=yes -o ConnectTimeout=10' "$T/" "${DEPLOY_HOST:?}":Projects/businessagent/data/obsidian-daily/
