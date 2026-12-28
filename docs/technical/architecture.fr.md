# Vue d'ensemble de l'architecture

Ce document décrit l'architecture technique de Sowel : la stack technique, la structure du projet, le pipeline réactif, les concepts métier clés, et le design system.

---

## Stack technique

### Backend

| Technologie                  | Rôle                                                 |
| ---------------------------- | ---------------------------------------------------- |
| **Node.js 24+**              | Runtime                                              |
| **TypeScript** (strict mode) | Langage                                              |
| **Fastify**                  | Framework HTTP                                       |
| **SQLite** (better-sqlite3)  | Base de données principale (API synchrone, mode WAL) |
| **InfluxDB 2.x**             | Stockage de séries temporelles (historique, énergie) |
| **ws**                       | Serveur WebSocket                                    |
| **mqtt.js**                  | Client MQTT pour les intégrations device             |
| **pino**                     | Logs JSON structurés                                 |

### Frontend

| Technologie      | Rôle                                                          |
| ---------------- | ------------------------------------------------------------- |
| **React 18+**    | Framework UI                                                  |
| **TypeScript**   | Langage                                                       |
| **Vite**         | Build tool et serveur de développement                        |
| **Tailwind CSS** | Styling (utility classes uniquement, pas de CSS personnalisé) |
| **Zustand**      | Gestion d'état                                                |
| **Lucide React** | Bibliothèque d'icônes (stroke 1.5px)                          |

### Infrastructure

| Technologie                 | Rôle                              |
| --------------------------- | --------------------------------- |
| **Docker + docker-compose** | Déploiement conteneurisé          |
| **PM2**                     | Gestion de processus (production) |

---

## Concepts métier clés

| Terme         | Rôle                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Device**    | Matériel physique, auto-découvert depuis les intégrations. Expose des Data brutes et des Orders.                                         |
| **Equipment** | Unité fonctionnelle visible par l'utilisateur. Se lie à un ou plusieurs Devices. Peut avoir des Data calculées et dispatcher des Orders. |
| **Zone**      | Regroupement spatial (arbre imbriquable). Auto-agrège les Data des Equipments (motion=OR, temperature=AVG, lightsOn=COUNT, etc.).        |
| **Scenario**  | Règle d'automatisation : trigger(s) -> condition(s) -> action(s).                                                                        |
| **Recipe**    | Modèle de Scenario réutilisable avec slots de paramètres typés.                                                                          |
| **Mode**      | État nommé (par ex. "Night", "Away") avec impacts au niveau zone. Activable manuellement, par calendrier, ou par appui sur un bouton.    |

**Principe directeur** : un Device est ce qui est sur le réseau. Un Equipment est ce qui est dans la pièce.

---

## Pipeline réactif

Le flux de données central est entièrement piloté par les événements. Chaque message d'intégration se propage à travers toute la stack :

```
Integration message (MQTT, cloud API poll, etc.)
  -> Integration Plugin (receives + parses)
    -> Device Manager (updates DeviceData)
      -> Event Bus: "device.data.updated"
        -> Equipment Manager (re-evaluates bindings + computed Data)
          -> Event Bus: "equipment.data.changed"
            -> Zone Manager (re-evaluates aggregations)
              -> Event Bus: "zone.data.changed"
                -> Recipe Engine (evaluates triggers -> conditions -> actions)
                  -> Actions may emit Orders -> Integration Plugin -> device
            -> MQTT Publish Service (outbound to external brokers, with optional on-change filter)
            -> Notification Publish Service (Telegram, etc.)
            -> WebSocket pushes to UI clients
```

### Event Bus

Le bus d'événements est un `EventEmitter` typé qui utilise les unions discriminées TypeScript (type `EngineEvent`). C'est la colonne vertébrale qui relie tous les managers. Règles clés :

- Tous les handlers doivent être non bloquants et ne jamais lever d'exception.
- Les événements sont batchés (intervalle de 200 ms) avant d'être envoyés aux clients WebSocket.
- Les agrégats de zone sont recalculés sur les données, le statut (un capteur hors ligne sort de la moyenne) et les changements de zone ; `zone.data.changed` n'est émis que pour les zones dont l'agrégat a vraiment changé. Le premier calcul au démarrage est silencieux. `EquipmentStatusTracker` ne revérifie que les équipements liés à un appareil qui rapporte, plus un passage complet à chaque changement d'équipement et chaque minute.
- Les événements de données à haute fréquence (`device.data.updated`, `equipment.data.changed`, `zone.data.changed`) sont dédupliqués par batch : seule la dernière valeur par clé est envoyée.

### Types d'événements

| Event                             | Payload                                                        | Quand                                        |
| --------------------------------- | -------------------------------------------------------------- | -------------------------------------------- |
| `device.discovered`               | `device: Device`                                               | Nouveau device, ou device renommé (spec 265) |
| `device.removed`                  | `deviceId, deviceName`                                         | Device supprimé                              |
| `device.status_changed`           | `deviceId, deviceName, status`                                 | Online/offline                               |
| `device.data.updated`             | `deviceId, deviceName, dataId, key, value, previous`           | Changement de propriété                      |
| `equipment.data.changed`          | `equipmentId, key, value, previous`                            | Donnée liée modifiée                         |
| `equipment.home_battery.changed`  | `equipmentId`                                                  | Mesure de batterie perdue, fausse ou revenue |
| `equipment.order.started`         | `equipmentId, orderAlias, source?`                             | Ordre validé, sur le point de partir         |
| `equipment.order.executed`        | `equipmentId, orderAlias, value, source?, partOf?, composite?` | Ordre dispatché                              |
| `zone.data.changed`               | `zoneId, key, value, previous`                                 | Donnée agrégée modifiée                      |
| `system.started`                  | --                                                             | Démarrage moteur terminé                     |
| `system.integration.connected`    | `integrationId`                                                | Intégration connectée                        |
| `system.integration.disconnected` | `integrationId`                                                | Intégration déconnectée                      |
| `settings.changed`                | `keys`                                                         | Réglages mis à jour                          |
| `mode.activated`                  | mode details                                                   | Mode activé                                  |
| `mode.deactivated`                | mode details                                                   | Mode désactivé                               |
| `recipe.state_changed`            | instance details                                               | État de recette modifié                      |
| `activity.added`                  | `item: ActivityItem`                                           | Nouvel item d'activité bufferisé (spec 101)  |

---

## Structure du projet

```
sowel/
├── src/
│   ├── index.ts                 # Entry point
│   ├── config.ts                # Env config loading
│   ├── core/                    # event-bus, database (SQLite), influx, logger, settings-manager
│   ├── integrations/            # Integration plugins (zigbee2mqtt, panasonic-cc, mcz-maestro, ...)
│   ├── plugins/                 # Plugin manager (third-party plugin loading)
│   ├── devices/                 # Device manager, auto-discovery, category inference
│   ├── equipments/              # Equipment manager, bindings, computed engine, order dispatcher
│   ├── energy/                  # Energy aggregator, tariff classifier (HP/HC)
│   ├── zones/                   # Zone manager, auto-aggregation engine
│   ├── modes/                   # Mode manager, calendar manager
│   ├── recipes/                 # Recipe engine, built-in recipes (motion-light, switch-light)
│   ├── buttons/                 # Button action bindings (physical button -> mode/order)
│   ├── charts/                  # Saved chart configurations
│   ├── history/                 # InfluxDB history writer and query helpers
│   ├── mqtt-publishers/         # Outbound MQTT publishing (broker manager, publisher manager, on-change filter)
│   ├── notifications/           # Notification channels (Telegram, etc.)
│   ├── ai/                      # LLM integration (Claude/OpenAI/Ollama) -- V1.0+
│   ├── auth/                    # JWT + API tokens, middleware, first-run setup
│   ├── shared-access/           # Accès partagés (spec 181) : codes et liens qui ouvrent un portail, page publique
│   ├── annexes/                 # Annexes (spec 230) : boîtiers Solite rattachés à ce Sowel
│   ├── services/                # Services gérés (spec 238) : Mosquitto et Zigbee2MQTT installés et lancés par Sowel
│   ├── users/                   # User CRUD, preferences
│   ├── api/                     # Fastify server, WebSocket handler, route files
│   │   ├── server.ts            # Server setup and route registration
│   │   ├── websocket.ts         # WebSocket handler with topic subscriptions
│   │   └── routes/              # One file per domain (auth, devices, zones, etc.)
│   └── shared/                  # types.ts (all interfaces), constants.ts
├── ui/                          # React frontend (separate Vite project)
│   └── src/
│       ├── store/               # Zustand stores (devices, equipments, zones, WebSocket)
│       ├── components/          # By domain: dashboard/, devices/, equipments/, zones/, scenarios/
│       ├── pages/               # Dashboard, Devices, Equipments, Zones, Scenarios, Settings
│       └── i18n/                # Internationalization (en.json, fr.json)
├── plugins/                     # Third-party plugin install directory
├── recipes/                     # Built-in Recipe JSON templates
├── migrations/                  # SQLite migration SQL files
├── specs/                       # Feature specifications (XXX-version-name/)
└── scripts/                     # Maintenance & diagnostic scripts
    ├── energy/                  # InfluxDB energy backfill, diagnostic, admin
    └── logs/                    # Log retrieval via API
```

---

## Architecture Plugin V2 (actuelle)

Depuis la spec 053, **toutes les intégrations et recettes sont des plugins** distribués via GitHub. Plus rien n'est intégré nativement, une installation Sowel fraîche n'a aucun plugin et les télécharge à la demande depuis un registre.

### Services centraux

| Service                 | Fichier                                    | Rôle                                                                                                                                                                                                                                                           |
| ----------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PackageManager**      | `src/packages/package-manager.ts`          | Télécharge, installe, met à jour et supprime les packages (intégrations + recettes). Récupère les manifests depuis les releases GitHub. Tient l'état en base dans la table `plugins`.                                                                          |
| **PluginLoader**        | `src/plugins/plugin-loader.ts`             | Loader spécifique aux intégrations. Importe l'entrée JS du plugin (`dist/index.js`), appelle `createPlugin`, enregistre dans `IntegrationRegistry`. Auto-télécharge les fichiers du plugin au démarrage si manquants (par ex. après restauration d'un backup). |
| **RecipeLoader**        | `src/recipes/recipe-loader.ts`             | Loader spécifique aux recettes. Même modèle que PluginLoader mais pour les paquets de recettes.                                                                                                                                                                |
| **IntegrationRegistry** | `src/integrations/integration-registry.ts` | Registre runtime des intégrations connectées. Gère les start/stop avec staggering (pour éviter les appels simultanés aux APIs cloud).                                                                                                                          |

### Modèle de distribution

Les plugins vivent dans des repos GitHub séparés (par ex. `mchacher/sowel-plugin-zigbee2mqtt`). Chaque release embarque un tarball pré-compilé. Le **registre**, la liste des packages disponibles, est récupéré depuis :

- **Distant** : `https://raw.githubusercontent.com/mchacher/sowel/main/plugins/registry.json` (TTL de cache 1 h), lu tout de suite par l'API GitHub quand on ouvre Connexions ou Recettes (au plus toutes les 10 min) ou avec « Rafraîchir » (spec 249)
- **Fallback** : `plugins/registry.json` local livré dans l'image Docker

Flux d'installation :

1. L'utilisateur clique sur "Installer" dans l'UI Admin → Plugins
2. PackageManager appelle l'API releases GitHub du repo du plugin
3. Télécharge le tarball de la dernière release et le manifest
4. Extrait dans `plugins/<id>/` sur le volume `sowel-plugins`
5. Insère une ligne dans la table SQLite `plugins`
6. PluginLoader importe l'entrée et enregistre l'intégration

