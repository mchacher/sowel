# Vue d'ensemble de l'architecture { #vue-densemble-de-larchitecture }

Les parties du moteur, le trajet d'un message et l'emplacement du code.
{ .sowel-lead }

Sowel est un seul processus Node.js, avec une interface web. Il garde son état dans un fichier SQLite et son historique dans InfluxDB. Tout ce qui est propre à une marque, à un protocole ou à une automatisation vit hors du moteur, dans des [plugins](architecture/plugins.md).

## Concepts clés { #concepts-metier-cles }

Un appareil est ce qui est sur le réseau. Un équipement est ce qui est dans la pièce.

```mermaid
flowchart LR
  accTitle: Appareils, équipements et zones
  accDescr: Un relais à deux sorties donne deux équipements, la lampe de la cuisine et celle du cellier. Un capteur de mouvement et un thermomètre donnent ensemble un seul équipement, le capteur de la cuisine. Les équipements sont dans les zones Cuisine et Cellier, toutes deux dans la zone Rez-de-chaussée.
  subgraph network["Appareils, sur le réseau"]
    relay["Relais"]:::outside
    motion["Mouvement"]:::outside
    thermo["Température"]:::outside
  end
  subgraph room["Équipements, dans la pièce"]
    pantry["Lampe<br/>du cellier"]
    light["Lampe<br/>de la cuisine"]
    sensor["Capteur<br/>de la cuisine"]
  end
  subgraph home["Zones"]
    zpantry["Cellier"]:::quiet
    zkitchen["Cuisine"]:::quiet
    floor["Rez-de-chaussée"]:::quiet
  end
  relay --> pantry
  relay --> light
  motion --> sensor
  thermo --> sensor
  pantry --> zpantry
  light --> zkitchen
  sensor --> zkitchen
  zpantry --> floor
  zkitchen --> floor
```

| Terme                 | Ce que c'est                                                                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Appareil** (device) | Le matériel, trouvé par un plugin. Il a des données brutes et des ordres. Personne ne s'en sert directement.                                                                         |
| **Équipement**        | Ce que les gens voient et commandent. Il est lié à un ou plusieurs appareils, et peut aussi avoir des données calculées par Sowel.                                                   |
| **Zone**              | Une pièce, un étage, la maison. Les zones s'emboîtent, et chacune résume ses équipements : du mouvement si un capteur en voit, la température moyenne, le nombre de lampes allumées. |
| **Recette**           | Un modèle d'automatisation avec des paramètres : déclencheurs, conditions, actions. Une copie réglée et en marche est une **instance**.                                              |
| **Mode**              | Un état qui a un nom, comme « Nuit » ou « Absence », avec un effet sur chaque zone. Une personne, le calendrier ou un bouton physique l'active.                                      |

Les types, les tables et les règles de chacun sont dans le [modèle de données](data-model.md).

## Le pipeline réactif { #pipeline-reactif }

Tout message d'un appareil passe par les mêmes étapes. Chaque étape émet un événement, que la suivante écoute.

```mermaid
flowchart TB
  accTitle: Le pipeline réactif
  accDescr: Un appareil parle à son plugin. Le gestionnaire d'appareils range la valeur et émet device.data.updated. Le gestionnaire d'équipements met à jour les équipements liés et émet equipment.data.changed. L'agrégateur recalcule les zones et émet zone.data.changed. Les instances de recettes écoutent les équipements et les zones et peuvent envoyer des ordres, qui reviennent au gestionnaire d'équipements. Le WebSocket, l'historique, l'énergie, les publishers et le fil d'activité écoutent les mêmes événements.
  device["Appareil"]:::outside
  plugin["Plugin d'intégration<br/>reçoit et décode"]
  devices["Gestionnaire d'appareils<br/>range les données"]
  equipments["Gestionnaire d'équipements<br/>liaisons et calculs"]:::key
  zones["Agrégateur de zones<br/>résume chaque zone"]
  recipes["Instances de recettes<br/>décident"]
  others["Autres écouteurs<br/>WebSocket, historique,<br/>énergie, activité"]:::quiet
  device -- "message ou lecture" --> plugin
  plugin --> devices
  devices -- "device.data.updated" --> equipments
  equipments -- "equipment.data.changed" --> zones
  equipments --> recipes
  equipments --> others
  zones -- "zone.data.changed" --> recipes
```

