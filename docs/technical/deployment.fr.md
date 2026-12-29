# Guide de déploiement

Ce guide couvre le déploiement, la mise à jour, la sauvegarde et le dépannage de Sowel en production.
{ .sowel-lead }

## Déploiement initial

Sowel est livré sous forme d'image Docker à `ghcr.io/mchacher/sowel:latest`. Un déploiement de production se compose de deux conteneurs (`sowel` + `sowel-influxdb`) orchestrés par `docker compose`.

### Prérequis

- Hôte Linux ou macOS avec Docker Engine 20.10+ et `docker compose` v2 (les images existent pour `linux/amd64` et `linux/arm64`, donc un Raspberry Pi 4/5 les fait tourner en natif)
- Au moins 2 Go de RAM, 10 Go de disque (les données InfluxDB grossissent avec le temps)
- Accès réseau à `ghcr.io` pour télécharger les images et à `api.github.com` pour vérifier les versions

### Option A : Installation en une commande (recommandée)

```bash
curl -fsSL https://raw.githubusercontent.com/mchacher/sowel/main/scripts/install.sh | sh
```

Ce que ça fait :

- Vérifie que Docker et Docker Compose v2 sont installés et joignables
- Crée `~/sowel/` (à changer avec `SOWEL_DIR=/opt/sowel`)
- Télécharge le `docker-compose.yml` de référence
- Détecte automatiquement le fuseau horaire de l'hôte et l'inscrit dans le fichier compose (plus de logs en UTC)
- Télécharge les images, démarre la stack, attend que `/api/v1/health` réponde
- Affiche l'URL et les commandes utiles (logs / update / stop)

Pour changer le port de l'hôte : `SOWEL_PORT=8080 curl -fsSL ... | sh`.

Si une installation existe déjà à `$SOWEL_DIR`, le script refuse d'écraser : choisissez un autre dossier ou supprimez l'existant d'abord.

### Option B : Déploiement manuel

Pour faire chaque étape vous-même :

```bash
# 1. Pick a deployment directory (convention: /opt/sowel)
sudo mkdir -p /opt/sowel
sudo chown $USER:$USER /opt/sowel
cd /opt/sowel

# 2. Download the reference docker-compose.yml
curl -O https://raw.githubusercontent.com/mchacher/sowel/main/docker-compose.yml

# 3. Optional: set your timezone (recommended — fixes calendar scheduling,
#    HP/HC tariff classification, sunrise/sunset display)
#    Edit docker-compose.yml and uncomment / add:
#      - TZ=Europe/Paris

# 4. Launch
docker compose up -d

# 5. Check containers are up
docker compose ps

# 6. Open the UI and create the first admin
open http://<host>:3000
```

Au premier démarrage, Sowel :

- Crée sa base SQLite à `/app/data/sowel.db` (sur le volume `sowel-data`)
- Génère un secret JWT persistant (`data/.jwt-secret`) et un token admin InfluxDB
- Attend que vous créiez le premier admin via l'écran de setup de l'UI

### Volumes

| Volume          | Mount                | Contenu                                                        |
| --------------- | -------------------- | -------------------------------------------------------------- |
| `sowel-data`    | `/app/data`          | Base SQLite, logs, secrets, backups, fichiers de données       |
| `sowel-plugins` | `/app/plugins`       | Fichiers de plugins installés (`dist/`, `manifest.json`, etc.) |
| `influxdb-data` | `/var/lib/influxdb2` | Stockage de séries temporelles                                 |

Ce sont des **volumes Docker nommés**, donc leurs données survivent quand un conteneur est recréé. L'auto-update et le backup/restore en dépendent.

### Auto-update activé par défaut (depuis v1.15.3)

Le `docker-compose.yml` officiel monte `/var/run/docker.sock` dans le conteneur Sowel afin que le bouton **"Mettre à jour maintenant"** de l'UI Admin fonctionne dès la première installation.

**Compromis sécurité** : monter le socket Docker donne au conteneur le contrôle effectif du démon Docker hôte. Une RCE réussie contre Sowel (par ex. via une dépendance compromise) donnerait un accès root à l'hôte. Ce risque est généralement acceptable pour une installation domestique mono-utilisateur derrière un réseau de confiance ou un tunnel Cloudflare + auth admin, à condition de l'accepter en connaissance de cause.

