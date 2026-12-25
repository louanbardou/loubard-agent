#!/bin/bash
# Conteneurs (bac à sable, apps) et VM : Internet oui ; hôte, LAN et VPN non.
iptables -N AGENT-OUT 2>/dev/null; iptables -F AGENT-OUT
for d in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16 127.0.0.0/8; do iptables -A AGENT-OUT -d $d -j DROP; done
iptables -A AGENT-OUT -j RETURN
for s in 172.30.0.0/24 172.31.1.0/24 172.31.2.0/24 10.77.0.0/24; do
  iptables -C DOCKER-USER -s $s -m conntrack --ctstate NEW -j AGENT-OUT 2>/dev/null || iptables -I DOCKER-USER 1 -s $s -m conntrack --ctstate NEW -j AGENT-OUT
done
# Docker bloque par défaut le trafic des autres ponts : laisser sortir les VM
iptables -C DOCKER-USER -i ulbr0 -j ACCEPT 2>/dev/null || iptables -A DOCKER-USER -i ulbr0 -j ACCEPT
iptables -C DOCKER-USER -o ulbr0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || iptables -A DOCKER-USER -o ulbr0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
# vers l'hôte lui-même : seulement les réponses, le DNS, et DHCP pour les VM
for i in sbxbr0 appbr0 appbr1 ulbr0; do
  iptables -C INPUT -i $i -j DROP 2>/dev/null && continue
  iptables -I INPUT 1 -i $i -j DROP
  if [ $i = sbxbr0 ] || [ $i = ulbr0 ]; then iptables -I INPUT 1 -i $i -p udp --dport 53 -j ACCEPT; iptables -I INPUT 1 -i $i -p tcp --dport 53 -j ACCEPT; fi
  [ $i = ulbr0 ] && iptables -I INPUT 1 -i $i -p udp --dport 67 -j ACCEPT
  iptables -I INPUT 1 -i $i -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  ip6tables -C INPUT -i $i -j DROP 2>/dev/null || ip6tables -I INPUT 1 -i $i -j DROP
done
