# Loubard Agent

Un agent auto-hébergé qui travaille sur ton propre serveur : il discute, planifie, exécute du code dans un bac à sable, publie de petites apps, crée des machines virtuelles et, si tu l'autorises, lance des commandes sur le serveur, jusqu'à root. On le pilote depuis un navigateur ou une petite app iPhone.

Le modèle est au choix Claude (via la CLI Claude Code et ton abonnement) ou un Qwen à poids ouverts sur un GPU loué à la seconde. On peut changer en cours de conversation.

> **Lis [docs/SECURITY.md](docs/SECURITY.md) avant d'installer.** Un seul mot de passe peut donner root sur le serveur. C'est un projet personnel, pensé pour un seul utilisateur.

![Conversation](docs/screenshots/02-chat.png)

*Captures faites avec des données de démo et un faux modèle scénarisé.*

## L'histoire

1. **Novembre 2026, UNLIMITED** : faire tourner Qwen3.8-27B sur un GPU RunPod sans laisser filer le coût, puis une interface de chat avec de vrais outils.
2. **Début décembre** : publication d'apps, machines virtuelles, détection de boucles, recherche dans l'historique.
3. **22 décembre** : une copie séparée pour construire des outils sur le serveur, avec une case « Accès root ».
4. **23 décembre** : devient Loubard Agent : Claude en plus de Qwen, app iOS, projets, longue tâche, mémoire en ligne, mise à jour de l'app depuis l'app.

Le détail des choix est dans [docs/DECISIONS.md](docs/DECISIONS.md) (en anglais).

## Démarrage

Sur un serveur Ubuntu avec Docker et Node 20+ :

```bash
git clone https://github.com/louanbardou/loubard-agent.git && cd loubard-agent
deploy/init_env.sh                 # choisis un mot de passe long
sudo PUBLIC_URL=https://agent.example.com bash deploy/server_setup.sh
```

L'interface écoute sur `127.0.0.1:3050/businessagent/` : mets un reverse proxy HTTPS devant. Suite : [docs/INSTALL.md](docs/INSTALL.md).

## État

Copie nettoyée d'une instance privée. Les tests passent sous Linux ; `deploy/server_setup.sh` a été réécrit pour ce dépôt et **n'a pas été exécuté de bout en bout sur un serveur neuf**.

Licence MIT, © 2026 Louan Bardou.
