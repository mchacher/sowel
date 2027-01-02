# Stockage { #database-architecture }

Ce que Sowel garde, où, combien de temps, et quelle partie l'écrit.
{ .sowel-lead }

| Base         | Contient                                                                             | Sans elle                                                        |
| ------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| **SQLite**   | Configuration, valeurs actuelles, utilisateurs, sessions, journaux : `data/sowel.db` | Sowel ne démarre pas                                             |
| **InfluxDB** | Historique des mesures, et énergie                                                   | Sowel tourne, sans courbes et avec des totaux d'énergie partiels |

## SQLite { #sqlite }

- La bibliothèque est `better-sqlite3`, dont l'API est volontairement synchrone, sans callback ni file d'attente.
- `PRAGMA journal_mode=WAL` permet de lire et d'écrire en même temps.
- Les fichiers de `migrations/` passent au démarrage, dans l'ordre de leurs numéros.
- Les lots sont écrits dans une transaction.
- Les identifiants sont des UUID v4 (`crypto.randomUUID()`), les dates sont en ISO 8601.

??? note "Pourquoi `synchronous=NORMAL` est écrit noir sur blanc (issue #694)"

    `PRAGMA synchronous=NORMAL` était déjà la valeur effective, mais seulement parce que better-sqlite3 compile `SQLITE_DEFAULT_WAL_SYNCHRONOUS=1` et que SQLite l'applique à une base déjà en mode WAL à son ouverture. Un fichier neuf est créé en mode `delete` et prend FULL. Le passer ensuite en WAL n'applique pas cette valeur, donc une installation neuve faisait toute sa première exécution en FULL. L'écrire en fait un choix de Sowel, et `database.test.ts` le vérifie.

    NORMAL accepte un risque. Une coupure de courant ou un plantage du système peut perdre les transactions validées depuis le dernier checkpoint : jusqu'à environ 4 Mo de WAL avec le `wal_autocheckpoint` par défaut, donc peut-être des minutes d'écritures, même si Linux écrit bien plus tôt en pratique. La base ne peut pas en être abîmée, et ce qui est récupéré est cohérent. Un plantage du processus ou un redémarrage du conteneur ne perd rien. Arrêter de force une machine virtuelle compte comme une coupure de courant.

    Ce réglage décide du moment où SQLite appelle fsync, jamais du nombre de pages qu'il écrit. Il ne réduit pas l'usure.

## InfluxDB { #influxdb }

InfluxDB vient avec le `docker-compose.yml` officiel. Sans lui, Sowel continue de tourner, mais lève l'alarme décrite [plus bas](#influxdb-outage) à chaque démarrage et ne garde aucun historique. Dès qu'il répond, Sowel crée lui-même les buckets et les tâches ci-dessous.

```mermaid
flowchart LR
  accTitle: Buckets InfluxDB
  accDescr: L'enregistreur d'historique et celui d'autoconsommation écrivent dans le bucket brut sowel, gardé 7 jours. L'énergie est additionnée par heure dans sowel-energy-hourly, gardé 2 ans, puis par jour dans sowel-energy-daily, gardé 10 ans. Toutes les mesures sont moyennées par heure dans sowel-hourly, gardé 90 jours, puis par jour dans sowel-daily, gardé 5 ans. La pluie horaire est copiée dans sowel-rain-hourly, gardé 1 an. Les relevés d'une batterie domestique vont droit dans sowel-battery, gardé 1 an.
  writers["Écriture<br/>historique, énergie"]:::outside
  raw["sowel<br/>brut, 7 jours"]:::key
  eh["sowel-energy-hourly<br/>sommes, 2 ans"]
  ed["sowel-energy-daily<br/>sommes, 10 ans"]
  h["sowel-hourly<br/>moyenne, min, max,<br/>90 jours"]
  d["sowel-daily<br/>moyenne, min, max,<br/>5 ans"]
  r["sowel-rain-hourly<br/>pluie, 1 an"]
  b["sowel-battery<br/>batterie, 1 an"]
  writers --> raw
  raw -- "énergie" --> eh --> ed
  raw -- "mesures" --> h --> d
  h -- "pluie" ---> r
  writers -- "batterie" --> b
```

