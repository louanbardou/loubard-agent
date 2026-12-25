#!/bin/bash
# Le serveur fait référence : récupère son code (l'agent peut l'avoir modifié) avant toute retouche depuis le Mac.
set -euo pipefail; cd "$(dirname "$0")/.."
H=${DEPLOY_HOST:?DEPLOY_HOST=alias ssh du serveur}; D=${DEPLOY_DIR:-Projects/businessagent}
tar czf /tmp/loubard-avant-pull.tgz app tests docs
for d in app tests docs; do rsync -az --delete --exclude='*.env' --exclude=deploy.log $H:$D/$d/ $d/; done
ssh $H "cd $D && node -e 'const l=require(\"./app/selfupdate-lib\");process.stdout.write(l.hash(l.read(\".\")))'" > .server-hash
echo "code du serveur récupéré (ancienne copie : /tmp/loubard-avant-pull.tgz)"
