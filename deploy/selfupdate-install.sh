#!/bin/bash
# Active l'auto-modification. À lancer SUR le serveur, avec AGENT_HOSTNAME=agent.example.com, quand le code en ligne est la version voulue :  bash deploy/selfupdate-install.sh
set -euo pipefail
LIVE=$(cd "$(dirname "$0")/.." && pwd); DIR=$LIVE-deployer
mkdir -p $DIR $LIVE/data/deploy; chmod 700 $LIVE/data/deploy
cp $LIVE/deploy/selfupdate-deployer.js $DIR/deployer.js; cp $LIVE/app/selfupdate-lib.js $LIVE/deploy/selfupdate-uicheck.js $DIR/
sudo tee /etc/systemd/system/businessagent-deployer.service >/dev/null <<UNIT
[Unit]
Description=Loubard Agent : mise en ligne sûre et page de secours 127.0.0.1:3052
After=network-online.target
[Service]
User=$(id -un)
Environment=LIVE=$LIVE
WorkingDirectory=$DIR
ExecStart=/usr/bin/node deployer.js
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload; sudo systemctl enable --now businessagent-deployer; sudo systemctl restart businessagent-deployer
python3 $LIVE/deploy/selfupdate-route.py
touch $LIVE/data/deploy/enabled; sudo systemctl restart businessagent-web
sleep 3; systemctl is-active businessagent-deployer businessagent-web