Un ordre fait le chemin inverse. Une recette, un mode, un bouton et l'API utilisent tous la même méthode, `EquipmentManager.executeOrder()` : les mêmes contrôles et le même suivi s'appliquent donc à chacun.

```mermaid
flowchart LR
  accTitle: Le trajet d'un ordre
  accDescr: Une personne, une recette, un mode ou un bouton envoie un ordre au gestionnaire d'équipements. Il résout la valeur et la remet au plugin, qui l'envoie à l'appareil. L'appareil annonce son nouvel état, et le suivi des ordres vérifie que l'effet a été vu.
  who["Émetteur<br/>personne, recette, mode"]:::quiet
  equipments["Gestionnaire<br/>d'équipements"]:::key
  plugin["Plugin<br/>d'intégration"]
  device["Appareil"]:::outside
  tracker["Suivi des ordres<br/>vérifie l'effet"]
  who --> equipments --> plugin --> device
  device -- "nouvel état" --> tracker
```

Voir [Livraison des ordres](architecture/plugins.md#order-delivery-when-an-integration-is-unreachable) pour ce qui se passe quand l'intégration ne répond pas.

### Event bus { #event-bus }

Le bus (`src/core/event-bus.ts`) est un `EventEmitter` typé. Ses événements forment une seule union discriminée TypeScript, `EngineEvent`.

- Un gestionnaire d'événement ne bloque jamais et ne lève jamais d'erreur.
- `zone.data.changed` n'est émis que pour une zone dont le résumé a vraiment changé. Une zone est recalculée quand les données ou l'état d'un équipement changent (un capteur hors ligne sort de la moyenne), et quand les zones changent. Le premier calcul, au démarrage, est silencieux.
- `EquipmentStatusTracker` ne revérifie que les équipements liés à un appareil qui parle, et tous après un changement d'équipement et à chaque minute.
- Les clients WebSocket reçoivent les événements par lots, toutes les 200 ms. Dans un lot, seule la dernière valeur de chaque `device.data.updated`, `equipment.data.changed` et `zone.data.changed` est envoyée.

### Principaux événements { #types-devenements }

| Événement                         | Contenu                                                        | Quand                                                |
| --------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| `device.discovered`               | `device: Device`                                               | Un appareil nouveau, ou renommé (spec 265)           |
| `device.removed`                  | `deviceId, deviceName`                                         | Un appareil est supprimé                             |
| `device.status_changed`           | `deviceId, deviceName, status`                                 | En ligne ou hors ligne                               |
| `device.data.updated`             | `deviceId, deviceName, dataId, key, value, previous`           | Un appareil a annoncé une valeur                     |
| `equipment.data.changed`          | `equipmentId, alias, value, previous`                          | Une valeur liée a changé                             |
| `equipment.home_battery.changed`  | `equipmentId`                                                  | Une mesure de batterie est perdue, fausse ou revenue |
| `equipment.order.started`         | `equipmentId, orderAlias, source?`                             | Un ordre est valide et va partir                     |
| `equipment.order.executed`        | `equipmentId, orderAlias, value, source?, partOf?, composite?` | Un ordre a été remis                                 |
| `zone.data.changed`               | `zoneId, aggregatedData`                                       | Le résumé d'une zone a changé (envoyé en entier)     |
| `system.started`                  | aucun                                                          | Le moteur a fini de démarrer                         |
| `system.integration.connected`    | `integrationId`                                                | Une intégration est joignable                        |
| `system.integration.disconnected` | `integrationId`                                                | Une intégration n'est plus joignable                 |
| `settings.changed`                | `keys`                                                         | Des réglages ont changé                              |
| `mode.activated`                  | `modeId, modeName`                                             | Un mode est activé                                   |
| `mode.deactivated`                | `modeId, modeName`                                             | Un mode est désactivé                                |
| `recipe.instance.state.changed`   | `instanceId, recipeId`                                         | Une instance a changé d'état                         |
| `activity.added`                  | `item: ActivityItem`                                           | Une ligne de plus dans le fil d'activité (spec 101)  |

Le [modèle de données](data-model.md#5-event-bus-events) donne les autres.

## Stack technique { #stack-technique }

### Backend { #backend }

| Technologie                  | Rôle                                                      |
| ---------------------------- | --------------------------------------------------------- |
| **Node.js 24+**              | Environnement d'exécution                                 |
| **TypeScript** (mode strict) | Langage                                                   |
| **Fastify**                  | Serveur HTTP                                              |
| **SQLite** (better-sqlite3)  | Base principale, par une API synchrone, en mode WAL       |
| **InfluxDB 2.x**             | Séries temporelles : historique et énergie                |
| **ws**                       | Serveur WebSocket                                         |
| **mqtt.js**                  | Client MQTT des publishers. Chaque plugin apporte le sien |
| **pino**                     | Logs JSON structurés                                      |

### Interface { #frontend }

| Technologie        | Rôle                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- |
| **React 19**       | Bibliothèque d'interface                                                                                              |
| **TypeScript**     | Langage                                                                                                               |
| **Vite 8**         | Build et serveur de développement                                                                                     |
| **Tailwind CSS 4** | Classes utilitaires seulement. Il n'y a pas de `tailwind.config.js` : les tokens sont dans `design-system/tokens.css` |
| **Zustand**        | Gestion d'état                                                                                                        |
| **Lucide React**   | Icônes, trait de 1,5 px                                                                                               |

### Infrastructure { #infrastructure }

| Technologie                         | Rôle                                |
| ----------------------------------- | ----------------------------------- |
| **Docker + docker-compose**         | Déploiement                         |
| **Politique de redémarrage Docker** | Relance le processus, en production |

## Structure du projet { #structure-du-projet }

```text
sowel/
├── src/
│   ├── index.ts                 # Point d'entrée
│   ├── config.ts                # Lecture des variables d'environnement
│   ├── core/                    # event-bus, database (SQLite), influx, logger, settings-manager,
│   │                            # timezone, version-checker, update-manager, shutdown
│   ├── integrations/            # IntegrationRegistry seulement : les plugins s'y enregistrent.
│   │                            # Aucune intégration ici (spec 053)
│   ├── plugins/                 # PluginLoader et scoped-deps (isolation légère, spec 111)
│   ├── packages/                # PackageManager : GitHub, registre, sources personnelles
│   ├── devices/                 # Appareils : gestion, découverte, catégories déduites
│   ├── equipments/              # Équipements : gestion, liaisons, calculs, envoi des ordres,
│   │                            # suivi des ordres (spec 141)
│   ├── energy/                  # Agrégation, classement tarifaire, arbitre du surplus
│   ├── zones/                   # Zones : gestion, résumés, soleil
│   ├── modes/                   # Modes et calendrier
│   ├── recipes/                 # RecipeLoader et moteur. Les recettes sont des paquets
│   ├── weather/                 # Météo, modèles de prévision, prévision solaire
│   ├── activity/                # Fil d'activité (spec 147)
│   ├── backup/                  # BackupManager (export, restauration, copies locales)
│   ├── buttons/                 # Boutons physiques vers un mode ou un ordre
│   ├── charts/                  # Graphiques enregistrés
│   ├── history/                 # Écriture et lecture de l'historique InfluxDB
│   ├── mqtt-publishers/         # Publication MQTT sortante
│   ├── notifications/           # Canaux de notification (Telegram, ntfy, web push)
│   ├── auth/                    # JWT, jetons d'API, second facteur, utilisateurs, premier démarrage
│   ├── shared-access/           # Accès partagés (spec 181) : codes, liens, page publique
│   ├── annexes/                 # Annexes (spec 230) : boîtiers Solite rattachés
│   ├── services/                # Services gérés (spec 238) : Mosquitto et Zigbee2MQTT
│   ├── api/                     # Serveur Fastify, WebSocket, routes
│   │   ├── server.ts            # Mise en place du serveur et des routes
│   │   ├── websocket.ts         # WebSocket et abonnements par sujet
│   │   └── routes/              # Un fichier par domaine (auth, devices, zones, etc.)
│   ├── test-helpers/            # Données de test partagées
│   └── shared/                  # types.ts (toutes les interfaces), constants.ts, plugin-api.ts
├── ui/                          # Interface React (projet Vite à part)
│   └── src/
│       ├── store/               # Stores Zustand (appareils, équipements, zones, WebSocket)
│       ├── components/          # Par domaine : dashboard/, devices/, equipments/, energy/, recipes/
│       ├── pages/               # Dashboard, Devices, Equipments, Zones, Energy, Settings
│       └── i18n/                # Traductions (en.json, fr.json)
├── plugins/                     # Plugins installés, et registry.json
├── migrations/                  # Fichiers SQL de migration
├── specs/                       # Spécifications (XXX-nom/)
└── scripts/                     # Scripts de maintenance et de diagnostic
    ├── energy/                  # Énergie InfluxDB : rattrapage, diagnostic
    └── logs/                    # Lecture des logs par l'API
```

## Où est chaque sujet { #subjects }

| Page                                                                | Sujets                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **[Plugins et paquets](architecture/plugins.md)**                   | [Plugins et paquets](architecture/plugins.md#plugin-architecture-v2-current){ #architecture-plugin-v2-actuelle .sowel-moved }, [Les quatre services](architecture/plugins.md#core-services){ #services-centraux .sowel-moved }, [Distribution](architecture/plugins.md#distribution-model){ #modele-de-distribution .sowel-moved }, [Niveaux de confiance](architecture/plugins.md#trust-tiers-specs-089-136){ #niveaux-de-confiance-specs-089-136 .sowel-moved }, [Manifest](architecture/plugins.md#plugin-manifest-format){ #format-du-manifest-plugin .sowel-moved }, [Cycle de vie d'une intégration](architecture/plugins.md#integration-lifecycle){ #cycle-de-vie-dune-integration .sowel-moved }, [Livraison des ordres quand une intégration est injoignable](architecture/plugins.md#order-delivery-when-an-integration-is-unreachable){ #livraison-des-ordres-quand-une-integration-est-injoignable .sowel-moved }, [Paquets officiels](architecture/plugins.md#current-official-plugin-ecosystem){ #ecosysteme-actuel-des-plugins-officiels .sowel-moved }, [Où l'effet d'un ordre est observé](architecture/plugins.md#where-an-orders-effect-is-observed){ #ou-leffet-dun-ordre-est-observe .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **[Stockage](architecture/storage.md)**                             | [Stockage](architecture/storage.md#database-architecture){ #architecture-base-de-donnees .sowel-moved }, [SQLite](architecture/storage.md#sqlite){ #sqlite .sowel-moved }, [InfluxDB](architecture/storage.md#influxdb){ #influxdb .sowel-moved }, [Une valeur retenue est écrite plus tard](architecture/storage.md#a-held-back-value-is-written-later){ #une-valeur-retenue-est-ecrite-plus-tard .sowel-moved }, [Les deltas d'énergie sont cumulés, jamais échantillonnés](architecture/storage.md#energy-deltas-are-accumulated-never-sampled){ #les-deltas-denergie-sont-cumules-jamais-echantillonnes .sowel-moved }, [Un seul écrivain par série](architecture/storage.md#one-authority-per-series){ #un-seul-ecrivain-par-serie .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **[Énergie](architecture/energy.md)**                               | [Avec une batterie domestique](architecture/energy.md#with-a-home-battery-spec-258){ #avec-une-batterie-domestique-spec-258 .sowel-moved }, [Arbitre du surplus](architecture/energy.md#energy-capacity-arbiter-spec-140){ #arbitre-du-surplus-spec-140 .sowel-moved }, [Compteur de gain de l'arbitre](architecture/energy.md#arbiter-gain-meter-spec-200){ #gain-de-larbitre-et-bilan-spec-200 .sowel-moved }, [Prix par version de tarif](architecture/energy.md#pricing-by-tariff-version-spec-202){ #valorisation-par-version-tarifaire-spec-202 .sowel-moved }, [Fichier de prix de l'électricité](architecture/energy.md#electricity-price-file-spec-203){ #fichier-de-prix-de-lelectricite-spec-203 .sowel-moved }, [Recharges de véhicules électriques](architecture/energy.md#ev-charge-sessions-spec-191){ #recharges-de-vehicules-electriques-spec-191 .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **[Accès et sécurité](architecture/security.md)**                   | [Accès et sécurité](architecture/security.md#authentication-authorization){ #authentification-et-autorisation .sowel-moved }, [Accès partagés](architecture/security.md#shared-access-spec-181){ #acces-partages-spec-181 .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **[Boîtiers Solite et services](architecture/annexes-services.md)** | [Annexes](architecture/annexes-services.md#annexes-spec-230){ #annexes-spec-230 .sowel-moved }, [Services gérés](architecture/annexes-services.md#managed-services-spec-238){ #services-geres-spec-238 .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **[Interface](architecture/frontend.md)**                           | [Interface](architecture/frontend.md#frontend-architecture){ #architecture-frontend .sowel-moved }, [État](architecture/frontend.md#state-management){ #gestion-detat .sowel-moved }, [Styles](architecture/frontend.md#styling){ #styling .sowel-moved }, [Langues](architecture/frontend.md#internationalization){ #internationalisation .sowel-moved }, [Découpage du code](architecture/frontend.md#code-splitting-1187){ #decoupage-du-code-1187 .sowel-moved }, [Design system](architecture/frontend.md#design-system){ #design-system .sowel-moved }                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **[Exploitation](architecture/operations.md)**                      | [Sauvegarde et restauration](architecture/operations.md#backup-restore){ #backup-et-restauration .sowel-moved }, [Sauvegarde et restauration](architecture/operations.md#backup-restore){ #service .sowel-moved }, [Ce que contient l'archive](architecture/operations.md#archive-format){ #format-darchive .sowel-moved }, [Sauvegardes locales](architecture/operations.md#local-backups-databackups){ #backups-locaux-databackups .sowel-moved }, [Déroulement d'une restauration](architecture/operations.md#restore-flow){ #flux-de-restauration .sowel-moved }, [Mise à jour automatique](architecture/operations.md#self-update-spec-060){ #auto-update-spec-060 .sowel-moved }, [Trouver une nouvelle version](architecture/operations.md#detection){ #detection .sowel-moved }, [Remplacer le conteneur](architecture/operations.md#upgrade-flow){ #flux-de-mise-a-jour .sowel-moved }, [Versions](architecture/operations.md#cicd-releases-spec-055){ #cicd-et-releases-spec-055 .sowel-moved }, [Ce que fait le workflow](architecture/operations.md#github-actions-workflow){ #workflow-github-actions .sowel-moved }, [Script de release](architecture/operations.md#release-script){ #script-de-release .sowel-moved }, [Image Docker](architecture/operations.md#docker-image-dockerfile){ #image-docker-dockerfile .sowel-moved }, [Fil d'activité](architecture/operations.md#activity-buffer-spec-101){ #activity-buffer-spec-101 .sowel-moved }, [D'un événement à une ligne](architecture/operations.md#event-flow){ #flux-devenements .sowel-moved }, [Qui l'a fait](architecture/operations.md#source-attribution){ #attribution-des-sources .sowel-moved }, [Mémoire](architecture/operations.md#memory-footprint){ #empreinte-memoire .sowel-moved }, [Logs](architecture/operations.md#logging){ #logging .sowel-moved }, [Où ils vont](architecture/operations.md#strategy){ #strategie .sowel-moved }, [Fichiers](architecture/operations.md#log-file-location){ #emplacement-des-fichiers-de-log .sowel-moved }, [Niveaux](architecture/operations.md#log-level-guidance){ #conseils-sur-les-niveaux-de-log .sowel-moved }, [Les lire](architecture/operations.md#retrieval-helpers){ #helpers-de-recuperation .sowel-moved }, [Fuseau horaire](architecture/operations.md#timezone-handling){ #timezone-handling .sowel-moved }, [Comment il est choisi](architecture/operations.md#detection-strategy){ #strategie-de-detection .sowel-moved }, [Un nouvel emplacement demande un redémarrage](architecture/operations.md#restart-required-after-location-change){ #redemarrage-requis-apres-changement-de-localisation .sowel-moved }, [Dans l'interface](architecture/operations.md#exposing-the-tz-in-the-ui){ #exposition-du-tz-dans-lui .sowel-moved }, [Variables d'environnement](architecture/operations.md#environment-variables){ #variables-denvironnement .sowel-moved } |
