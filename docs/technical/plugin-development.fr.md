# Guide de développement de plugins Sowel

Ce guide explique comment créer un plugin tiers pour Sowel. Un plugin est une intégration autonome qui peut être installée, activée, désactivée et supprimée au runtime sans redémarrer le moteur Sowel.
{ .sowel-lead }

Le plugin `sowel-plugin-weather-forecast` est utilisé comme exemple de référence tout au long de ce document.

## Vue d'ensemble

Un plugin Sowel est un package Node.js ESM (ECMAScript Module) qui exporte une fonction usine `createPlugin`. Au chargement, Sowel injecte un objet `PluginDeps` qui donne accès aux services centraux (logs, event bus, gestion des devices, settings). Le plugin utilise ces dépendances pour découvrir des devices, pousser des mises à jour de données, et traiter des ordres, exactement comme les intégrations historiques.

Les plugins vivent dans le répertoire `plugins/` à la racine de Sowel. Chaque plugin a son propre sous-répertoire qui contient un `manifest.json` et le JavaScript compilé dans `dist/`.

**Cycle de vie :**

1. Sowel lit la table `plugins` de la base au démarrage
2. Pour chaque plugin activé, Sowel importe dynamiquement `plugins/<id>/dist/index.js` (ESM)
3. La fonction usine `createPlugin` exportée reçoit `PluginDeps` et retourne une instance d'`IntegrationPlugin`
4. Sowel enregistre le plugin auprès de l'`IntegrationRegistry`
5. Si le plugin est configuré (`isConfigured()` renvoie true), Sowel appelle `plugin.start()`
6. À la désactivation/désinstallation, Sowel appelle `plugin.stop()` et le retire du registre

## Structure d'un plugin

```
sowel-plugin-my-device/
  manifest.json          # Plugin metadata (required)
  package.json           # Node.js package descriptor ("type": "module")
  tsconfig.json          # TypeScript config (module: "NodeNext")
  dist/
    index.js             # Compiled entry point (ESM)
    index.js.map         # Source map (optional)
  src/
    index.ts             # TypeScript source (not loaded by Sowel)
```

**Règles clés :**

- Le point d'entrée est toujours `dist/index.js` : c'est codé en dur dans le plugin loader
- Utilisez le **format ESM** (`export { createPlugin }`) : Sowel utilise un `import()` dynamique pour charger les plugins
- Définissez `"type": "module"` dans `package.json`
- Définissez `"module": "NodeNext"` et `"moduleResolution": "NodeNext"` dans `tsconfig.json`
- Le répertoire `src/` est pour le développement uniquement ; Sowel ne le lit jamais
- Les `node_modules/` propres au plugin sont isolés des dépendances de Sowel

## Schéma du manifest

Le fichier `manifest.json` décrit le plugin à Sowel. Il vit à la racine du répertoire du plugin.

**Exemple** (depuis `sowel-plugin-weather-forecast`) :

```json
{
  "id": "weather-forecast",
  "name": "Weather Forecast",
  "version": "0.2.0",
  "description": "Weather forecast via Open-Meteo API (free, no API key)",
  "icon": "CloudSun",
  "author": "mchacher",
  "sowelVersion": ">=0.10.0",
  "settings": [
    {
      "key": "polling_interval",
      "label": "Polling interval (minutes)",
      "type": "number",
      "required": false,
      "defaultValue": "30",
      "placeholder": "Min 15, default 30"
    }
  ]
}
```

### Référence des champs

