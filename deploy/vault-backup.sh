#!/bin/sh
# Sauvegarde quotidienne du coffre (avec son historique git). Voice/ se régénère : pas sauvegardé.
set -e
umask 077
D=${BACKUP_DIR:-/var/backups/agent-vault}
tar czf "$D/vault-$(date +%F).tgz" -C "$HOME" --exclude=vault/Voice vault
find "$D" -maxdepth 1 -name 'vault-*.tgz' -mtime +30 -delete
echo "$(date '+%F %T') sauvegarde ok"
