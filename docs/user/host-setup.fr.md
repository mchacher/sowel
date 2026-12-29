# Préparer l'hôte

Si vous installez Sowel sur une machine fraîchement préparée (Raspberry Pi, mini-PC, VM Debian/Ubuntu), cette page couvre les deux dépendances que Sowel n'embarque pas : **Docker** et un **broker MQTT** (optionnel, selon les plugins que vous utilisez).

!!! info "Vous avez déjà Docker et/ou un broker MQTT ?"

    Passez directement à [Premiers pas : Installation](getting-started.md#installation).

!!! tip "Un tutoriel pas à pas pour le Raspberry Pi"

    [Installer Sowel sur un Raspberry Pi](https://sowel.org/fr/tutoriels/installer-sowel-sur-un-raspberry-pi/), sur sowel.org, va du disque vide à la première connexion, avec une image à chaque étape. Cette page est la référence : tous les cas, toutes les options.

## Spécificités Raspberry Pi

Cette section ne concerne **que les Raspberry Pi** (3, 4, 5). Sur un PC/serveur Debian ou Ubuntu standard, sautez à [Installer Docker](#installer-docker).

### Système 64-bit obligatoire

Sowel ne fonctionne qu'en 64-bit. Vérifiez :

```bash
uname -m   # doit retourner "aarch64"
```

Si vous voyez `armv7l`, reflashez la carte SD avec **Raspberry Pi OS Lite 64-bit** via Raspberry Pi Imager.

### Carte SD ou SSD

Sowel et InfluxDB écrivent en continu. Une carte SD grand public lâche en général au bout de 6 à 12 mois.

- **Minimum** : carte SD haute endurance (SanDisk High Endurance, Samsung PRO Endurance), 64 Go ou plus.
- **Recommandé** : SSD USB3 branché sur un port USB bleu. Beaucoup plus fiable et plus rapide.

### Augmenter le swap

Par défaut, Raspberry Pi OS alloue 100 Mo de swap, ce qui est trop juste lors des compactions InfluxDB.

```bash
sudo nano /etc/dphys-swapfile
# changer CONF_SWAPSIZE=100 en CONF_SWAPSIZE=1024
sudo systemctl restart dphys-swapfile
```

## Installer Docker

Procédure officielle, valable sur Raspberry Pi OS, Debian et Ubuntu.

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Puis **déconnectez-vous et reconnectez-vous** (ou lancez `newgrp docker`) pour que la nouvelle appartenance au groupe prenne effet :

```bash
newgrp docker
groups        # doit maintenant inclure "docker"
docker ps     # doit fonctionner sans sudo
```

!!! warning "N'oubliez pas de vous reconnecter"

    Si vous lancez le script d'installation Sowel sans vous être reconnecté, il échoue avec `Error: cannot reach the Docker daemon`. Votre utilisateur est bien dans le groupe `docker`, mais votre **session shell courante** ne le sait pas encore.

Activez Docker au démarrage (normalement fait automatiquement, à vérifier) :

```bash
sudo systemctl enable docker
docker run --rm hello-world    # test
```

## Installer un broker MQTT (optionnel)

**Le plus simple est de laisser Sowel s'en charger.** Une fois Sowel lancé, ajouter le Zigbee dans **Administration > Connexions** installe Mosquitto et Zigbee2MQTT, les relie et les tient à jour : voir [Connexions](connections.md#quand-elle-a-besoin-dun-service). Passez cette section et allez à [Bien démarrer](getting-started.md#installation).

Les étapes ci-dessous s'adressent à ceux qui préfèrent faire tourner leur propre broker.

!!! info "Sowel n'embarque pas de broker MQTT"

    Les plugins basés sur MQTT (Zigbee2MQTT, LoRa2MQTT, Tasmota, Shelly...) ont besoin d'un broker accessible sur le LAN. Si vous en avez déjà un, passez à la suite. Si vous n'utilisez aucun plugin MQTT, cette section ne vous concerne pas.

Procédure pour Mosquitto, valable sur Raspberry Pi OS, Debian et Ubuntu.

### Installation

```bash
sudo apt update
sudo apt install -y mosquitto mosquitto-clients
```

Le service démarre automatiquement mais n'écoute que sur `localhost:1883` par défaut depuis Debian Bookworm.

### Ouvrir au LAN

Créez `/etc/mosquitto/conf.d/sowel.conf` :

```
listener 1883 0.0.0.0
allow_anonymous true
```

Deux lignes suffisent. Toutes les autres options (`persistence`, `persistence_location`, etc.) sont déjà dans le `/etc/mosquitto/mosquitto.conf` par défaut. **Ne les redéfinissez pas**, Mosquitto refuse les valeurs dupliquées.

Puis :

```bash
sudo systemctl restart mosquitto
sudo systemctl status mosquitto   # doit afficher "active (running)"
```

!!! warning "Sécurité de `allow_anonymous true`"

    Sans authentification, n'importe quelle machine du LAN peut publier et s'abonner. **Acceptable** pour une installation domestique qui reste sur le LAN, derrière la box. **À éviter** si le port 1883 est exposé à Internet, ou sur un LAN partagé non fiable.

    Pour ajouter un mot de passe, voir la [documentation Mosquitto](https://mosquitto.org/man/mosquitto-conf-5.html).

### Tester

Depuis une autre machine du LAN :

```bash
# terminal 1 (abonnement)
mosquitto_sub -h <ip-de-l'hôte> -p 1883 -t test/#

# terminal 2 (publication)
mosquitto_pub -h <ip-de-l'hôte> -p 1883 -t test/hello -m "ok"
```

Si le message arrive, le broker est joignable. Zigbee2MQTT lui-même utilise `mqtt://<ip-de-l'hôte>:1883`, ou `mqtt://localhost:1883` s'il tourne directement sur l'hôte (pas dans un conteneur).

### Pointer Sowel vers le broker

Sowel tourne dans un conteneur : `localhost` et `127.0.0.1` dans l'URL du broker d'un plugin désignent le conteneur Sowel lui-même, pas l'hôte. Pour joindre un broker sur la même machine, utilisez :

```
mqtt://host.docker.internal:1883
```

C'est la valeur que les plugins MQTT proposent par défaut. Ce nom n'existe que si le service `sowel` de votre `docker-compose.yml` le déclare, ce que fait le compose officiel :

```yaml
services:
  sowel:
    # ...
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

Une installation faite avec un compose plus ancien peut ne pas avoir ces deux lignes. Ajoutez-les, puis recréez le conteneur avec `docker compose up -d`. Pour vérifier, `docker exec sowel getent hosts host.docker.internal` doit afficher une adresse.

L'IP LAN de l'hôte (`mqtt://192.168.1.10:1883`) fonctionne aussi, tant qu'elle ne change pas : donnez à l'hôte une adresse fixe ou une réservation DHCP. Un broker sur une autre machine se joint toujours par son IP ou son nom.

Quand une intégration n'arrive pas à se connecter, sa page dans **Administration > Connexions** en donne la raison.

## Plusieurs coordinateurs Zigbee

Un seul coordinateur Zigbee suffit à la plupart des maisons. Un deuxième devient nécessaire quand le bâtiment est trop grand pour un seul maillage, quand une dépendance est hors de portée, ou quand vous atteignez la limite d'appareils du coordinateur.

Avec les [Services](services.md#plusieurs-cles), Sowel installe un Zigbee2MQTT par coordinateur, et ajoute son topic de base au plugin une fois relié. La suite de cette section concerne les instances que vous faites tourner vous-même ; les conseils sur les base topics et les canaux valent dans les deux cas.

Zigbee2MQTT pilote **un coordinateur par instance**. Deux coordinateurs demandent donc deux instances Z2M, mais toujours **un seul broker MQTT** et **un seul** plugin Zigbee2MQTT dans Sowel.

!!! warning "Chaque instance a besoin de son propre base topic"

    Ne donnez jamais le même `base_topic` à deux instances. `bridge/devices`, `bridge/info` et `bridge/state` sont des topics retenus : les instances écraseraient mutuellement leur liste d'appareils, et Sowel verrait les réseaux apparaître et disparaître à tour de rôle.

### Un conteneur par coordinateur

Chaque instance a besoin de son propre volume de données, base topic, port de frontend et canal Zigbee :

```yaml
services:
  zigbee2mqtt:
    image: koenkk/zigbee2mqtt
    restart: unless-stopped
    volumes:
      - ./z2m-data:/app/data
    ports:
      - 8080:8080

  zigbee2mqtt-annexe:
    image: koenkk/zigbee2mqtt
    restart: unless-stopped
    volumes:
      - ./z2m-annexe-data:/app/data # volume séparé — ne jamais le partager
    ports:
      - 8081:8080
```

Puis, dans le `data/configuration.yaml` de chaque instance :

```yaml
# instance 1                     # instance 2
mqtt:                            mqtt:
  base_topic: zigbee2mqtt          base_topic: zigbee2mqtt_annexe
  server: mqtt://<ip-hôte>:1883    server: mqtt://<ip-hôte>:1883
serial:                          serial:
  port: tcp://<ip-coord1>:6638     port: tcp://<ip-coord2>:6638
  adapter: zstack                  adapter: zstack
advanced:                        advanced:
  channel: 11                      channel: 25
frontend:                        frontend:
  port: 8080                       port: 8080
```

Ces mêmes réglages sont accessibles depuis l'interface web de Z2M, sous **Paramètres → MQTT**, **Avancé** et **Port série**, ce qui évite d'éditer le fichier à la main.

!!! tip "Utilisez des canaux Zigbee différents"

    Deux réseaux sur le même canal et à portée radio l'un de l'autre se partagent le temps d'antenne et se dégradent mutuellement. Choisissez des canaux éloignés : 11, 15, 20 et 25 sont les valeurs habituelles. Réglez le canal **avant d'appairer les appareils** : le changer ensuite peut vous obliger à ré-appairer une partie du réseau.

### Déclarer les réseaux dans Sowel

Dans **Administration > Connexions**, ouvrez **Zigbee2MQTT** et listez les base topics dans le champ **Zigbee2MQTT Base Topic(s)**, séparés par des virgules :

```
zigbee2mqtt, zigbee2mqtt_annexe
```

Le premier réseau conserve les noms d'appareils tels quels. Les appareils des réseaux suivants sont préfixés par leur base topic (`zigbee2mqtt_annexe/lampe_cuisine`), afin que deux réseaux puissent héberger le même nom sans que leurs appareils ne fusionnent dans Sowel.

!!! warning "L'ordre de la liste fait partie de l'identité des appareils"

    Les identifiants d'appareils dérivent de cette liste. La réordonner, ou renommer un base topic, fait passer les appareils concernés pour des nouveaux : leurs équipements restent liés aux anciens, montrés hors ligne, jusqu'à ce que vous changiez leur device. Ajoutez les nouveaux réseaux à la fin.

Si vous savez que les noms sont uniques sur l'ensemble de vos réseaux, vous pouvez supprimer le préfixe d'un réseau donné en terminant son entrée par deux-points :

```
zigbee2mqtt, zigbee2mqtt_annexe:
```

Deux appareils portant le même nom deviennent alors silencieusement un seul appareil Sowel : ne le faites que si vous maîtrisez le nommage.

Ajouter un troisième coordinateur plus tard, ce sont les mêmes trois étapes : un nouveau conteneur avec son volume, son port, son base topic et son canal, puis ce base topic ajouté à la fin de la liste.

## Dépannage

### Un plugin MQTT reste déconnecté

Sa page dans **Administration > Connexions** donne la raison (le message est en anglais) :

- **Cannot resolve host.docker.internal** : les lignes `extra_hosts` manquent dans votre compose. Voir [Pointer Sowel vers le broker](#pointer-sowel-vers-le-broker).
- **Connection refused** : rien n'écoute à cette adresse et sur ce port. Vérifiez que Mosquitto tourne (`systemctl status mosquitto`) et écoute au-delà de localhost (`listener 1883 0.0.0.0`, voir [Ouvrir au LAN](#ouvrir-au-lan)). Avec `localhost` ou `127.0.0.1` dans l'URL, passez à `host.docker.internal`.
- **Credentials rejected** : vérifiez l'utilisateur et le mot de passe MQTT dans les réglages du plugin.

### `Error: cannot reach the Docker daemon`

Votre utilisateur n'est pas dans le groupe `docker`, ou votre session shell n'a pas rechargé ses groupes. Voir [Installer Docker](#installer-docker).

### Mosquitto refuse de démarrer : `Duplicate persistence_location`

Vous avez redéfini `persistence_location` (ou `persistence`) dans votre `conf.d/sowel.conf`. Ces options sont déjà dans le `mosquitto.conf` par défaut. Retirez-les de votre fichier : il ne doit contenir que `listener` et `allow_anonymous`.

### `Start request repeated too quickly`

Après plusieurs tentatives de démarrage ratées, systemd bloque les nouvelles requêtes `start`. Réinitialisez le compteur :

```bash
sudo systemctl reset-failed mosquitto
sudo systemctl start mosquitto
```