| Tâche                     | De, vers                                        | Passe                      | Relit                                |
| ------------------------- | ----------------------------------------------- | -------------------------- | ------------------------------------ |
| `sowel-energy-sum-hourly` | `sowel` vers `sowel-energy-hourly`              | chaque heure               | les 7 dernières heures               |
| `sowel-energy-sum-daily`  | `sowel-energy-hourly` vers `sowel-energy-daily` | chaque heure, 10 min après | les 2 derniers jours locaux complets |
| `sowel-downsample-hourly` | `sowel` vers `sowel-hourly`                     | chaque heure               | la dernière heure                    |
| `sowel-downsample-daily`  | `sowel-hourly` vers `sowel-daily`               | chaque jour                | le dernier jour                      |
| `sowel-rain-copy-hourly`  | `sowel-hourly` vers `sowel-rain-hourly`         | chaque heure, 5 min après  | les dernières 24 heures              |

!!! warning "Dans une requête Flux sur l'énergie"

    `aggregateWindow` demande `timeSrc: "_start"`. Par défaut, une somme est datée de la fin de sa fenêtre, une heure ou un jour trop tard.

    Une fenêtre d'un jour demande aussi `location`, et une plage qui commence et finit à un minuit local. Sans `location`, le jour est coupé à 00:00 UTC ; une fenêtre coupée par la plage ne contient qu'une partie du jour.

Un point d'énergie journalier est un jour local, daté de son minuit. Le fuseau est écrit dans le texte de `sowel-energy-sum-daily` : Sowel met donc cette tâche à jour au démarrage quand le fuseau change. Les autres tâches sont seulement créées.

Les buckets d'énergie ne contiennent que des heures et des jours terminés. L'historique d'une série d'énergie les lit, puis additionne ce qu'ils n'ont pas encore, à partir de minuit la veille, depuis le bucket brut, avec les mêmes dates (spec 277). Quand ils n'ont rien pour la période, elle est lue en entier dans le bucket brut.