| Champ          | Type                    | Requis | Description                                                                                                                                                                                                                                                             |
| -------------- | ----------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | string                  | Oui    | Identifiant unique du plugin. Minuscules avec tirets (par ex. `weather-forecast`). Doit correspondre au nom du répertoire sous `plugins/` et à l'`id` de l'objet que renvoie `createPlugin` : un paquet dont le plugin renvoie un autre id est refusé au chargement.    |
| `name`         | string                  | Oui    | Nom d'affichage lisible présenté dans l'UI.                                                                                                                                                                                                                             |
| `version`      | string                  | Oui    | Version SemVer (par ex. `0.2.0`). **Doit être mise à jour à chaque release.** Voir [Versioning](#versioning).                                                                                                                                                           |
| `description`  | string                  | Oui    | Courte description (une phrase) affichée dans le store de plugins et la page intégrations.                                                                                                                                                                              |
| `icon`         | string                  | Oui    | Nom d'icône Lucide (par ex. `CloudSun`, `Camera`), affiché sur la page Connexions. Liste fermée : les icônes du registre officiel, listées dans `ui/src/lib/plugin-icons.ts` ; tout autre nom affiche `Cpu`.                                                            |
| `author`       | string                  | Non    | Nom de l'auteur ou organisation.                                                                                                                                                                                                                                        |
| `sowelVersion` | string                  | Non    | Plage SemVer des versions Sowel compatibles (par ex. `>=0.10.0`). Hors de cette plage, le bouton du catalogue est désactivé, et une mise à jour n'est ni proposée ni installée. Sowel 1.109.0 et les versions plus anciennes ne la vérifient pas pour les mises à jour. |
| `settings`     | IntegrationSettingDef[] | Non    | Tableau de définitions de réglages pour le formulaire de configuration UI. Voir [Réglages](#reglages).                                                                                                                                                                  |

### Ce dont le plugin a besoin à côté (`requires`, spec 238)

Un plugin qui travaille avec un programme que Sowel sait installer le déclare. Un administrateur relie alors un [service géré](../user/services.md), et Sowel remplit les réglages du plugin puis redémarre l'intégration. Le plugin lit les mêmes réglages que s'ils étaient saisis : aucun code n'est nécessaire.

```json
"requires": [
  {
    "capability": "mqtt-broker",
    "settings": { "url": "mqtt_url", "username": "mqtt_username", "password": "mqtt_password" }
  },
  {
    "capability": "zigbee2mqtt",
    "settings": { "base_topic": "base_topic" },
    "combine": "comma-list"
  }
]
```

| Champ        | Description                                                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capability` | `mqtt-broker` (`url`, `username`, `password`) ou `zigbee2mqtt` (`base_topic`).                                                                            |
| `settings`   | Chaque champ de la capacité, et la clé du réglage qu'il remplit. Chaque clé doit être déclarée dans `settings`, sinon le besoin est ignoré.               |
| `combine`    | `single` (défaut) prend un seul service. `comma-list` en prend plusieurs et écrit leurs valeurs séparées par des virgules, sans déplacer celles en place. |
| `optional`   | `true` quand le plugin peut s'en passer.                                                                                                                  |

Un Sowel antérieur à cette fonction ignore ce champ : inutile de relever `sowelVersion` pour lui.

### Comment elle est présentée (`connection`, spec 243)

Ce bloc contient ce qu'un administrateur lit au sujet d'une intégration. Tous les champs sont facultatifs ; sans ce bloc, le nom et la description du manifest sont affichés. Pour un plugin du registre, écrivez-le dans son entrée de `plugins/registry.json` : il passe avant le manifest, et corriger un texte ne demande pas de release. Un plugin installé depuis une source personnelle le porte dans son manifest.

```json
"connection": {
  "name": { "en": "Acme heating", "fr": "Chauffage Acme" },
  "examples": { "en": "Radiators and thermostats", "fr": "Radiateurs et thermostats" },
  "group": "climate",
  "own": { "en": "Acme gateway", "fr": "Passerelle Acme" },
  "kind": "local",
  "keywords": ["radiator", "radiateur"],
  "settings": {
    "polling_interval": {
      "label": { "en": "Refresh every", "fr": "Relevé toutes les" },
      "unit": { "en": "seconds", "fr": "secondes" },
      "min": 60
    }
  }
}
```

| Champ               | Description                                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`, `examples`  | Ce qu'elle amène, et quelques exemples.                                                                                                                                                                         |
| `group`             | `devices`, `climate`, `energy`, `weather`, `car` ou `security`. Le reste est rangé dans « Autres ».                                                                                                             |
| `own`               | Ce qu'il faut avoir avant de commencer.                                                                                                                                                                         |
| `account`, `portal` | Le compte auquel elle se connecte, et le site où créer ses identifiants (l'hôte seul).                                                                                                                          |
| `keywords`          | Les marques et les mots qu'on chercherait.                                                                                                                                                                      |
| `kind`              | Comment un appareil arrive : `pairing` (appairage), `push` (il envoie de lui-même au broker), `account` (il est dans le compte du fabricant), `local` ou `none`.                                                |
| `menu`              | Pour `push` : où saisir l'adresse du broker, sur l'appareil.                                                                                                                                                    |
| `guide`             | `how` (une phrase) et `trouble` (quoi essayer quand rien n'arrive).                                                                                                                                             |
| `featured`          | Proposée dans une maison qui n'a encore rien. C'est le mainteneur qui décide.                                                                                                                                   |
| `settings`          | Par clé de réglage : `label`, `help`, `unit`, `min`, `max`, `pattern` (toute la valeur doit correspondre, 200 caractères au plus) et `advanced` (replié). Sowel refuse une nouvelle valeur hors de ces limites. |

Les textes demandent `en` et `fr`. Un champ mal formé est ignoré.

**Champs qui n'existent PAS dans le manifest :** `entry`, `integrationId`, `license`, `repository`. Ne les incluez pas.

## Référence de l'API PluginDeps

Quand Sowel charge un plugin, il passe un objet `PluginDeps` à la fonction usine `createPlugin`. Le plugin accède par lui à tous les services centraux de Sowel.

```typescript
interface PluginDeps {
  logger: Logger;
  eventBus: EventBus;
  settingsManager: SettingsManager;
  deviceManager: DeviceManager;
  pluginDir: string;
  sharedAccess?: SharedAccessApi; // spec 181
}
```

### `logger`

Un child logger pino préconfiguré avec `{ module: "plugin:<pluginId>" }`. Utilisez-le pour tous les logs, et n'utilisez jamais `console.log`.

```typescript
deps.logger.info({ deviceCount: 5 }, "Devices discovered");
deps.logger.debug({ response }, "API response received");
deps.logger.error({ err }, "Poll failed");
```

**Conseils par niveau :**

| Niveau  | Usage                                                                 |
| ------- | --------------------------------------------------------------------- |
| `info`  | Événements significatifs : connecté, devices découverts, poll terminé |
| `debug` | Détails opérationnels : réponses d'API, étapes intermédiaires         |
| `trace` | Données à haut volume : chaque message, chaque point de données       |
| `error` | Opération échouée, incluez toujours `{ err }` avec l'objet Error      |
| `warn`  | Inattendu mais géré : retry, fallback, récupérable                    |

### `eventBus`

L'event emitter typé. Les plugins émettent en général des événements de cycle de vie d'intégration :

```typescript
deps.eventBus.emit({ type: "system.integration.connected", integrationId: "my-plugin" });
deps.eventBus.emit({ type: "system.integration.disconnected", integrationId: "my-plugin" });
```

### `settingsManager`

Lit et écrit les réglages stockés dans la table SQLite `settings`. Les réglages utilisent une **clé complète** avec le préfixe `integration.<pluginId>.`.

```typescript
// Read a setting -- returns string | undefined
const interval = deps.settingsManager.get("integration.weather-forecast.polling_interval");

// Read a global Sowel setting (no prefix)
const lat = deps.settingsManager.get("home.latitude");

// Write a setting
deps.settingsManager.set("integration.weather-forecast.last_poll", Date.now().toString());
```

**Important :** `get()` prend la **clé complète** (par ex. `integration.weather-forecast.polling_interval`) et retourne `string | undefined` (pas null). Les réglages déclarés dans le tableau `settings` de votre manifest sont rangés automatiquement par Sowel sous `integration.<pluginId>.<key>`.

**Méthodes :**

| Méthode       | Signature                                    | Description                                       |
| ------------- | -------------------------------------------- | ------------------------------------------------- |
| `get`         | `(key: string) => string \| undefined`       | Récupère un réglage par sa clé complète           |
| `set`         | `(key: string, value: string) => void`       | Définit un réglage                                |
| `getByPrefix` | `(prefix: string) => Record<string, string>` | Récupère tous les réglages commençant par préfixe |
| `setMany`     | `(entries: Record<string, string>) => void`  | Définit plusieurs réglages d'un coup              |

### `deviceManager`

Gère les devices découverts par votre plugin. Deux méthodes principales sont utilisées :

| Méthode               | Signature                                                                                                             | Description                                                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upsertFromDiscovery` | `(integrationId: string, source: string, discovered: DiscoveredDevice) => void`                                       | Crée ou met à jour un device depuis la découverte                                                                                                             |
| `updateDeviceData`    | `(integrationId: string, sourceDeviceId: string, payload: Record<string, unknown>, sourceTimestamp?: number) => void` | Pousse de nouvelles valeurs de données pour un device. `sourceTimestamp` (epoch en **secondes**) quand la valeur ne vaut pas pour maintenant, voir ci-dessous |

Voir [Découverte de devices](#decouverte-de-devices) et [Mises à jour de données device](#mises-a-jour-de-donnees-device) pour l'usage détaillé.

`sourceTimestamp` est en **secondes** depuis l'epoch, pas en millisecondes : InfluxDB est écrit
avec la précision `"s"` (`src/core/influx-client.ts`), et un `Date.now()` tomberait des milliers
d'années plus loin. Il s'applique à toutes les clés du payload : envoyez les clés horodatées dans
un appel à part. Une valeur horodatée échappe à la déduplication de l'historique, et une seconde
écriture avec le même alias et le même horodatage remplace la première : c'est ainsi qu'un plugin
garde un seul point par période et le met à jour tant qu'elle est ouverte
(`sowel-plugin-legrand-energy` pour l'énergie par demi-heure, `sowel-plugin-rain-gauge` pour la
pluie par heure).

**La pluie suit ce contrat horaire.** Une donnée `rain` (catégorie `rain`), comme toute donnée horodatée de
la catégorie `rain`, est le total d'une heure pleine, envoyé avec `sourceTimestamp` = le début de cette heure, et renvoyé tant que l'heure est ouverte.
L'historique additionne ces heures par heure ou par jour local. Le point d'une heure déjà terminée (un
relevé en retard, un total corrigé, un rattrapage) est écrit directement dans les buckets horaires, car le
downsampling horaire ne relit jamais une heure passée : un plugin peut rattraper la pluie jusqu'à un an en
arrière (`sowel-plugin-netatmo-weather` le fait, à partir des totaux horaires de Netatmo). Ne publiez pas un
échantillon brut (la pluie des dernières minutes) comme `rain` : l'historique le prendrait pour le total de
l'heure.

Les autres clés de pluie sont des valeurs live, non historisées par défaut (`history-defaults.ts`), et chacune a un
seul sens quelle que soit la source :

| Clé           | Sens                                                      | Utilisée par                                                                                    |
| ------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `sum_rain_1`  | Pluie sur la dernière heure glissante                     | `rain_1h`, le panneau météo                                                                     |
| `sum_rain_24` | Pluie sur les 24 dernières heures **glissantes**          | `rain_24h` (sur lequel `auto-watering` saute un arrosage), « 24 h glissantes » dans l'interface |
| `rain_today`  | Pluie depuis **minuit heure locale**, remise à 0 à minuit | « Pluie aujourd'hui », le chiffre principal de la tuile pluviomètre                             |

Faites correspondre les champs de votre source à ces sens, pas à leurs noms : le `sum_rain_24` de Netatmo est
la pluie depuis minuit, donc le plugin Netatmo le publie comme `rain_today` et additionne ses totaux horaires
dans `sum_rain_24` (#1037). Omettez une clé plutôt que de lui donner un autre sens : sans `sum_rain_24`,
Sowel additionne la série horaire `rain` des 24 dernières heures dans `rain_24h`. Sans `sum_rain_1`, `rain_1h`
n'est que la pluie depuis le début de l'heure : publiez une vraie heure glissante si votre source en a une.

!!! warning "Une nouvelle donnée n'atteint pas toute seule les équipements existants"

    Ajouter une clé dans `DiscoveredDevice.data` crée bien la ligne `device_data`
    à la découverte suivante, mais la liaison automatique ne tourne qu'à la
    **création d'un équipement** ou à son changement d'appareil. Tout équipement déjà lié à ce device conserve
    les liaisons qu'il avait : la nouvelle valeur est vivante côté device et
    invisible côté équipement.

    C'est volontaire : reconstruire les liaisons automatiquement remettrait
    celles que le propriétaire a supprimées exprès, et modifierait en silence la
    forme d'un équipement qu'il a configuré à la main. Il récupère les nouvelles
    valeurs depuis la section **Liaisons** de l'équipement, qui signale ce qui
    manque et le propose sous forme de liste à cocher.

    Quand vous publiez une version de plugin qui ajoute des
    données, signalez-le dans vos notes de version, et attendez-vous à ce que
    les installations existantes aient un clic à faire par équipement. Renommer
    une clé existante est pire qu'en ajouter une : la liaison de l'ancienne clé
    continue de pointer vers une ligne que plus rien ne met à jour. Préférez
    ajouter à côté et déprécier.

### `pluginDir`

Chemin absolu vers le répertoire installé du plugin (par ex. `/app/plugins/weather-forecast`). Utilisez-le pour lire des fichiers locaux ou stocker des données spécifiques au plugin.

```typescript
import { resolve } from "node:path";
const cachePath = resolve(deps.pluginDir, "cache.json");
```

**Note :** il n'y a pas de `mqttConnector` dans `PluginDeps`. Si votre plugin a besoin de MQTT, utilisez le package npm `mqtt` directement comme dépendance du plugin.

### `sharedAccess` (spec 181, optionnel)

Ce service est présent sur un moteur doté des accès partagés, et lié à l'identifiant de votre
plugin. Il permet à un plugin, typiquement le connecteur d'un système de réservation, de créer des clés pour les
personnes qu'il connaît, **sans jamais choisir ce qu'elles ouvrent** : le propriétaire écrit des
**profils** (portails, dates, heures, code ou non) et accorde chacun à un plugin. Testez sa présence
avant usage, et attendez-vous à `SharedAccessDisabledError` tant que le propriétaire n'a pas activé
la fonctionnalité.

```typescript
interface SharedAccessApi {
  /** Les profils accordés à ce plugin — des noms, jamais les portails. */
  profiles(): Array<{ id: string; name: string; isDefault: boolean; complete: boolean }>;
  /** Un séjour, une clé. Idempotent sur externalId, qui nomme un séjour, jamais une personne. */
  upsert(
    externalId: string,
    input: { profileId?: string; label: string; from: string | null; until: string },
  ): { id: string; code: string | null; invitationUrl: string | null };
  revoke(externalId: string): void;
  list(): Array<{
    externalId: string;
    state: string;
    code: string | null;
    invitationUrl: string | null;
  }>;
}
```

- `from` / `until` sont une date **et** une heure sur l'horloge de la maison (`"2026-10-03T16:00"`)
  ou de l'ISO. `until` est obligatoire (`NoEndError`) : un plugin ne peut pas créer une clé sans fin.
  Le cœur la termine seul, que votre plugin tourne ou non.
- Sans `profileId`, c'est le **profil par défaut** qui sert, à condition que le propriétaire l'ait accordé à
  votre plugin (`UnknownProfileError` sinon). Tant que ce profil ne liste aucun portail,
  vous recevez `ProfileIncompleteError` et rien n'est créé : réessayez au passage suivant et dites-le sur la page
  de votre plugin.
- Un `upsert` rejoué ne change rien. Un suivant met à jour le nom et les dates, jamais les portails,
  et ne reprend jamais ce que le propriétaire a élargi.
- Les accès et profils d'un autre plugin n'existent pas pour le vôtre.
- **La révocation du propriétaire l'emporte sur votre flux.** Un `upsert` sur un séjour que le
  propriétaire a révoqué lève `revoked` et ne change rien. Si le propriétaire a supprimé l'accès,
  Sowel garde la trace de votre `externalId` (pendant un an), si bien que rejouer ce séjour lève
  aussi `revoked` et ne crée rien. Dites à vos utilisateurs que la clé a été retirée dans Sowel ; ne
  réessayez pas sous un nouvel `externalId`.

Chaque erreur est une `SharedAccessError` qui porte un `code` (et le `statusCode` HTTP qu'utiliserait
l'API du propriétaire) :

| `code`               | Classe                      | Quand                                                                            |
| -------------------- | --------------------------- | -------------------------------------------------------------------------------- |
| `disabled`           | `SharedAccessDisabledError` | Le propriétaire a désactivé la fonctionnalité. Rien n'est créé.                  |
| `unknown_profile`    | `UnknownProfileError`       | Le profil (ou le profil par défaut) n'est pas accordé à votre plugin.            |
| `profile_incomplete` | `ProfileIncompleteError`    | Le profil ne liste encore aucun portail. Rien n'est créé ; réessayez plus tard.  |
| `no_end`             | `NoEndError`                | `until` manque : la clé d'un plugin a toujours une fin.                          |
| `revoked` (409)      | `SharedAccessError`         | Le propriétaire a révoqué ou supprimé l'accès de ce séjour. Rien n'est (re)créé. |

```typescript
if (deps.sharedAccess) {
  const invitation = deps.sharedAccess.upsert(`stay-${stay.id}`, {
    label: stay.guestName,
    from: `${stay.arrival}T16:00`,
    until: `${stay.departure}T11:00`,
  });
  // envoyer invitation.code et invitation.invitationUrl par votre propre canal
}
```

## Scoping des plugins (spec 111)

Depuis Sowel v1.11.0, les trois services mutables de votre `PluginDeps` sont enveloppés sans condition dans des Proxies scopés. La forme et les signatures de `PluginDeps` n'ont pas changé, donc **vous n'avez pas à modifier votre code de plugin**, mais le runtime applique quatre invariants :

### 1. Les settings sont scopés à votre plugin

```ts
// ✅ Autorisé — votre propre préfixe d'intégration
const refreshToken = deps.settingsManager.get(`integration.${INTEGRATION_ID}.refresh_token`);
deps.settingsManager.set(`integration.${INTEGRATION_ID}.refresh_token`, "new-value");

// ✅ Autorisé — clés globales explicites (position du foyer, fuseau)
const lat = deps.settingsManager.get("home.latitude");

// ❌ Renvoie undefined + log warn — vous ne pouvez pas lire les settings d'un autre plugin
const stolen = deps.settingsManager.get("integration.another-plugin.refresh_token");

// ❌ Throw — vous ne pouvez pas écrire sur une clé qui ne vous appartient pas
deps.settingsManager.set("integration.another-plugin.x", "evil");

// ❌ Renvoie vide — les lectures larges sont refusées
deps.settingsManager.getAll();
deps.settingsManager.getByPrefix("integration.");
```

Si votre plugin a légitimement besoin de lire un autre setting global, demandez son ajout à `GLOBAL_READABLE_KEYS` dans `src/plugins/scoped-deps.ts` via une PR sur le repo Sowel core.

### 2. Les events sont limités à une petite whitelist

Vous ne pouvez émettre que ces types :

- `system.integration.connected` / `system.integration.disconnected`
- `system.alarm.raised` / `system.alarm.resolved`

Tout autre type est silencieusement abandonné avec un log warn. Les events de domaine (`device.data.updated`, `equipment.data.changed`, etc.) sont émis par les managers de Sowel en réaction à vos appels (`deviceManager.updateDeviceData`, etc.) ; vous ne devriez jamais avoir à les émettre directement.

Si vous mettez `integrationId` sur un event `system.integration.*`, il doit correspondre à l'id de votre plugin. Un event au nom d'un autre plugin est refusé.

### 3. Les mutations devices sont forcées à votre ownership

```ts
// ✅ Autorisé — votre propre integration id
deps.deviceManager.updateDeviceData(INTEGRATION_ID, sourceDeviceId, { state: "on" });
deps.deviceManager.upsertFromDiscovery(INTEGRATION_ID, "zigbee2mqtt", discovered);

// ❌ Throw — vous ne pouvez pas toucher aux devices d'une autre intégration
deps.deviceManager.updateDeviceData("another-plugin", "x", { state: "on" });
deps.deviceManager.migrateIntegrationId("old-id", "another-plugin");

// ❌ Throw — les actions admin ne sont pas disponibles aux plugins
deps.deviceManager.update(deviceId, { name: "renamed" });
deps.deviceManager.delete(deviceId);
```

Les méthodes de lecture (`getAll`, `getById`, `getDeviceData`, `getDeviceDataValue`, `logSummary`) passent inchangées ; lire les devices d'une autre intégration est autorisé (rare mais légitime, par exemple un plugin de piscine qui lit un équipement météo).

### 4. Les erreurs des méthodes lifecycle sont confinées

Un throw dans `getStatus()`, `isConfigured()`, `getSettingsSchema()`, `getPollingInfo()`, `getStatusDetail()`, `getOAuthUrl()` est **loggé avec l'id de votre plugin** et remplacé par une valeur par défaut sûre (`undefined`, `"error"`, `false`, `[]`, `null`). Le core Sowel continue à tourner.

Un throw dans `start()`, `stop()`, `executeOrder()`, `handleOAuthCallback()`, `refresh()` ou `pairing.open()` / `close()` est loggé lui aussi, mais **relancé**, parce que l'appelant (registry, moteur de recettes, l'admin qui attend une réponse) doit pouvoir réagir. Le message est la raison que reçoit l'appelant de l'API : écrivez-le pour une personne.

Le core remplace tout paramètre `state` de l'URL renvoyée par `getOAuthUrl()` par le sien, à usage unique, et le vérifie au retour : ne comptez pas sur le vôtre.

Vous pouvez lever une exception dans n'importe quelle méthode lifecycle sans craindre de faire tomber Sowel.

### Ce contre quoi le Proxy ne protège pas

L'isolation soft ne bloque pas :

- L'import direct de `better-sqlite3` et la lecture de `data/sowel.db`
- La lecture de `process.env`
- Les boucles infinies ou fuites mémoire
- La pollution de prototype (`Object.prototype.X = ...`)
- Les appels `fetch()` ou réseau sortants arbitraires
- `process.exit()`

Ces protections nécessiteraient une isolation forte via worker threads (une future spec Sowel). Pour l'instant, les auteurs de plugins doivent suivre l'esprit du contrat : n'accéder qu'à leurs propres settings, n'émettre que leurs propres events, ne modifier que leurs propres devices.

## Interface IntegrationPlugin

La fonction usine `createPlugin` doit retourner un objet qui implémente l'interface `IntegrationPlugin` :

```typescript
interface IntegrationPlugin {
  readonly id: string; // Unique integration ID (must match manifest.id)
  readonly name: string; // Human-readable name
  readonly description: string; // Short description for the UI
  readonly icon: string; // Lucide icon name, from the set in ui/src/lib/plugin-icons.ts

  getStatus(): IntegrationStatus;
  isConfigured(): boolean;
  getSettingsSchema(): IntegrationSettingDef[];
  start(options?: { pollOffset?: number }): Promise<void>;
  stop(): Promise<void>;
  executeOrder(device: Device, orderKey: string, value: unknown): Promise<void>;
  refresh?(): Promise<void>;
  getPollingInfo?(): { lastPollAt: string; intervalMs: number } | null;
  getStatusDetail?(): string | null;
  readonly pairing?: PairingControl;
}

/** Pour une intégration dont les appareils doivent être autorisés, comme un réseau radio. */
interface PairingControl {
  open(seconds: number, network?: string): Promise<void>; // rend la main une fois le réseau vraiment ouvert
  close(): Promise<void>;
  state(): { open: boolean; secondsLeft: number; joining: number; networks?: string[] };
}

type IntegrationStatus = "connected" | "disconnected" | "not_configured" | "error";
```

### Référence des méthodes

| Méthode               | Requise | Description                                                                                                        |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------ |
| `getStatus()`         | Oui     | Retourne le statut de connexion courant. Retournez `"not_configured"` si `isConfigured()` est false.               |
| `isConfigured()`      | Oui     | Retourne true si tous les réglages requis sont présents. Sowel n'appelle `start()` que si c'est true.              |
| `getSettingsSchema()` | Oui     | Retourne la définition du formulaire de réglages (identique au champ `settings` du manifest).                      |
| `start(options?)`     | Oui     | Démarre l'intégration. `pollOffset` est fourni par Sowel pour étaler plusieurs plugins en polling.                 |
| `stop()`              | Oui     | Arrêt propre : annule les timers, ferme les connexions.                                                            |
| `executeOrder()`      | Oui     | Exécute une commande sur un device. Levez une erreur si le plugin ne supporte pas les ordres.                      |
| `refresh()`           | Non     | Force un rafraîchissement immédiat (par ex. re-poll de l'API cloud). Appelé depuis le bouton refresh de l'UI.      |
| `getPollingInfo()`    | Non     | Retourne le timestamp du dernier poll et l'intervalle. Affiché dans l'UI intégrations pour les plugins en polling. |
| `getStatusDetail()`   | Non     | Une phrase courte qui dit pourquoi le plugin n'est pas connecté et quoi vérifier. Affichée sous le statut.         |

!!! tip "`pairing` : ajouter un appareil depuis Sowel"

    Avec lui, **Ajouter un appareil** sur la page de l'intégration lance lui-même la recherche. Sans lui, la page renvoie à l'interface du service qui appaire. `open()` est appelé avec 254 secondes au plus et échoue avec la raison quand rien n'a été ouvert. `close()` est appelé à la fermeture du panneau, même si `open()` n'a pas encore répondu. `state()` est lu toutes les deux secondes et doit répondre de mémoire : `joining` compte les appareils vus mais pas encore décrits, et `networks` liste les réseaux entre lesquels choisir quand il y en a plusieurs, celui par défaut en premier. Un appareil qui a rejoint le réseau s'annonce par `upsertFromDiscovery()`, comme les autres. L'entrée du plugin dans le registre porte `connection.kind: "pairing"`.

## Créer un plugin pas à pas

### 1. Initialiser le projet

```bash
mkdir sowel-plugin-my-device
cd sowel-plugin-my-device
npm init -y
npm install -D typescript
```

Modifiez `package.json` et définissez `"type": "module"` :

```json
{
  "name": "sowel-plugin-my-device",
  "version": "0.1.0",
  "description": "Sowel plugin: My Device integration",
  "type": "module",
  "main": "dist/index.js",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch"
  },
  "devDependencies": {
    "typescript": "^5.5.0"
  }
}
```

### 2. Configurer TypeScript

Créez `tsconfig.json` avec le format de module `NodeNext` :

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "declaration": true,
    "sourceMap": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

### 3. Définir les interfaces de types locales

Les plugins **n'importent pas** depuis le code source de Sowel. À la place, définissez des interfaces locales qui correspondent à la forme de `PluginDeps`. Le plugin reste ainsi entièrement découplé.

```typescript
// src/index.ts -- local type definitions

interface Logger {
  child(bindings: Record<string, unknown>): Logger;
  info(obj: Record<string, unknown>, msg: string): void;
  info(msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  warn(msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
  error(msg: string): void;
  debug(obj: Record<string, unknown>, msg: string): void;
  debug(msg: string): void;
}

interface EventBus {
  emit(event: unknown): void;
}

interface SettingsManager {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

interface DiscoveredDevice {
  ieeeAddress?: string;
  friendlyName: string;
  manufacturer?: string;
  model?: string;
  powerSource?: "battery" | "mains" | "dc" | "unknown";
  data: {
    key: string;
    type: string;
    category: string;
    unit?: string;
  }[];
  orders: {
    key: string;
    type: string;
    category?: OrderCategory;
    min?: number;
    max?: number;
    step?: number;
    enumValues?: string[];
    unit?: string;
  }[];
}

interface DeviceManager {
  upsertFromDiscovery(integrationId: string, source: string, discovered: DiscoveredDevice): void;
  updateDeviceData(
    integrationId: string,
    sourceDeviceId: string,
    payload: Record<string, unknown>,
  ): void;
}

interface Device {
  id: string;
  integrationId: string;
  sourceDeviceId: string;
  name: string;
  manufacturer?: string;
  model?: string;
}

interface PluginDeps {
  logger: Logger;
  eventBus: EventBus;
  settingsManager: SettingsManager;
  deviceManager: DeviceManager;
  pluginDir: string;
}

type IntegrationStatus = "connected" | "disconnected" | "not_configured" | "error";

interface IntegrationSettingDef {
  key: string;
  label: string;
  type: "text" | "password" | "number" | "boolean";
  required: boolean;
  placeholder?: string;
  defaultValue?: string;
}

interface IntegrationPlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  getStatus(): IntegrationStatus;
  isConfigured(): boolean;
  getSettingsSchema(): IntegrationSettingDef[];
  start(options?: { pollOffset?: number }): Promise<void>;
  stop(): Promise<void>;
  executeOrder(device: Device, orderKey: string, value: unknown): Promise<void>;
  refresh?(): Promise<void>;
  getPollingInfo?(): { lastPollAt: string; intervalMs: number } | null;
  getStatusDetail?(): string | null;
}
```

### 4. Implémenter le plugin

Sous les définitions de types, implémentez votre classe de plugin et exportez l'usine :

```typescript
const PLUGIN_ID = "my-device";
const SETTINGS_PREFIX = `integration.${PLUGIN_ID}.`;
const SOURCE_DEVICE_ID = "My Device"; // Must match friendlyName in DiscoveredDevice

class MyDevicePlugin implements IntegrationPlugin {
  readonly id = PLUGIN_ID;
  readonly name = "My Device";
  readonly description = "Integration with My Device API";
  readonly icon = "Cpu";

  private logger: Logger;
  private settingsManager: SettingsManager;
  private deviceManager: DeviceManager;
  private eventBus: EventBus;

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPollAt: string | null = null;
  private pollIntervalMs = 300_000;
  private status: IntegrationStatus = "disconnected";

  constructor(deps: PluginDeps) {
    this.logger = deps.logger.child({ module: PLUGIN_ID });
    this.settingsManager = deps.settingsManager;
    this.deviceManager = deps.deviceManager;
    this.eventBus = deps.eventBus;
  }

  getStatus(): IntegrationStatus {
    if (!this.isConfigured()) return "not_configured";
    return this.status;
  }

  isConfigured(): boolean {
    return !!this.settingsManager.get(`${SETTINGS_PREFIX}api_url`);
  }

  getSettingsSchema(): IntegrationSettingDef[] {
    return [
      {
        key: "api_url",
        label: "API URL",
        type: "text",
        required: true,
        placeholder: "http://192.168.1.50/api",
      },
      {
        key: "polling_interval",
        label: "Polling interval (seconds)",
        type: "number",
        required: false,
        defaultValue: "300",
      },
    ];
  }

  getPollingInfo(): { lastPollAt: string; intervalMs: number } | null {
    return { lastPollAt: this.lastPollAt ?? "", intervalMs: this.pollIntervalMs };
  }

  async start(options?: { pollOffset?: number }): Promise<void> {
    if (!this.isConfigured()) {
      this.status = "not_configured";
      return;
    }

    // Read polling interval from settings
    const rawInterval = parseInt(
      this.settingsManager.get(`${SETTINGS_PREFIX}polling_interval`) ?? "300",
      10,
    );
    this.pollIntervalMs = Math.max(60_000, (isNaN(rawInterval) ? 300 : rawInterval) * 1000);

    await this.poll();
    this.schedulePoll(options?.pollOffset ?? 0);

    this.status = "connected";
    this.eventBus.emit({ type: "system.integration.connected", integrationId: this.id });
    this.logger.info({ pollIntervalMs: this.pollIntervalMs }, "Plugin started");
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.status = "disconnected";
    this.eventBus.emit({ type: "system.integration.disconnected", integrationId: this.id });
    this.logger.info("Plugin stopped");
  }

  async executeOrder(_device: Device, _orderKey: string, _value: unknown): Promise<void> {
    throw new Error("My Device plugin does not support orders");
  }

  async refresh(): Promise<void> {
    await this.poll();
  }

  // --- Polling ---

  private async poll(): Promise<void> {
    try {
      // 1. Fetch data from your API
      // const data = await this.fetchData();

      // 2. Upsert device definition
      this.deviceManager.upsertFromDiscovery(PLUGIN_ID, PLUGIN_ID, {
        friendlyName: SOURCE_DEVICE_ID,
        manufacturer: "My Company",
        model: "Sensor v2",
        data: [
          { key: "temperature", type: "number", category: "temperature", unit: "°C" },
          { key: "humidity", type: "number", category: "humidity", unit: "%" },
        ],
        orders: [],
      });

      // 3. Update device data values
      this.deviceManager.updateDeviceData(PLUGIN_ID, SOURCE_DEVICE_ID, {
        temperature: 21.5,
        humidity: 45,
      });

      this.lastPollAt = new Date().toISOString();
      this.logger.info("Poll complete");
    } catch (err) {
      this.logger.error({ err }, "Poll failed");
      throw err;
    }
  }

  private schedulePoll(offsetMs: number): void {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const delay = offsetMs > 0 ? offsetMs : this.pollIntervalMs;
    this.pollTimer = setTimeout(async () => {
      try {
        await this.poll();
      } catch {
        /* already logged */
      }
      this.schedulePoll(0);
    }, delay);
  }
}

// ============================================================
// Plugin factory -- this is the entry point Sowel calls
// ============================================================

export function createPlugin(deps: PluginDeps): IntegrationPlugin {
  return new MyDevicePlugin(deps);
}
```

### 5. Build

```bash
npx tsc
```

Cela produit `dist/index.js` (ESM) prêt à être chargé par Sowel.

### 6. Créer le manifest

Créez `manifest.json` à la racine du plugin :

```json
{
  "id": "my-device",
  "name": "My Device",
  "version": "0.1.0",
  "description": "Integration with My Device API",
  "icon": "Cpu",
  "author": "Your Name",
  "sowelVersion": ">=0.10.0",
  "settings": [
    {
      "key": "api_url",
      "label": "API URL",
      "type": "text",
      "required": true,
      "placeholder": "http://192.168.1.50/api"
    },
    {
      "key": "polling_interval",
      "label": "Polling interval (seconds)",
      "type": "number",
      "required": false,
      "defaultValue": "300"
    }
  ]
}
```

### 7. Tester localement

Faites un symlink du répertoire du plugin dans le `plugins/` de Sowel :

```bash
# From the Sowel root
ln -s /path/to/sowel-plugin-my-device plugins/my-device
```

Puis enregistrez-le manuellement dans la base (Sowel auto-charge depuis la table `plugins`) :

```bash
# Using the Sowel API to install from a local path, or manually:
sqlite3 data/sowel.db "INSERT INTO plugins (id, version, enabled, installed_at, manifest) VALUES ('my-device', '0.1.0', 1, datetime('now'), readfile('plugins/my-device/manifest.json'));"
```

Démarrez Sowel : il détecte et charge le plugin automatiquement. Cherchez la sortie de votre plugin dans les logs :

```
[info] plugin:my-device -- Plugin started
```

## Découverte de devices

Quand votre plugin détecte des devices (depuis une API, MQTT, ou un scan local), enregistrez-les avec `deviceManager.upsertFromDiscovery()`.

### Signature

```typescript
deviceManager.upsertFromDiscovery(
  integrationId: string,     // Your plugin ID (e.g. "weather-forecast")
  source: string,            // Origine du device, typiquement l'ID de votre plugin (union ouverte, #937)
  discovered: DiscoveredDevice,
): void;
```

### Format DiscoveredDevice

```typescript
interface DiscoveredDevice {
  ieeeAddress?: string; // Optional hardware address; 0x + 16 hex digits identifies the device across a rename
  friendlyName: string; // Unique device name -- used as sourceDeviceId for data updates
  manufacturer?: string; // Device manufacturer
  model?: string; // Device model
  powerSource?: "battery" | "mains" | "dc" | "unknown"; // Spec 143 -- omettre si inconnu ; alimente la surveillance batterie
  data: {
    // Data points this device exposes
    key: string; // Data point key (e.g. "temperature", "j1_condition")
    type: string; // "number" | "boolean" | "text" | "enum"
    category: string; // What it means: see the category reference
    unit?: string; // Unit of measurement (e.g. "°C", "%", "km/h")
  }[];
  orders: {
    // Commands this device accepts
    key: string; // Order key (e.g. "set_monitoring")
    type: string; // Value type: "boolean" | "number" | "enum" | "text"
    category?: string; // Catégorie de l'ordre — c'est par elle que les liaisons se résolvent (spec 110)
    min?: number; // For numeric orders: minimum value
    max?: number; // Ordres numériques : valeur maximale. Le min/max d'un ordre set_brightness est
    //               l'échelle du variateur dans l'UI ; 0–254 (Zigbee) seulement s'il n'en déclare pas (#933)
    step?: number; // Ordres numériques : résolution, > 0 (ex. 0.1 pour une consigne) ; les steppers de consigne l'utilisent, sinon 0,5 (spec 236)
    enumValues?: string[]; // For enum orders: allowed values
    unit?: string; // Unit (e.g. "°C")
  }[];
}
```

**Catégories** (spec 268). La catégorie dit ce qu'une donnée signifie, et Sowel la lit selon les règles de cette catégorie. Type, unité, sens et valeurs sont dans la [référence des catégories](data-model/devices.md#data-categories) (en anglais). Sowel ne convertit rien : convertissez dans l'unité de la référence, dans votre plugin. Ces règles sont faciles à manquer :

- **Un contact vaut `true` quand il est fermé.** `contact_door` et `contact_window` disent que le contact est établi, comme en Zigbee. Si votre protocole envoie `true` pour ouvert, inversez.
- **Une position de 100 est un volet entièrement ouvert, 0 un volet entièrement fermé**, pour `shutter_position` comme pour l'ordre `set_shutter_position`. Il en va de même pour une porte, une fenêtre ou un volet de piscine. Si votre protocole compte la fermeture, publiez `100 - valeur` et convertissez l'ordre en retour. Un store banne à 100 est déployé, et son moteur va dans l'autre sens : `OPEN` le rétracte, vers 0, et `CLOSE` le déploie, vers 100.
- **`energy` est un incrément en Wh** : l'énergie depuis votre envoi précédent, jamais le total du compteur. Sowel additionne les envois. Gardez le dernier total lu et publiez la différence. Quand un compteur qui ne peut que monter baisse, il a été remis à zéro : ne publiez rien et repartez du nouveau total. Donnez au total lui-même la catégorie `generic` s'il mérite d'être montré, ou les clés `energy_forward` (importé) et `energy_reverse` (exporté) sous `energy`, les deux seuls totaux que Sowel y accepte.
- **`power` et `energy` sont signés sur un compteur réseau** : positifs quand la maison importe, négatifs quand elle exporte. Avec deux compteurs, publiez la différence de l'import moins celle de l'export. Avec un seul compteur net, qui recule quand la maison exporte, une baisse est un export : publiez-la comme une `energy` négative, et ne prenez pour une remise à zéro qu'une chute qu'aucun export n'explique. Un compteur de production publie ce qu'il produit en positif.
- **Une luminosité en % a besoin de son échelle** : déclarez `min: 0` et `max: 100` sur l'ordre `set_brightness`. Sowel lit le niveau sur l'échelle de l'ordre, et de 0 à 254 quand l'ordre n'en donne pas : 100 % s'afficherait 39 %.

Quand il découvre un appareil, Sowel compare la déclaration à la référence et se contente de l'écrire dans les logs, une fois par donnée : un avertissement quand il ignore la donnée ou la lit de travers, une ligne `debug` quand elle sort de la référence et fonctionne quand même. Rien n'est refusé ni modifié.

**Modules fil pilote** (spec 217). Un module qui porte l'ordre d'un fil pilote le publie comme une donnée `enum` de catégorie `pilot_wire_mode` et un ordre `enum` de catégorie `set_pilot_wire_mode`, quelle que soit la clé. Traduisez les valeurs de votre protocole vers `comfort`, `comfort_minus_1`, `comfort_minus_2`, `eco`, `frost_protection`, `off`, dans les payloads, les ordres et `enumValues`, et ne déclarez que les modes acceptés par le module. Un simple relais sur un fil pilote reste un relais : la convention ON = éco appartient à Sowel.

**Température et humidité** (spec 245). `temperature` et `humidity` désignent l'air d'une pièce, et rien d'autre : la zone fait la moyenne de toutes les mesures de ces deux catégories, quelle que soit leur clé. Déclarez le reste sous sa propre catégorie : `temperature_outdoor`, `temperature_water`, `temperature_soil`, `temperature_device` (une puce, un onduleur), `humidity_outdoor`, `humidity_soil`. Prenez `temperature_other` ou `humidity_other` quand aucune ne convient. Si votre protocole ne dit pas où se trouve la sonde, déclarez `temperature` : le propriétaire peut corriger sur la page de l'équipement.

**Allumé ou éteint** (spec 264). Quel que soit l'équipement (une lampe, un relais, une pompe, une TV, une climatisation), allumé ou éteint se publie en `on_off_state`, l'ordre qui le commande est `toggle_power`, et `power` est toujours un nombre de watts. Avant Sowel 1.109.0, un relais était en `light_state` et `light_toggle`, et certains appareils publiaient un `power` booléen : Sowel les renomme encore quand il découvre un appareil, donc un ancien plugin continue de fonctionner. Un plugin qui publie `on_off_state` doit déclarer `"sowelVersion": ">=1.109.0"`, car un Sowel plus ancien ne connaît pas ce nom.

**Une catégorie par notion** (spec 271). Une catégorie dit ce qu'est une donnée, et ne répète jamais l'équipement. Les [contrats](data-model/contracts.md) disent quelles catégories chaque type d'équipement prend : vérifiez-y que les vôtres serviront. Un plugin qui publie un des noms actuels ci-dessous doit déclarer `"sowelVersion": ">=1.110.0"`. Sowel renomme encore les anciens quand il découvre un appareil, donc un ancien plugin continue de fonctionner.

| Actuel              | Ce que c'est                                                    | Avant Sowel 1.110.0                                  |
| ------------------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| `temperature_water` | L'eau d'un ballon, d'un circuit ou d'une piscine                | `pool_water_temperature`                             |
| `setpoint`          | Une température cible, d'une pièce ou d'une piscine             | `pool_temperature_setpoint`                          |
| `set_setpoint`      | L'ordre qui la règle                                            | `set_pool_temperature_setpoint`                      |
| `battery_level`     | La charge d'une voiture ou d'une batterie domestique            | `ev_battery_level`, `home_battery_level`             |
| `session_energy`    | L'énergie d'un cycle ou d'une session de charge                 | `cycle_energy`, `ev_session_energy`                  |
| `wake`              | L'ordre qui réveille une voiture ou un afficheur                | `ev_wake`, `display_wake`                            |
| `opening_state`     | Un portail, une couverture, une porte : ouvert ou non, en mots  | `gate_state`, `cover_state`                          |
| `operation_mode`    | Le mode d'une pompe à chaleur de piscine, comme d'un thermostat | `appliance_state` sur une pompe à chaleur de piscine |
| `water_flow`        | Le débit d'une vanne                                            | `generic`, sous la clé `flow`                        |
| `generic`           | Ce que Sowel ne lit pas                                         | `uv`, `solar_radiation`                              |

**Machines à cycle** (spec 246). Un lave-linge, un sèche-linge ou un lave-vaisselle publie `appliance_state`, `cycle_phase`, `cycle_progress` (%), `cycle_remaining_time` (min), `session_energy` (kWh) et `cycle_water` (L), tous deux comptés depuis le début du cycle, et `appliance_door` (`open` / `closed`), quelles que soient les clés. Traduisez les mots de votre protocole vers les listes fermées et déclarez-les dans `enumValues` : `off`, `ready`, `running`, `paused`, `finished`, `interrupted`, `failure` pour l'état ; `none`, `pre_wash`, `soak`, `wash`, `rinse`, `rinse_hold`, `drain`, `spin`, `anti_crease`, `steam`, `drying`, `other` pour la phase. N'utilisez jamais `energy` pour le total du cycle, ni `contact_door` pour la porte : Sowel additionne la première et compte la seconde comme une porte ouverte de la zone. Ce que seule votre marque possède (programmes, vitesse d'essorage, niveaux de lessive) reste `generic`, et le panneau l'affiche.

**Lecteurs multimédia** (spec 256). Une TV, une barre de son ou un ampli AV publie, par catégorie et quelles que soient les clés : `on_off_state` (un booléen, jamais `power`, qui est en watts), `media_input`, `media_volume`, `media_mute` et `media_channel` (un texte prêt à afficher, vide hors de la télévision en direct) ; et les ordres `toggle_power`, `set_input`, `set_volume`, `toggle_mute` et `media_key`. Ne déclarez que ce que l'appareil possède.

- **Sources** : listez dans les `enumValues` de `set_input` les noms qu'une personne lit (« HDMI 1 », « Netflix »), entrées et applications ensemble, chaque nom une seule fois, et annoncez la source en cours avec le même nom. Suivez ses changements au lieu de la lire une fois après un ordre : une TV peut encore donner la source précédente pendant plusieurs secondes, ne la republiez donc pas entre-temps.
- **Volume** : déclarez `min`, `max`, `step` et `unit` sur `set_volume` ; de 0 à 100 par pas de 1 si vous ne déclarez rien. Un maximum choisi par le propriétaire dans vos réglages est le `max`.
- **Touches** : les `enumValues` de `media_key` contiennent celles que l'appareil accepte, parmi `up`, `down`, `left`, `right`, `ok`, `back`, `home`, `play`, `pause`, `rewind`, `fast_forward`, `channel_up`, `channel_down`, `volume_up`, `volume_down`, `digit_0` à `digit_9`. Sowel n'en montre aucune autre. Un ordre est une pression ; Sowel l'envoie une fois et jamais en retard, ne le mettez donc pas en attente non plus.
- **Éteint n'est pas hors ligne** : gardez l'appareil en ligne en veille tant que vous savez l'allumer, même quand il ne répond plus. Quand une source est demandée appareil éteint, allumez-le, attendez-le, puis ouvrez la source, et faites échouer l'ordre s'il ne répond pas à temps.

**Détections des caméras** (spec 250). Écrivez une donnée de catégorie `camera_detection` une fois par détection, jamais comme un état : chaque écriture notifie, même si la valeur est la même que la précédente. Ne renvoyez pas la dernière détection connue à chaque lecture ni au démarrage. Les types que Sowel sait nommer sont `person` (ou `human`), `animal`, `vehicle` et `movement` (ou `motion`). Listez dans `enumValues` ceux que la caméra peut signaler : sa page les propose pour choisir ce qui notifie (spec 251), et propose les quatre si vous n'en listez aucun.

**Caméras qui bougent** (spec 261). Une caméra qui pivote ou zoome déclare un ordre `enum` de catégorie `move_camera`, quelle que soit sa clé. Ses valeurs sont `up`, `down`, `left`, `right`, `zoom_in`, `zoom_out` ; un ordre est un petit pas (choisissez un pas tel que quelques appuis parcourent la course de la caméra), jamais un départ sans arrêt. Listez dans `enumValues` ce que la caméra accepte : la page dessine une flèche par direction, et `+` / `−` envoient `zoom_in` / `zoom_out` seulement si les deux sont listés (sinon ils zooment l'image dans le navigateur). Le cœur ne vérifie pas la valeur contre `enumValues` : refusez celle que vous ne connaissez pas. Sowel envoie un mouvement et un ordre sur une position mémorisée une seule fois, et jamais en retard : ne les mettez pas en file non plus. Les positions mémorisées sont une donnée `json` de catégorie `camera_presets`, `[{ "id": "1", "name": "Portail" }]` dans l'ordre d'affichage, et trois ordres `text` : `go_to_camera_preset` (valeur : un id), `save_camera_preset` (valeur : un nom, de 1 à 32 caractères ; mémorisez la vue actuelle, puis publiez la nouvelle liste) et `delete_camera_preset` (valeur : un id ; publiez la nouvelle liste). Rendez distincts les noms que vous publiez (deux « Sans titre » deviennent « Sans titre 1 », « Sans titre 2 »). Une caméra qui active et coupe sa propre détection à part d'elle-même déclare une donnée `boolean` de catégorie `camera_detection_enabled` et un ordre `boolean` de catégorie `set_camera_detection_enabled` : la page montre un second interrupteur qui ne masque jamais l'image. Ne la confondez pas avec `camera_detection` ci-dessus : celle-là est un évènement, une détection qui notifie, alors que `camera_detection_enabled` est un état, qui dit si la caméra cherche quelque chose. Gardez `camera_monitoring` pour la caméra elle-même (coupée, l'image est masquée). Tous se lient à la création de la caméra.

**Panneaux solaires** (spec 125). Un équipement `solar_panel` est un seul panneau. Quand votre appareil porte un panneau (un micro-onduleur), déclarez `power`, `energy`, `voltage`, `current` et `temperature_device` par catégorie : Sowel lie une mesure de chacune, quelles que soient les clés. L'appareil doit envoyer une `power` numérique et ne déclarer aucun ordre : avec un ordre, il n'est pas proposé comme panneau. S'il mesure les deux côtés de l'onduleur, nommez les tensions et courants `dc_…` et `ac_…` : le panneau montre le côté continu. Quand un appareil porte plusieurs panneaux, préfixez les clés de chacun par son canal, `ch1_power`, `ch2_power`…, et appelez la température commune `inverter_temp`.

**Batterie domestique** (spec 258). Une batterie domestique publie sa puissance dans un data point `number` de catégorie `battery_power`, en watts, **positive en charge, négative en décharge** : convertissez le signe de votre fabricant. Son niveau de charge est un `number` de catégorie `battery_level`, en %. N'utilisez ni `power` (Sowel prendrait l'appareil pour un compteur et demanderait son sens à l'utilisateur) ni `battery` (elle déclencherait une alerte de batterie faible). Si vous ne savez pas lire la puissance, publiez le niveau seul : l'utilisateur ajoute un compteur pour la puissance. Un utilisateur qui trouve le sens inversé peut le retourner sur la fiche de l'équipement, ce qui n'est pas une raison de le publier à l'envers. Publiez la puissance **au moins une fois par minute, même inchangée et même au repos** : une batterie qui ne signale que les changements passe pour silencieuse, donc Sowel cesse de compter son énergie et l'arbitre de surplus arrête les charges qu'il a lancées. Rien ne distingue une batterie au repos d'un plugin en panne. Quand le cloud du fabricant ou la batterie ne répond pas, ne publiez rien : ne répétez jamais la dernière puissance lue. Une valeur au-delà de 100 kW, dans un sens ou dans l'autre, est ignorée. Sur un `main_energy_meter`, les noms `grid_hp`, `grid_hc`, `battery_to_house_hp`, `battery_to_house_hc`, `battery_from_grid_hp` et `battery_from_grid_hc` sont pris par Sowel : une donnée liée sous l'un d'eux reste visible en direct, mais n'a pas d'historique.

**Une batterie domestique que Sowel peut commander** (spec 273). Déclarez un ordre `number` de catégorie `set_battery_power`, clé `battery_setpoint`, en watts, avec le signe de `battery_power` : positif pour charger, négatif pour décharger, 0 pour le repos. Ses `min` (0 ou moins) et `max` (0 ou plus) sont ce que la batterie accepte à ce moment : déclarez l'ordre à nouveau quand ils changent. Votre plugin ne décide d'aucune puissance, et suit trois règles :

- **Une consigne vaut 60 s.** Sowel la renvoie au moins toutes les 20 s, changée ou non ; la valeur déjà tenue la prolonge sans écriture. Quand rien ne vient pendant 60 s, mettez la batterie au repos et n'y touchez plus. Faites de même dans `stop()` (à l'arrêt de Sowel, le plugin de la batterie passe en premier, et tous les plugins se partagent 4 s), et au démarrage après un plantage si la batterie tient encore une de vos consignes.
- **Ne répondez que de l'écriture** : terminez normalement quand la batterie accepte la consigne ou qu'une plus récente l'a remplacée, en erreur quand elle refuse ou ne répond pas. Sowel en envoie une toutes les 2 s au plus, jamais deux fois et jamais en retard.
- **Publiez ce que la batterie dit qu'on lui a demandé**, dans un `number` de catégorie `battery_setpoint`, et sa puissance toutes les quelques secondes tant qu'une consigne est tenue. Sowel voit ainsi que l'application du fabricant a repris la main.

Seul Sowel envoie cet ordre : un utilisateur, une recette ou un mode est refusé.

**Les cellules d'une batterie domestique** (spec 275). Si votre fabricant les donne, publiez la tension de la cellule la plus basse et de la plus haute, clés `cell_voltage_min` et `cell_voltage_max`, catégorie `battery_cell_voltage`, en volts au centième, à chaque relevé. Jamais `voltage`. Sowel réduit puis arrête la décharge d'après la plus basse, qui dit vrai quand le niveau se trompe. Publiez le reste (tension et courant du pack, température des cellules, états de l'électronique) en `generic`, le tout dans le même relevé : Sowel garde chaque relevé entier pendant un an.

**Onduleurs hybrides**. Publiez **trois appareils**, le compteur réseau, les panneaux et la batterie, chacun avec sa propre `power` (`battery_power` pour la batterie) et sa propre `energy` quand elle existe. L'utilisateur crée un équipement pour chacun, et un équipement prend toutes les puissances de son appareil : avec un seul appareil pour tout, le compteur réseau lirait aussi les panneaux. La batterie fait exception : un appareil qui a une `battery_power` ne lui donne jamais autre chose.

Les panneaux et la batterie sont du côté continu (DC), avant la conversion, alors que le compteur réseau est en alternatif (AC). Avec les valeurs DC brutes, les pertes de conversion compteraient comme de la consommation de la maison. Publiez plutôt des valeurs qui redonnent la sortie AC de l'onduleur (`ac_output`, négative quand il charge la batterie sur le réseau ; `dc_battery`, positive en charge) :

- `power` solaire = max(0, `ac_output` + `dc_battery`) ;
- `battery_power` = `power` solaire − `ac_output`.

La consommation de la maison est alors juste à toute heure, et `battery_power` peut différer de l'application du fabricant, de la valeur des pertes. L'historique lit l'`energy` solaire (Wh depuis le dernier relevé) : calculez-la à partir de cette même puissance solaire, pas du compteur DC de l'onduleur.

**Sensibilité des détecteurs** (spec 234). Le réglage de sensibilité d'un détecteur de mouvement est une donnée `enum` de catégorie `motion_sensitivity` et un ordre `enum` de catégorie `set_motion_sensitivity`. Un appareil sur pile n'écoute que juste après avoir envoyé un message : si votre protocole n'a pas sa propre file d'attente, gardez ce réglage (jamais un ordre d'actionneur) et renvoyez-le au prochain message de l'appareil, jusqu'à ce que son état porte la valeur (le plugin zigbee2mqtt le fait depuis la 2.11.0).

### Exemple (depuis weather-forecast)

```typescript
const WEATHER_DISCOVERED_DEVICE: DiscoveredDevice = {
  friendlyName: "Weather Forecast",
  manufacturer: "Open-Meteo",
  model: "Forecast API",
  data: [
    { key: "j1_condition", type: "enum", category: "weather_condition" },
    { key: "j1_temp_min", type: "number", category: "temperature_outdoor", unit: "°C" },
    { key: "j1_temp_max", type: "number", category: "temperature_outdoor", unit: "°C" },
    { key: "j1_rain_prob", type: "number", category: "rain", unit: "%" },
    { key: "j1_wind_gusts", type: "number", category: "wind", unit: "km/h" },
    // ... j2 through j5
  ],
  orders: [],
};

// Call during poll
this.deviceManager.upsertFromDiscovery(PLUGIN_ID, SOURCE_DEVICE_ID, WEATHER_DISCOVERED_DEVICE);
```

**Important :**

- `friendlyName` devient le `source_device_id` dans la base. Il doit correspondre à l'argument `sourceDeviceId` utilisé dans `updateDeviceData()`.
- Appelez `upsertFromDiscovery()` à chaque cycle de poll : l'appel est idempotent (il crée le device la première fois, puis met à jour ses métadonnées).
- Incluez tous les data points et ordres dans la définition `DiscoveredDevice`. Les entrées absentes d'une découverte suivante sont supprimées, **sauf si un équipement y est lié** : elles sont alors gardées, et montrées au bout d'un jour comme n'étant plus annoncées (spec 265), sauf si la valeur arrive encore.
- `ieeeAddress` sous la forme `0x` + 16 chiffres hexadécimaux (une adresse Zigbee) est l'identité du device : annoncé sous un nouveau `friendlyName` avec la même adresse et le même `model`, alors que l'ancien nom est absent de `removeStaleDevices()`, il garde son id, ses données et ses équipements (spec 265). N'employez cette forme que pour une adresse propre à ce seul device. Deux devices qui partagent une adresse doivent différer par leur `model`. Toute autre forme (une MAC, un numéro de série, un topic) est seulement affichée.
- `removeStaleDevices()` et `markRemoved()` ne suppriment un device que si aucun équipement ne s'en sert. Sinon il reste `offline`, et `updateDeviceData()` et `updateDeviceStatus()` ne font rien pour lui tant que `upsertFromDiscovery()` ne l'a pas annoncé à nouveau.

## Mises à jour de données device

Après la découverte de devices, poussez les mises à jour de données quand de nouvelles valeurs arrivent. Utilisez `deviceManager.updateDeviceData()`.

### Signature

```typescript
deviceManager.updateDeviceData(
  integrationId: string,                // Your plugin ID (e.g. "weather-forecast")
  sourceDeviceId: string,               // Must match friendlyName from upsertFromDiscovery
  payload: Record<string, unknown>,     // Flat key-value map of data points
): void;
```

### Exemple (depuis weather-forecast)

```typescript
const payload: Record<string, unknown> = {
  j1_condition: "rainy",
  j1_temp_min: 8.2,
  j1_temp_max: 14.5,
  j1_rain_prob: 75,
  j1_wind_gusts: 42,
  // ... j2 through j5
};

this.deviceManager.updateDeviceData(PLUGIN_ID, SOURCE_DEVICE_ID, payload);
```

**Critique :** le paramètre `sourceDeviceId` doit correspondre exactement au `friendlyName` utilisé dans `upsertFromDiscovery()`. C'est ainsi que Sowel retrouve le device dans la base. Dans le plugin weather-forecast, les deux valent `"Weather Forecast"`.

Le payload est un **`Record<string, unknown>` plat** : les clés sont les noms de data points, les valeurs sont les valeurs brutes (number, boolean, string). N'y imbriquez ni labels ni unités : ils sont définis une seule fois dans `upsertFromDiscovery()`.

Cela déclenche le pipeline réactif :

1. Les données du device sont mises à jour dans SQLite
2. L'événement `device.data.updated` est émis
3. Les liaisons d'équipements sont réévaluées
4. Les agrégations de zones sont mises à jour
5. Les triggers de scénarios sont vérifiés
6. L'UI reçoit un push WebSocket

## Exécution d'ordres

Quand un utilisateur ou un scénario envoie une commande à un device géré par votre plugin, Sowel appelle `executeOrder()` sur l'instance de votre plugin.

### Signature

```typescript
executeOrder(
  device: Device,   // L'appareil visé
  orderKey: string, // La `key` de l'ordre, telle que déclarée à la découverte
  value: unknown,   // La valeur à appliquer
): Promise<void>;
```

### Exemple

```typescript
async executeOrder(device: Device, orderKey: string, value: unknown): Promise<void> {
  switch (orderKey) {
    case "set_monitoring":
      await this.api.setMonitoring(device.sourceDeviceId, value as boolean);
      break;
    default:
      this.logger.warn({ action }, "Unknown order action");
  }
}
```

**Flux d'un ordre :**

1. L'utilisateur appuie sur un bouton dans l'UI ou une action de scénario se déclenche
2. L'équipement dispatche l'ordre vers le device lié
3. Sowel route l'ordre vers l'intégration propriétaire du device
4. La méthode `executeOrder()` du plugin est appelée avec l'objet Device complet, la `key` de l'ordre déclarée à la découverte, et la valeur
5. Le plugin envoie la commande au device physique
6. Au prochain poll (ou refresh immédiat), le nouvel état apparaît

**Important, pour les plugins basés sur MQTT :** résolvez le topic complet au runtime dans `executeOrder()`, à partir de la clé d'ordre et du réglage `base_topic` courant. Rien n'est persisté par ordre, donc un changement de base topic ne laisse pas de topics périmés derrière lui.

**Répondez en moins de 65 s.** Donnez un délai à chaque appel réseau, et rejetez quand l'ordre n'est pas passé. Après 65 s sans réponse, Sowel annonce l'ordre comme échoué et ne le renvoie pas. Si vous rejetez avant, Sowel appelle `executeOrder()` une deuxième fois 2 s plus tard, sauf pour un ordre qui ne doit pas être répété : l'impulsion d'un portail, une touche de télécommande, un pas ou une position enregistrée de caméra.

Si votre plugin ne supporte pas les ordres (par ex. un plugin météo en lecture seule), levez une erreur :

```typescript
async executeOrder(): Promise<void> {
  throw new Error("Weather Forecast plugin does not support orders");
}
```

## Réglages

Les plugins déclarent leurs réglages dans `manifest.json` et retournent le même schéma depuis `getSettingsSchema()`. Sowel affiche automatiquement un formulaire de configuration dans l'UI.

### Schéma de définition d'un réglage

```typescript
interface IntegrationSettingDef {
  key: string; // Setting key (without prefix). Stored as "integration.<pluginId>.<key>"
  label: string; // Display label in the UI
  type: string; // One of: "text", "password", "number", "boolean"
  required: boolean; // If true, must be filled before the plugin can start
  placeholder?: string; // Placeholder text in the input field
  defaultValue?: string; // Default value (always a string, even for numbers)
}
```

### Exemple (depuis netatmo-security)

```json
{
  "settings": [
    {
      "key": "client_id",
      "label": "Client ID",
      "type": "text",
      "required": true,
      "placeholder": "From dev.netatmo.com"
    },
    {
      "key": "client_secret",
      "label": "Client Secret",
      "type": "password",
      "required": true
    },
    {
      "key": "refresh_token",
      "label": "Refresh Token",
      "type": "password",
      "required": true,
      "placeholder": "With camera scopes"
    },
    {
      "key": "polling_interval",
      "label": "Polling interval (seconds)",
      "type": "number",
      "required": false,
      "defaultValue": "300",
      "placeholder": "Min 180, default 300"
    }
  ]
}
```

### Lire les réglages au runtime

Les réglages sont stockés avec la clé complète `integration.<pluginId>.<key>` :

```typescript
const SETTINGS_PREFIX = `integration.${PLUGIN_ID}.`;

// Read a plugin-specific setting
const interval = this.settingsManager.get(`${SETTINGS_PREFIX}polling_interval`);
// Returns "300" (string) or undefined if not set

// Read a global Sowel setting (no prefix)
const lat = this.settingsManager.get("home.latitude");

// Write a setting
this.settingsManager.set(`${SETTINGS_PREFIX}last_token_refresh`, Date.now().toString());
```

**Notes importantes :**

- `get()` retourne toujours `string | undefined` : parsez les nombres avec `parseInt()` / `parseFloat()`
- Le `defaultValue` du schéma de réglages est uniquement pour l'affichage UI ; gérez toujours undefined dans le code
- Utilisez le type `"password"` pour les secrets : l'UI masque ces valeurs
- Il n'y a pas de types `"select"`, `"string"` ou `"secret"`. Les types valides sont : `"text"`, `"password"`, `"number"`, `"boolean"`

## Publication et versioning

### Créer un tarball de release

Les plugins sont installés depuis des tarballs de release GitHub. Le tarball **doit inclure** `dist/` (JS compilé) et **doit exclure** `src/` et `node_modules/`.

```bash
# Build first
npm run build

# Create the release tarball
tar -czf sowel-plugin-my-device-0.1.0.tar.gz \
  manifest.json \
  package.json \
  dist/
```

Si votre plugin a des dépendances de production, **embarquez-les dans le bundle** : Sowel n'exécute pas `npm install` après extraction, donc exclure `node_modules/` sans bundler produit un artefact qui s'installe proprement puis échoue à l'import dynamique.

### Créer une release GitHub

```bash
gh release create v0.1.0 \
  sowel-plugin-my-device-0.1.0.tar.gz \
  --title "v0.1.0" \
  --notes "Initial release"
```

**Flux d'installation :** quand un utilisateur clique sur "Installer" dans le store de plugins Sowel, Sowel :

1. Demande à l'API GitHub la release dont le tag est `v<version>`, avec la version de l'entrée du registre. Une release plus récente est ignorée tant que le registre ne la nomme pas. Sans cette release, l'installation échoue avec `Release <version> of <owner/repo> was not found on GitHub`
2. Exige un asset de release nommé `sowel-*.tar.gz`. Il n'y a **aucun repli** : sans lui l'installation échoue
3. Vérifie son SHA256 contre la registry, puis extrait dans `plugins/<id>/`
4. Enregistre le plugin en base et le charge

Sowel n'exécute **aucune étape de build** : ni `npm install`, ni `tsc`. Le tarball est exécuté tel quel, donc `dist/` doit être construit et les dépendances runtime embarquées.

### Mettre à jour un plugin

Quand une version plus récente est disponible dans `registry.json` par rapport à la version installée, Sowel affiche un indicateur de mise à jour dans l'UI (badge sidebar, pastille header, et un bouton "Update" sur la carte du plugin).

**Flux de mise à jour** (déclenché par un clic sur "Update") :

1. Stoppe le plugin en cours
2. Télécharge depuis GitHub la release de la version du registre (même logique que l'install)
3. Remplace les fichiers du plugin dans `plugins/<id>/`
4. Met à jour la version et le manifest dans la base
5. Redémarre le plugin s'il était activé

**Ce qui est préservé :** tous les réglages du plugin, les devices découverts, les liaisons d'équipement, et la configuration d'historisation. La mise à jour ne remplace que le code du plugin : elle ne touche pas la base.

**Ce qui change :** les fichiers du plugin dans `plugins/<id>/` et la version enregistrée dans la table `plugins`.

### S'enregistrer dans le store de plugins

Pour que votre plugin apparaisse dans le store de plugins Sowel, soumettez une PR sur le repo Sowel qui ajoute une entrée à `plugins/registry.json` :

```json
{
  "id": "my-device",
  "type": "integration",
  "name": "My Device",
  "description": "Integration with My Device API",
  "icon": "Cpu",
  "author": "Your Name",
  "repo": "yourname/sowel-plugin-my-device",
  "version": "0.1.0",
  "tags": ["sensor", "api"]
}
```

#### Schéma d'entrée du registre

| Champ                  | Type     | Requis       | Description                                                                                                                                |
| ---------------------- | -------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                   | string   | Oui          | Doit correspondre à l'`id` du `manifest.json` du plugin                                                                                    |
| `type`                 | string   | Oui          | `integration` ou `recipe` : route vers PluginLoader ou RecipeLoader au moment de l'install                                                 |
| `name`                 | string   | Oui          | Nom affiché dans le store                                                                                                                  |
| `description`          | string   | Oui          | Courte description                                                                                                                         |
| `icon`                 | string   | Oui          | Nom d'icône Lucide. Un nouveau nom s'ajoute à `ui/src/lib/plugin-icons.ts` dans la même PR de bump, sinon `plugin-icons.test.ts` échoue    |
| `author`               | string   | Oui          | Nom de l'auteur                                                                                                                            |
| `repo`                 | string   | Oui          | Chemin GitHub `owner/repo` (utilisé pour récupérer les releases)                                                                           |
| `version`              | string   | Oui          | Version que Sowel installe et propose en mise à jour : il télécharge la release dont le tag est `v<version>`                               |
| `tags`                 | string[] | Oui          | Tags cherchables (par ex. `["camera", "security"]`)                                                                                        |
| `connection`           | object   | Non          | Comment elle est présentée, voir [plus haut](#comment-elle-est-presentee-connection-spec-243)                                              |
| `settings`, `requires` | array    | Intégrations | Copiés du manifest publié par le script de backfill (spec 243), pour connaître le formulaire avant l'installation. Jamais saisis à la main |

#### Récupération du registre distant

Depuis la spec 059, Sowel récupère `plugins/registry.json` depuis `https://raw.githubusercontent.com/mchacher/sowel/main/plugins/registry.json` avec un cache d'une heure, et se rabat sur le fichier local livré dans l'image Docker. Cela signifie :

- **Publier une nouvelle version d'un plugin** ne nécessite que la mise à jour de `plugins/registry.json` sur `main`, sans release Sowel
- Les **forks privés** peuvent pointer Sowel vers leur propre registre en changeant `REGISTRY_URL` dans `package-manager.ts`
- Les **plugins sont re-téléchargés automatiquement** au démarrage du conteneur si leur répertoire est manquant (par ex. après une restauration de backup, spec 058)

#### Transférer un plugin à un autre propriétaire

Un plugin devient officiel quand son dépôt est transféré à un propriétaire officiel. Gardez le même `id` : Sowel retrouve un paquet installé dans le registre par son `id`, donc les installations existantes continuent de recevoir les mises à jour depuis le nouveau dépôt. Jusqu'à la v1.101.0, Sowel le cherchait par le dépôt enregistré à l'installation et refusait la mise à jour avec `Package not found in registry`. Vers un propriétaire non officiel différent, la mise à jour est refusée : il faut désinstaller puis réinstaller le plugin, ce qui redemande la confirmation.

Après le transfert, changez `repo` dans le `manifest.json` du plugin, publiez une nouvelle version, puis mettez à jour `repo`, `owner`, `version` et `sha256` dans l'entrée du registre.

### Sources personnelles (spec 136)

Depuis la spec 136, il existe un troisième niveau de confiance, à côté des niveaux officiel et communautaire : les **sources personnelles**. Un admin peut enregistrer son propre dépôt GitHub comme source de plugins directement depuis l'UI (page Connexions, **Ajouter**, section "Sources personnelles" ; pour un dépôt `sowel-recipe-*`, la même section de la page Recettes). Aucune PR sur le registre n'est nécessaire, ni pour la première publication ni pour les montées de version. C'est la boucle recommandée pendant le développement d'un plugin pour sa propre instance.

| Niveau        | Listé dans                | Ancre d'intégrité                     | Friction à l'installation                     |
| ------------- | ------------------------- | ------------------------------------- | --------------------------------------------- |
| Officiel      | `registry.json` central   | SHA256 du registre + revue mainteneur | Aucune                                        |
| Communautaire | `registry.json` central   | SHA256 du registre + revue de la PR   | Modal de confirmation unique                  |
| Personnel     | Votre propre dépôt GitHub | SHA256 épinglé (TOFU)                 | Confirmation à l'installation et à chaque MAJ |

**Prérequis pour qu'un dépôt fonctionne comme source personnelle :**

- Dépôt GitHub public (pas encore de support de token).
- Une release GitHub dont les assets incluent un tarball `sowel-plugin-<id>-<version>.tar.gz` (ou `sowel-recipe-...`), le même artefact que pour le registre.
- Le `manifest.json` du tarball doit déclarer un `repo` égal au dépôt source (sinon l'installation est refusée).
- L'`id` du plugin ne doit entrer en collision avec aucun id du registre central (masquer un plugin officiel est refusé).

**Modèle de confiance (TOFU, Trust On First Use) :** il n'existe pas de hash central pour une source personnelle, donc Sowel télécharge le tarball, calcule son SHA256 et l'affiche dans un modal de confirmation avec la version de la release. Une fois confirmé, le hash est épinglé en base. Tout changement de contenu, y compris une nouvelle release, déclenche une nouvelle confirmation montrant la nouvelle empreinte ; les restaurations de backup téléchargent la release de la version installée et la vérifient contre le hash épinglé : gardez donc les releases publiées, avec pour tag la version du manifest. Retirer une source laisse les plugins installés en fonctionnement mais bloque installations et mises à jour futures depuis cette source.

!!! warning "Les plugins personnels exécutent du code non revu"

    Personne n'a relu le code d'un plugin personnel. Il s'exécute avec tous les privilèges du processus serveur Sowel (le scoping de la spec 111 est une frontière souple, pas un bac à sable). N'ajoutez que des dépôts que vous possédez ou en qui vous avez pleinement confiance.

Quand votre plugin est prêt à être partagé, ouvrez une PR sur le registre comme décrit ci-dessus : il passe alors au niveau communautaire.

### Versioning

La version figure à deux endroits, qui n'ont pas le même rôle :

1. **`manifest.json` (dans le repo du plugin)** : ce champ `version` est lu à l'installation du plugin. Il est stocké dans la base de Sowel et affiché sur la page de l'intégration, dans **Connexions**.

2. **`plugins/registry.json` (dans le repo Sowel)** : la `version` indiquée ici est celle que reçoit une nouvelle installation, et celle que Sowel propose comme mise à jour sur la page **Connexions**.

**Règles :**

- Mettez à jour la version dans `manifest.json` à **chaque release**. C'est ainsi que Sowel sait quelle version est installée.
- Mettez à jour la version dans `plugins/registry.json` du repo Sowel quand vous publiez une nouvelle release. C'est ainsi que les utilisateurs voient qu'une mise à jour est disponible : Sowel compare la version installée (depuis le manifest) à la version du registre et affiche un badge de mise à jour si elles diffèrent.
- Gardez les deux versions en phase. Si `manifest.json` dit `0.2.0` mais `registry.json` dit `0.1.0`, le store affichera une version périmée.
- La version dans le tag de release (par ex. `v0.2.0`) doit correspondre à `manifest.json`.

### Convention de nommage des releases

- Tag git : `v0.2.0` (SemVer avec préfixe `v`)
- Asset tarball : `sowel-plugin-<id>-<version>.tar.gz`
- La `version` dans le `manifest.json` du tarball doit correspondre au tag de release

## Dépannage

**Le plugin n'est pas détecté :**

- Vérifiez que `plugins/<id>/manifest.json` existe et est un JSON valide
- Vérifiez que le champ `id` correspond au nom du répertoire
- Vérifiez la table `plugins` dans SQLite : le plugin doit avoir une ligne avec `enabled = 1`

**Le plugin échoue au chargement :**

- Assurez-vous que `dist/index.js` existe et exporte une fonction `createPlugin`
- Consultez les logs Sowel pour les entrées `plugin:<id>`
- Vérifiez que le plugin utilise ESM (`export function createPlugin` ou `export { createPlugin }`)
- Le loader vérifie aussi `mod.default?.createPlugin` en fallback

**Le plugin se charge mais ne démarre pas :**

- Vérifiez que `isConfigured()` renvoie true : Sowel n'appelle pas `start()` quand elle renvoie false
- Vérifiez que tous les réglages requis sont configurés dans l'UI (Administration > Connexions)

**Les devices n'apparaissent pas :**

- Vérifiez que `integrationId` dans `upsertFromDiscovery()` correspond à l'`id` de votre plugin
- Vérifiez que `friendlyName` est non vide et unique
- Cherchez les erreurs dans les logs du device manager

**Les mises à jour de données ne fonctionnent pas :**

- Vérifiez que `sourceDeviceId` dans `updateDeviceData()` correspond exactement au `friendlyName` utilisé dans `upsertFromDiscovery()`
- Vérifiez que les clés du payload correspondent aux clés déclarées dans le tableau `DiscoveredDevice.data`

**Les ordres ne sont pas reçus :**

- Vérifiez que votre plugin implémente `executeOrder()` avec la bonne signature : `(device: Device, orderKey: string, value: unknown)`
- Vérifiez que le tableau `orders` du device déclare bien la clé d'ordre
- Cherchez les événements de dispatch d'ordre dans les logs

## Référence

- [Architecture Sowel](architecture.md) : vue d'ensemble de l'architecture technique
- [Plugin Weather Forecast](https://github.com/mchacher/sowel-plugin-weather-forecast) : exemple complet et fonctionnel
- [Plugin Netatmo Security](https://github.com/mchacher/sowel-plugin-netatmo-security) : plugin avec OAuth et ordres
