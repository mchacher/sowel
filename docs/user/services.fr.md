# Services

Pour le Zigbee, un plugin ne suffit pas : il faut un broker qui transporte les messages (Mosquitto) et un programme qui parle à la clé USB (Zigbee2MQTT). Sowel installe les deux pour vous, les relie entre eux et aux plugins, puis les surveille, les met à jour et les sauvegarde. Aucun terminal n'est nécessaire.

Les services se gèrent depuis **Administration > Services** (admin uniquement).

![La page Services](../screenshots/services-fr.png)

| Service         | À quoi il sert                                                                               |
| --------------- | -------------------------------------------------------------------------------------------- |
| **Mosquitto**   | Le broker MQTT. Zigbee2MQTT, Tasmota, Shelly et beaucoup d'autres appareils passent par lui. |
| **Zigbee2MQTT** | Connecte les appareils Zigbee, avec une clé USB ou un coordinateur réseau.                   |

Vous avez déjà votre broker ou votre Zigbee2MQTT ? Rien ne change : ils continuent de fonctionner, et vous pouvez toujours régler les plugins à la main.

---

## Avant de commencer

Sowel doit avoir accès au Docker de sa machine. Le `docker-compose.yml` officiel le lui donne déjà, pour le bouton **Mettre à jour**. Sans cet accès, la page le dit et propose de [préparer les fichiers d'une installation à la main](#installer-a-la-main).

!!! warning "Ce que signifie l'accès à Docker"

    Qui contrôle Sowel peut contrôler toute la machine, puisque Sowel peut y lancer n'importe quel conteneur. C'était déjà vrai pour ses propres mises à jour. Réservez les comptes administrateur aux personnes de confiance, avec un mot de passe solide, et activez la double authentification si Sowel est accessible de l'extérieur.

---

## Installer le Zigbee d'un coup

1. Branchez la clé sur la machine qui fait tourner Sowel.
2. Dans **Administration > Plugins**, installez le plugin **Zigbee2MQTT**, ou mettez-le à jour si vous l'avez déjà.
3. Ouvrez son panneau, sous **Administration > Intégrations**. Sous **Services utilisés**, choisissez **Installer Zigbee2MQTT**.
4. Choisissez la clé dans la liste. Sowel reconnaît les plus courantes et remplit leur type.
5. Pour le broker, choisissez **Un nouveau Mosquitto, installé d'abord**, ou celui que vous avez déjà.
6. Choisissez **Installer**. Vous pouvez fermer le panneau, l'installation continue. Le plugin reçoit ensuite ses réglages tout seul.

![Le formulaire d'installation de Zigbee2MQTT](../screenshots/services-install-fr.png)

Quand les deux services sont **En marche**, appairez vos appareils depuis l'interface de Zigbee2MQTT : ouvrez le service, puis **Ouvrir l'interface**. Ils apparaissent dans Sowel, sous **Appareils**.

!!! tip "Le canal Zigbee se choisit une fois"

    Il est dans les **Réglages avancés**, 11 par défaut. Changez-le avant d'appairer : ensuite, certains appareils peuvent être à réappairer.

### Plusieurs clés

Dans **Administration > Services**, sur la carte Zigbee2MQTT, choisissez **Ajouter un autre**, avec un autre nom, un autre **topic de base** et un autre canal. Ouvrez ensuite le panneau du plugin et choisissez **Relier à**, suivi de ce nom. Un seul broker et un seul plugin suffisent pour toutes les clés. Voir [Plusieurs coordinateurs Zigbee](host-setup.md#plusieurs-coordinateurs-zigbee) pour le choix des canaux.

---

## Les appareils qui utilisent directement le broker

Tasmota, Shelly et d'autres publient eux-mêmes sur le broker. Deux réglages de Mosquitto les concernent, désactivés par défaut :

- **Accessible depuis le réseau local** ouvre le port 1883 de la machine. Les appareils se connectent avec l'utilisateur **devices**. Son mot de passe est sur la page du service, sous **Utilisateurs du broker**.
- **Accepter les appareils sans mot de passe** sert à remplacer un broker qui n'en demandait pas. Plus aucun mot de passe n'est vérifié, même faux : un appareil qui a gardé un ancien identifiant se connecte quand même. En contrepartie, toute personne sur votre réseau peut lire et commander vos appareils.

---

## La page d'un service

Cliquez sur un service pour ouvrir sa page : son état, sa version, ce à quoi il est relié, son journal et ses réglages.

![La page d'un service Zigbee2MQTT](../screenshots/services-detail-fr.png)

- **Démarrer**, **Arrêter** et **Redémarrer** font ce qu'ils disent. Un service arrêté le reste, même après un redémarrage de la machine.
- **Modifier** change ses réglages, puis le redémarre. Ses données sont gardées.
- **Ouvrir l'interface** ouvre Zigbee2MQTT à travers Sowel, réservé aux administrateurs connectés. Rien n'est ouvert sur votre réseau.
- **Journal** montre ce que fait le service, en direct. **Événements** laisse de côté les lignes de routine : les valeurs envoyées par les appareils, que Sowel affiche déjà, et les vérifications de santé de Sowel. **Alertes** garde les alertes et les erreurs, **Tout** montre l'ensemble. Cliquez sur une ligne pour lire le message entier. Le téléchargement donne le journal tel que le service l'a écrit.
- **Réglages** est replié. Cliquez dessus pour les lire.

Un service tourne de son côté : redémarrer ou mettre à jour Sowel ne l'arrête pas.

| État           | Ce qu'il veut dire                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------- |
| **En marche**  | Tout va bien.                                                                                   |
| **En panne**   | Il tourne mais ne répond pas, ou il redémarre sans arrêt. Son journal dit pourquoi.             |
| **À vérifier** | Il faut votre intervention : rebrancher la clé, en choisir une autre, libérer un nom déjà pris. |
| **Erreur**     | La dernière opération a échoué. La page donne la raison et ce que vous pouvez faire.            |
| **Supprimé**   | Son conteneur a été effacé en dehors de Sowel. **Le recréer** le ramène avec ses données.       |

Un service qui redémarre sans arrêt, ou qui reste arrêté plus de deux minutes sans que vous l'ayez demandé, déclenche aussi une alarme.

---

## Les plugins et les services

Un plugin qui peut utiliser un service montre une partie **Services utilisés** dans son panneau, sous **Administration > Intégrations**. Installez un service depuis cet endroit, ou choisissez **Relier à** pour un service qui tourne déjà : un service installé depuis la page **Services** n'est pas relié tout seul. Une fois relié, Sowel remplit l'adresse du broker, l'utilisateur, le mot de passe et le topic de base, et suit leurs changements. Ces champs sont alors verrouillés : **Détacher** vous les rend, avec leurs dernières valeurs.

Si cette partie n'apparaît pas, mettez le plugin à jour. Un plugin qui ne la propose pas se règle à la main : l'adresse du broker est `mqtt://sowel-mosquitto:1883`, avec l'utilisateur **sowel** et le mot de passe affiché sous **Utilisateurs du broker**.

---

## Mises à jour

Quand une nouvelle version est prête, elle s'affiche sur la carte du service et dans le panneau des mises à jour, avec celles de Sowel et des plugins. Rien ne s'installe sans vous.

Pendant une mise à jour, Sowel copie d'abord les données du service. Si la nouvelle version ne démarre pas, il revient à la précédente avec ses données.

---

## Sauvegardes

La [sauvegarde](../technical/deployment.md#backup-et-restauration) de Sowel comprend les services : leurs réglages, leurs mots de passe, le réseau Zigbee et ses appareils appairés. Après une restauration sur une autre machine, Sowel les réinstalle. Si la clé n'est pas la même, le service attend que vous la choisissiez.

!!! warning "Un fichier de sauvegarde contient vos mots de passe et vos clés Zigbee"

    Gardez-le en lieu sûr.

---

## Désinstaller

**Désinstaller** arrête le service et vous laisse choisir :

- **Garder les données** : une réinstallation retrouvera le réseau Zigbee et ses appareils.
- **Supprimer aussi les données** : pour Zigbee2MQTT, tous les appareils seront à réappairer. Sowel vous demande de taper le nom du service.

Un service encore utilisé par une intégration ou un autre service ne peut pas être désinstallé.

---

## Confier votre installation actuelle à Sowel

Vous faites tourner vous-même Mosquitto ou Zigbee2MQTT, et vous voulez que Sowel prenne le relais. Cela se fait à la main, dans un terminal sur la machine, avec quelques secondes à quelques minutes sans Zigbee. Aucun appareil n'est à réappairer.

Faites d'abord une [sauvegarde](../technical/deployment.md#backup-et-restauration), et déplacez **un service à la fois**. Les anciens programmes restent en place, prêts à repartir.

!!! note "Le nom des conteneurs"

    Les commandes ci-dessous utilisent `sowel-zigbee2mqtt` et `sowel-mosquitto`, les noms que Sowel donne quand son `docker-compose.yml` est dans un dossier nommé `sowel`. Sinon, `docker ps -a` montre les vôtres.

### Zigbee2MQTT

1. Amenez votre Zigbee2MQTT à la version que propose la page Services, ou proche, pour ne changer qu'une chose à la fois.
2. Notez son **topic de base**, son **canal** et son **dossier de données** (souvent `/opt/zigbee2mqtt/data`). Les deux premiers sont dans `configuration.yaml`.
3. Dans **Administration > Services**, installez Zigbee2MQTT avec **la même clé, le même topic de base et le même canal**. Pour le broker, choisissez **Un que j'ai déjà** et donnez l'adresse du vôtre. Pour un broker sur la même machine, c'est `mqtt://` suivi de l'adresse IP de la machine sur votre réseau, par exemple `mqtt://192.168.1.10:1883`. `localhost` et `host.docker.internal` ne marchent pas depuis un service.
4. Dans les **Réglages avancés**, cochez **Installer sans démarrer**, puis installez.
5. Arrêtez l'ancien et copiez ses données :

   ```bash
   sudo systemctl disable --now zigbee2mqtt

   cd /opt/zigbee2mqtt/data
   sudo tar --owner=0 --group=0 --exclude=./log -cf - . | docker cp - sowel-zigbee2mqtt:/app/data
   ```

6. Dans Sowel, **démarrez** le service. Vérifiez dans son journal qu'il retrouve vos appareils, puis essayez-en quelques-uns.

!!! danger "Jamais les deux en même temps"

    Deux Zigbee2MQTT sur la même clé se gênent. Pour revenir en arrière, arrêtez **d'abord** le service dans Sowel, puis relancez l'ancien : `sudo systemctl enable --now zigbee2mqtt`.

`--owner=0 --group=0` compte : sans lui, le service ne peut pas écrire ses propres fichiers et redémarre sans arrêt, avec `EACCES` dans son journal.

### Mosquitto

Tout ce qui utilise MQTT perd sa connexion quelques secondes : notez avant quels appareils passent par le broker.

1. Dans **Administration > Services**, installez Mosquitto avec **Accessible depuis le réseau local** activé. Si votre broker ne demande pas de mot de passe, activez aussi **Accepter les appareils sans mot de passe** : vos appareils n'auront rien à changer. Sinon, chaque appareil a besoin de l'utilisateur **devices** et de son nouveau mot de passe.
2. Dans les **Réglages avancés**, cochez **Installer sans démarrer**, puis installez.
3. Arrêtez l'ancien et copiez ses messages conservés :

   ```bash
   sudo systemctl disable --now mosquitto

   cd /var/lib/mosquitto
   sudo tar --owner=1883 --group=1883 -cf - mosquitto.db | docker cp - sowel-mosquitto:/mosquitto/data
   ```

4. Dans Sowel, **démarrez** le service, puis vérifiez que chaque appareil publie de nouveau. Certains programmes ne se reconnectent pas seuls : redémarrez-les.

Pour revenir en arrière, arrêtez le service dans Sowel, puis `sudo systemctl enable --now mosquitto`.

Si vos anciens programmes tournent dans Docker, remplacez les commandes `systemctl` par `docker stop` et `docker start`, et prenez leurs fichiers dans leur volume.

---

## Installer à la main

Sans accès à Docker, Sowel ne peut pas installer un service lui-même. **Installer à la main** prépare alors le fichier `docker-compose` et les fichiers de réglages, à lancer sur la machine, avec les valeurs à saisir dans le plugin. Sowel ne surveille, ne met à jour et ne sauvegarde pas un service installé ainsi.

---

## En cas de problème

**« Un port dont il a besoin est déjà utilisé sur cette machine »**
Un autre broker écoute déjà sur le port 1883, souvent un Mosquitto installé à la main. Utilisez-le (**Un que j'ai déjà**), ou [confiez-le à Sowel](#confier-votre-installation-actuelle-a-sowel).

**« La clé USB n'est pas branchée »**
Rebranchez-la, puis **Démarrer**. Si vous l'avez remplacée, utilisez **Choisir la clé**.

**Le service tourne, mais le plugin reste déconnecté**
Ouvrez le panneau du plugin : il nomme le service en cause, et propose de le démarrer s'il est arrêté. Si le plugin et Zigbee2MQTT utilisent deux brokers différents, la page du service le dit.
