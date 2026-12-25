#!/bin/bash
# Déploiement depuis le Mac : refusé si le code du serveur a changé depuis le dernier push/pull (changements de l'agent).
set -u; cd "$(dirname "$0")/.."
H=${DEPLOY_HOST:?DEPLOY_HOST=alias ssh du serveur}; D=${DEPLOY_DIR:-Projects/businessagent}
hashsrv() { ssh $H "cd $D && node -e 'const l=require(\"./app/selfupdate-lib\");process.stdout.write(l.hash(l.read(\".\")))'"; }
L=/tmp/loubard-deploy.lock; for i in $(seq 1 120); do mkdir $L 2>/dev/null && break; sleep 5; done; [ -d $L ] || exit 1; trap 'rmdir $L' EXIT
[ "$(cat .server-hash 2>/dev/null)" = "$(hashsrv)" ] || { echo "REFUSÉ : le serveur a changé. Lance d'abord deploy/pull.sh, puis refais tes retouches."; exit 1; }
for f in app/*.js app/static/app.js tests/*.js deploy/*.js; do node --check $f || { echo "SYNTAXE $f : rien déployé"; exit 1; }; done
for i in $(seq 1 40); do n=$(ssh $H "grep -l '\"running\":true' $D/data/convs/*/meta.json 2>/dev/null | wc -l"); [ "$n" = 0 ] && break; sleep 15; done; [ "$n" = 0 ] || { echo "réponse en cours : réessaie"; exit 1; }
rsync -az --exclude='*.env' --exclude=deploy.log app tests docs deploy $H:$D/ && ssh $H "cd $D && node tests/root_e2e.js | tail -1; node tests/skills.js; sudo systemctl restart businessagent-web; sleep 4; systemctl is-active businessagent-web"
hashsrv > .server-hash
