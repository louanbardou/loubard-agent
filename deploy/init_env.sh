#!/usr/bin/env bash
# Crée app/.web.env et app/.apps.env (mot de passe haché scrypt, clés de session). Usage : deploy/init_env.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ -e app/.web.env ] && { echo "app/.web.env existe déjà : supprime-le pour le recréer." >&2; exit 1; }
if [ -z "${APP_PASSWORD:-}" ]; then read -r -s -p "Mot de passe de l'interface (12 caractères min.) : " APP_PASSWORD; echo; fi
[ "${#APP_PASSWORD}" -ge 12 ] || { echo "Trop court : ce mot de passe peut donner root." >&2; exit 1; }
export APP_PASSWORD
umask 077
node -e '
const c=require("crypto"),fs=require("fs"),salt=c.randomBytes(16).toString("hex");
const h="scrypt$"+salt+"$"+c.scryptSync(process.env.APP_PASSWORD,salt,32).toString("hex");
const k=()=>c.randomBytes(32).toString("hex");
fs.writeFileSync("app/.web.env",`SESSION_SECRET=${k()}\nAPP_PASSWORD_HASH=${h}\n`);
fs.writeFileSync("app/.apps.env",`APPS_SECRET=${k()}\nAPPS_PASSWORD_HASH=${h}\n`);'
echo "OK : app/.web.env et app/.apps.env créés."
