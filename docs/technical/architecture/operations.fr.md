# Exploitation { #operations }

Ce qui garde une installation en marche : sauvegardes, mises à jour, versions, logs, fuseau horaire et réglages.
{ .sowel-lead }

Cette page explique le fonctionnement de ces parties. Pour installer, mettre à jour ou réparer un Sowel, lire [Déploiement](../deployment.md).

## Sauvegarde et restauration { #backup-restore }

Une sauvegarde est une archive ZIP avec l'état de tout le système. `BackupManager` (`src/backup/backup-manager.ts`) la fait et la restaure, pour :

- les routes `GET` et `POST /api/v1/backup`, pour une sauvegarde faite à la main ;
- les routes `GET /api/v1/backup/local` et `POST /api/v1/backup/restore-local`, pour les copies gardées sur le serveur ;
- la mise à jour automatique, qui en fait une avant de changer quoi que ce soit.

### Ce que contient l'archive { #archive-format }

| Entrée                    | Contenu                                                                                                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sowel-backup.json`       | Les tables SQLite en JSON (format version 2)                                                                                                                                                          |
| `influx-raw.lp`           | Points bruts des 7 derniers jours, en line protocol                                                                                                                                                   |
| `influx-hourly.lp`        | Points horaires des 90 derniers jours                                                                                                                                                                 |
| `influx-daily.lp`         | Points journaliers des 5 dernières années                                                                                                                                                             |
| `influx-energy-hourly.lp` | Énergie horaire des 2 dernières années                                                                                                                                                                |
| `influx-energy-daily.lp`  | Énergie journalière des 10 dernières années                                                                                                                                                           |
| `influx-rain-hourly.lp`   | Pluie horaire de la dernière année                                                                                                                                                                    |
| `data/*`                  | Les autres fichiers de `data/`, comme les secrets des jetons, quand la restauration les accepterait. Jamais les fichiers `.db`, `.pid` et `.log`, ni les marqueurs `.instance-id` et `.shadow-target` |

- **Tables.** `BACKUP_TABLES` liste toutes les tables qui ne se reconstruisent pas, parents d'abord : second facteur, abonnements push, sources personnelles, recharges et extrêmes météo compris. Le secret TOTP est stocké en clair, donc il n'y a pas de clé à transporter. `BACKUP_EXCLUDED_TABLES` nomme les autres avec une raison : logs, compteurs de marche, appareils de confiance, et `timed_actions`, dont les vieux ordres pourraient partir après une restauration tardive. Un test échoue quand une migration ajoute une table qui n'est dans aucune des deux listes.
- **Les sessions n'y sont pas.** La restauration vide `refresh_tokens` : tout le monde se reconnecte, et une session fermée depuis la sauvegarde le reste (issue #1309). Une archive plus ancienne qui contient cette table est acceptée, sans ses lignes.
- **`.instance-id` est exclu dans les deux sens.** Il décrit l'installation qui tourne. Une archive qui le porterait donnerait à une instance restaurée l'identité de l'original, et désarmerait la protection de l'issue #401 : voir [Restaurer un backup d'un autre déploiement](../deployment.md#restaurer-un-backup-dun-autre-deploiement-issue-401).
- **Les fichiers passent par une liste d'extensions acceptées** (spec 089), pour qu'une archive ne puisse pas apporter un script ou un module natif dans le dossier de données. Un nom qui commence par un point compte comme sa propre extension : c'est ainsi que `.jwt-secret` et `.influx-token` sont acceptés et tout autre refusé. Un nom sans extension est refusé (issue #829). L'export applique la même liste, donc une archive ne contient jamais un fichier que sa propre restauration écarterait. Ce qui est laissé de côté est nommé dans le log de l'export, et une restauration rend `filesSkipped` à côté de `filesRestored`.

### Sauvegardes locales { #local-backups-databackups }

`BackupManager.exportToFile()` écrit dans `data/backups/`, sur le volume persistant. La mise à jour automatique s'en sert (`sowel-backup-pre-v<version>-<horodatage>.zip`), et `rotateLocalBackups(keep)` garde les plus récentes. **Administration > Sauvegarde** les liste et en restaure une d'un clic.

### Déroulement d'une restauration { #restore-flow }

Le moteur qui tourne ne restaure rien (issue #1703) : ses recettes, ses minuteries et ses intégrations continueraient sur les nouvelles données. Il ne fait que préparer la restauration.

- `BackupManager.checkArchive()` lit l'archive jusqu'au bout : structure du ZIP, schéma du JSON, taille, sommes de contrôle, et les étapes 2 à 5 ci-dessous dans une transaction annulée ensuite. Un refus répond 400 et ne change rien.
- `PendingRestore.stage()` (`src/backup/pending-restore.ts`) met l'archive de côté dans `data/restore/`.
- `DockerHost.restartsOnExit()` dit si Docker relance Sowel. Si oui, Sowel s'arrête par la même séquence que sur un `SIGTERM`. Si non, ou s'il ne peut pas le savoir, l'interface demande le redémarrage.

Au démarrage suivant, `runPendingRestore()` est appelé en premier dans `src/index.ts`, avant que le moteur ouvre sa base :

1. L'archive est ouverte, sur une base migrée à la version qui tourne.
2. Les clés étrangères sont coupées, hors de la transaction, comme SQLite le demande.
3. Toutes les lignes sont supprimées, enfants d'abord, puis les nouvelles sont insérées, parents d'abord.
4. Une table absente de l'archive n'est pas touchée, pour qu'une archive plus ancienne n'efface pas le second facteur. Ses lignes qui ont perdu leur parent sont supprimées.
5. `PRAGMA foreign_key_check` passe, et une violation annule la transaction.
6. Les buckets InfluxDB sont créés s'ils manquent, et chaque fichier `.lp` est écrit par lots de 5 000 lignes.
7. Les fichiers de `data/` sont restaurés.
8. Le résultat est écrit dans `data/restore/last.json`, l'archive est supprimée, et le moteur démarre, avec les secrets que l'archive a ramenés.

Le fichier `data/restore/pending.json` compte les essais : un démarrage interrompu est repris, et une restauration qui échoue toujours est abandonnée après trois. Le marqueur d'instance n'est pas touché, donc les données d'un autre déploiement démarrent toujours inertes (issue #401).

## Mise à jour automatique { #self-update-spec-060 }

Spec 060. Sowel peut se mettre à jour depuis l'interface quand il tourne sous `docker compose`. Un processus ne peut pas remplacer son propre conteneur, puisque l'arrêter le tue avant que le nouveau soit créé. Un petit conteneur d'aide s'en charge donc.

### Trouver une nouvelle version { #detection }

`VersionChecker` (`src/core/version-checker.ts`) demande à GitHub la dernière version 10 s après le démarrage, puis toutes les heures. Une version plus récente émet `system.update.available`, et l'interface montre une pastille. « Vérifier maintenant » appelle `POST /api/v1/system/version/check`, qui répond 429 si on le rappelle dans les 10 s, et 503 avec la raison quand GitHub ne répond pas. L'interface ne lit donc jamais une vérification ratée comme « À jour ».

`GET /api/v1/system/version` donne `{ current, latest, updateAvailable, releaseUrl, dockerAvailable, composeManaged }`. `composeManaged` vient des étiquettes du conteneur (`com.docker.compose.*`). Sans elles, le bouton est désactivé et dit pourquoi.

### Remplacer le conteneur { #upgrade-flow }

```mermaid
flowchart TB
  accTitle: Mise à jour automatique
  accDescr: Sowel fait une sauvegarde, garde les trois dernières et démarre un conteneur d'aide. Celui-ci attend cinq secondes, télécharge l'image, recrée le conteneur de Sowel et vérifie qu'il fait tourner l'image attendue. L'interface montre un écran d'attente et se recharge quand un nouveau processus répond.
  backup["Sauvegarder<br/>les 3 dernières sont gardées"]
  helper["Conteneur d'aide<br/>docker:25-cli"]:::key
  pull["Télécharger l'image<br/>et l'étiqueter latest"]
  swap["Recréer le conteneur<br/>de Sowel"]
  check["Vérifier l'image en marche<br/>puis supprimer les anciennes"]
  reload["L'interface se recharge"]:::quiet
  backup --> helper --> pull --> swap --> check
  swap -- "un nouveau processus répond" --> reload
```

1. `UpdateManager` (`src/core/update-manager.ts`) écrit une sauvegarde dans `data/backups/` et garde les 3 plus récentes.
2. Il lit le dossier, le projet et le service compose dans les étiquettes de son propre conteneur.
3. Il démarre le conteneur d'aide, `docker:25-cli`, avec le socket Docker et le dossier compose. L'API répond aussitôt.
4. Le conteneur d'aide attend 5 s, télécharge l'image de la version, l'étiquette `latest`, met la ligne `image:` de `docker-compose.yml` à `latest` si elle nommait une version (l'original est gardé dans `docker-compose.yml.bak`), et lance `docker compose up -d --force-recreate <service>`.
5. Il vérifie que le conteneur fait tourner l'image téléchargée, échoue sinon (spec 104), et supprime les anciennes images. `docker logs sowel-updater` montre ce qu'il a fait, puisqu'il n'est pas supprimé à la fin.
6. L'interface montre « Mise à jour en cours… » à tous les rôles et interroge `/health` toutes les 3 s, et à chaque reconnexion du WebSocket. Elle se recharge quand un autre processus répond : un processus démarré plus tard, d'après `uptime` et la durée de la requête, ou d'une autre version (`ui/src/lib/update-swap.ts`).

L'hôte doit donner `/var/run/docker.sock` au conteneur, et le fichier compose doit s'appeler `docker-compose.yml`.

## Versions { #cicd-releases-spec-055 }

### Ce que fait le workflow { #github-actions-workflow }

Spec 055. `.github/workflows/release.yml` se lance quand un tag `v*` est poussé.

| Job                      | Ce qu'il fait                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `verify-release-notes`   | Échoue avant toute construction quand les notes de version n'ont pas d'entrée pour la version (spec 108) |
| `ci-backend`, `ci-ui`    | Types, lint et tests                                                                                     |
| `docker`, `docker-arm64` | Construisent `linux/amd64` et `linux/arm64` en parallèle, chacun avec son tag                            |
| `promote-manifest`       | Les réunit en une image, `:<version>`, puis fait pointer `:latest` dessus                                |
| `release`                | Crée la release GitHub                                                                                   |
| `arm64-required`         | Met le workflow en échec quand la release a été retenue, pour qu'un échec arm64 se voie                  |
| `prune-ghcr`             | Garde les 30 images les plus récentes, sans jamais toucher aux tags `latest`                             |

L'ordre compte, parce que `VersionChecker` lit la release GitHub, pas l'image. Une release publiée alors que `:<version>` n'existe que pour amd64 annoncerait une mise à jour à tous les Raspberry Pi, puis échouerait chez eux. `promote-manifest` et `release` attendent donc tous deux la construction arm64, et seul `promote-manifest` déplace `:latest`. Si arm64 échoue, `:<version>` existe pour amd64 seul et rien n'est annoncé.

Pour repartir, utiliser **Re-run all jobs** sur cette exécution. Ne pas lancer le workflow à la main sur le tag : il prend alors sa version dans `test_tag`, construit des images de test et ne publie rien sous la version.

### Script de release { #release-script }

`scripts/release.sh <version>` vérifie le format de la version et que l'arbre de travail est propre, puis que `package.json` et `ui/package.json` ont déjà cette version. Il ne modifie ni l'un ni l'autre : une pull request le fait, avec les notes de version, et elle est fusionnée d'abord. Le script crée ensuite le tag `vX.Y.Z` et le pousse, et le workflow prend la suite. Il ne lance lui-même aucun test.

### Image Docker { #docker-image-dockerfile }

Le `Dockerfile` a des étapes séparées pour le backend (`tsc`), l'interface (Vite) et les dépendances de production. L'image finale est une Debian Trixie avec Node 24, et Python 3.13 avec `venv` pour les plugins qui en ont besoin : Panasonic Comfort Cloud utilise des f-strings que Python 3.11 n'accepte pas. Elle pèse environ 950 Mo sur le disque, 210 Mo à télécharger.

## Fil d'activité { #activity-buffer-spec-101 }

Spec 101. `src/activity/activity-buffer.ts` garde ce qui s'est passé dans chaque zone sur les **7 derniers jours**, 2 000 lignes au plus en mémoire. La table `activity_log` les conserve après un redémarrage (spec 147). L'interface les montre dans le panneau **Activité** ([guide utilisateur](../../user/zones.md#fil-dactivite)).

### D'un événement à une ligne { #event-flow }

1. Le tampon écoute les ordres exécutés, les valeurs d'équipement des catégories `motion`, `water_leak` et `smoke`, les instances de recettes démarrées, arrêtées ou en erreur, les modes activés ou désactivés, le lever et le coucher du soleil, et les alarmes levées ou résolues.
2. Il retrouve les noms et la zone, et fabrique un `ActivityItem`. Une alarme résolue est rangée dans la zone que donne son événement, sinon dans celle où le tampon l'avait vue levée, sinon dans aucune, pour une alarme levée avant un redémarrage.
3. Il écarte ce qui est trop vieux ou de trop, et émet `activity.added`, que le WebSocket envoie aux clients du sujet `activity`. Un client lit d'abord `GET /api/v1/activity`.

Un ordre fait d'étapes, comme une vitesse de ventilation qui commute des relais (spec 153), arrive sous forme d'étapes marquées `partOf`, que le fil saute, puis d'un ordre `composite`, qu'il garde : une ligne par changement de vitesse. Le suivi des ordres et l'arbitre font l'inverse, puisque seules les étapes ont été envoyées (issue #1122).

### Qui l'a fait { #source-attribution }

`executeOrder()` accepte une `source` facultative (type `OrderSource`). Les modes, les boutons et les routes de l'API donnent la leur. Une recette utilise `ctx.dispatchOrder()`, qui connaît déjà l'instance. Un paquet de recette qui ne s'en sert pas marche quand même, sans nom dans le fil.

### Mémoire { #memory-footprint }

Une ligne prend environ 400 octets, donc 2 000 en prennent environ 800 Ko.

## Logs { #logging }

### Où ils vont { #strategy }

`src/core/logger.ts` écrit du JSON structuré avec pino, à trois endroits :

| Sortie       | Contenu                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| **Mémoire**  | Les dernières lignes, `debug` compris, pour **Administration > Logs**. Perdues au redémarrage                       |
| **stdout**   | Du JSON en production, où Docker le garde. Du texte lisible en développement                                        |
| **Fichiers** | En production, `data/logs/sowel.<yyyy-MM-dd>.N.log`, un par jour, 14 gardés, ceux des conteneurs précédents compris |

### Fichiers { #log-file-location }

Ils sont dans `/app/data/logs/` du conteneur, sur le volume `sowel-data`. Ils survivent au remplacement du conteneur : un incident se lit encore après une mise à jour automatique.

```bash
docker exec sowel sh -c 'cat /app/data/logs/sowel.2026-04-11.1.log | grep -E "2026-04-11T07:" | grep error'
```

Avant la v1.39, les fichiers s'appelaient `sowel.N.log`, avec un numéro choisi par chaque processus. Plusieurs redémarrages dans une journée mélangeaient les périodes, et un fichier pouvait couvrir des mois : chercher dans tous pour un incident plus ancien. Sowel supprime ces fichiers au démarrage quand ils ont plus de 14 jours.

### Niveaux { #log-level-guidance }

| Niveau  | Pour                                                                 |
| ------- | -------------------------------------------------------------------- |
| `fatal` | Le processus va s'arrêter                                            |
| `error` | Une opération a échoué, le moteur continue. Toujours avec `{ err }`  |
| `warn`  | Un problème qui se répare seul : une reconnexion, une valeur périmée |
| `info`  | Ce qui s'est passé, une ligne par opération                          |
| `debug` | Des détails pour trouver un problème                                 |
| `trace` | Chaque événement et chaque message MQTT                              |

- Chaque module a son propre logger, `logger.child({ module: "module-name" })`.
- Le contexte vient d'abord, le message ensuite : `logger.info({ deviceId, status }, "Device status changed")`.
- Les mots de passe, jetons et secrets sont masqués par la configuration.
- `console.*` est interdit : il échapperait à la mémoire, aux fichiers et au masquage.

### Les lire { #retrieval-helpers }

- Dans l'interface : **Administration > Logs**, les lignes en mémoire.
- Par l'API : `GET /api/v1/logs?module=X&level=Y&limit=N`, les mêmes lignes.
- Dans les fichiers, avec `docker exec`, comme ci-dessus.
- Avec `scripts/logs/fetch-logs.py <module> <level> <limit>`, et `SOWEL_URL` et `SOWEL_PASSWORD` dans l'environnement.

## Fuseau horaire { #timezone-handling }

Spec 061. Les créneaux du calendrier, les heures pleines et creuses, les limites d'un jour, le lever et le coucher du soleil sont tous en heure locale, par les méthodes natives de `Date`, qui suivent `process.env.TZ`.

### Comment il est choisi { #detection-strategy }

Au démarrage, `src/core/timezone.ts` prend le premier de :

1. la variable d'environnement `TZ`, de `docker-compose.yml` ou de l'hôte ;
2. le fuseau du logement (`home.latitude`, `home.longitude`, réglés dans **Administration > Logement**), trouvé par `tz-lookup` ;
3. UTC, avec un avertissement dans les logs qui demande l'emplacement du logement.

`src/index.ts` fixe `process.env.TZ` **avant `createLogger()`**. Le premier `new Date()`, que fait pino, fige le fuseau dans V8, et un changement plus tard n'a aucun effet.

### Un nouvel emplacement demande un redémarrage { #restart-required-after-location-change }

1. La route des réglages écrit un avertissement et émet `system.restart_required`.
2. L'interface montre « Redémarrer maintenant » (`RestartToast`).
3. Le bouton appelle `POST /api/v1/system/restart`, qui démarre un conteneur d'aide comme celui de la mise à jour. Il lance `docker compose up -d --force-recreate sowel` ; sans `--force-recreate`, compose ne voit pas de différence et ne fait rien.
4. Le nouveau conteneur lit le nouvel emplacement au démarrage.
5. L'interface se recharge quand le nouveau processus répond à `/health` : même version, démarrage plus récent.

### Dans l'interface { #exposing-the-tz-in-the-ui }

`GET /api/v1/system/timezone` donne `{ tz, source, offsetHours }` à tout utilisateur connecté. `ui/src/store/useTimezone.ts` le lit une fois, depuis `AppLayout.tsx`. **Administration > Logement** le montre avec son origine, et l'horloge de l'en-tête (`CurrentTimePill`) donne l'heure **du logement**, utile quand on se trouve dans un autre fuseau.

La conception complète est dans la [spec 061](https://github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location).

## Variables d'environnement { #environment-variables }

Aucune n'est obligatoire. Elles se mettent dans `.env`.

| Variable                | Défaut                                        | Notes                                                                                                                                                |
| ----------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SQLITE_PATH`           | `./data/sowel.db`                             | Le fichier SQLite                                                                                                                                    |
| `API_PORT`              | `3000`                                        | Port HTTP                                                                                                                                            |
| `API_HOST`              | `0.0.0.0`                                     | Adresse d'écoute                                                                                                                                     |
| `JWT_SECRET`            | généré                                        | Gardé dans `data/.jwt-secret` au premier démarrage                                                                                                   |
| `JWT_ACCESS_TTL`        | `900`                                         | Durée d'un jeton d'accès, en secondes (15 min)                                                                                                       |
| `JWT_REFRESH_TTL`       | `2592000`                                     | Durée d'un jeton de renouvellement, en secondes (30 jours)                                                                                           |
| `LOG_LEVEL`             | `info`                                        | Niveau des logs                                                                                                                                      |
| `CORS_ORIGINS`          | `http://localhost:3000,http://localhost:5173` | Origines acceptées, séparées par des virgules. `*` est accepté et écrit un avertissement                                                             |
| `SOWEL_TRUSTED_PROXIES` | (vide)                                        | Proxys (adresses IP ou plages CIDR) dont on croit le `X-Forwarded-For` : voir [Déploiement](../deployment.md#derriere-un-reverse-proxy-ou-un-tunnel) |
| `INFLUX_URL`            | `http://localhost:8086`                       | InfluxDB 2.x                                                                                                                                         |
| `INFLUX_TOKEN`          | une constante commune                         | Celle de `docker-compose.yml`. `data/.influx-token` est lu s'il existe, jamais écrit                                                                 |
| `INFLUX_ORG`            | `sowel`                                       | Organisation InfluxDB                                                                                                                                |
| `INFLUX_BUCKET`         | `sowel`                                       | Bucket principal                                                                                                                                     |
| `TZ`                    | celui du système, UTC dans Docker             | Fuseau horaire IANA                                                                                                                                  |

Les réglages des intégrations (MQTT, comptes cloud, lectures) sont dans l'interface, pas dans `.env`.
