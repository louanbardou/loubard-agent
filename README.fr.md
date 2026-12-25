# Loubard Agent

**Mon agent, sur mon serveur.** Il discute, planifie, exécute du code dans un bac à sable, publie de petites apps, crée des machines virtuelles et, si je l'autorise, lance des commandes sur le serveur, jusqu'à root. Je le pilote depuis un navigateur ou mon iPhone.

Je suis Louan Bardou. J'ai lancé ce projet, fixé ses contraintes, tranché les choix de conception, et je le fais tourner sur mon matériel. Ce dépôt rassemble ce que j'en ai tiré, nettoyé pour être réutilisé. [English version](README.md).

> **Lis [docs/SECURITY.md](docs/SECURITY.md) avant d'installer.** Un seul mot de passe peut donner root sur le serveur. Le projet est pensé pour un seul utilisateur.

![Conversation](docs/screenshots/02-chat.png)

*Captures faites avec des données de démo et un faux modèle scénarisé.*

## Pourquoi

Je voulais utiliser un modèle ouvert de 27 milliards de paramètres quand je veux, sans payer un GPU tout le mois. Ensuite, discuter ne suffisait plus : je voulais qu'il agisse sur mon serveur, depuis mon téléphone, et continue quand je ferme l'écran.

## Comment le projet a avancé

| 2026 | Étape | Ce qui m'y a poussé |
|---|---|---|
| 20 nov. | Qwen3.8-27B sur un GPU RunPod loué : image, scripts, surveillance | Un grand modèle sans coût fixe |
| 21 nov. | Chat web avec outils dans un bac à sable Docker | Un modèle sert plus quand il peut agir |
| 22 nov. | Premiers lancements réels : environ 58 tokens/s sur A40 | Les faux serveurs ne prouvaient pas tout |
| 11 déc. | Publication d'apps, machines virtuelles | Garder ce que l'agent construit |
| 13 déc. | Coupe-boucle, recherche dans l'historique | Le modèle pouvait tourner en rond et perdre le travail passé |
| 22 déc. | Une copie séparée avec une case « Accès root » | Construire des outils sur le serveur sans toucher au chat qui marchait |
| 23 déc. | Loubard Agent : Claude en plus, app iPhone, projets, longues tâches, mémoire, mise à jour depuis l'app | L'utiliser tous les jours, loin du bureau |

## Mes choix

- **Aucun pod GPU ne démarre sans mon feu vert.** Pendant la construction, tout tournait contre de faux serveurs ; un pod inactif s'arrête après 15 minutes.
- **Le bac à sable n'est pas négociable** : le modèle lit des pages web non fiables et exécute des commandes.
- **Root est une case par conversation, sans second mot de passe.** J'ai choisi la commodité sur une machine à un seul utilisateur, et écrit ce que ça coûte.
- **Copier avant de modifier** : l'agent capable de passer root est un fork, la première app a continué de marcher.
- **L'agent peut se modifier sans pouvoir se casser** : un service séparé teste et revient en arrière.
- **Ma mémoire reste en Markdown** : une clé par agent externe, et une nouvelle clé ne voit rien.

## Ce qui a cassé, et la réparation

| Problème | Réparation |
|---|---|
| La construction de l'image échouait à l'édition de liens sur une machine sans GPU | Symboles du pilote CUDA résolus à l'exécution |
| Mots doublés ou triplés sur le téléphone | Un seul flux par message |
| Impossible de créer un projet sur iPhone | `prompt()` natif remplacé par des dialogues dans la page |
| Une auto-modification ratée aurait emporté le retour arrière | Service de mise à jour séparé ; les versions cassées de test ont été annulées en 40 s environ |

## Points ouverts

- Mettre le jeton d'abonnement Claude hors de portée du code du bac à sable.
- Exécuter l'installation de bout en bout sur un serveur neuf.
- Essayer ce qui ne l'a pas encore été : compression d'un très long historique, repli sur un autre GPU, un vrai agent externe en MCP.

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
