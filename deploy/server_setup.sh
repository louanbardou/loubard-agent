#!/usr/bin/env bash
# Installation sur un serveur Ubuntu avec Docker : sudo bash deploy/server_setup.sh  (depuis le dossier du dépôt)
# Prérequis : node >= 20 dans /usr/bin/node, docker, python3, acl, iptables ; LXD (snap) seulement pour les VM.
# Réglages : PUBLIC_URL=https://agent.example.com APPS_URL=https://apps.example.com
set -euo pipefail
exec </dev/null
DIR=$(cd "$(dirname "$0")/.." && pwd); USER_=${SUDO_USER:?lance ce script avec sudo depuis ton compte}; BA=/srv/businessagent
[ -f "$DIR/app/.web.env" ] || { echo "Lance d'abord deploy/init_env.sh" >&2; exit 1; }

# 1. utilisateur sans privilèges et dossiers des projets
id bizagent >/dev/null 2>&1 || useradd --system --user-group --home-dir $BA/home --shell /bin/bash bizagent
usermod -aG docker "$USER_"
install -d -m 755 -o "$USER_" -g "$USER_" $BA
install -d -m 750 -o bizagent -g bizagent $BA/home
install -d -m 2770 -o "$USER_" -g bizagent $BA/projects
setfacl -m u:bizagent:rwx,u:"$USER_":rwx $BA/projects
setfacl -d -m u:bizagent:rwX,u:"$USER_":rwX $BA/projects

# 2. image du bac à sable et réseaux filtrés (Internet oui, hôte / LAN / VPN non)
docker build -t unlimited-sandbox "$DIR/sandbox"
net() { docker network inspect "$1" >/dev/null 2>&1 || docker network create --subnet "$2" -o com.docker.network.bridge.name="$3" "${@:4}"  "$1"; }
net sbxnet    172.30.0.0/24 sbxbr0
net appnet    172.31.1.0/24 appbr0 --internal -o com.docker.network.bridge.enable_icc=false
net appnet-inet 172.31.2.0/24 appbr1 -o com.docker.network.bridge.enable_icc=false
install -m 755 "$DIR/deploy/firewall.sh" /usr/local/sbin/agent-fw.sh

# 3. VM (facultatif)
if [ -x /snap/bin/lxc ]; then
  LXC=/snap/bin/lxc
  $LXC storage show ulpool >/dev/null 2>&1 || $LXC storage create ulpool dir
  $LXC network show ulbr0 >/dev/null 2>&1 || $LXC network create ulbr0 ipv4.address=10.77.0.1/24 ipv4.nat=true ipv6.address=none
  $LXC profile show ulvm >/dev/null 2>&1 || { $LXC profile create ulvm; $LXC profile device add ulvm root disk pool=ulpool path=/; $LXC profile device add ulvm eth0 nic network=ulbr0 name=eth0; }
  usermod -aG lxd "$USER_"
fi

# 4. services
install -m 755 -o root -g root "$DIR/root/business-root.js" /usr/local/lib/business-root.js
cat > /etc/systemd/system/agent-fw.service <<U
[Unit]
Description=Pare-feu du bac à sable, des apps et des VM
After=docker.service
Wants=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/agent-fw.sh
[Install]
WantedBy=multi-user.target
U
cat > /etc/systemd/system/businessagent-root.service <<U
[Unit]
Description=Loubard Agent : commandes sur le serveur (root seulement si la case est cochée)
[Service]
Environment=ROOT_SOCK_GID=$(id -g "$USER_")
RuntimeDirectory=businessagent-root
RuntimeDirectoryMode=0755
StateDirectory=businessagent-root
StateDirectoryMode=0700
ExecStart=/usr/bin/node /usr/local/lib/business-root.js
Restart=always
[Install]
WantedBy=multi-user.target
U
unit() { # nom description script port
cat > /etc/systemd/system/$1.service <<U
[Unit]
Description=$2
After=network-online.target docker.service businessagent-root.service agent-fw.service
[Service]
User=$USER_
WorkingDirectory=$DIR
Environment=$4
Environment=PUBLIC_URL=${PUBLIC_URL:-}
Environment=APPS_URL=${APPS_URL:-http://127.0.0.1:3031}
ExecStart=/usr/bin/node $3
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
[Install]
WantedBy=multi-user.target
U
}
unit businessagent-web "Loubard Agent : interface, 127.0.0.1:3050" app/server.js PORT=3050
unit agent-apps "Loubard Agent : passerelle des apps, 127.0.0.1:3031" app/apps-gateway.js APPS_PORT=3031
systemctl daemon-reload
systemctl enable --now agent-fw businessagent-root businessagent-web agent-apps
systemctl restart agent-fw businessagent-root businessagent-web agent-apps
echo "OK. Interface : http://127.0.0.1:3050/businessagent/ (mets un reverse proxy HTTPS devant)."