Pour le **désactiver** (déploiement durci ou multi-tenant), retirez la ligne `/var/run/docker.sock:/var/run/docker.sock` du `docker-compose.yml` et relancez `docker compose up -d`. Le bouton "Mettre à jour" sera désactivé et `POST /api/v1/system/update` renverra 503 ; la mise à jour manuelle reste possible :

```bash
docker compose pull && docker compose up -d sowel
```

Cette valeur par défaut date de la v1.15.3 et revient sur la décision de la v1.7.0 (spec 105). Les retours des utilisateurs montraient que presque toutes les installations tombaient sur le message "update unavailable", sans savoir qu'il fallait copier un fichier override.

### Derrière un reverse proxy ou un tunnel

Quand Sowel est joint à travers un reverse proxy ou un connecteur de tunnel (Cloudflare Tunnel, Caddy, nginx), chaque requête arrive depuis l'adresse locale du proxy. Sowel ne voit alors qu'un seul client : les limites par adresse sur les tentatives de connexion et de MFA sont partagées par tout le monde, si bien qu'un inconnu qui martèle la page de connexion vous bloque aussi, et le journal d'audit enregistre l'adresse du proxy au lieu de celle du client.

Renseignez `SOWEL_TRUSTED_PROXIES` avec l'adresse depuis laquelle le proxy se connecte, et Sowel prend l'adresse du client dans l'en-tête `X-Forwarded-For` ajouté par ce proxy :

```yaml
environment:
  - SOWEL_TRUSTED_PROXIES=172.18.0.1
```

- La valeur est une liste d'IP ou de plages CIDR séparées par des virgules. Vide (par défaut), personne n'est cru.
- Pour trouver la bonne adresse, regardez l'IP des entrées `auth.login.success` récentes du journal d'audit pour des connexions passées par le proxy. Avec `cloudflared` sur l'hôte Docker et pointé vers `localhost:3000`, c'est la passerelle du bridge Docker, en général `172.18.0.1` ou `172.17.0.1`.
- Ne listez que le proxy. `X-Forwarded-For` n'est cru que si la connexion vient d'une adresse listée, donc un appareil qui joint Sowel directement depuis sa propre adresse ne peut pas en choisir une autre. Lister toute une plage du LAN rendrait ce choix à chacun de ses appareils.
- Faire confiance à la passerelle Docker revient à faire confiance à tout ce que Docker relaie par elle, pas seulement au tunnel : les autres processus de l'hôte qui se connectent à `localhost:3000` et, avec le proxy userland par défaut de Docker, les clients qui joignent le port publié en IPv6. Pour en exclure les appareils du LAN, publiez le port en IPv4 uniquement (`"0.0.0.0:3000:3000"`). Le montage le plus strict fait tourner le connecteur du tunnel comme conteneur sur le réseau de Sowel, avec une adresse fixe, et ne liste que cette adresse.

### Trouver Solite sur le réseau (spec 230)

Le formulaire de rattachement d'**Administration > Solite** liste les Solite que Sowel entend en mDNS. Avec le fichier compose livré, Sowel est sur le réseau bridge de Docker, où le multicast n'arrive pas : la liste reste vide et un Solite se rattache par son adresse, ce qui marche toujours. Pour avoir la liste, Sowel a besoin du réseau de l'hôte, ce qui change trois choses dans le fichier compose :

```yaml
services:
  sowel:
    network_mode: host # remplace ports: (Docker l'ignore) et le réseau bridge
    environment:
      - INFLUX_URL=http://localhost:8086 # le nom `influxdb` ne se résout plus
  influxdb:
    ports:
      - "127.0.0.1:8086:8086" # InfluxDB publié sur la boucle locale de l'hôte seulement
```

Sowel répond alors directement sur le port 3000 de l'hôte, et un broker sur l'hôte est `localhost`. Sans l'`INFLUX_URL` et le port d'InfluxDB, Sowel perd son historique et ses écritures d'énergie. Le réseau de l'hôte n'atteint le multicast du LAN que sous Linux : Docker Desktop (macOS, Windows) fait tourner les conteneurs dans une VM qui ne le voit pas. Si la socket mDNS ne peut pas s'ouvrir, Sowel écrit une ligne `warn` dans les journaux et continue de tourner.

## Exploitation

### Vérifier le statut

```bash
docker compose ps
docker logs -f sowel          # live logs from stdout
docker logs --tail 100 sowel  # last 100 lines
```

Ou via l'API. En anonyme, la réponse dit seulement que Sowel tourne ; passez un token pour obtenir en plus
les statuts d'intégration, le nombre de devices et la version du moteur :