Des points journaliers peuvent encore être posés sur d'autres jours : écrits avant la v1.114.0, qui les coupait en UTC, restaurés d'une vieille sauvegarde, ou additionnés avant que la maison change de fuseau. Au démarrage, Sowel cherche les points journaliers qui ne sont pas à un minuit local, et les jours présents dans le bucket horaire mais absents du journalier. Il recalcule ces mois depuis `sowel-energy-hourly` (`src/energy/energy-daily-rebuild.ts`, #1750). Un jour dont les points horaires ont des trous est laissé tel quel, et cité dans les journaux ; il peut alors empiéter d'une heure ou deux sur le jour suivant. Si InfluxDB échoue en chemin, Sowel réessaie cinq minutes plus tard, puis de moins en moins souvent, jusqu'à une fois par heure. Les jours plus anciens que la rétention horaire ne sont pas touchés.

### Batterie domestique { #battery }

`sowel-battery` garde un an les relevés d'une batterie domestique (spec 275). Il est créé au premier relevé : une maison sans batterie ne l'a donc pas. Chaque point de `battery_report`, marqué `equipmentId`, contient toutes les mesures de l'appareil sous leur clé, et `asked_w`, la puissance que Sowel demande : la tension d'une cellule n'a de sens qu'à côté de la puissance du même instant. Un point par relevé tant qu'une puissance circule ou qu'une mesure bouge, à 5 s d'écart au moins, et un toutes les 5 minutes au repos. Une mesure absente du relevé est absente du point. Les textes libres sont laissés de côté, car l'un d'eux pourrait être un numéro de série. Il n'est pas dans la sauvegarde.

### Pluie { #rain }

Le bucket journalier ne garde que des moyennes. La pluie est donc additionnée à partir des points horaires, que `sowel-hourly` garde 90 jours. `sowel-rain-hourly` garde les mêmes points un an (spec 186). Il est rempli à chaque démarrage avec tout ce que `sowel-hourly` contient ; copier deux fois un point ne change rien.

Une requête lit les deux buckets, garde un point par heure, puis additionne par heure ou par jour local. Les jours sont découpés à ce moment-là, donc rien de ce qui est stocké ne dépend du fuseau horaire : un nouveau `TZ` ou un nouvel emplacement du logement déplace les jours à la lecture suivante. Si `sowel-rain-hourly` ne peut pas être lu, la requête se sert de `sowel-hourly` seul.

Une heure est datée de sa fin dans les deux buckets, et la requête la rend datée de son début. Elle lit donc une heure plus tard que la période demandée : les heures qui commencent dans la période, sans la dernière d'avant et sans en perdre une à la fin (#1769).

Une heure de pluie peut arriver une fois terminée, d'une lecture tardive ou d'un plugin qui rattrape son retard (`sourceTimestamp` avant l'heure en cours). L'enregistreur l'écrit alors directement dans `sowel-hourly` et `sowel-rain-hourly`, chacun dans la limite de sa durée, datée de la fin de l'heure comme le fait la tâche (#1036). Au-delà de la durée du bucket brut, il saute celui-ci.

### Quand InfluxDB ne répond pas { #influxdb-outage }

Les points passent par la mémoire, avec un tampon par bucket, partent toutes les 5 s par requêtes de 500 points au plus, et sont datés à leur entrée dans le tampon (`src/core/influx-writer.ts`, #1701). La suite dépend de la réponse :

| Réponse                                       | Points de la requête                                        | Alarme                          |
| --------------------------------------------- | ----------------------------------------------------------- | ------------------------------- |
| Pas de réponse, 429, 5xx                      | Gardés, renvoyés jusqu'à ce qu'ils passent, 7 jours au plus | Après 5 minutes sans succès     |
| 401, 403, 404 : jeton, organisation ou bucket | Perdus, pas renvoyés                                        | Après 5 minutes sans succès     |
| 400, 413, 422 : ce lot est en cause           | Perdus, sauf les points qu'InfluxDB dit avoir gardés        | Aucune, une ligne dans les logs |

- **Mémoire** : au plus 200 000 points attendent pour le bucket brut, et 20 000 pour chacun des trois autres écrits directement (`sowel-energy-hourly`, `sowel-hourly`, `sowel-rain-hourly`). Un point prend environ 280 octets, donc environ 55 Mo pour le bucket brut et 75 Mo en tout. À 3 points par seconde, le tampon du bucket brut tient 18 heures. Quand il est plein, les 30 % les plus anciens sont abandonnés, et les logs disent combien.
- **Retour** : ce qui attendait arrive en deux minutes environ, une requête à la fois.
- **Redémarrage** : les tampons ne sont qu'en mémoire. Sowel tente un dernier envoi pendant 2 s quand il s'arrête ; ce qu'InfluxDB ne prend pas alors est perdu, et les logs disent combien de points.
- **Alarme** (source `history`) : une pour la panne, une pour les refus, quel que soit le nombre de buckets. Un redémarrage d'InfluxDB reste silencieux. L'alarme de panne se termine dès qu'InfluxDB reprend les écritures. Celle de refus nomme le bucket et se termine à la prochaine écriture qui y passe, ou quand le même refus cesse dans un autre bucket ; un bucket écrit de temps en temps peut donc la garder un moment après la réparation.
- **Sommes et moyennes** : la somme horaire de l'énergie relit les 7 dernières heures, donc une panne de 6 heures environ au plus est rattrapée à l'heure pleine suivante. Au-delà, les points sont dans le bucket brut mais les heures plus anciennes manquent dans `sowel-energy-hourly`. La moyenne horaire des autres mesures ne relit qu'une heure : elle reste absente pour les heures de la panne.

`GET /api/v1/history/status` compte les points acceptés par InfluxDB (`pointsWritten24h`) et les requêtes d'écriture en échec, nouveaux essais compris (`errors24h`).

## Ce qui est écrit, et quand { #what-is-written }

### Une valeur retenue est écrite plus tard { #a-held-back-value-is-written-later }

L'enregistreur d'historique laisse de côté les échantillons qui n'apportent rien : une valeur dans la zone morte de sa catégorie, ou arrivée moins de 30 s après la dernière écriture (`history.minWriteInterval`).

Une valeur écartée par ce délai est gardée. Elle est écrite à la fin des 30 s, datée de son arrivée, sauf si une valeur plus récente est écrite avant ou si elle est entre-temps dans la zone morte. Sans cette règle, un volet qui annonçait 97 % puis 0 % en 25 s apparaissait ouvert pendant des heures (#1382). Les valeurs retenues à l'arrêt sont écrites aussi.

### Les deltas d'énergie sont cumulés, jamais échantillonnés { #energy-deltas-are-accumulated-never-sampled }

Une liaison `energy` porte ce qui s'est ajouté depuis le message précédent, en Wh. Un delta écarté est perdu pour de bon. Les compteurs parlent à des rythmes très différents : un Shelly EM envoie un message par minute, un Tuya PJ-1203A une trentaine, dont un seul porte tout le pas de 10 Wh de son compteur.

- `HistoryWriter` additionne les messages de chaque minute et écrit un point, daté du début de la minute, avec ses parts en heures pleines et en heures creuses.
- `SelfConsumptionWriter` fait de même avec le réseau et la production de cette minute, et en tire `autoconso`, `injection` et ce que la maison a consommé.
- La production comprend les deltas `production` que `PowerSubmeterIntegrator` écrit pour un sous-compteur marqué `localProduction` (spec 195) : un panneau branché derrière lui, que le compteur du réseau voit et que celui de la production ne voit pas. Une minute qui contient un tel delta et aucun message du réseau le transmet à la prochaine minute écrite.

### Un seul écrivain par série { #one-authority-per-series }

Les deux enregistreurs ne ferment pas leurs minutes au même moment : `HistoryWriter` pour chaque liaison, `SelfConsumptionWriter` au premier message de la minute suivante de l'un ou l'autre compteur. Si les deux écrivaient une série, le dernier gagnerait par hasard. `energy`, `energy_hp` et `energy_hc` du compteur du réseau ont donc un seul écrivain :

| Logement                                | Qui écrit les trois séries | Ce que `HistoryWriter` écrit encore                                                                                                  |
| --------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Compteur du réseau seul                 | `HistoryWriter`            | Tout                                                                                                                                 |
| Avec un compteur de production          | `SelfConsumptionWriter`    | Tout le reste : puissance, tension, `energy_forward`, `energy_reverse`, chaque sous-compteur, l'énergie du compteur de production    |
| Avec une batterie domestique (spec 258) | `SelfConsumptionWriter`    | Pareil, sauf `autoconso` et `injection` du compteur de production, qui changent aussi de main quand le compteur les annonce lui-même |

Les deux lisent la même règle, `ownsGridSeries` (`src/energy/household-inputs.ts`), d'après les équipements connus à cet instant. Ajouter ou retirer le compteur de production ou la batterie transfère les séries sans redémarrage.

- Chaque minute qui a un message du réseau est écrite. Une minute sans production est un pur achat (`autoconso = 0`). Seule une minute avec de la production et sans message du réseau est abandonnée, puisque l'export est alors inconnu.
- Les messages qui portent un `sourceTimestamp`, comme les fenêtres de 30 minutes de Netatmo et Legrand, sont déjà des sommes. `HistoryWriter` les écrit tels quels, et leurs parts en heures pleines et creuses sont calculées sur les 30 minutes.

Le sens des chiffres et leur prix sont dans [Énergie](energy.md).
