---
name: web-research
description: Chercher sur Internet et lire des pages. À utiliser pour toute question qui demande des informations récentes ou externes.
---
La recherche web intégrée n'est pas disponible. Utilise à la place :
- Recherche : `node /opt/cc/lib/websearch.js "mots clés"` (8 résultats : titre, URL, extrait). Reformule avec d'autres mots si rien ne sort.
- Lecture d'une page : l'outil WebFetch, ou `curl -sL URL | python3 -c "import sys,re,html; t=sys.stdin.read(); print(re.sub(r'\s+',' ',html.unescape(re.sub(r'<[^>]+>',' ',t)))[:8000])"`.
Méthode : 2 à 4 recherches ciblées, ouvre les 2-3 meilleures sources, recoupe les chiffres, cite les URL dans la réponse.
