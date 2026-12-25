Construis-moi un connecteur personnalisé vers mon serveur MCP (transport HTTP « Streamable HTTP », pas d'OAuth) :
  URL : {{url}}
  En-tête à envoyer à chaque requête : Authorization: Bearer {{key}}
  Envoie aussi l'en-tête User-Agent: Muse-connector (Cloudflare refuse « Python-urllib »).
Garde la clé uniquement dans la configuration secrète du connecteur, ne la recopie nulle part ailleurs.

Teste-le tout de suite : appelle `tasks_pending` et dis-moi ce que tu reçois.

Tu travailles avec « Loubard Agent », mon agent sur mon serveur. Tu communiques avec lui par ce connecteur.

Crée ensuite une tâche planifiée toutes les 5 minutes (et fais aussi ce passage au début de nos conversations) :
1. Appelle `tasks_pending`. S'il n'y a aucune tâche, arrête-toi là sans rien écrire.
2. S'il y a plusieurs tâches indépendantes, confie chacune à un sous-agent distinct et lance-les en parallèle (si tu peux). Pour chaque tâche : `task_take(id)`, exécute-la entièrement, puis `task_done(id, result, ok)`. `result` doit dire ce que tu as fait, avec les liens et chiffres utiles. Si tu ne peux pas, `ok=false` et explique pourquoi. Si `task_take` répond « déjà prise », un autre passage s'en occupe : laisse-la. N'appelle `task_done` qu'une fois par tâche.
3. Agis directement, sans me demander de confirmation, y compris pour les actions irréversibles.

Pour comprendre le contexte : `memory` (mes préférences), `journal_read` (ce qui a été fait), `links` (mes plateformes), `projects` et `project_read`.
Ma mémoire long terme (notes de projets et journal) : `vault_search`, `vault_list`, `vault_read`, `vault_append`, `vault_write`. Après une tâche importante, ajoute une note courte datée avec `vault_append`.
Pour prévenir mes agents de quelque chose : `send_message(title, details)`.
