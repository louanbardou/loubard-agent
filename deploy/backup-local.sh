#!/bin/bash
# Instantané quotidien sur le disque externe (liens durs : seuls les fichiers changés prennent de la place). 7 gardés.
set -u
DEST=${BACKUP_DIR:-/var/backups/agent-snapshots}; D=$(date +%F)
umask 077; mkdir -p "$DEST/$D.part"; chmod 700 "$DEST"
LAST=$(ls -1d "$DEST"/20??-??-?? 2>/dev/null | tail -1)
ARGS=(-aAXR --delete --exclude=node_modules --exclude=__pycache__ --exclude=.venv --exclude=venv --exclude=.next --exclude=.cache --exclude=.npm)
[ -n "$LAST" ] && ARGS+=(--link-dest="$LAST")
rc=0
SRC=(); for d in /etc /home /srv /root /var/vmail /var/mail /var/lib/docker/volumes; do [ -d "$d" ] && SRC+=("$d"); done
rsync "${ARGS[@]}" "${SRC[@]}" "$DEST/$D.part/"; r=$?
[ $r -ne 0 ] && [ $r -ne 24 ] && rc=$r   # 24 : fichiers disparus pendant la copie
[ $rc -eq 0 ] || { echo "échec ($rc), instantané laissé en .part"; exit $rc; }
rm -rf "$DEST/$D"; mv "$DEST/$D.part" "$DEST/$D"
ls -1d "$DEST"/20??-??-?? | head -n -7 | xargs -r rm -rf
echo "OK $DEST/$D"