Le `plugins/registry.json` sur `main` est la source de vérité pour la liste officielle. N'importe quel utilisateur peut pointer vers son propre fork.

### Niveaux de confiance (specs 089 + 136)

Trois niveaux de confiance déterminent d'où un package peut provenir et quelle ancre d'intégrité le protège :

| Niveau            | Source de vérité                      | Ancre d'intégrité                     | Friction à l'installation                     |
| ----------------- | ------------------------------------- | ------------------------------------- | --------------------------------------------- |
| **Officiel**      | Registre central, owner whitelisté    | SHA256 du registre + revue mainteneur | Aucune                                        |
| **Communautaire** | Registre central, owner tiers         | SHA256 du registre + revue de la PR   | Modal de confirmation unique                  |
| **Personnel**     | Dépôt GitHub ajouté par l'admin (136) | SHA256 épinglé (TOFU)                 | Confirmation à l'installation et à chaque MAJ |

Les **sources personnelles** (spec 136) permettent à un admin d'enregistrer ses propres dépôts GitHub publics comme sources de plugins, sans passer par le registre central. `PersonalSourceManager` (`src/packages/personal-sources.ts`) possède la table `plugin_sources` et une vue en cache de la dernière release de chaque dépôt. La confiance est au premier usage : l'installation télécharge le tarball, affiche son SHA256 dans un modal de confirmation, puis épingle le hash dans `plugins.pinned_sha256`. Les mises à jour dont le tarball diffère du hash épinglé exigent une nouvelle confirmation ; les restaurations de backup revérifient les téléchargements contre le hash épinglé. Tout le durcissement de la spec 089 (vérification du hash, flags tar, refus des symlinks sortants) s'applique à l'identique, plus des contrôles propres au niveau personnel : le `repo` du manifest doit correspondre à la source, l'id du plugin ne doit pas masquer un id du registre, et la compatibilité `sowelVersion` est vérifiée. Les packages installés portent `plugins.source` (`registry` ou `personal`) ; la détection de version des packages personnels lit les releases du dépôt source, jamais le registre.

### Format du manifest plugin

Chaque plugin embarque un `manifest.json` avec `id`, `type` (`integration` ou `recipe`), `name`, `description`, `icon` (nom Lucide), `author`, `repo`, `version`, `tags`. Voir [plugin-development.md](plugin-development.md) pour la spec complète.

### Cycle de vie d'une intégration

1. **Load** : `PluginLoader.loadAll()` parcourt la table `plugins`, importe chaque entrée activée, appelle `createPlugin(deps)`, enregistre dans `IntegrationRegistry`.
2. **Start** : `IntegrationRegistry.startAll()` démarre les plugins séquentiellement avec de petits délais. Le `start()` de chaque plugin se connecte, découvre les devices, démarre le polling. Le retour de `start()` ne signifie **pas** que le plugin est joignable : les connexions MQTT et les authentifications cloud se terminent ensuite, de façon asynchrone.
3. **Connected** : le registre échantillonne le `getStatus()` de chaque plugin et émet `system.integration.connected` / `system.integration.disconnected` à chaque transition. C'est le signal du moteur lui-même, indépendant de ce qu'un plugin choisit d'émettre, et c'est lui qui rend observable le retour d'une intégration (voir [Livraison des ordres](#livraison-des-ordres-quand-une-integration-est-injoignable) ci-dessous).
4. **Runtime** : le plugin pousse les données via `deviceManager.updateDeviceData()`. Les ordres sortent via `plugin.executeOrder()`.
5. **Stop** : `stop()` annule les timers, ferme les connexions.
6. **Update** : Unload → `PackageManager.updateFiles()` → reload.
7. **Uninstall** : Unload → `PackageManager.removeFiles()`.

Les réglages d'intégration sont stockés en SQLite dans `settings` sous `integration.<id>.<key>`, configurés depuis l'UI.

#### Livraison des ordres quand une intégration est injoignable

Un ordre envoyé vers une intégration déconnectée n'atteint jamais le fil. Plutôt que d'être jeté avec une ligne de log, il est retenu par le tracker de confirmation d'ordre (spec 141) et rejoué **une fois** quand cette intégration se connecte, dans une fenêtre courte : une commande planifiée rejouée longtemps après son créneau serait pire que celle qui a été perdue. L'appelant reçoit toujours la même erreur qu'avant. Les impulsions de portail (spec 188), les touches d'une télécommande (`media_key`), un volume (`set_volume`, spec 256), les pas d'une caméra (`move_camera`) et les ordres sur ses positions mémorisées (spec 261) ne sont jamais renvoyés.

Les instances de recettes sont la raison pour laquelle cela se produisait à chaque redémarrage : elles démarrent tout à la fin du boot, derrière une attente bornée sur la connexion des intégrations, car une instance évalue et envoie des ordres dès son démarrage. L'attente est plafonnée pour qu'une intégration cloud injoignable ne bloque pas tous les automatismes, et ce qui passe malgré tout est rattrapé par la rétention décrite ci-dessus. L'API et la liste des recettes n'attendent pas ; seul l'état des instances en cours d'exécution attend.

### Écosystème actuel des plugins officiels

| Plugin                  | Repo                                          | Type        |
| ----------------------- | --------------------------------------------- | ----------- |
| `zigbee2mqtt`           | `mchacher/sowel-plugin-zigbee2mqtt`           | integration |
| `lora2mqtt`             | `mchacher/sowel-plugin-lora2mqtt`             | integration |
| `panasonic_cc`          | `mchacher/sowel-plugin-panasonic-cc`          | integration |
| `mcz_maestro`           | `mchacher/sowel-plugin-mcz-maestro`           | integration |
| `legrand_control`       | `mchacher/sowel-plugin-legrand-control`       | integration |
| `legrand_energy`        | `mchacher/sowel-plugin-legrand-energy`        | integration |
| `netatmo_weather`       | `mchacher/sowel-plugin-netatmo-weather`       | integration |
| `netatmo-security`      | `mchacher/sowel-plugin-netatmo-security`      | integration |
| `weather-forecast`      | `mchacher/sowel-plugin-weather-forecast`      | integration |
| `smartthings`           | `mchacher/sowel-plugin-smartthings`           | integration |
| `motion-light`          | `mchacher/sowel-recipe-motion-light`          | recipe      |
| `motion-light-dimmable` | `mchacher/sowel-recipe-motion-light-dimmable` | recipe      |
| `switch-light`          | `mchacher/sowel-recipe-switch-light`          | recipe      |
| `presence-heater`       | `mchacher/sowel-recipe-presence-heater`       | recipe      |
| `heater-schedule`       | `mchacher/sowel-recipe-heater-schedule`       | recipe      |
| `presence-thermostat`   | `mchacher/sowel-recipe-presence-thermostat`   | recipe      |
| `state-watch`           | `mchacher/sowel-recipe-state-watch`           | recipe      |
| `state-trigger-light`   | `mchacher/sowel-recipe-state-trigger-light`   | recipe      |

La liste live est dans `plugins/registry.json` à la racine du repo.

---

## Architecture base de données

### SQLite

- **Bibliothèque** : `better-sqlite3` avec API volontairement synchrone (rapide, pas de surcharge de callbacks).
- **Mode WAL** : `PRAGMA journal_mode=WAL` pour la lecture/écriture concurrente.
- **Migrations** : fichiers SQL dans `migrations/` exécutés automatiquement au démarrage.
- **Transactions** : utilisées pour les opérations en lot.
- **IDs** : UUID v4 via `crypto.randomUUID()`.
- **Dates** : format ISO 8601 partout.

### InfluxDB

Les données d'énergie et d'historique transitent dans un pipeline multi-buckets :

```
sowel (raw)              -- 7-day retention  -- raw data points
  | task: sowel-energy-sum-hourly (every: 1h, lookback: -7h)
sowel-energy-hourly      -- 2-year retention -- hourly sums
  | task: sowel-energy-sum-daily (every: 1d, lookback: -2d)
sowel-energy-daily       -- 10-year retention -- daily sums
```

Des buckets downsamplés supplémentaires (`sowel-hourly`, `sowel-daily`) existent pour les séries temporelles non énergétiques.

La pluie est sommée depuis `sowel-hourly` (le bucket journalier ne stocke que des moyennes), conservé 90 jours. Pour remonter plus loin (spec 186), un bucket dédié garde les mêmes points horaires pendant un an :

```
sowel-hourly             -- rétention 90 jours -- moyennes horaires (pluie : mm par heure)
  | tâche : sowel-rain-copy-hourly (every: 1h, offset: 5m, 24 dernières heures, copiées telles quelles)
  | + rattrapage de tout ce que contient sowel-hourly à chaque démarrage (idempotent)
sowel-rain-hourly        -- rétention 1 an -- moyennes horaires de pluie, mêmes tags et horodatages
```

Une requête de pluie lit les deux buckets, garde un point par heure, puis somme par heure ou par jour local au moment de la requête. On stocke des heures et non des jours : rien de ce qui est stocké ne dépend du fuseau, et changer `TZ` ou l'emplacement de la maison redécoupe les jours à la lecture suivante. Si `sowel-rain-hourly` est illisible, la requête se rabat sur `sowel-hourly` seul.