```bash
curl -s http://localhost:3000/api/v1/health | jq
curl -s -H "Authorization: Bearer $SOWEL_TOKEN" http://localhost:3000/api/v1/health | jq
```

### Redémarrer

```bash
docker compose restart sowel
```

Le ring buffer est en mémoire : un redémarrage le vide. Les fichiers de log (`data/logs/sowel.<yyyy-MM-dd>.N.log`) sont conservés.

### Stop / start

```bash
docker compose stop
docker compose start
```

### Reconstruire le conteneur (sans changement d'image)

```bash
docker compose up -d --force-recreate sowel
```

## Mises à jour

Sowel se met à jour de deux façons : depuis l'UI, ou à la main avec compose.

### Chemin 1 : auto-update depuis l'UI (préféré)

1. Connectez-vous en admin
2. Ouvrez **Administration > Version**. Si une mise à jour est disponible, un badge affiche "vX.Y.Z". Le bouton de rafraîchissement à côté de la version interroge GitHub tout de suite. S'il n'y a rien de plus récent, "À jour" s'affiche quelques secondes, et une vérification refusée (trop tôt, GitHub injoignable) affiche la raison au même endroit.
3. Cliquez sur le badge et confirmez dans la modale
4. Sowel crée un backup automatique, puis lance un conteneur helper qui fait le swap
5. L'UI affiche un overlay "Update in progress"
6. Après environ 30 à 90 secondes, la page se recharge sur la nouvelle version

**Prérequis** :

- Tourner sous `docker compose` (Sowel le détecte via les labels du conteneur)
- `/var/run/docker.sock` monté dans le conteneur sowel
- `docker-compose.yml` dans un répertoire bind-monté ou accessible sur l'hôte

Si un prérequis manque, le bouton Update est désactivé, avec une infobulle qui explique quoi faire.

### Chemin 2 : mise à jour manuelle via docker compose (fallback)

```bash
cd /opt/sowel
docker compose pull sowel   # fetch the latest image from ghcr.io
docker compose up -d sowel  # recreate the container
```

Sowel redémarre, les migrations s'exécutent automatiquement, les plugins manquants sont téléchargés (spec 058), et l'UI revient.

**À utiliser quand** :

- L'UI d'auto-update est désactivée (pas de socket Docker, déploiement non-compose)
- La mise à jour traverse une version qui contient elle-même un bug d'auto-update (par ex. depuis v1.0.6, qui avait la race condition corrigée en v1.0.7)
- Vous voulez épingler une version précise : mettez `ghcr.io/mchacher/sowel:1.0.7` dans `docker-compose.yml` avant le `pull`

## Services gérés (spec 238)

Un administrateur installe Mosquitto et Zigbee2MQTT depuis **Administration > Connexions** ([guide utilisateur](../user/services.md)). Sowel crée leurs conteneurs par le socket Docker, à côté de son propre projet compose.

