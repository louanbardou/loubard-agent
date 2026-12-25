#!/usr/bin/env bash
# Connecte ton abonnement Claude à BusinessAgent. À lancer sur le Mac, dans Terminal.
set -euo pipefail
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
trap 'echo; read -r -p "Appuie sur Entrée pour fermer. "' EXIT
echo "1) Une page de connexion va s'ouvrir. Autorise, puis copie le jeton affiché (sk-ant-oat…)."
claude setup-token
read -r -s -p "2) Colle le jeton ici puis Entrée (il ne s'affiche pas) : " T; echo
[[ "$T" == sk-ant-oat* ]] || { echo "Ce n'est pas un jeton sk-ant-oat…"; exit 1; }
printf '%s\n' "$T" | ssh "${DEPLOY_HOST:?}" 'set -e; f=~/Projects/businessagent/app/.web.env; umask 077; read -r T; grep -v "^CLAUDE_CODE_OAUTH_TOKEN=" "$f" > "$f.new"; printf "CLAUDE_CODE_OAUTH_TOKEN=%s\n" "$T" >> "$f.new"; mv "$f.new" "$f"; sudo systemctl restart businessagent-web'
echo "Fait : Claude est connecté."