Une heure de pluie qui arrive une fois terminée (relevé en retard ou rattrapage d'un plugin, `sourceTimestamp` antérieur à l'heure en cours) est écrite par le writer d'historique directement dans `sowel-hourly` et `sowel-rain-hourly`, chacun dans sa rétention, horodatée à la fin de l'heure comme le downsampling (#1036) ; au-delà de la rétention du bucket brut, elle n'y est pas écrite.

InfluxDB est obligatoire : Sowel se connecte au démarrage et auto-crée les buckets, les tâches de downsampling, et les tâches d'agrégation énergétique.

#### Où l'effet d'un ordre est observé

Un `executeOrder` qui réussit signifie que l'ordre a atteint l'intégration, pas que l'appareil a agi : le tracker guette donc l'apparition de la valeur ordonnée et alerte si elle ne vient pas. La lecture qu'il surveille est résolue dans cet ordre : une liaison de donnée portant l'alias de l'ordre **sur l'appareil même auquel l'ordre a été envoyé** ; à défaut, la liaison sur un autre appareil, si son type peut rapporter la valeur ordonnée ; à défaut, la donnée propre de l'appareil ciblé sous la clé de l'ordre, là où un thermostat cloud publie un état que personne n'a lié. Quand aucune des trois n'existe, l'ordre reste suivi et rejoué, mais il sort de la surface d'alarme : une alarme que rien ne peut résoudre est du bruit.

La règle du milieu existe parce qu'un alias n'est pas un vocabulaire. Sur un appareil sous-compté, `power` désigne à la fois le booléen envoyé à l'appareil et la puissance lue par une pince, et comparer les deux ne peut jamais être vrai (issue #901).

#### Une valeur retenue est écrite plus tard

L'enregistreur d'historique écarte les valeurs qui n'apportent rien : une valeur dans la zone morte de sa catégorie, ou une valeur arrivée moins de 30 s après la dernière écriture (`history.minWriteInterval`). Une valeur refusée par cet intervalle est gardée, pas jetée : elle est écrite quand les 30 s sont écoulées, datée de son arrivée, sauf si une valeur plus récente est écrite avant ou si elle tombe alors dans la zone morte. Sans cela, la dernière valeur d'une rafale (un volet qui annonce 97 % puis 0 % 25 s plus tard) se perdait quand rien ne suivait, et l'historique montrait le volet ouvert pendant des heures (#1382). Les valeurs retenues sont aussi écrites à l'arrêt.

#### Les deltas d'énergie sont cumulés, jamais échantillonnés

Un binding `energy` porte un **delta additif** (Wh depuis le tick précédent), pas une mesure. La déduplication qui protège les autres catégories (deadband, intervalle minimum de 30 s) détruirait silencieusement de l'énergie : les compteurs ont des cadences très différentes — un Shelly EM émet un tick par minute, un Tuya PJ-1203A en émet ~30, dont un seul porte le saut de compteur de 10 Wh.

Le `HistoryWriter` cumule donc les ticks `energy` temps réel sur la minute et écrit un point unique aligné sur le début de minute, découpage HP/HC compris. Le `SelfConsumptionWriter` cumule de la même façon la minute appairée Réseau + Solaire et en dérive `autoconso` / `injection` / consommation foyer. Le solaire inclut les deltas `production` que le `PowerSubmeterIntegrator` écrit pour un sous-compteur à puissance seule marqué `localProduction` (spec 195 : un panneau raccordé derrière lui, vu par le compteur réseau mais pas par le compteur de production) ; une minute qui porte un tel delta sans tick réseau le reporte sur la minute écrite suivante au lieu de le perdre.

#### Un seul écrivain par série

Les deux writers ferment leur bucket de minute sur des déclencheurs différents : le `HistoryWriter` par binding, le `SelfConsumptionWriter` au premier tick de la minute suivante venant de l'un ou l'autre compteur. Partager une série entre eux serait donc une course au dernier écrivain, arbitrée par le compteur qui émet le premier. La propriété des séries `energy` / `energy_hp` / `energy_hc` du compteur réseau est de ce fait exclusive :

- **Avec un `energy_production_meter` configuré**, le `SelfConsumptionWriter` en est le seul écrivain (sémantique foyer), et le `HistoryWriter` ignore exactement ces trois alias sur le `main_energy_meter`. Il continue d'écrire tout le reste : puissance, tension, `energy_forward` / `energy_reverse`, tous les sous-compteurs, et l'énergie propre du compteur solaire.
- **Réseau seul (pas de compteur de production)**, le `SelfConsumptionWriter` est inerte et le `HistoryWriter` écrit l'énergie réseau cumulée brute, comme avant.
- **Avec une batterie domestique** (spec 258), le `SelfConsumptionWriter` en est aussi le seul écrivain, avec ou sans compteur de production. Il prend également les `autoconso` / `injection` du compteur de production quand celui-ci les publie lui-même.

La propriété suit le cache d'équipements : ajouter ou retirer le compteur de production ou la batterie à chaud transfère la série sans redémarrage. Les deux writers lisent le même prédicat, `ownsGridSeries` (`src/energy/household-inputs.ts`).

Deux conséquences à connaître :

- Toute minute ayant vu un tick réseau est écrite. Une minute sans tick solaire n'est pas un trou : c'est un import réseau pur (`autoconso = 0`). Seule une minute solaire-seule est abandonnée — l'injection est indéfinie sans le côté réseau.
- Les ticks porteurs d'un `sourceTimestamp` explicite (plugins publiant des fenêtres historiques alignées, ex. fenêtres 30 min Netatmo/Legrand) sont déjà agrégés : le `HistoryWriter` les écrit tels quels et le découpage HP/HC est classifié sur 30 minutes, et non sur les 60 s d'un bucket temps réel.

#### Avec une batterie domestique (spec 258)

Le `HomeBatteryIntegrator` transforme la puissance de la batterie (positive en charge) en `charged` et `discharged`, un point de chaque par minute sur la batterie. La puissance est linéaire entre deux relevés, coupée à chaque minute et à chaque changement de signe. Le dernier relevé est maintenu tant qu'il reste dans son délai de fraîcheur ; au-delà, ou deux minutes après la perte de l'appareil qui donne la puissance, les minutes n'ont pas de point. Il en va de même d'une puissance que les autres compteurs contredisent : `HomeBatteryWatch` (`src/energy/home-battery-watch.ts`) la contrôle à chaque mesure de la batterie et du compteur réseau, arbitre activé ou non, et l'equipment manager pose le verdict sur la liaison, où chaque lecteur le trouve par `readHomeBattery`. Quand un compteur de production est muet ou bloqué, il n'y a pas de preuve : une puissance de batterie figée est seulement `suspect`, et l'arbitre est seul à l'ignorer. 0 W ne fait pas exception, et une puissance au-delà de 100 kW n'est pas un relevé (`isHomeBatteryReadingFresh`) : elle est ignorée, avec un seul avertissement, et le dernier bon relevé reste valable. Quand l'horloge saute de plus de 30 minutes, l'intégration repart du relevé suivant.

Le `SelfConsumptionWriter` lit alors trois entrées, et `splitHomeFlows` (`src/shared/home-flows.ts`) partage la minute : la maison prend d'abord le soleil, puis la batterie, puis le réseau ; la batterie prend le soleil restant, puis le réseau. Aucun autre code ne partage une énergie ou une puissance mesurée entre les sources : les sessions de recharge et la page En direct appellent la même fonction.

| Équipement      | Alias                     | Sens avec une batterie                                                 |
| --------------- | ------------------------- | ---------------------------------------------------------------------- |
| Compteur réseau | `energy`, `energy_hp/hc`  | Ce que la maison a utilisé, charge et décharge de la batterie retirées |
| Compteur réseau | `grid_hp`, `grid_hc`      | Ce qui a été acheté, par tarif                                         |
| Compteur réseau | `battery_to_house_hp/hc`  | Ce que la batterie a donné à la maison, par tarif                      |
| Compteur réseau | `battery_from_grid_hp/hc` | Ce qui a été acheté pour charger la batterie, par tarif                |
| Production      | `autoconso`, `injection`  | Le soleil utilisé directement par la maison ; l'export                 |
| Batterie        | `charged`, `discharged`   | Énergie entrée et sortie                                               |

Les parts sont sur le compteur réseau pour que supprimer la batterie ne change aucun chiffre passé. Les six séries sont toujours enregistrées ensemble, zéros compris, et ne sont lues qu'au complet : sans batterie, un compteur qui a sa propre mesure `grid_hp` l'enregistre comme les autres, et elle ne touche jamais la facture. À chaque minute, l'énergie de la maison, moins le soleil qu'elle a utilisé et ce que la batterie a donné, plus ce qui a été acheté pour la batterie, est égale à `grid_hp + grid_hc`. Les parts sont réparties par tarif comme l'import : un jour ou un mois lu en un seul point valorise donc exactement l'économie de la batterie, et ce que ni le réseau ni la batterie n'expliquent est le soleil.

- Une minute se ferme 60 s après sa fin, pour que le delta de la batterie compte dans sa propre minute. Sans batterie, elle se ferme au premier tick de la suivante, comme avant.
- Un delta réseau temps réel qui couvre plusieurs minutes (un compteur cloud interrogé toutes les 5 minutes) prend le soleil et la batterie des minutes qu'il a sautées, jusqu'à 30 minutes en arrière.
- Une fenêtre alignée de 30 minutes prend les minutes de batterie de cette fenêtre, gardées en mémoire 48 heures. Un redémarrage les perd : les fenêtres des heures précédentes sont alors comptées sans la batterie.
- Les scripts de réparation de `scripts/energy/` qui réécrivent les séries de la maison refusent de tourner avec une batterie.

**Lire les chiffres.** Les parts stockées sont valorisées telles quelles, rien n'est partagé une seconde fois.

- `gridSide` (`src/shared/grid-side.ts`) donne ce qu'un point a acheté : `grid_hp` et `grid_hc` quand il les porte, sinon la consommation moins le soleil. Un jour ou un mois peut contenir des minutes d'avant la déclaration de la batterie : leur import est ce que le bilan d'énergie laisse au-dessus de l'import mesuré, réparti par tarif au prorata de la consommation.
- `pricePoints` (`src/energy/pricing.ts`) garde dans `cost_hp` et `cost_hc` le prix de ce que la maison a utilisé, et ajoute celui de l'import (`cost_grid_*`), de ce que la batterie a donné (`cost_battery_to_house`) et de sa charge depuis le réseau (`cost_battery_from_grid`).
- `splitBatteryPoint` (`src/energy/bilan.ts`) coupe un point en trois : **payé** est le prix de l'import, **la batterie** a économisé ce qu'elle a donné moins sa charge depuis le réseau, et **le soleil** est le reste de ce que la maison a utilisé. Leur somme est ce total.

Exemple, une heure à 0,25 €/kWh : la maison utilise 3 kWh, dont 1 du soleil, 1,5 de la batterie et 0,5 acheté. Cela vaut 0,75 € : 0,125 € payés, 0,375 € économisés par la batterie, et le reste, 0,25 €, par le soleil. La nuit d'avant, à 0,16 €/kWh, la maison a utilisé 0,3 kWh et la batterie a pris 2 kWh au réseau : 0,048 € utilisés, 0,368 € payés, donc la batterie a économisé −0,32 €, et le soleil rien. L'économie de la batterie se lit donc sur un jour ou plus.

---

## Arbitre du surplus (spec 140)

`src/energy/capacity-arbiter.ts`. Ses règles et ses réglages sont décrits dans [L'arbitre du surplus](../deep-dives/surplus-arbiter.md).

- **Passage de relais** (spec 270) : une demande à qui il manque du surplus peut faire arrêter des charges placées sous elle, une fois que ce qu'elles libèrent a couvert son manque pendant `engageHoldS`. Seul le nécessaire est arrêté, une fois. Les watts libérés sont ensuite gardés : aucune demande servie après elle n'est accordée et aucun budget n'augmente tant qu'elle n'a pas démarré, ou jusqu'au `releaseDelayS` des charges arrêtées plus `releaseHoldS`. Un relais qui se termine sans démarrage bloque le suivant pour cette charge pendant 30 minutes. Un seul relais à la fois, en mémoire seulement ; une demande placée plus haut que celle qui est servie le reprend.

## Gain de l'arbitre et Bilan (spec 200)

`ArbiterGainMeter` (`src/energy/arbiter-gain-meter.ts`) mesure ce que rapporte l'arbitre, pour la page Énergie > Bilan. Toutes les 60 s il lit l'**état public** de l'arbitre, comme l'interface, et n'y écrit jamais : comme les métriques quotidiennes, la mesure ne peut pas perturber l'arbitrage. (Avec une batterie domestique, spec 258, ces métriques lisent la puissance de la batterie stockée avec chaque échantillon, `arbiter_surplus_log.battery_w`, et ne comptent pas comme manqué ce qui la chargeait pour une charge placée au-dessous d'elle.)

- Arbitre activé et compteur frais, il prend les charges à l'état `granted` et leurs watts effectifs (tirage mesuré quand il est frais), leur somme `D` (une charge sans compteur propre est comptée à ses watts appris ou déclarés tant qu'elle est autorisée, ce qui surestime celle qui s'arrête d'elle-même), et l'import `I = max(0, −availableSurplusW)`. La puissance solaire qu'elles consomment est `max(0, D − I)`, répartie au prorata de leurs watts : les charges pilotées sont **servies en dernier par le soleil**, comme les sessions de recharge, si bien que le chiffre ne revendique jamais le solaire que la maison a consommé elle-même. Avec une batterie domestique (spec 258), `availableSurplusW` est le solde `batterie − réseau` (`src/energy/arbiter-balance.ts`) : une décharge compte dans `I` comme un import, et aucune énergie de la batterie n'est comptée comme du soleil.
- L'énergie est cette puissance sur le temps écoulé, plafonné à 120 s pour qu'un processus figé ne compte jamais un trou. Elle est comptée en Wh, heures pleines et heures creuses, selon les plages de cette minute (le `TariffClassifier` donne les proportions HP/HC de la fenêtre), et valorisée à la lecture, aux prix en vigueur ce jour-là (spec 202). Ce qui a été compté en euros avant la migration 044 reste dans `avoided_eur` et est ajouté tel quel.
- Elle s'accumule en mémoire par jour local et par charge, est écrite dans `arbiter_daily_gain` toutes les 15 minutes en une transaction et à l'arrêt, et une lecture ajoute la part pas encore écrite. Un plantage perd au plus 15 minutes.
- Le premier jour mesuré avec l'arbitre activé est enregistré une fois dans `energy.arbiterGain.since` ; une période antérieure affiche « pas encore mesuré ».

`GET /api/v1/energy/bilan` construit le reste de la page avec les mêmes fonctions de lecture que `/energy/history` et `/energy/by-usage` (`loadEnergyPoints`, `loadUsagePartition` dans `src/energy/energy-history.ts`), si bien que sa facture est le total € de la page Consommation. Un point d'historique valorise toute sa consommation, solaire compris, alors que les totaux ne valorisent que le côté réseau : sans batterie, un point se découpe donc exactement en payé (son coût fois la part réseau) et évité par le solaire (son coût fois la part autoconsommée) ; avec une batterie, l'import et la batterie sont mesurés et le soleil est le reste ([Lire les chiffres](#avec-une-batterie-domestique-spec-258)). Le calcul est pur, dans `src/energy/bilan.ts`.

### Valorisation par version tarifaire (spec 202)

Chaque euro affiché par Sowel est calculé à la lecture à partir des versions de prix datées (table `tariff_versions`, `TariffVersionStore` dans `src/energy/tariff-version-store.ts`), jamais stocké. Une version vaut de sa date de début, un jour local, jusqu'à la suivante ; la première n'a pas de date de début et reste ouverte vers le passé, si bien que tout point passé a un prix. `src/energy/pricing.ts` est le seul endroit qui dit quels prix s'appliquent à quelle énergie ; il est pur et reçoit les versions en argument.

- **Points** (`/energy/history`, `/energy/bilan`) : chaque point à la version en vigueur à la date locale de son début.
- **Totaux** : les Wh côté réseau sont sommés par version, chaque version est valorisée une fois, les versions sont additionnées. Avec une seule version, c'est le calcul à prix unique de la spec 123, au centime près (les tests gardent cette formule comme référence).
- **Vue année** : un mois traversé par un changement de prix est valorisé à partir de ses points journaliers, par version ; un changement au 1er du mois n'en traverse aucun, et aucune lecture journalière n'est faite.
- **Par usage** : chaque série point par point, au prix moyen du compteur principal sur le même intervalle.
- **Gain de l'arbitre** et **sessions VE** : stockés en Wh, heures pleines et heures creuses, et valorisés à la lecture (le jour de la ligne, le jour de début de la session).

Le découpage heures pleines / heures creuses reste une valeur d'écriture (`TariffClassifier`) : les mois et les années sont lus dans des points journaliers, qui n'ont pas d'heure. Depuis la spec 204 le planning peut être saisonnier : `schedulesOn(config, date)` donne les plannings d'été un jour local compris entre `summer.from` et `summer.to` (inclus, `MM-DD` comparés comme des chaînes), `schedules` sinon ; une fenêtre prend le planning de son jour de début. Le classifieur, l'instantané des recettes (`getTariff()`) et le contrat par défaut lisent tous le planning par elle. Un changement d'horaires n'est pas rétroactif. Deux approximations sont assumées : les points journaliers sont des jours UTC, donc dans les vues mois et année la première heure ou les deux premières heures de la nuit d'un changement sont valorisées avec la version précédente ; une session VE qui traverse un changement est valorisée en entier avec la version de son début.

Au démarrage, quand la table est vide et que l'ancien réglage `energy.tariff` contient un prix, la première version est créée à partir de lui (`origin: "migration"`). Les `prices` du réglage ne sont plus lus ensuite. Le contrat en cours (fournisseur, type, puissance souscrite) est le réglage `energy.contract` ; il ne valorise rien, et c'est sur lui qu'une source de prix fera sa correspondance. `origin` est un texte libre (`migration`, `manual`, plus tard `<source>:<id>`) que la valorisation ne lit jamais : une autre source peut donc être ajoutée sans y toucher.

### Fichier de prix de l'électricité (spec 203)

`tariffs/electricity-prices.json`, dans ce dépôt, contient les prix publiés par les fournisseurs, par type de contrat, puissance souscrite et période ; il commence par EDF Tarif Bleu, reconstruit chaque nuit à partir de l'open data de la CRE par le workflow `Tariffs`, dans une pull request qu'un mainteneur fusionne (voir [Contribuer](contributing.md#fichier-de-prix-de-lelectricite)). `src/energy/price-file/price-file.ts` est la seule définition d'un fichier valide (`parsePriceFile`), utilisée par le contrôle en CI et par chaque instance.

`PriceFileSync` (`src/energy/price-file/price-file-sync.ts`) est la seule partie qui fait des entrées-sorties. Une minute après le démarrage, puis une fois par jour, et sur « Vérifier maintenant », il télécharge le fichier depuis `main` (URL constante, délai de 10 s) quand le contrat le suit : un fournisseur du fichier, `autoUpdate` actif, une puissance renseignée. Pour les lignes du contrat dont aucune version n'utilise la date de début (`newPrices`) :

- **ajoutée d'elle-même** : une ligne publiée depuis la dernière lecture du fichier pour ce contrat (la dernière date de début vue alors est gardée dans `energy.priceFile.seen`), qui commence après toutes les versions existantes, sur une instance qui a déjà une version datée, et qui fait varier le prix HP de moins de 30 % par rapport au prix précédent (deux nouvelles périodes lues en une fois s'enchaînent). La version est créée avec `origin: "file:<fournisseur>"` et annoncée par un événement `system.alarm.resolved` (une entrée dans le journal d'activité et une notification push, sans alarme persistante) ;
- **retenue** : tout le reste, gardé dans l'état pour que l'utilisateur l'ajoute ou le mette de côté : tous les prix que le fichier contenait déjà à sa première lecture pour le contrat (le remplissage rétroactif), une ligne publiée en retard qui commence avant une version saisie entre-temps, un écart de 30 % ou plus. Quand des prix commencent à attendre, une notification est envoyée (`price-file.pending`, sous la même forme « résolue » seule), mémorisée dans `energy.priceFile.pendingNotified` pour qu'un redémarrage ne la répète pas.

Une version existante n'est jamais modifiée ni supprimée par une lecture, et une lecture qui échoue (hors ligne, fichier invalide, `format` plus récent) ne change rien : elle est journalisée en `warn`, signalée dans l'état et retentée le lendemain. Les dates de la dernière lecture sont le réglage `energy.priceFile.status` ; les prix mis de côté sont `energy.priceFile.dismissed` (clés `<fournisseur>|<type>|<kva>|<date de début>`), qui reçoit aussi une version issue du fichier que l'utilisateur supprime, pour la puissance de cette version. En mode shadow, les minuteries ne sont pas démarrées, comme toutes les autres interrogations sortantes ; « Vérifier maintenant » lit quand même le fichier, ce qui permet d'essayer le remplissage rétroactif sur une copie de la production.

## Recharges de véhicules électriques (spec 191)

`EvSessionTracker` (`src/energy/ev-sessions/`) fait de chaque branchement sur une `ev_charger` une recharge enregistrée, du moment où le `vehicle` de la borne quitte `disconnected` à celui où il y revient. Sur une **borne mesurée** (spec 193 : une `ev_charger` sans point `vehicle`, liée à un compteur d'énergie), la recharge suit sa `power` : elle s'ouvre au premier relevé de 500 W ou plus, et le tick la ferme après 30 minutes sous 500 W, datée du dernier relevé actif. Les relevés des voitures reçus pendant ces 30 minutes sont mis de côté et comptés à la clôture par rapport à cette fin, ou dans la recharge si elle reprend. Il n'écoute que les `equipment.data.changed` en direct, jamais InfluxDB : une recharge fonctionne sans InfluxDB et survit à la rétention du bucket brut.

- **Comptage par tranches de 5 minutes.** Le tirage de la voiture est la `power` de la borne, maintenue entre deux relevés (au plus 15 minutes après le dernier relevé de la borne), ou ses deltas d'`energy` pour une borne sans puissance. Côté réseau, c'est le **delta signé en direct** du compteur général (la même entrée que `SelfConsumptionWriter`). Un delta mesure le temps écoulé depuis le précédent et arrive environ une minute après : `HouseGridLedger` (`house-grid.ts`) le répartit sur ce temps, par cases d'une minute. Une tranche fermée attend un delta couvrant sa fin (3 minutes au plus) puis est chiffrée : la voiture paie `min(tirage, import pendant sa propre partie de la tranche)`, servie en dernier par le soleil, et les recharges d'une même tranche se partagent son import au prorata de leur tirage (`poolImport`). Une tranche que le compteur n'a pas couverte en entier (un silence au milieu, ou aucun delta après sa fin), ou une maison sans compteur général, compte tout en réseau (jamais de solaire inventé) ; une voiture qui ne peut pas prendre sa part de l'import la laisse aux autres. La part réseau est répartie par le `TariffClassifier` et chiffrée à ce moment-là : le coût est figé. L'énergie de la recharge est celle du compteur de la borne ; les tranches donnent les parts, mises à l'échelle à la lecture. Une recharge dont le compteur a avancé sans aucune tranche mesurée est chiffrée tout réseau sur sa durée.
- **Avec une batterie (spec 258).** `BatteryLedger` (`battery-ledger.ts`) garde le réseau, le compteur de production et la batterie minute par minute, et passe chaque minute dans `splitHomeFlows`. La voiture prend alors dans ce que le réseau a donné à la **maison** (l'import qui charge la batterie n'y est pas), puis dans ce que la batterie lui a donné, puis dans le soleil. Les minutes de la batterie viennent du `HomeBatteryIntegrator`, qui s'arrête dès que le relevé n'est plus frais, et une tranche les attend 60 s après sa fin. Une minute que la batterie n'a pas entièrement relevée (`coveredS` sur l'événement de l'intégrateur) ne compte à la batterie que ce que la voiture a tiré et que ni le réseau ni la production n'expliquent. Une tranche sans batterie à aucun moment est chiffrée exactement comme plus haut.
- **Attribution.** Chaque relevé d'une voiture (`plugged`, `charging_state`, `battery_level`, `at_home`) s'ajoute aux indices de cette voiture, d'après le `reported_at` de la voiture (jamais pour `at_home`, qui vient de son propre relevé de position). Il compte s'il est fait pendant la recharge, et aussi :
  - un `plugged`, un `charging` ou un niveau de batterie fait jusqu'à 15 minutes avant le début (issue #1105 : la voiture date son relevé du vrai début, la recharge peut s'ouvrir plus tard). Cette tolérance est fixée par voiture à l'ouverture et coupée par toute recharge qui tient cette voiture juste avant : la précédente de cette borne toujours, celle d'une autre borne quand cette voiture lui a été attribuée à la main ou y a été vue en charge avant la tolérance. Une voiture vue sur une autre borne pour la première fois dans la tolérance peut être celle qui vient de se brancher ici (une borne mesurée s'ouvre à son premier 500 W, des minutes après le branchement) : son relevé compte alors pour les deux recharges, qui restent à attribuer plutôt que de deviner. Le dernier niveau avant le début est le niveau de départ de la recharge ;
  - un niveau de batterie jusqu'à 15 minutes après la fin relève le plus haut.
    À l'ouverture ou à la reprise d'une recharge, l'état actuel de chaque voiture est lu de la même façon, et une voiture dont la dernière position connue est hors de la maison est marquée : elle doit être vue à la maison pendant la recharge pour correspondre (une voiture qui charge ailleurs ne prend jamais une recharge à la maison).
    Deux heures après la fin, une seule voiture vue en charge ou dont la batterie a monté d'au moins 2 points, et pas vue ailleurs, obtient la recharge (le débranchement signalé par la voiture elle-même ne compte pas contre elle : elle le date avant que la borne ne le signale) ; plusieurs ou aucune la laissent « à attribuer ». Le choix d'une personne (`PUT /api/v1/ev-sessions/:id/attribution`, tout rôle) est définitif ; une recharge attribuée à la main pendant la charge suit quand même la batterie de sa voiture jusqu'au bout.
- **Deux bornes (spec 193).** Une voiture ne charge que sur une borne à la fois : avant de trancher, les voitures qu'une recharge d'une autre borne sur le même créneau revendique (à la main, ou ce que ses propres indices donnent — sa seule candidate ou sa voiture habituelle, tranchée ou pas encore, jamais « seule voiture ») sont retirées des candidates ; deux recharges qui revendiquent la même voiture se l'enlèvent l'une à l'autre, dans n'importe quel ordre. Plusieurs voitures possibles sont ensuite distinguées par la mesure (spec 194) : une voiture dont le `charge_power` reste en désaccord avec les relevés de la borne à moins de 2 minutes du sien (gardés 3 h pour comparer les relevés tardifs ; pas de mesure tant que la borne est sous 500 W, au démarrage, à l'arrêt ou en pause) charge ailleurs et n'est pas candidate ; la seule voiture dont la puissance concorde, toutes les autres ayant des mesures qui ne concordent pas, obtient la recharge (`power-match`) ; deux recharges qui revendiquent la même voiture avec la même force (toutes deux sûres, ou toutes deux des suppositions) restent à attribuer, tandis qu'un choix à la main ou une revendication sûre la prend à une supposition ; sinon la seule voiture dont la hausse de batterie × l'énergie par point apprise colle à l'énergie de la recharge, toutes les autres étant nettement loin (`energy-match` ; l'énergie par point n'est apprise que sur des recharges attribuées à la main, comme seule candidate, par la puissance ou comme seule voiture). Ensuite seulement, la **voiture habituelle** d'une borne (`equipments.usual_vehicle_id`) départage (raison `usual-vehicle`) ; elle ne prend jamais une recharge qu'aucune voiture ne revendique. Une seule candidate qui ne l'est que parce qu'une voiture habituelle a pris l'autre ailleurs s'affiche aussi `usual-vehicle`. `currentForVehicle` (spec 192) applique la même règle.
- **Coût aux 100 km** : prix maison du kWh × consommation mesurée, c'est-à-dire l'énergie au mur par point de batterie, apprise sur les recharges à la maison, multipliée par la batterie utilisée par km sur les trajets pendant lesquels la voiture n'a pas rechargé. Recharger ailleurs ne le fausse donc jamais.

Chaque changement est enregistré en entier ; un tick de 30 s ferme les tranches échues, chiffre celles dont les relevés réseau sont arrivés et tranche les recharges dont le délai de grâce est passé. Un arrêt chiffre les tranches encore en attente (tout réseau là où le compteur ne les a pas encore couvertes) et perd la tranche en cours des recharges ouvertes ; un plantage perd aussi celles en attente (au plus les dernières minutes). Une recharge reprise reprend la dernière puissance de sa borne, dans sa limite de maintien. Une recharge terminée reste suivie jusqu'à la fin de son délai de grâce, même attribuée à la main (son niveau de batterie final). Conception complète : `specs/191-ev-charge-sessions/`, complétée par les specs 192 et 193 et les issues #1105 et #1107.

## Authentification et autorisation

- **Mots de passe** : bcrypt (cost 12).
- **JWT** : HS256 via `jsonwebtoken`. TTL access token : 15 min. TTL refresh token : 30 jours.
- **Tokens d'API** : préfixe `swl_`, hash SHA-256 stocké, généré via `crypto.randomBytes(32)`. Préfixes legacy `wch_` et `cbl_` aussi acceptés.
- **Middleware d'auth** : tente d'abord le décodage JWT, puis le lookup de token d'API.
- **Rôles** : `admin` > `standard` > `viewer` (permissions hiérarchiques).
- **Setup au premier démarrage** : `POST /api/v1/auth/setup` crée le premier utilisateur admin.
- **Révocation des sessions** (issue #1305) : `verifyAccessToken` relit le compte à chaque requête HTTP, donc un compte désactivé ou supprimé est refusé et c'est le rôle enregistré qui s'applique, pas celui signé dans le token. Un changement de mot de passe supprime tous les refresh tokens du compte, incrémente `users.token_version`, porté par chaque token d'accès dans le claim `tv`, pour que les tokens d'accès émis avant soient refusés, et remet une nouvelle paire à l'appelant. Un changement de rôle, une désactivation ou une réinitialisation MFA par un admin supprime les refresh tokens de l'utilisateur. Un WebSocket n'est authentifié qu'à la connexion, donc chaque révocation ferme aussi les sockets ouverts de l'utilisateur avec le code 1008 (issue #1307), token JWT comme token d'API ; le client se reconnecte et retrouve le compte tel qu'il est, ou reçoit 4001 si son token est refusé.
- **Limite des essais MFA** : en plus de la limite par IP, `MfaService` compte les codes faux par utilisateur (TOTP et codes de secours ensemble, en mémoire). Après 10 échecs en 15 minutes, la réponse est `429` avec `Retry-After` jusqu'à la fin de la fenêtre, même pour un code juste ; un succès remet le compte à zéro, un redémarrage aussi. La connexion par mot de passe n'est pas verrouillée, sinon un appelant anonyme pourrait bloquer le propriétaire.

---

## Accès partagés (spec 181)

`src/shared-access/` permet à quelqu'un qui n'est pas utilisateur de Sowel d'ouvrir un équipement
`gate` pour un temps, avec un code ou un lien. La fonctionnalité est à activer
(`sharedAccess.enabled`, désactivée par défaut) ; tant qu'elle est désactivée, chaque surface répond
comme une route inconnue.

- **Un gestionnaire, trois appelants.** `SharedAccessManager` porte toutes les règles pour les routes
  admin du propriétaire (`/api/v1/shared-access/*`), les routes anonymes qu'appelle la page du
  visiteur (`/api/v1/shared-access/public/*`, servies aussi en `/access/api/*`) et le
  `deps.sharedAccess` propre à chaque plugin (spec 181 R9). Aucun ne touche directement
  `SharedAccessStore` (SQLite, migrations `035` et `036`).
- **Décider, puis appuyer.** Un appui est d'abord décidé (révoqué, suspendu, validité, portail listé
  et armé, plafonds), puis mis en file par portail (`gate-queue.ts` : double appui, délai de 15 s sur
  l'ordre, 5 en attente au plus) et envoyé par `EquipmentManager.executeOrder` avec l'`OrderSource`
  `{ kind: "shared_access" }` : inversion, résolution de valeur, confirmation de livraison et
  attribution dans l'Activité viennent avec.
- **La surface publique.** `guest-page.ts` sert la page du visiteur depuis des chaînes, en
  `/access/` : pas la SPA, CSP stricte, `no-store`, aucun cookie. Seuls les échecs comptent dans un
  budget anti-devinette global (`guessing.ts`) ; le débit d'essais par visiteur est l'affaire du
  reverse proxy.
- **Secrets.** Les codes sont gardés en clair à dessein (ils se dictent au téléphone). Les jetons de
  lien dérivent du secret de la maison `sharedAccess.linkSecret`, que l'API des réglages ne renvoie
  jamais ; les jetons de téléphone sont aléatoires. Seuls les hachés des jetons de lien et de
  téléphone sont stockés.

Détails : [spec 181](https://github.com/mchacher/sowel/tree/main/specs/181-shared-access),
[guide utilisateur](../user/shared-access.md), [API](api-reference.md#shared-access-spec-181).

---

## Annexes (spec 230)

`src/annexes/` rattache des boîtiers Solite à ce Sowel. Un boîtier Solite automatise seul une
dépendance et sert une partie de l'API de Sowel ; Sowel en est le client. L'interface l'appelle
**Solite** (page **Administration > Solite**, route `/solite`) ; le code, les tables et l'API
gardent le nom `annex`.

- **`AnnexManager`** tient la table `annexes` (migration `048`) et ses règles : le rattachement par
  code (`annex-pairing.ts`, les refus du boîtier traduits pour qu'aucun ne soit un 401), le même
  boîtier rattaché à nouveau (même `boxName` : même annexe, nouveau jeton), la limite de 8, le
  retrait avec le détachement côté boîtier, et l'état du lien en mémoire avec ses événements
  `annex.*`. Démarré une fois le serveur à l'écoute, sauté en mode shadow (une copie de la
  production ne doit ni prendre une place de connexion sur les boîtiers, ni révoquer le jeton de la
  production en retirant une annexe), arrêté à l'extinction.
- **`AnnexClient`**, un par annexe : la socket `ws` vers le `/ws` du boîtier (jeton dans l'en-tête
  `Authorization`, sans `Origin`), le health avec le jeton qui confirme le lien, une requête à la
  fois avec un délai de 10 s et une seule reprise d'un 503 `Busy`, un lien perdu après 45 s sans
  trame, une nouvelle tentative toutes les 10 s, et `detached` (sans reprise) sur une fermeture
  4001 ou un 401.
- **La règle d'adresse** (`annex-address.ts`) est celle du `Host` du boîtier : une adresse IPv4
  privée, `localhost` ou `solite-<6 hex>`, en `http` simple. Un nom est résolu en IPv4 seulement
  (`annex-lookup.ts`), car un boîtier ne répond pas à une question IPv6, et Sowel appelle
  l'adresse IP trouvée.
- **`AnnexMirror`** (`annex-mirror.ts`, tranche B) garde les appareils, pièces et équipements du
  boîtier comme lignes de Sowel. Une procédure, la réconciliation, lit `/devices`, `/zones` et
  `/equipments`, écrit la différence en une transaction et émet les événements habituels des
  managers après le commit (aucun quand rien n'a changé). Elle tourne quand le lien s'établit,
  2 s après le dernier événement de structure du boîtier, et pour un événement de donnée qui
  nomme un appareil ou une clé inconnus ; une lecture en échec ne change rien et est retentée
  30 s plus tard. La zone racine du boîtier est la zone greffée (nommée par l'annexe, sous sa zone
  parente) ; les ids du boîtier sont gardés dans `annex_remote_id`. Les événements de donnée et
  d'état passent par `DeviceManager.updateDeviceData` / `updateDeviceStatus` comme ceux d'une
  intégration : données et état des équipements, agrégation de zone, historique et recettes sont
  du code inchangé. Après 60 s injoignable (aussitôt si détachée), les appareils de l'annexe
  passent hors ligne.
- **La garde des propriétaires** : les managers de zones, d'équipements et d'appareils refusent
  toute modification d'une ligne venue d'une annexe (409 `Managed by the annex "<name>": change it
on the box`, texte dans `src/shared/annex-ownership.ts`), quel que soit l'appelant ; le miroir
  écrit par des points d'entrée `mirror*` qui rendent leurs événements au lieu de les émettre. Le
  `DeviceManager` restreint des plugins leur refuse ces points d'entrée.
- **`solite`**, une intégration du cœur (`solite-integration.ts`) qui porte les appareils des
  annexes : sans réglages, connectée quand une annexe l'est, `executeOrder` refuse (les ordres
  vont aux équipements du boîtier, ci-dessous).
- **Les ordres** (tranche C) : `EquipmentManager.runOrder` envoie un ordre sur un équipement qui a
  un `annexId` à un `AnnexOrderDispatcher` (l'`AnnexManager`, donné au démarrage pour que
  `src/equipments/` n'importe pas `src/annexes/`), juste après les contrôles « introuvable » et
  « désactivé » : ni décomposition de VMC, ni recherche de liaison, ni contrôle de forme, ni
  inversion, ni résolution de valeur dans Sowel. Le boîtier reçoit
  `POST /api/v1/equipments/<son id>/orders/<alias>` `{ value }` avec l'alias et la valeur reçus ;
  sa réponse devient `equipment.order.executed` ou `equipment.order.failed` par l'habituel
  `emitOrderOutcome`. Tous les appelants passent par là (la route, les ordres de zone, les
  recettes, les modes, les actions temporisées). L'ordre suit la file de requêtes du client (une à
  la fois, dans l'ordre) ; un 503 `Busy` est renvoyé une fois après 500 ms ; il échoue sans être
  envoyé si son tour n'est pas venu en 10 s, et attend 15 s la réponse du boîtier (le délai des
  ordres du boîtier est de 12 s, derrière l'unique fil de scripts du firmware) ; sans réponse, il
  échoue avec un sort inconnu et le lien est gardé ; une connexion impossible (refusée, sans route) le fait échouer `Annex unreachable` et perd le lien ; une connexion coupée une fois l'ordre écrit compte comme envoyé (sort inconnu). Lien coupé : il échoue tout de suite avec `Annex unreachable` (un 503 de la route), et un
  ordre en file sur un lien perdu (ou en attente de sa relance après `Busy`) n'est jamais envoyé
  sur le suivant.
  Le suivi de confirmation des ordres (spec 141) ignore les ordres d'une annexe : jamais retenus,
  rejoués ni surveillés.
- **Ce qui tourne sur le boîtier** (tranche D) : `AnnexAutomationsReader` (`annex-automations.ts`)
  lit `/recipe-instances`, `/recipes` et `/modes` du boîtier après chaque réconciliation (le crochet
  `onReconciled` du miroir), et 2 s après le dernier événement `recipe.instance.created`,
  `.removed`, `.started`, `.stopped`, `.error` ou `mode.*` que le boîtier envoie (topics `recipes`
  et `modes`, aiguillés par `AnnexManager.handleBoxEvents`) ; `recipe.instance.state.changed` ne relit les instances que pour une instance en erreur (une instance qui ne tourne pas n'envoie pas de `.stopped` quand on la désactive). Un déclencheur ne lit que ce qui le concerne (un événement de mode les modes, un
  événement d'instance les instances, et les recettes seulement quand une instance en nomme une pas
  encore lue), et les lectures passent l'une après l'autre dans la file du client : un ordre attend
  au plus derrière une lecture. Gardé en mémoire par annexe, le dernier connu quand le lien est
  coupé ; `recipe.instance.error` donne à une instance son erreur jusqu'à son prochain démarrage ou
  arrêt. Servi par `GET /api/v1/annexes/:id/automations` (zones résolues par `annex_remote_id`,
  noms dans la langue demandée), avec `annex.automations.changed` quand la réponse change. Rien
  n'est écrit en base, et les modes et recettes de Sowel ne voient jamais ceux du boîtier.
- **Boîtiers sur le réseau** (tranche E) : `AnnexDiscovery` (`annex-discovery.ts`) parcourt
  `_solite._tcp` en mDNS avec `multicast-dns` (une socket UDP sur le port 5353, partagée avec le
  répondeur du système) : une question au démarrage et, au plus toutes les 10 s, quand
  `GET /api/v1/annexes/discovered` est lue (et l'`A` d'un boîtier entendu sans son adresse). Il
  assemble les enregistrements PTR, SRV, TXT et A quels que soient les paquets qui les portent,
  garde un boîtier une minute après la dernière fois où il l'a entendu (un adieu le retire
  aussitôt, 64 au plus), et répond `http://<IPv4 privée>[:port]` ; les clés TXT lues sont `name`,
  `version` et `attached`, toutes facultatives. Une socket en échec (port refusé, pas de
  multicast) donne une ligne warn et la liste reste vide. Non démarré en mode shadow ; arrêté à
  l'arrêt de Sowel. Dans le réseau bridge de Docker il n'entend rien : liste vide, formulaire
  inchangé.

Détails : [spec 230](https://github.com/mchacher/sowel/tree/main/specs/230-solite-annexes),
[guide utilisateur](../user/annexes.md), [API](api-reference.md#annexes-spec-230).

---

## Services gérés (spec 238)

`src/services/` installe et fait tourner les programmes dont une maison a besoin à côté de Sowel (Mosquitto, Zigbee2MQTT), par le socket Docker. L'interface est **Administration > Connexions** (spec 243), route `/connections` ; les anciennes `/integrations`, `/plugins` et `/services` y mènent. Son code ne connaît aucune intégration ni aucun service par son nom : un test le vérifie.

- **`ServiceCatalog`** lit `services/registry.json` depuis `main`, avec un cache et, en secours, la copie livrée dans l'image. Une fiche n'est que des données : une image figée par son empreinte, des réglages, des ports, des volumes, des fichiers, un environnement, un contrôle de santé, une sauvegarde, et les capacités qu'elle fournit et demande. `manifest.ts` la valide contre une liste d'autorisations (pas de conteneur privilégié, pas de chemin de l'hôte, propriétaires officiels seulement) ; une fiche refusée est écartée.
- **`DockerHost`** est le seul module qui parle à Docker, pour les services et pour la mise à jour de Sowel. Il ne touche à rien qui ne porte pas les labels de Sowel.
- **`ServiceManager`** tient les instances (table `managed_service_instances`) et déroule leurs opérations une à la fois : installation, réglages, mise à jour, recréation, désinstallation. `container-spec.ts` transforme une instance en conteneur, avec `no-new-privileges` et aucune capacité Linux au-delà de celles du manifest. `service-state.ts` déduit l'état de ce que dit Docker : ses événements, et un contrôle au démarrage puis toutes les 60 s.
- **Une mise à jour** copie les données, démarre la nouvelle empreinte et attend qu'elle réponde. Sinon, l'empreinte précédente et les données reviennent. La copie est gardée jusqu'à ce que la nouvelle version ait fait ses preuves, même à travers un redémarrage de Sowel.
- **`ServiceWiring`** relie les instances aux plugins dont le manifest demande (`requires`) une capacité, et écrit leurs réglages (`integration.<id>.*`). Une liste comme celle des topics de base change sur place, car son ordre fait partie de l'identité des appareils. Il dit aussi à une intégration quel service l'empêche de se connecter.
- **`SetupRunner`** (spec 243) déroule un formulaire : télécharger l'intégration, installer les services dans l'ordre, les relier, enregistrer les réglages, démarrer l'intégration. Il vérifie tout d'abord, mène un travail à la fois, en mémoire, et appelle les deux classes ci-dessus. Un échec garde ce qui est fait ; la même requête reprend de là. `services/capabilities.json`, livré avec Sowel et jamais téléchargé, dit comment chaque capacité se nomme, se remplit et s'essaie : un champ ajouté à `services/registry.json` ferait refuser la fiche par les versions installées.
- **Sauvegarde** : `BackupManager` demande leurs données aux services (`services/<id d'instance>/` dans l'archive). Une restauration les met de côté pour le démarrage suivant, où chaque instance manquante est recréée.
- **Les interfaces web** passent par `/services/<id d'instance>/ui/` (`service-ui-proxy.ts`), en HTTP et WebSocket, pour une session administrateur seulement. Le cookie de Sowel et `Authorization` sont retirés avant l'envoi, et le relais se ferme avec la session.
- **Le mode shadow** liste les instances et ne change rien.

Le socket donne la main sur la machine : qui contrôle Sowel contrôle l'hôte. Les services s'appuient dessus, comme le faisait déjà la mise à jour de Sowel.

Détails : [spec 238](https://github.com/mchacher/sowel/tree/main/specs/238-managed-services), [guide utilisateur](../user/services.md), [API](api-reference.md#services-geres-spec-238), [exploitation](deployment.md#services-geres-spec-238).

---

## Architecture frontend

### Gestion d'état

- Stores **Zustand** par domaine : devices, equipments, zones, modes, recipes, etc.
- Les stores sont mis à jour en temps réel par les événements **WebSocket**.
- WebSocket auto-reconnect avec récupération d'état (incrémentale ou complète).

### Styling

- **Tailwind CSS utility classes uniquement**, pas de fichiers CSS personnalisés.
- Design responsive **mobile-first** (breakpoints : 640 px, 1024 px).
- **Dark mode** via la stratégie `class` de Tailwind, indispensable pour un usage de tableau de bord la nuit.

### Internationalisation

- Anglais et français pris en charge.
- Fichiers de locale : `ui/src/i18n/locales/en.json`, `ui/src/i18n/locales/fr.json`.
- Les traductions de recettes voyagent avec la classe de la recette (voir le champ `i18n`), pas dans les fichiers de locale de la plateforme.

### Découpage du code (#1187)

- Le premier chargement contient les pages publiques, le layout, le Tableau de bord et la Maison. Toutes les autres pages sont des chunks différés (`lazyPage` dans `ui/src/lib/lazy-page.ts`), chargés à la première visite. Un chargement direct affiche un indicateur dans le layout ; une navigation dans l'application garde la page précédente à l'écran jusqu'à l'arrivée du chunk (React Router navigue dans une transition).
- Un onglet ouvert avant une mise à jour peut demander un chunk que le serveur n'a plus ; `lazyPage` recharge alors la page une fois (au plus une fois toutes les 10 s), après quoi la frontière d'erreur de la page s'applique. Quand le serveur ne répond pas du tout (hors ligne, backend en redémarrage), il ne recharge pas : il retente le chunk au retour du réseau ou toutes les 5 s.
- La page routée a sa propre frontière d'erreur, réinitialisée à la navigation : une page en échec laisse la barre du haut et la navigation utilisables.
- `hls.js` se charge au lancement du direct d'une caméra ; les icônes de plugins passent par la liste fermée de `ui/src/lib/plugin-icons.ts`. Une règle de lint refuse un import d'espace de noms de `lucide-react` et un import statique de `hls.js`.
- Le service worker met en cache tous les chunks, différés compris, sous le plafond Workbox de 2 Mio par fichier ; une PWA installée ouvre n'importe quelle page hors ligne.
- La CI vérifie la taille du premier chargement après le build (`npm run check:bundle` dans `ui/` : chunk d'entrée ≤ 1 300 000 octets, entrée et chunks préchargés ≤ 1 400 000 octets).

---

## Design system

| Propriété                 | Valeur                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Police body**           | Inter                                                                                                                                    |
| **Police mono**           | JetBrains Mono pour les logs, le JSON, les identifiants, les versions et le code seulement ; les nombres sont en Inter `tabular-nums`    |
| **Couleur primaire**      | `#1A4F6E` (ocean blue), hover : `#144159`, light : `#EEF5F8` ; `bg-primary-fill` porte le texte, `bg-primary` (l'encre) jamais           |
| **Rôles de couleur**      | Ambre `#F2C035` = allumé ou en marche seulement ; les autres : `design-system/tokens.md` §1.2                                            |
| **Espacement de base**    | 4px                                                                                                                                      |
| **Border radius**         | 6px contrôles (`rounded-sm`), 10px cartes (`rounded-md`), 16px modales et feuilles (`rounded-lg`), full                                  |
| **Cartes**                | classe `card` : pas de bordure, ombre douce en clair, ton plus clair en sombre ; un groupe dans une carte est un puits (`bg-background`) |
| **Échelle typographique** | `text-micro` 11, `caption` 12, `small` 13, `body` 14, `lead` 16, `title` 20, `display` 28, `value` 40 px ; le lint refuse les autres     |
| **Contrôles**             | Champs et boutons secondaires gardent `border border-border` et un anneau de focus ; `shadow-lg` est pour modales, feuilles, popovers    |
| **Icônes**                | Lucide React, stroke 1.5px                                                                                                               |

---

## Backup et restauration

Les backups capturent l'état complet du système dans une seule archive ZIP et le restaurent atomiquement.

### Service

`BackupManager` dans `src/backup/backup-manager.ts` est le service central. Il est appelé par :

- **Routes HTTP** `GET/POST /api/v1/backup` (export/import manuel)
- **UpdateManager** (backup automatique pré-update, voir la section auto-update)
- **Routes de backup local** `GET /api/v1/backup/local`, `POST /api/v1/backup/restore-local`

### Format d'archive

Un ZIP de backup contient :

| Entrée                    | Contenu                                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sowel-backup.json`       | Export SQLite en JSON, structuré par table (format version 2)                                                                                                                                                             |
| `influx-raw.lp`           | Données InfluxDB brutes en line protocol (7 derniers jours)                                                                                                                                                               |
| `influx-hourly.lp`        | Données horaires downsamplées (90 derniers jours)                                                                                                                                                                         |
| `influx-daily.lp`         | Données journalières downsamplées (5 dernières années)                                                                                                                                                                    |
| `influx-energy-hourly.lp` | Sommes énergétiques horaires (2 dernières années)                                                                                                                                                                         |
| `influx-energy-daily.lp`  | Sommes énergétiques journalières (10 dernières années)                                                                                                                                                                    |
| `influx-rain-hourly.lp`   | Pluie horaire (dernière année)                                                                                                                                                                                            |
| `data/*`                  | Tous les fichiers non DB de `data/` (secrets de tokens, etc.), scannés dynamiquement au regard de la liste blanche de restauration, hors `.db`, `.pid`, `.log` et hors marqueurs locaux `.instance-id` / `.shadow-target` |

L'export JSON SQLite couvre une liste sélectionnée de tables (constante `BACKUP_TABLES` dans `backup-manager.ts`) dans l'ordre des dépendances (parents d'abord pour la restauration).

La liste contient toutes les tables non reconstructibles, dont le MFA (`user_mfa_totp`, `user_mfa_backup_codes` ; le secret TOTP est stocké en clair, il n'y a pas de clé à embarquer), les abonnements push, les sources de plugins personnelles, les sessions de charge VE et les extrêmes météo. `BACKUP_EXCLUDED_TABLES` nomme les autres avec la raison (journaux, compteurs d'exécution, appareils MFA de confiance, `timed_actions` qui pourrait déclencher un ordre périmé après une restauration tardive), et un test échoue quand une migration ajoute une table présente dans aucune des deux listes. À la restauration, une table ajoutée à la liste après la création d'une archive est laissée telle quelle quand l'archive ne la porte pas (une ancienne archive ne doit pas effacer le MFA), et les lignes des tables absentes de l'archive dont le parent manque sont supprimées avant le contrôle des clés étrangères au lieu de faire échouer la restauration.

Les sessions (`refresh_tokens`) sont hors de cette liste et la restauration vide la table : tout le monde se reconnecte après une restauration, et une session révoquée depuis le backup le reste (issue #1309). Une archive antérieure à ce changement porte encore la table : la restauration l'accepte et n'en insère aucune ligne.

Le marqueur `.instance-id` est exclu volontairement, dans les deux sens : il décrit le déploiement en cours d'exécution, et une archive qui l'embarquerait donnerait à l'instance qui restaure l'identité de la machine d'où viennent les données, désarmant le garde-fou de restauration de l'issue #401. Voir la section « Restaurer un backup d'un autre déploiement » de [deployment.fr.md](deployment.fr.md).

À la restauration, les entrées `data/` passent par une liste blanche d'extensions (spec 089 C2) : tout ce qui n'est pas une extension de données ou d'image connue est refusé, pour qu'une archive ne puisse pas glisser un script ou un module natif dans le répertoire de données. Un nom de fichier commençant par un point compte comme sa propre extension, c'est ainsi que `.jwt-secret` et `.influx-token` figurent dans cette liste et que tout autre fichier caché est refusé. Un nom sans aucune extension est refusé également (issue #829).

Le scan d'export applique la même liste blanche, si bien qu'une archive ne peut jamais contenir une entrée que sa propre restauration écarterait. C'est cette propriété que suppose la note de risque de la spec 089 ; sans elle, un fichier pouvait être archivé puis disparaître silencieusement à la restauration. Ce qui est laissé de côté est nommé dans le log d'export, et une restauration renvoie `filesSkipped` à côté de `filesRestored`, pour qu'une restauration partielle soit visible plutôt que muette.

### Backups locaux (data/backups/)

Distinct de l'export manuel, `BackupManager.exportToFile()` écrit les backups dans `data/backups/sowel-backup-<name>.zip` sur le volume persistant. Utilisé par :

- **UpdateManager** avant tout self-update : `data/backups/sowel-backup-pre-v<version>-<timestamp>.zip`
- **Rotation** via `rotateLocalBackups(keep)`, conserve uniquement les N fichiers les plus récents

L'UI (Admin → Backup) liste les backups locaux et propose une restauration en un clic via `POST /api/v1/backup/restore-local { filename }`.

### Flux de restauration

1. Valide la structure du ZIP et le schéma JSON
2. Désactive les contraintes FK (hors transaction, limitation SQLite)
3. Supprime toutes les lignes en ordre inverse des dépendances (enfants d'abord)
4. Insère les nouvelles lignes en ordre parent-first
5. Exécute `PRAGMA foreign_key_check`, abandonne la transaction si violations
6. S'assure que les buckets InfluxDB existent (`influxClient.ensureBuckets()` et `ensureEnergyBuckets()`)
7. POST chaque fichier `.lp` vers InfluxDB `/api/v2/write` par batches de 5000 lignes
8. Restaure les fichiers de données dynamiques
9. Répond `restartRequired: true`, l'utilisateur doit redémarrer Sowel pour recharger l'état

Voir la spec 060 pour le dernier design de backup et `src/backup/backup-manager.ts` pour l'implémentation.

---

## Auto-update (spec 060)

Sowel peut se mettre à jour depuis l'UI quand il tourne sous `docker compose`. Le design contourne le paradoxe "le processus se tue lui-même" via un pattern de container helper (similaire à Watchtower).

### Détection

`VersionChecker` dans `src/core/version-checker.ts` interroge `https://api.github.com/repos/mchacher/sowel/releases/latest` toutes les heures (et aussi à T+10s après le boot). Quand un semver plus récent est trouvé, il émet `system.update.available` sur l'EventBus, qui est diffusé aux clients UI via WebSocket. L'UI affiche un badge en temps réel. Un bouton manuel "Check now" appelle `POST /api/v1/system/version/check` qui force un poll immédiat. Il répond 429 s'il est rappelé dans les 10 s, et 503 avec la raison quand GitHub n'a pas répondu, pour que l'UI ne prenne jamais une vérification ratée pour "À jour".

`GET /api/v1/system/version` retourne `{ current, latest, updateAvailable, releaseUrl, dockerAvailable, composeManaged }`. `composeManaged` est dérivé des labels du conteneur en cours (`com.docker.compose.*`) ; s'ils sont absents, l'auto-update est désactivé avec un tooltip.

### Flux de mise à jour

`UpdateManager` dans `src/core/update-manager.ts` orchestre la mise à jour :

1. **Backup pré-update** via `backupManager.exportToFile()` → `data/backups/sowel-backup-pre-v<X>-<ts>.zip`
2. **Rotation des backups** (conserve les 3 plus récents)
3. **Détection du contexte compose** depuis les labels du conteneur courant : `com.docker.compose.project.working_dir`, `com.docker.compose.project`, `com.docker.compose.service`
4. **Spawn d'un container helper** via dockerode :
   - Image : `docker:25-cli` (intègre `docker compose`)
   - Mounts : `/var/run/docker.sock` + le compose working dir comme `/workdir`
   - Cmd : `sh -c "sleep 5 && docker compose pull <service> && docker compose up -d <service>"`
   - `AutoRemove: true`
5. **Retour immédiat de l'API**, le helper survit à la mort de Sowel
6. **L'UI affiche un overlay** ("Updating...") pendant le swap, pour tous les rôles, et interroge `/health` toutes les 3 s (et à chaque reconnexion WebSocket)
7. **Quand un autre processus répond** → `window.location.reload()`. Un autre processus, c'est un démarrage plus récent (estimé depuis `uptime`, avec les heures d'envoi et de réception de la requête pour qu'une réponse lente ne passe pas pour un redémarrage) ou une autre version (`ui/src/lib/update-swap.ts`). Une reconnexion au même processus ne recharge jamais

Pourquoi un helper ? Appeler `dockerode.stop()` sur le conteneur en cours depuis le processus en cours tue le runtime Node via SIGTERM avant que la séquence remove/create/start puisse s'exécuter. Le helper est un processus séparé dans un conteneur séparé qui survit au swap.

**Prérequis sur l'hôte** :

- `/var/run/docker.sock` monté dans le conteneur sowel
- Le compose working dir doit être accessible depuis le système de fichiers de l'hôte (n'importe quel chemin de bind mount fonctionne, Sowel le lit depuis les labels du conteneur)
- `docker compose up` doit utiliser un nom de fichier standard `docker-compose.yml` / `compose.yml` (les noms non standards nécessitent `-f`, pas géré actuellement)

---

## CI/CD et releases (spec 055)

### Workflow GitHub Actions

`.github/workflows/release.yml` se déclenche sur les tags poussés correspondant à `v*`. Il exécute :

1. **job verify-release-notes** : fait échouer le workflow avant tout build si le commit taggé n'a pas d'ancre de release notes (spec 108)
2. **job ci** : typecheck, lint, tests (backend + UI)
3. **jobs docker** : build `linux/amd64` et `linux/arm64` avec Buildx en parallèle, chacun poussant son propre tag (`:<version>`, et `:<version>-arm64` plus `:latest-arm64` pour le job arm64)
4. **job promote-manifest** : fusionne les deux en un `:<version>` multi-architecture, puis fait pointer `:latest` dessus
5. **job release** : crée la GitHub Release avec des notes auto-générées
6. **job arm64-required** : fait échouer le run quand la release a été retenue, pour qu'un échec arm64 ne soit pas juste un job grisé sur un run vert
7. **job prune-ghcr** : conserve les 30 versions GHCR les plus récentes après une release réussie, sans jamais toucher aux tags flottants `:latest`

Le build Docker est **multi-architecture** : amd64 et arm64 sont construits dans des jobs parallèles puis fusionnés en un seul manifeste, de sorte que `docker pull` résout la bonne image.

L'ordre des trois dernières étapes est une exigence de correction, pas de confort. `UpdateChecker` interroge la GitHub Release et non le manifeste GHCR : une Release publiée alors que `:<version>` est encore amd64-only annoncerait une mise à jour à tous les Raspberry Pi puis ferait échouer leur `docker pull`. `promote-manifest` et `release` sont donc conditionnés à la réussite du build arm64, et `:latest` n'est publié que par `promote-manifest`, jamais par le job amd64. Un échec arm64 laisse `:<version>` poussé en amd64-only et retient à la fois `:latest` et la Release : rien n'annonce une version que la moitié du parc ne peut pas récupérer. La récupération passe par **Re-run all jobs** sur ce run, jamais par un dispatch du workflow sur le tag : le chemin dispatch résout la version depuis `test_tag`, donc il construit des images de test et ne publie rien sous la version du tag.

### Script de release

`scripts/release.sh <version>` :

1. Valide le format semver et un working tree propre
2. **Vérifie** que `package.json` et `ui/package.json` sont déjà à cette version, et sort sinon. Il ne les bump pas : c'est une PR normale qui le fait, et elle est mergée avant le tag
3. Tag `vX.Y.Z` et pousse le tag vers origin
4. GitHub Actions prend le relais

Il ne lance aucune validation de son côté et ne commite pas. La protection de branche impose que le bump de version et les release notes passent d'abord par une PR.

Une skill Claude Code emballe ça dans `.claude/skills/sowel-release/SKILL.md`.

### Image Docker (`Dockerfile`)

Build multi-étages :

1. **backend-build** : Node 24, `tsc` backend
2. **ui-build** : Node 24, build Vite UI
3. **runtime** : Debian Trixie (pour Python 3.13), Node 24 installé via NodeSource, Python 3.13 + venv pour les plugins qui en ont besoin (par ex. Panasonic CC), `better-sqlite3` recompilé pour la plateforme

L'image runtime fait environ 950 Mo non compressée (environ 210 Mo de contenu). L'exigence Python 3.13 vient du plugin Panasonic CC qui a besoin d'une syntaxe f-string indisponible en Python 3.11.

---

## Activity Buffer (spec 101)

`src/activity/activity-buffer.ts` garde les **7 derniers jours** d'événements moteur (filtrés et enrichis pour la vue zone, plafonnés à 2000 items en mémoire), persistés dans la table `activity_log` et rechargés au démarrage. Il alimente le panneau **Activité** dans la vue zone ([guide utilisateur](../user/zones.md#fil-dactivite)).

### Flux d'événements

1. Le buffer souscrit à un sous-ensemble curé d'`EngineEvent`s : `equipment.order.executed`, `equipment.data.changed` (filtré sur la catégorie de binding `motion`, `water_leak`, `smoke`), `recipe.instance.started/stopped/error`, `mode.activated/deactivated`, `sunlight.changed`, `system.alarm.raised`, `system.alarm.resolved`. Une résolution est classée dans la zone portée par son événement, à défaut dans celle de la levée vue par le buffer (globale s'il n'a ni l'une ni l'autre, par exemple une alarme levée avant un redémarrage).
   Un ordre fait d'étapes (un changement de vitesse de VMC, spec 153, commuté en ordres de relais) lui arrive en étapes portant `partOf`, qu'il ignore, puis en un ordre `composite`, qu'il enregistre : une ligne par changement de vitesse. Le tracker de confirmation d'ordre et l'arbitre de capacité font l'inverse, puisque seules les étapes ont été dispatchées (issue #1122).
2. Pour chaque événement, il résout le nom d'équipement / de recette et le `zoneId` pertinent via les managers (equipment, recipe, zone, sunlight), puis construit un `ActivityItem`.
3. Il pousse l'item dans le ring buffer (cap par count, purge des entrées dépassant le TTL) et émet un événement `activity.added` sur le bus.
4. La couche WebSocket diffuse cet événement aux clients abonnés au topic `activity`. Les clients bootstrapent également via `GET /api/v1/activity` au montage.

### Attribution des sources

`executeOrder()` accepte un 4e argument optionnel `source` de type `OrderSource`. Le SDK des recettes expose un closure `ctx.dispatchOrder()` par instance qui pré-lie le `source` de la recette, ce qui évite aux helpers internes d'avoir à threader `source` eux-mêmes. Les modes, les bindings de boutons et les routes API passent le source inline. Les plugins de recettes externes continuent de fonctionner sans attribution (dégradation gracieuse).

### Empreinte mémoire

À environ 400 octets par item, 2000 items représentent environ 800 Ko, soit moins de 0,3 % du RSS d'un conteneur Sowel typique. Contrairement au ring buffer des logs, le fil **survit au redémarrage** : il est adossé à SQLite (spec 147).

---

## Logging

### Stratégie

Logs JSON structurés pino avec sortie multistream (voir `src/core/logger.ts`) :

- **Ring buffer** : buffer circulaire en mémoire pour le viewer de logs de l'UI (capture toujours au niveau debug)
- **stdout** : JSON brut en production (capté par les Docker logs), pino-pretty en développement
- **Transport fichier** : en production uniquement, via `pino-roll` vers `data/logs/sowel.<yyyy-MM-dd>.N.log`, rotation journalière, conserve 14 fichiers (la rétention couvre aussi les fichiers laissés par les conteneurs précédents)

### Emplacement des fichiers de log

`/app/data/logs/sowel.<yyyy-MM-dd>.N.log` à l'intérieur du conteneur (sur le volume `sowel-data`). Un jour calendaire correspond à un fichier prévisible, même après redémarrages et auto-mises à jour. **Survit à la recréation du conteneur**, indispensable pour l'investigation post-incident après une auto-mise à jour.

Exemple de récupération :

```bash
docker exec sowel sh -c 'cat /app/data/logs/sowel.2026-04-11.1.log | grep -E "2026-04-11T07:" | grep error'
```

Avant la v1.39, les fichiers étaient nommés `sowel.N.log` avec un numéro de rotation choisi par processus : plusieurs redémarrages dans la journée éclataient les plages horaires entre fichiers, et un même fichier pouvait couvrir plusieurs mois. Pour investiguer un incident antérieur au changement de format, grepper TOUS les fichiers `sowel.*.log` plutôt que de se fier à un seul. Les anciens fichiers numérotés sont invisibles pour la nouvelle rétention : le moteur les purge automatiquement au démarrage dès qu'ils ont plus de 14 jours, aucune action manuelle n'est nécessaire.

### Conseils sur les niveaux de log

| Niveau  | Usage                                                              |
| ------- | ------------------------------------------------------------------ |
| `fatal` | Crash de processus imminent                                        |
| `error` | Opération échouée, le moteur continue (toujours avec `{ err }`)    |
| `warn`  | Dégradation auto-réparable (reconnexion, données obsolètes)        |
| `info`  | Événements métier significatifs, un par opération                  |
| `debug` | Détail de dépannage pour les développeurs                          |
| `trace` | Chemin chaud à haut volume (chaque événement, chaque message MQTT) |

Conventions :

- Chaque module crée un child logger avec `{ module: "module-name" }`
- Contexte structuré comme premier argument objet : `logger.info({ deviceId, status }, "Device status changed")`
- Mots de passe/tokens/secrets sont auto-redactés par la config pino
- **N'utilisez jamais `console.*`**, ça contourne le ring buffer, la rotation des fichiers et la redaction

### Helpers de récupération

- **Depuis l'UI** : page Admin → Logs (lit le ring buffer)
- **Via API** : `GET /api/v1/logs?module=X&level=Y&limit=N` (ring buffer uniquement, perdu au redémarrage)
- **Depuis le fichier** : `docker exec` dans `/app/data/logs/sowel.*.log` (persistant)
- **Script helper** : `scripts/logs/fetch-logs.py <module> <level> <limit>` avec les variables d'env `SOWEL_URL` + `SOWEL_PASSWORD`

---

## Gestion des fuseaux horaires (spec 061) { #timezone-handling }

La logique backend de Sowel dépend fortement de l'heure locale : créneaux cron du calendrier (`croner`), classification tarifaire HP/HC énergie, frontières de jour énergétique, affichage des levers/couchers de soleil, notifications. Tout utilise les méthodes natives `Date` qui dépendent de `process.env.TZ`.

### Stratégie de détection

Au démarrage, `src/core/timezone.ts` détermine le fuseau horaire avec cette priorité :

1. **Variable d'env `TZ`** : si elle est définie dans `docker-compose.yml` ou dans l'env de l'hôte, Sowel la respecte (l'override explicite l'emporte)
2. **`home.latitude` / `home.longitude`** : si elles sont configurées dans Administration → Logement, Sowel les passe à `tz-lookup` pour dériver le nom IANA du fuseau (par ex. `Europe/Paris`)
3. **Fallback UTC** : avec un log WARN bruyant invitant l'utilisateur à configurer une localisation maison

`process.env.TZ` est défini **avant `createLogger()`** dans `src/index.ts`. C'est crucial : le premier appel `new Date()` de pino met en cache le TZ dans V8, et les changements de `process.env.TZ` après ça n'ont aucun effet sur les méthodes `Date.prototype` déjà chargées. Voir la séquence de boot dans `src/index.ts`.

### Redémarrage requis après changement de localisation

Node met le TZ en cache à la première utilisation. Si l'utilisateur change `home.latitude` / `home.longitude` dans Administration → Logement au runtime :

1. La route des réglages logge un warn et émet `system.restart_required` sur l'EventBus
2. L'UI reçoit l'événement via WebSocket et affiche `RestartToast` avec un bouton "Redémarrer maintenant"
3. Cliquer sur le bouton appelle `POST /api/v1/system/restart` qui spawne un container helper `docker:25-cli` (même pattern que la spec 060 self-update) qui exécute `docker compose up -d sowel`
4. Le helper survit à la mort de Sowel et recrée le conteneur, qui prend la nouvelle env et ré-exécute `detectTimezone()` avec les nouvelles coordonnées
5. L'`UpdateOverlay` existant recharge l'UI dès que le processus recréé répond à `/health` : la version ne change pas, l'heure de démarrage si

### Exposition du TZ dans l'UI

- `GET /api/v1/system/timezone` retourne `{ tz, source, offsetHours }` à tout utilisateur authentifié
- `ui/src/store/useTimezone.ts` met le résultat en cache dans un store Zustand, fetché une fois au montage de l'app depuis `AppLayout.tsx`
- La page Administration → Logement affiche le TZ en lecture seule avec son label de source (auto / env / fallback)
- La `CurrentTimePill` dans le bandeau d'en-tête affiche l'heure de la **maison** (pas l'heure locale du navigateur), calculée via `Intl.DateTimeFormat(undefined, { timeZone: tz, ... })`, utile quand on accède à Sowel depuis un appareil dans un autre fuseau

Voir la spec 061 sur [github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location](https://github.com/mchacher/sowel/tree/main/specs/061-timezone-from-home-location).

---

## Variables d'environnement

Tous les réglages sont optionnels avec des valeurs par défaut raisonnables, Sowel tourne sans configuration prête à l'emploi. Surchargez via `.env` au besoin :

| Variable                | Défaut                         | Notes                                                                                       |
| ----------------------- | ------------------------------ | ------------------------------------------------------------------------------------------- |
| `SQLITE_PATH`           | `./data/sowel.db`              | Chemin de la base SQLite                                                                    |
| `API_PORT`              | `3000`                         | Port du serveur HTTP                                                                        |
| `API_HOST`              | `0.0.0.0`                      | Adresse de bind                                                                             |
| `JWT_SECRET`            | auto-généré                    | Persisté dans `data/.jwt-secret` au premier lancement                                       |
| `JWT_ACCESS_TTL`        | `900`                          | TTL de l'access token en secondes (15 min)                                                  |
| `JWT_REFRESH_TTL`       | `2592000`                      | TTL du refresh token en secondes (30 jours)                                                 |
| `LOG_LEVEL`             | `info`                         | Niveau de log pino                                                                          |
| `CORS_ORIGINS`          | `*`                            | Origines autorisées séparées par des virgules                                               |
| `SOWEL_TRUSTED_PROXIES` | (vide)                         | Adresses de proxy (IP ou CIDR) dont `X-Forwarded-For` est cru. Voir le guide de déploiement |
| `INFLUX_URL`            | `http://localhost:8086`        | URL InfluxDB 2.x                                                                            |
| `INFLUX_TOKEN`          | auto-généré                    | Persisté dans `data/.influx-token` au premier lancement                                     |
| `INFLUX_ORG`            | `sowel`                        | Organisation InfluxDB                                                                       |
| `INFLUX_BUCKET`         | `sowel`                        | Bucket principal InfluxDB                                                                   |
| `TZ`                    | défaut système (UTC en Docker) | Fuseau IANA. À fixer explicitement dans docker-compose pour fiabiliser la logique horaire.  |

Les réglages d'intégration (MQTT, identifiants cloud, intervalles de polling) sont configurés depuis l'UI, pas depuis `.env`.