- **Prérequis** : un moteur Docker Linux, `amd64` ou `arm64`, et `/var/run/docker.sock` monté dans le conteneur Sowel, comme le fait le compose officiel. Sans le socket, la page ne propose que les fichiers d'une installation manuelle.
- **Les conteneurs** s'appellent `<projet compose>-<service>` (`sowel-mosquitto`, `sowel-zigbee2mqtt`, puis `sowel-zigbee2mqtt-2`). Ils portent des labels `org.sowel.*` et aucun label compose : `docker compose up --remove-orphans` les laisse tranquilles. Ne les modifiez pas à la main, Sowel les recrée au changement suivant.
- **Les volumes** s'appellent `<conteneur>-data`. Une désinstallation les garde, sauf demande contraire de l'administrateur ; `docker volume prune -a` lancé alors qu'un service est désinstallé supprime ce qui avait été gardé.
- **Réseau** : les services rejoignent le réseau du conteneur Sowel et se joignent par leur nom de conteneur. Quand Sowel tourne sur le bridge par défaut ou sur le réseau de l'hôte, il crée `sowel-services`. Seul Mosquitto peut publier un port (1883), quand son réglage le demande.
- **Cycle de vie** : politique de redémarrage `unless-stopped`. Arrêter, mettre à jour ou recréer Sowel ne touche pas aux services. Ils repartent seuls après un redémarrage de la machine, sauf si un administrateur les avait arrêtés.
- **Les mises à jour** viennent du catalogue sur `main`, pas des releases de Sowel. Les images sont tirées par empreinte.
- **Sauvegarde** : les données de chaque service vont dans l'archive de Sowel, jusqu'à 200 Mo par service ; au-delà, le service est laissé de côté et signalé. L'archive contient alors des identifiants et des clés de réseau Zigbee. La sauvegarde de Sowel contient aussi les secrets de chaque service : pour un service utilisant `{{sowel.token}}`, cela inclut un jeton d'API assistant valide, en clair (contrairement à `api_tokens`, qui ne stocke que des empreintes). Gardez les sauvegardes privées ; désinstaller le service révoque le jeton.
- **Revenir à un Sowel antérieur à cette fonction** : les conteneurs continuent de tourner, mais Sowel ne les affiche plus, ne les met plus à jour et ne les sauvegarde plus.
- **Les services en réseau host** (`"network": "host"`, spec 240) n'ont pas de nom de conteneur dans le DNS de Docker : Sowel les joint sur la passerelle de son réseau, ou sur `127.0.0.1` quand il tourne sur le réseau host ou hors de Docker. Leur interface doit écouter sur toutes les adresses pour être joignable par la passerelle : elle est donc aussi ouverte au réseau local, sans l'authentification du proxy. Une telle entrée doit définir `ui.tokenSecret`. Un pare-feu d'hôte qui bloque l'entrant par défaut (UFW, firewalld) peut demander une règle laissant le pont Docker joindre ce port. `{{instance.address.<port>}}` entre un service en réseau bridge et un service en réseau host, dans un sens comme dans l'autre, n'est pas couvert.
- **Les services qui appellent Sowel** (`"sowelApi": true` dans le manifeste, spec 240) peuvent utiliser `{{sowel.url}}` dans `env` et `files` (pas dans `provides`) : `http://127.0.0.1:<port>` pour un service en réseau host (le port publié de Sowel, ou le sien sur le réseau host ou hors de Docker), `http://<conteneur Sowel>:<port>` pour un service en réseau bridge. L'installation est refusée (`sowel_unreachable`) quand Sowel n'est pas joignable ainsi : son port n'est pas publié sur la boucle locale (ou sur une seule adresse), ou un service bridge alors que Sowel tourne sur le réseau host ou hors de Docker. `{{sowel.token}}` (spec 269), lui aussi dans `env` et `files` seulement, est un jeton d'API assistant (équipements, zones et intentions, rien d'autre) nommé `service: <nom>`, au nom de l'administrateur qui installe (le premier actif quand personne ne l'a demandé, à une restauration). Il est conservé à travers recréation, reconfiguration et mise à jour ; s'il a été supprimé ou son propriétaire désactivé, redémarrez le service pour lui en donner un nouveau. Après la restauration d'une sauvegarde plus ancienne, Sowel le remplace de lui-même. La désinstallation le révoque. Gardez-le dans `env` ou un fichier géré : un fichier `seed` n'est écrit qu'une fois et garderait un ancien jeton. En installation manuelle, `{{sowel.url}}` devient l'adresse par laquelle vous avez joint Sowel, et `{{sowel.token}}` un repère à remplacer par un jeton assistant que vous créez (`POST /api/v1/me/tokens` avec `"scope": "assistant"` ; la page Profil ne propose pas encore cette portée).
- **Les instances shadow** listent les services et n'y touchent jamais.

## Backup et restauration

Un backup réunit SQLite, les données InfluxDB et tous les fichiers `data/*` dynamiques dans un seul ZIP.

Tout ce qui ne peut pas être reconstruit est sauvegardé, y compris les inscriptions MFA (secrets TOTP et codes de secours). Laissés de côté volontairement : les appareils MFA de confiance (un appareil restauré pourrait faire revivre un navigateur révoqué), les actions minutées en attente (restaurées des jours plus tard, elles pourraient déclencher un ordre), les journaux et les compteurs d'exécution. Restaurer une archive antérieure à une table laisse les lignes en place de cette table.

Les sessions ne sont pas sauvegardées : après une restauration, tout le monde se reconnecte. Une restauration ne peut ainsi pas rouvrir une session fermée depuis le backup par un changement de mot de passe, une désactivation ou un changement de rôle (issue #1309).

### Backup manuel (export)

**Depuis l'UI** : Admin → Backup → "Télécharger un backup". Le navigateur télécharge un fichier `sowel-backup-<date>.zip`.

**Depuis l'API** :

```bash
TOKEN=$(curl -s http://<host>:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  --data-raw '{"username":"admin","password":"<pwd>"}' | jq -r .accessToken)

curl -s http://<host>:3000/api/v1/backup \
  -H "Authorization: Bearer $TOKEN" \
  -o sowel-backup.zip
```

### Backups pré-update automatiques (locaux)

Avant chaque auto-update, Sowel crée un backup dans `data/backups/sowel-backup-pre-v<version>-<timestamp>.zip`. Les trois plus récents sont conservés ; les plus anciens sont supprimés.

Ce backup permet de revenir à la version précédente. Un backup pris sur une version plus récente peut contenir une table que l'ancienne version ne connaît pas (`tariff_versions` depuis la spec 202), et l'ancienne version le refuse (`Unknown table`) : pour revenir en arrière, réinstallez la version précédente et restaurez le backup pré-update, pas un backup pris après la mise à jour.

**Lister les backups locaux** :

- Depuis l'UI : Admin → Backup → section "Backups locaux"
- Via l'API : `GET /api/v1/backup/local`

**Restaurer un backup local** :

- Depuis l'UI : cliquez sur "Restaurer" à côté du backup dans la liste
- Via l'API : `POST /api/v1/backup/restore-local { "filename": "sowel-backup-pre-v1.0.7-2026-04-11T08-28-45.zip" }`

### Restauration manuelle (import)

**Depuis l'UI** : Admin → Backup → "Importer". Sowel nomme le fichier et demande une confirmation avant de l'envoyer.

**Depuis l'API** :

```bash
curl -s -X POST http://<host>:3000/api/v1/backup \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sowel-backup.zip"
```

### Ce qui se passe pendant une restauration { #restore-restart }

Une restauration demande un redémarrage, que le backup soit local ou envoyé depuis un fichier (issue #1703). Le Sowel qui tourne ne fait que vérifier l'archive, en entier. Si l'archive est abîmée ou incohérente, il répond 400 et continue comme avant. Sinon, il met l'archive de côté dans `data/restore/`, et le démarrage suivant la restaure avant que quoi que ce soit d'autre tourne : aucune recette, aucune intégration et aucune requête d'API ne peut toucher aux données pendant ce temps.

- **Sowel redémarre tout seul** quand son conteneur a accès au socket Docker et la politique de redémarrage `unless-stopped` ou `always`, comme dans le `docker-compose.yml` du projet. La réponse contient `"restarting": true`, et la page attend le retour de Sowel.
- **Sinon**, la réponse contient `"restarting": false`, et la page demande le redémarrage. D'ici là, Sowel continue avec ses données actuelles. Une archive pour laquelle personne n'a redémarré Sowel dans les 24 heures est abandonnée.

```bash
docker compose restart sowel
```

Sowel ne répond pas tant que la restauration n'est pas finie. Avec un long historique, cela peut prendre plusieurs minutes.

La page Sauvegarde dit ensuite comment la restauration s'est terminée, tout comme `GET /api/v1/backup/local`. Une alarme est levée quand elle n'est pas allée au bout :

- **incomplète** : la configuration est restaurée, mais InfluxDB n'a pas pris tout l'historique, ou un fichier n'a pas pu être écrit. Les points plus anciens que ce qu'un bucket garde ne comptent pas comme manquants.
- **échouée** : rien n'a changé, et Sowel tourne avec les données qu'il avait avant.

Un démarrage interrompu (coupure de courant, arrêt) reprend la restauration au suivant, trois fois au plus.

### Ce qui est restauré { #restored-columns }

Chaque ligne de table est restaurée avec les colonnes qu'elle porte : une archive aux lignes hétérogènes (construite à la main ou transformée) conserve toute valeur pour laquelle le schéma courant a une colonne. Une colonne absente d'une ligne, ou laissée à `null` alors qu'elle est `NOT NULL` avec une valeur par défaut, prend cette valeur par défaut pour cette ligne seulement. Une colonne que le schéma courant n'a pas, typiquement dans un backup fait par un Sowel plus récent, **ne peut pas** être restaurée : ses valeurs sont écartées, nommées dans une ligne de log `warn` et listées par table dans le champ `columnsSkipped` de la réponse, au lieu de faire échouer la restauration. Une ligne qui n'est pas un objet, ou qui ne porte aucune colonne connue du schéma, fait échouer la restauration en nommant sa table et son index (issue #939).

### Restaurer un backup d'un autre déploiement (issue #401)

L'identifiant d'instance stocké dans la table settings voyage dans les backups. Quand une base restaurée porte l'identifiant d'un autre déploiement (backup de prod ouvert sur une machine de dev, migration vers un nouveau matériel), le moteur démarre **inerte** : intégrations sortantes, recettes, publishers et notifications restent désactivés, et un bandeau rouge s'affiche dans l'UI. Un admin confirme la reprise depuis ce bandeau (le moteur redémarre alors armé), ou vous pouvez pré-confirmer avec `SOWEL_TAKEOVER=1` dans l'environnement. Cela empêche une copie des données de production de se connecter vers l'extérieur et de perturber le déploiement d'origine (collisions de clientId MQTT, courses sur les refresh tokens OAuth).

Sowel compare l'identifiant d'instance au fichier marqueur `.instance-id` situé à côté de la base, qui décrit le déploiement en cours d'exécution. Ce fichier n'est **jamais** embarqué dans un backup ni réécrit par une restauration : une instance conserve sa propre identité quelle que soit l'archive qu'on lui donne. Restaurer une archive de production sur une seconde machine affiche donc le bandeau, et c'est voulu : c'est par une restauration que des données de production arrivent normalement là où elles n'ont rien à faire. Les versions antérieures embarquaient le marqueur dans l'archive : les deux côtés de la comparaison venaient alors du même déploiement, et une restauration n'affichait jamais le bandeau (issue #790).

Une instance démarrée avec `SOWEL_SHADOW_MODE=1` est une copie volontaire des données de production : elle a donc toujours une reprise en attente, et le bandeau n'y est pas affiché. Le mode shadow la maintient déjà inerte, et confirmer écrirait l'identité d'origine dans le marqueur du shadow. La copie n'aurait alors plus aucune protection le jour où la variable d'environnement serait oubliée.

### Contenu de l'archive

Voir [Sauvegarde et restauration](architecture/operations.md#backup-restore) pour le format complet.

## Accès aux logs

### Trois sources

| Source                                              | Rétention                                       | Cas d'usage                                                                                     |
| --------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Ring buffer** (mémoire)                           | Perdu au redémarrage                            | Tail live via UI Admin → Logs                                                                   |
| **stdout Docker**                                   | Plafonné à 3 × 10 Mo par conteneur              | `docker logs sowel`                                                                             |
| **Fichiers `pino-roll`** sur le volume `sowel-data` | 14 fichiers journaliers, survit à la recréation | Enquêter après un incident : la seule source qui survit quand l'auto-update recrée le conteneur |

### Taille des logs Docker

`docker-compose.yml` plafonne le stdout de chaque conteneur à `max-size: 10m` /
`max-file: 3`. Sans ce plafond, le driver `json-file` de Docker est **illimité** :
le log d'un conteneur bavard grossit jusqu'à saturer le disque de l'hôte, ce qui
met à terre tous les services de la machine, Sowel compris. Compose applique le
plafond à la **création** du conteneur : sur une install existante, il prendra
donc effet au prochain `docker compose up -d` (ou au prochain auto-update, qui
recrée le conteneur).

InfluxDB est le service le plus bavard : il journalise chaque requête HTTP au
niveau `info` par défaut (écritures, requêtes charts/history, exécutions des
tâches de downsampling), ce qui remplit son log. `docker-compose.yml` lui fixe
donc `INFLUXD_LOG_LEVEL=warn`, ce qui réduit le volume à la source. Le plafond de
taille ci-dessus s'applique toujours. Passez à `error` pour un InfluxDB encore
plus silencieux.

Pour récupérer l'espace déjà perdu sur un hôte en marche, et repérer les autres
coupables :

```bash
# Taille de chaque log de conteneur, le plus gros en dernier
for c in $(docker ps -aq); do
  printf '%s\t%s\n' \
    "$(sudo du -h "$(docker inspect --format '{{.LogPath}}' $c)" | cut -f1)" \
    "$(docker inspect --format '{{.Name}}' $c)"
done | sort -h

# Vider un log en place, sans redémarrage
sudo truncate -s 0 "$(docker inspect --format '{{.LogPath}}' <conteneur>)"
```

Les conteneurs que Sowel ne gère pas (un Zigbee2MQTT installé à côté, par exemple)
gardent leurs propres réglages. Un défaut valable pour tout l'hôte se pose dans
`/etc/docker/daemon.json`, mais il ne s'applique qu'aux conteneurs créés après un
redémarrage du démon :

```json
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
```

### Accéder aux logs fichiers

```bash
# List files
docker exec sowel ls -la /app/data/logs/

# View today's log
docker exec sowel cat /app/data/logs/sowel.6.log

# Grep errors/warns in a time window
docker exec sowel sh -c 'cat /app/data/logs/sowel.6.log | grep -E "2026-04-11T07:" | grep -E "\"level\":\"(error|warn)\""'
```

### Via le script helper

Depuis le repo (sur votre machine de dev) :

```bash
SOWEL_URL=http://<host>:3000 SOWEL_PASSWORD='<pwd>' \
  python3 scripts/logs/fetch-logs.py "" error 100

# Filter by module
SOWEL_URL=http://<host>:3000 SOWEL_PASSWORD='<pwd>' \
  python3 scripts/logs/fetch-logs.py recipe-manager debug 50
```

Ce script interroge le ring buffer via l'API : vous n'obtenez que les logs depuis le dernier redémarrage.

### Augmenter temporairement le niveau de log

```bash
curl -s -X PUT http://<host>:3000/api/v1/logs/level \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"level":"debug"}'
```

Cela n'affecte que le ring buffer (toujours à debug par défaut). Les fichiers de log restent au niveau racine, défini par la variable d'environnement `LOG_LEVEL`.

## Vérification de version

```bash
TOKEN=$(curl -s -X POST http://<host>:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  --data-raw '{"username":"admin","password":"<pwd>"}' | jq -r .accessToken)

curl -s http://<host>:3000/api/v1/system/version \
  -H "Authorization: Bearer $TOKEN" | jq
```

Réponse attendue :

```json
{
  "current": "1.0.8",
  "latest": "1.0.8",
  "updateAvailable": false,
  "releaseUrl": "https://github.com/mchacher/sowel/releases/tag/v1.0.8",
  "dockerAvailable": true,
  "composeManaged": true
}
```

Pour interroger GitHub tout de suite :

```bash
curl -s -X POST http://<host>:3000/api/v1/system/version/check \
  -H "Authorization: Bearer $TOKEN" | jq
```

## Dépannage

### Le conteneur redémarre en boucle

```bash
docker logs --tail 50 sowel
```

Causes courantes :

- Erreur de migration de base de données : cherchez `migration failed` dans les logs
- `/var/run/docker.sock` manquant alors que l'auto-update est activé : cela devrait seulement produire un warning, pas un crash
- InfluxDB non joignable : vérifiez que `sowel-influxdb` tourne

### L'intégration ne se connecte pas

1. Vérifiez le statut dans UI Admin → Intégrations ou via `GET /api/v1/integrations`
2. Vérifiez les logs pour le module plugin spécifique : `plugin:<id>`
3. Vérifiez que les réglages sont configurés sous `integration.<id>.*` dans la table `settings`

### L'auto-update échoue

Symptômes : vous cliquez sur "Update", l'overlay s'affiche, et la page ne recharge jamais.

Le moteur surveille le conteneur helper qu'il a lancé. Un helper qui réussit
recrée Sowel, donc ce processus meurt en premier ; si le helper se termine alors
que Sowel tourne encore, c'est que le swap n'a pas eu lieu. L'overlay est alors
remplacé par **Échec de la mise à jour**, citant la dernière sortie du helper,
le plus souvent un registre injoignable (`dial tcp ...:443: i/o timeout`). Seul
un administrateur voit ce texte : la couche WebSocket masque les chaînes libres
du serveur pour les autres rôles, qui ne voient donc que le résultat. Sowel
continue de servir la version précédente, et le backup pré-update qu'il a pris
est toujours dans `data/backups/`.

Un helper qui se bloque au lieu de sortir est traité lui aussi : au bout de
quinze minutes le moteur l'abandonne, libère la mise à jour et le signale.
L'abandonner ne le tue pas, donc s'il était seulement lent il peut encore mener
le swap à son terme.

Récupération : corrigez la cause et recliquez sur Update. Il n'y a rien à
nettoyer : la tentative suivante supprime elle-même le helper resté en place. Le seul cas
qu'elle refuse est un helper de la tentative précédente **encore en cours** : le
supprimer couperait un `docker compose up -d` en deux, donc la mise à jour
s'arrête sur `Helper "sowel-updater" from a previous attempt is still running`.
Cela vaut pour les deux helpers : un updater bloque un restart et réciproquement,
puisqu'ils pilotent le même projet compose. Attendez-le, ou supprimez-le à la main
une fois que ses logs montrent qu'il est bloqué (`docker rm -f sowel-updater`).
Passé la fenêtre de quinze minutes, la tentative suivante le supprime
d'elle-même : un helper orphelin laissé par un redémarrage de conteneur ne bloque pas les
mises à jour indéfiniment.

```bash
cd /opt/sowel
docker compose up -d                          # recrée le conteneur si le helper est mort en plein swap
docker compose pull && docker compose up -d   # ou mise à jour à la main
```

Investigation :

- `docker logs sowel-updater` : le conteneur helper est conservé après sa sortie (`AutoRemove: false`), pour cet usage
- Les logs de Sowel lui-même : `Update helper spawned` est la dernière ligne avant un swap réussi. `Helper finished without restarting Sowel` marque un helper qui est sorti, `Helper did not return within the watchdog window` un helper qui n'a jamais répondu
- Si Sowel n'est jamais revenu, `docker ps -a` indique si son conteneur est en Exited

### Base de données corrompue

SQLite est en mode WAL, qui résiste aux arrêts brutaux dans la plupart des cas. Si la base est quand même corrompue :

```bash
# Stop sowel
docker compose stop sowel

# Backup the corrupted DB
docker run --rm -v /opt/sowel_sowel-data:/data alpine cp /data/sowel.db /data/sowel.db.broken

# Restore from the most recent local backup
docker run --rm -v /opt/sowel_sowel-data:/data alpine ls /data/backups/

# Then use the restore flow (see above)
```

### Bucket InfluxDB manquant après restauration

Si vous restaurez sur une machine neuve, InfluxDB peut ne pas encore avoir de buckets. Le flux de restauration actuel (spec 059) appelle `ensureBuckets()`, `ensureEnergyBuckets()` et `ensureRainBuckets()` avant d'écrire les données, puis copie la pluie horaire restaurée dans `sowel-rain-hourly` (spec 186), donc cela devrait être automatique. Sinon, vérifiez les logs `sowel-influxdb`.

### Logique horaire cassée (volets à la mauvaise heure, HP/HC erroné)

Sowel prend son fuseau horaire dans la variable `TZ`, sinon d'après l'emplacement de la maison, sinon il utilise UTC. Vérifiez-le dans **Administration > Logement**. S'il est faux, corrigez la ligne `TZ` de `docker-compose.yml`, ou retirez-la et renseignez l'emplacement de la maison, puis lancez `docker compose up -d`. Voir [Fuseau horaire](architecture/operations.md#timezone-handling) et la spec 061 sur [github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location](https://github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location).

## Exemple de déploiement de référence

Un déploiement domestique typique sur un seul hôte ressemble à ceci :

- **Hôte** : n'importe quelle VM Linux ou SBC (x86_64 ou ARM64, 4 Go de RAM ou plus recommandés)
- **Chemin** : `/opt/sowel/`
- **Accès** : LAN `http://<votre-hote>:3000`
- **Conteneurs** : `sowel` + `sowel-influxdb`
- **Fuseau** : `TZ=<votre-fuseau>` dans le fichier compose, écrit par le script d'installation quand il détecte un fuseau. Sans lui, Sowel utilise le fuseau de l'emplacement de la maison
- **Version actuelle** : `docker logs sowel | grep "Sowel engine started"`
- **Backups** : locaux dans `data/backups/` (auto), plus des téléchargements manuels conservés hors de l'hôte
- **MQTT** : `mosquitto`, [géré par Sowel](#services-geres-spec-238) ou lancé à la main sur le même hôte, utilisé par les plugins `zigbee2mqtt` et `lora2mqtt`
- **Zigbee2MQTT** : géré par Sowel, ou daemon lancé à la main sur le même hôte. Une instance par coordinateur Zigbee : plusieurs instances partagent le broker, chacune avec son base topic et son répertoire de données, et le plugin `zigbee2mqtt` les dessert toutes. Voir [Plusieurs coordinateurs Zigbee](../user/host-setup.md#plusieurs-coordinateurs-zigbee).

Le schéma des connexions :

```
         Internet
            |
     Cloudflare Tunnel (optionnel, voir le guide d'accès distant)
            |
     votre-hote (VM Linux)
     +-- docker: sowel           (port 3000)
     +-- docker: sowel-influxdb
     +-- docker: mosquitto       (MQTT broker, 1883)
     +-- systemd: zigbee2mqtt   (lit le coordinateur Zigbee USB)
     +-- systemd: lora2mqtt     (lit le dongle LoRa USB)
     +-- systemd: cloudflared   (tunnel)
```
