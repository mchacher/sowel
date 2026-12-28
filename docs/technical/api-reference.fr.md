# Référence API

Sowel expose une API REST sous `/api/v1/` et un endpoint WebSocket à `/ws`. Tous les endpoints requièrent une authentification, sauf mention contraire. Les réponses sont en JSON.

**Base URL** : `http://<host>:3000`

**Authentification** : passez un token d'accès JWT en header `Authorization: Bearer <token>`, ou un token d'API en `Authorization: Bearer swl_<token>`. Les deux sont vérifiés contre le compte à chaque requête HTTP : un compte désactivé ou supprimé est refusé, et le rôle appliqué est celui enregistré actuellement. Un WebSocket est vérifié une seule fois, à la connexion ; un changement de mot de passe, une désactivation, un changement de rôle ou une réinitialisation MFA par un admin ferme les sockets ouverts de l'utilisateur avec le code 1008, et le client doit se reconnecter (4001 signifie que le token est désormais refusé).

---

## Sommaire

- [Authentication](#authentication)
- [Current User (Me)](#current-user-me)
- [Users (Admin)](#users-admin)
- [Devices](#devices)
- [Equipments](#equipments)
- [Zones](#zones)
- [Modes](#modes)
- [Calendar](#calendar)
- [Recipes](#recipes)
- [Dashboard](#dashboard)
- [Charts](#charts)
- [Energy](#energy)
- [History](#history)
- [Integrations (Admin)](#integrations-admin)
- [Plugins (Admin)](#plugins-admin)
- [Settings (Admin)](#settings-admin)
- [Shared Access](#shared-access-spec-181)
- [Annexes](#annexes-spec-230)
- [Services gérés](#services-geres-spec-238)
- [MQTT Brokers](#mqtt-brokers)
- [MQTT Publishers](#mqtt-publishers)
- [Notification Publishers](#notification-publishers)
- [Button Actions](#button-actions)
- [Activité](#activite)
- [Logs (Admin)](#logs-admin)
- [Backup (Admin)](#backup-admin)
- [Health](#health)
- [WebSocket](#websocket)

---

## Authentication

Endpoints publics, aucune auth requise pour `status` et `setup`.

| Method | Path                   | Description                                                                                                                                         |
| ------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/auth/status`  | Vérifie si le setup au premier démarrage est requis. Retourne `{ setupRequired: boolean }`.                                                         |
| `POST` | `/api/v1/auth/setup`   | Crée le premier utilisateur admin (premier démarrage uniquement). Body : `{ username, password, displayName, language? }`. Retourne les tokens JWT. |
| `POST` | `/api/v1/auth/login`   | Authentification. Body : `{ username, password }`. Retourne `{ accessToken, refreshToken }`. Limité : 10 req/min.                                   |
| `POST` | `/api/v1/auth/refresh` | Rafraîchit le token d'accès. Body : `{ refreshToken }`. Retourne une nouvelle paire de tokens.                                                      |
| `POST` | `/api/v1/auth/logout`  | Invalide le refresh token. Body : `{ refreshToken }`. Retourne 204.                                                                                 |

Les espaces autour de `username` sont ignorés à la connexion. Ils sont retirés à la création d'un compte (`/auth/setup` et `POST /api/v1/users`), et un nom d'utilisateur composé uniquement d'espaces est refusé avec `400`. Le mot de passe est toujours pris tel quel.

---

## Rôles et autorisation

Deux rôles existent : `admin` et `standard`. La plupart des lectures (`GET`) sont accessibles à tout utilisateur authentifié, mais pas toutes : les sections marquées **(Admin)** ci-dessous le sont aussi en lecture, parce que ce qu'elles renvoient est de la configuration et des secrets (le backup complet, le journal serveur, la table des réglages, les identifiants de broker, les tokens de canaux de notification, la liste des utilisateurs). Ces lectures sont gardées par la route qui les sert, pas par la barrière globale sur les mutations, qui n'inspecte que `POST/PUT/PATCH/DELETE`.

**Toutes les mutations de configuration sont réservées aux admins** (spec 131) : un utilisateur `standard` reçoit `403 { "error": "Admin access required" }` sur tout `POST/PUT/PATCH/DELETE` hors de la liste blanche d'usage ci-dessous. La barrière est fail-closed : tout endpoint mutant absent de la liste est admin-only.

**Liste blanche des écritures `standard`** (les seules mutations qu'un utilisateur standard peut faire) :

| Method         | Path                                                                                                      | Usage                                    |
| -------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| POST           | `/api/v1/equipments/:id/orders/:alias`                                                                    | Actionner un équipement                  |
| POST           | `/api/v1/equipments/:id/intent`                                                                           | Intention (spec 239)                     |
| POST / DELETE  | `/api/v1/equipments/:id/timed-action`                                                                     | Action minutée (spec 174)                |
| POST           | `/api/v1/zones/:id/orders/:orderKey`                                                                      | Commande de zone                         |
| POST           | `/api/v1/modes/:id/activate`, `/deactivate`                                                               | Bascule du mode actif                    |
| POST           | `/api/v1/modes/:id/apply-to-zone/:zoneId`                                                                 | Application d'un mode à une zone         |
| POST           | `/api/v1/recipe-instances/:id/actions`                                                                    | Déclencher une action de recette (#1211) |
| PUT            | `/api/v1/ev-sessions/:id/attribution`                                                                     | Dire quelle voiture a chargé (spec 191)  |
| PUT            | `/api/v1/me`, `/api/v1/me/preferences`, `/api/v1/me/password`                                             | Son propre compte                        |
| POST / DELETE  | `/api/v1/me/tokens[/:id]`                                                                                 | Ses propres tokens API                   |
| POST / DELETE  | `/api/v1/me/mfa/totp/setup`, `/totp/confirm`, `/totp`, `/backup-codes/regenerate`, `/trusted-devices/:id` | Sa propre MFA (spec 151)                 |
| POST / DELETE  | `/api/v1/push/subscriptions`                                                                              | Son propre abonnement push               |
| PATCH / DELETE | `/api/v1/push/subscriptions/:id`                                                                          | Son propre appareil push (spec 199)      |
| POST           | `/api/v1/auth/logout`                                                                                     | Terminer sa propre session               |

Un token API hérite du rôle de son créateur : un token de portée standard est soumis à la même barrière, sans escalade de privilège possible.

**Les modes sont répartis des deux côtés** (issue #912). _Quand_ un mode est actif
relève de l'état d'exécution, changé plusieurs fois par jour : un utilisateur
`standard` peut donc le basculer. Ce qu'un mode _est_ — son nom, ses impacts de
zone, ses actions — relève de la configuration et reste réservé à l'admin :
`POST /api/v1/modes`, `PUT`/`DELETE /api/v1/modes/:id` et les routes d'impacts
répondent `403` à un non-admin.

Attention à ce que l'activation emporte : les impacts d'un mode peuvent contenir
des actions `recipe_toggle` et `recipe_params`, qui activent, désactivent ou
reparamètrent durablement une instance de recette — des écritures qu'un
utilisateur `standard` se voit refuser directement, et que la désactivation du
mode n'annule pas. C'est une délégation assumée, pas un oubli : un admin a écrit
ces impacts, et l'utilisateur standard choisit seulement le moment où ils
s'exécutent. La même délégation s'applique déjà au calendrier et à un bouton
physique lié à un mode, qui ne portent aucun rôle.

## Current User (Me)

Profil et tokens de l'utilisateur authentifié.

| Method   | Path                     | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/me`             | Récupère le profil de l'utilisateur courant.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PUT`    | `/api/v1/me`             | Met à jour le nom d'affichage. Body : `{ displayName }`.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `PUT`    | `/api/v1/me/preferences` | Met à jour les préférences (langue, thème, etc.). Body : `{ preferences }`.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `PUT`    | `/api/v1/me/password`    | Change le mot de passe. Body : `{ currentPassword, newPassword }`. Ferme aussitôt toutes les sessions du compte (refresh tokens supprimés, tokens d'accès émis avant le changement refusés) et, appelé avec une session (JWT), retourne un nouveau `{ accessToken, refreshToken, expiresIn, user }` que le client doit adopter. Appelé avec un token d'API, il ne retourne que `{ success: true }`, et le token d'API reste valide.                                                                |
| `GET`    | `/api/v1/me/tokens`      | Liste les tokens d'API personnels.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `POST`   | `/api/v1/me/tokens`      | Crée un token d'API. Body : `{ name, expiresAt?, scope? }`. `scope: "assistant"` (spec 241) limite le token à `GET /equipments`, `GET /equipments/:id`, `GET /zones`, `POST /equipments/:id/intent` et au topic WebSocket `equipments` ; le reste répond 403 `{ code: "token_scope" }`. La chaîne du token commence par `swa_`. Le rôle du propriétaire s'applique toujours. La liste renvoie le `scope` de chaque token (`null` = rôle complet). Retourne la chaîne de token (affichée une fois). |
| `DELETE` | `/api/v1/me/tokens/:id`  | Révoque un token d'API. Retourne 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

---

## Users (Admin)

Toutes les routes de gestion des utilisateurs nécessitent le rôle admin.

| Method   | Path                    | Description                                                                                                                                                                                                                                                                                                 |
| -------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/users`         | Liste tous les utilisateurs.                                                                                                                                                                                                                                                                                |
| `POST`   | `/api/v1/users`         | Crée un utilisateur. Body : `{ username, password, displayName, role }`.                                                                                                                                                                                                                                    |
| `PUT`    | `/api/v1/users/:id`     | Met à jour un utilisateur. Body : `{ displayName?, role?, enabled? }`. Un changement de rôle ou une désactivation ferme toutes les sessions de l'utilisateur. Retourne 400 si la requête désactive son propre compte, ou rétrograde ou désactive le dernier admin actif.                                    |
| `DELETE` | `/api/v1/users/:id`     | Supprime un utilisateur. Impossible de se supprimer ou de supprimer le dernier admin actif (un admin désactivé ne compte pas). Retourne 204.                                                                                                                                                                |
| `DELETE` | `/api/v1/users/:id/mfa` | Désactive de force la MFA d'un autre utilisateur (spec 151 FR6), chemin de récupération quand il a perdu son appareil TOTP et ses codes de secours. Aucune vérification demandée à l'admin. Ferme aussi toutes les sessions de l'utilisateur, l'appareil perdu pouvant encore en détenir une. Retourne 204. |

---

## Devices

| Method   | Path                             | Description                                                                                                                                                                                                                                                                                               |
| -------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/devices`                | Liste tous les devices avec leurs données et ordres courants.                                                                                                                                                                                                                                             |
| `GET`    | `/api/v1/devices/:id`            | Récupère un device avec données et ordres.                                                                                                                                                                                                                                                                |
| `PUT`    | `/api/v1/devices/:id`            | Met à jour un device. Body : `{ name?, zoneId?, measuresOnly?, removeOrderBindings? }`. `measuresOnly: true` (spec 263) empêche de lier ses commandes. Si certaines sont liées, répond 409 avec `equipments: [{ id, name }]` sans rien écrire, sauf si `removeOrderBindings: true` confirme leur retrait. |
| `DELETE` | `/api/v1/devices/:id`            | Supprime un device. Retourne 204.                                                                                                                                                                                                                                                                         |
| `GET`    | `/api/v1/devices/suggest`        | Suggère les devices compatibles avec un type d'équipement. Query : `?type=<equipmentType>`.                                                                                                                                                                                                               |
| `GET`    | `/api/v1/devices/battery-alerts` | Alertes de batterie faible actives (spec 143). Liste de `BatteryAlert`.                                                                                                                                                                                                                                   |
| `GET`    | `/api/v1/devices/:id/raw`        | Récupère les données expose brutes de l'intégration pour un device.                                                                                                                                                                                                                                       |

Un device que son intégration n'annonce plus est gardé, `offline`, tant qu'un équipement s'en sert : il porte alors `missingSince` (ISO 8601). Une donnée ou un ordre que le device n'annonce plus depuis un jour porte `missing: true` (spec 265).

---

## Equipments

| Method   | Path                                   | Description                                                                                                                                                                                                                                                                                                                                         |
| -------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/equipments`                   | Liste tous les équipements avec leurs liaisons et données courantes. Paramètre optionnel `?type=<EquipmentType>` pour filtrer sur un seul type (ex. `energy_meter`). Une valeur inconnue renvoie une liste vide.                                                                                                                                    |
| `GET`    | `/api/v1/equipments/:id`               | Récupère un équipement avec liaisons et données courantes.                                                                                                                                                                                                                                                                                          |
| `POST`   | `/api/v1/equipments`                   | Crée un équipement. Body : `{ name, type, zoneId, icon?, description?, deviceIds?, channels?, invertDirection? }`. Avec `deviceIds`, les appareils sont liés dans la même transaction. Voir [Appareils d'un équipement](#equipment-devices).                                                                                                        |
| `PUT`    | `/api/v1/equipments/:id`               | Met à jour un équipement. Body : `{ name?, type?, zoneId?, icon?, description?, enabled? }`.                                                                                                                                                                                                                                                        |
| `PUT`    | `/api/v1/equipments/:id/devices`       | Donne d'autres appareils à un équipement (administrateur). Body : `{ deviceIds, channels?, invertDirection? }`. Renvoie l'équipement. Voir [Appareils d'un équipement](#equipment-devices).                                                                                                                                                         |
| `DELETE` | `/api/v1/equipments/:id`               | Supprime un équipement. Retourne 204.                                                                                                                                                                                                                                                                                                               |
| `POST`   | `/api/v1/equipments/:id/orders/:alias` | Exécute un ordre d'équipement. Body : `{ value }`. Sauf pour un ordre typé `json`, `value` est une chaîne, un nombre, un booléen ou vide, ou, sur un ordre on/off (booléen ou enum), le composite minuté `{ <clé de l'ordre>: <valeur>, on_time?, off_wait_time? }` (en secondes) ; toute autre forme répond 400 et rien n'est envoyé à l'appareil. |
| `POST`   | `/api/v1/equipments/:id/intent`        | Dit ce que vous voulez, le cœur choisit les ordres. Body : `{ intent, value? }`. Voir [Intentions](#intentions-spec-239).                                                                                                                                                                                                                           |

### Appareils d'un équipement (spec 267) { #equipment-devices }

`POST /api/v1/equipments` avec `deviceIds` et `PUT /api/v1/equipments/:id/devices` lient un équipement comme le formulaire de création, en une seule transaction : une erreur ne change rien. La réponse donne les liaisons créées. Lisez-y les alias : une lampe a `state`, quel que soit le nom donné par son module.

`channels` indique la voie voulue d'un appareil qui en a plusieurs : `{ "<deviceId>": "power2" }`. Une voie que l'appareil n'a pas répond 400, et l'erreur donne celles qu'il a. Un type qui ne prend pas de voie (un radiateur, une vanne, un capteur) répond aussi 400. Sans voie indiquée, Sowel prend la première qui est libre, ou la première si aucune ne l'est :

- Une voie est libre tant qu'une de ses commandes l'est. Sur un variateur à deux voies, une lampe qui ne fait qu'allumer la voie 1 laisse sa luminosité libre : une lampe variable créée ensuite reçoit encore la voie 1. Indiquez la voie, ou lisez-la dans la réponse.
- Une pompe à chaleur de piscine écoute le relais de la pompe de filtration : celui qu'une `pool_pump` commande, ou le premier.

- **Les réglages ne sont pas liés** (`power_on_behavior`, `child_lock`). Ajoutez-en un avec `POST /api/v1/equipments/:id/order-bindings` si vous en avez besoin.
- **Sans `channels`**, ce que le formulaire ne sait pas utiliser est lié aussi, sous sa propre clé : une pince à côté d'un relais, un module sans catégories, les ordres et les mesures de la prise derrière un radiateur ou une vanne. Un portail sur un module de volet reçoit son ordre d'ouverture et de fermeture sous `command`. Avant la 1.109, ce pouvait être la position : un nombre envoyé à `command` ne la règle plus, envoyez-le à l'ordre qui porte la position (`position`, `shutter_position`). Un module à deux moteurs ne donne pas de `command`, car rien ne dit lequel est le portail : utilisez l'ordre du moteur. Avec `channels`, même vide, vous obtenez exactement ce que donne le formulaire.
- `POST` ignore un appareil inconnu. `PUT` répond alors 404, 400 quand les appareils n'offrent rien d'utilisable à cet équipement, et 409 sur un équipement d'un Solite.
- `PUT` remplace toutes les liaisons : les alias personnalisés et les choix d'historique sont perdus.

Avant la 1.109, `POST` liait chaque point de chaque appareil sous la clé de l'appareil, y compris les réglages et toutes les voies. Les bornes, véhicules, machines, lecteurs multimédias et radiateurs à fil pilote avaient déjà les noms de leur contrat. Les équipements créés ainsi gardent leurs liaisons.

### Intentions (spec 239)

Un ordre demande l'alias et la valeur du device derrière l'équipement. Une intention dit ce que vous voulez ; le cœur choisit les ordres et applique les règles de sécurité. Mêmes droits qu'un ordre (utilisateurs standard compris), et le fil d'activité la montre comme un ordre.

`GET /api/v1/equipments` et `GET /api/v1/equipments/:id` portent `intents`, ce que l'équipement accepte maintenant et les valeurs que chaque intention prend :

```json
"intents": [
  { "intent": "turn_on" },
  { "intent": "turn_off" },
  { "intent": "toggle" },
  { "intent": "set_setpoint", "min": 16, "max": 30, "step": 0.5, "unit": "°C" },
  { "intent": "set_mode", "values": ["heat", "cool", "off"] }
]
```

```json
POST /api/v1/equipments/eq-living-room-ac/intent
{ "intent": "set_setpoint", "value": 21 }

200 OK
{ "result": "sent", "orders": [{ "alias": "setpoint", "value": 21 }] }
```

| Intention                       | `value`                                           | Types d'équipement                                                                                         |
| ------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `turn_on`, `turn_off`, `toggle` | aucune                                            | lumières, `switch`, `water_heater`, `water_valve`, `pool_pump`, `ev_charger`, `media_player`, `thermostat` |
| `open`, `close`, `stop`         | aucune                                            | `shutter`, `awning`, `door`, `window`, `pool_cover`, `gate`                                                |
| `set_position`                  | 0 à 100 %, 100 est ouvert (déployé pour un store) | `shutter`, `awning`, `door`, `window`, `pool_cover`                                                        |
| `set_brightness`                | 0 à 100 %, quelle que soit l'échelle de la lampe  | `light_dimmable`, `light_color`                                                                            |
| `set_setpoint`                  | une température, entre `min` et `max`             | `thermostat`, `pool_heat_pump`                                                                             |
| `set_mode`                      | une des `values`                                  | `thermostat`, `heater` (`comfort`, `eco`…), `vmc` (`off`, `v1`, `v2`)                                      |

Un équipement n'annonce que ce que ses ordres savent faire. Un nombre est arrondi au `step` le plus proche.

La réponse est 200 dans tous les cas, et `result` dit lequel :

| `result`  | Sens                                                                       | Autres champs      |
| --------- | -------------------------------------------------------------------------- | ------------------ |
| `sent`    | Les ordres sont partis                                                     | `orders`           |
| `noop`    | Le portail est déjà là où vous le demandez                                 |                    |
| `refused` | Sowel n'a rien envoyé                                                      | `reason`           |
| `failed`  | Au moins un des `orders` n'est pas passé ; l'appareil a pu agir quand même | `reason`, `orders` |

| `reason`                | Avec      | Quand                                                                                       |
| ----------------------- | --------- | ------------------------------------------------------------------------------------------- |
| `unsupported`           | `refused` | L'équipement n'a pas cette intention                                                        |
| `disabled`              | `refused` | L'équipement est désactivé                                                                  |
| `invalid_value`         | `refused` | `value` manque, n'est pas attendue, n'a pas le bon type ou sort de ce que `intents` déclare |
| `confirmation_required` | `refused` | Ouvrir ce portail demande une confirmation, qu'une intention ne peut pas donner             |
| `state_unknown`         | `refused` | Le portail bouge, ou ses capteurs sont hors ligne, muets ou en désaccord                    |
| `impulse_lock`          | `refused` | Ce portail a reçu une impulsion il y a moins de 60 s                                        |
| `unreachable`           | `failed`  | L'intégration ou l'appareil n'a pas pris l'ordre                                            |
| `invalid_order`         | `failed`  | Le cœur a rejeté l'ordre : les liaisons de l'équipement sont à vérifier                     |

Un ordre qui a échoué parce que son intégration était coupée repart si elle revient dans les 5 minutes, comme tout ordre. Une impulsion de portail, jamais, ni une touche ou un volume de lecteur multimédia (spec 256).

400 si le corps est mal formé (intention inconnue, `value` qui n'est ni un nombre ni un texte), 404 si l'équipement est inconnu.

**Allumer et éteindre** envoient toujours la valeur explicite, jamais `TOGGLE` : `toggle` envoie l'inverse de l'état connu, un état inconnu comptant comme éteint. Une lumière à plusieurs canaux est commandée comme une seule lumière, allumée dès que l'un d'eux l'est ; un canal dont le device est hors ligne ne compte pas, sauf s'ils le sont tous (spec 266).

**Un portail** mû par une seule impulsion ne la reçoit que si son état connu dit qu'elle le fait aller dans le sens demandé : il lui faut donc un capteur d'état. Après une impulsion de n'importe quelle source (tuile, recette, ordre), une autre par une intention attend 60 s. Le verrou commence avec l'ordre, tient si l'envoi échoue et survit à un redémarrage. Un portail dont la commande a ses propres valeurs d'ouverture et de fermeture les reçoit directement.

Un équipement désactivé, ou qui appartient à une annexe, n'annonce aucune intention.

### Actions minutées (spec 174)

« Agis maintenant, reviens en arrière dans N minutes », tenu par le moteur et non plus par une recette. L'action part immédiatement par le chemin d'ordre habituel ; ce que le moteur conserve, c'est **le retour qu'il doit**, et l'instant où il le doit. Il survit à un redémarrage, et une échéance passée pendant l'arrêt est honorée au retour.

| Méthode  | Chemin                                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/equipments/:id/timed-action` | Agit maintenant, revient en arrière à l'échéance. Body : `{ alias, value, revertValue, durationMs }`, ou vide pour armer ce que l'équipement a configuré. Retourne l'action armée, qui porte `stepIndex` et `nextDurationMs` (spec 178). **Spec 178** : avec des paliers `durationStepsMs` configurés, un appui supplémentaire monte au palier suivant, et un appui au-delà du dernier répond `{ "disarmed": true }` — l'échéance est abandonnée et RIEN n'est envoyé. |
| `DELETE` | `/api/v1/equipments/:id/timed-action` | Termine le créneau plus tôt. `?revert=true` envoie le retour tout de suite ; sans ce paramètre, l'échéance est simplement abandonnée. 404 si rien n'est armé.                                                                                                                                                                                                                                                                                                          |

```json
POST /api/v1/equipments/eq-gate/timed-action
{ "alias": "command", "value": "OPEN", "revertValue": "CLOSE", "durationMs": 900000 }

200 OK
{
  "alias": "command",
  "value": "OPEN",
  "revertValue": "CLOSE",
  "expiresAt": "2026-09-01T14:32:00.000Z",
  "armedAt": "2026-09-01T14:17:00.000Z",
  "armedBy": "u-1"
}
```

Les règles à connaître avant d'appeler :

- **Une seule par équipement.** Ré-armer la _même_ action repousse l'échéance et n'envoie rien — « ouvre encore », de la part de quelqu'un qui regarde un portail déjà ouvert, veut dire « laisse-moi plus de temps ». Un alias ou une valeur différents remplacent le créneau et sont envoyés.
- **Un retour fait à la main termine le créneau.** La mesure miroir qui annonce la valeur de retour désarme, et rien ne part à l'échéance.
- **Un retour qui n'a pas pu partir lève une alerte et s'arrête.** Il n'est jamais rejoué : le moteur ne peut pas savoir si un second envoi remettrait l'équipement en place ou agirait une deuxième fois.
- `durationMs` est compris entre 10 s et 24 h. Une action et son retour **peuvent porter la même valeur** : un portail coulissant à impulsion séquentielle s'ouvre et se ferme avec la même commande.
- **Tous les équipements ne peuvent pas être armés.** Il faut l'ordre demandé et une mesure d'état qui lui est liée (l'alias de l'ordre lui-même, ou une mesure en `on_off_state`, `gate_state`, `cover_state`, `lock_state`, `appliance_state`). Sans elle, un retour fait à la main ne pourrait jamais terminer le créneau : l'appel est refusé avec `400 TimedCommandNotEligible`.
- **`value` et `revertValue` suivent la règle des valeurs d'ordre** de `POST /equipments/:id/orders/:alias`, et les deux sont vérifiées à l'armement : un retour que l'ordre refuserait répond 400 à ce moment-là, plutôt que d'échouer à l'échéance.
- **Un corps vide arme la configuration de l'équipement** (`timedCommand`), pour qu'une surface n'ait pas à redire trois valeurs qui ne lui appartiennent pas : `POST /equipments/:id/timed-action` avec `{}`. `409` si rien n'est configuré.
- `GET /equipments` et `GET /equipments/:id` portent `timedAction` pendant le créneau, avec `expiresAt` en ISO-8601, et `timedCommand` quand une commande est configurée.

`PUT /api/v1/equipments/:id` accepte `localProduction` (spec 195, migration `041`) : la puissance négative de ce sous-compteur (puissance seule) est une production locale. Son énergie intégrée garde alors la partie positive en `energy` (la part de la répartition par usage) et écrit la partie négative dans une série `production` distincte, ajoutée au solaire de la maison dans le calcul d'autoconsommation. Refusé en `400 LocalProductionNotApplicable` sur un `main_energy_meter` / un type de production et avec `separateSupply`, vérifié sur l'état résultant, et en `400 LocalProductionNotPowerOnly` sur un compteur qui remonte son propre index d'énergie.

**Batterie domestique** (spec 258). `POST /api/v1/equipments` avec `type: "home_battery"` et `deviceIds` lie une seule puissance : celle d'un compteur parmi les appareils (catégorie `power`), sinon celle de la batterie (`battery_power`). La réponse est 400 quand aucun ne donne de puissance, et 409 quand la maison a déjà une batterie active ou qu'un autre équipement lit le compteur. La puissance d'un compteur est liée sous `battery_power`, avec cette catégorie. `invertDirection`, là et dans `PUT`, retourne le signe de la puissance dans tout ce que l'API renvoie ; l'appareil garde le sien. Lier le compteur de la batterie à un autre équipement, ou l'inverse, répond aussi 409. Le compteur d'énergie de l'appareil compte comme le compteur quand il n'a pas d'autre puissance ; sur une pince à plusieurs puissances, chacune est jugée seule.

`PUT /api/v1/equipments/:id` accepte `family` (spec 208, migration `045`) : `lighting`, `openings`, `climate`, `water`, `energy`, `sensors`, ou `null` pour l'effacer. Seul un `switch` en porte une (une prise qui alimente un radiateur est `climate`) ; une famille non nulle sur tout autre type résultant est refusée en `400 FamilyNotApplicable`, et un switch retypé la perd. `GET` ne la renvoie que si elle est posée.

`PUT /api/v1/equipments/:id` accepte `cameraNotify` (spec 251, migration `056`) : `{ kinds?, throttleMs? }` pour prévenir chaque appareil abonné de ce que détecte une caméra, ou `null` pour arrêter. `kinds` se prend parmi `person`, `animal`, `vehicle`, `movement`, `throttleMs` (0 à 24 h) compte à part pour chaque type ; un champ absent prend sa valeur par défaut, tous les types que la caméra signale et cinq minutes. Refusé en `400` sur un autre type, sur une caméra qui ne signale aucune détection, ou aucun de ces types. `GET` le renvoie quand il est posé, et `cameraDetection` sur une caméra qui sait détecter : ses `kinds` et sa dernière détection `last` (`{ value, at }` ou `null`).

`PUT /api/v1/equipments/:id` accepte `trackOrderOutcome` (`true` / `false`, ou `null` pour le défaut du type : actif sur `gate` et `door`, inactif sur `shutter`, `awning` et `window` ; spec 188 O10, migration `038`). Il accepte `type`. Le serveur vérifie que le type existe, et refuse ce que la création refuse (spec 267) : 409 pour un second compteur principal ou de production, 400 ou 409 pour une batterie domestique sans puissance ou sur un compteur déjà utilisé. Le formulaire d'édition ne propose un changement qu'entre `shutter`, `awning`, `door` et `window` (specs 190 et 257), dont les liaisons restent valides. Les données agrégées de zone portent `doorsOpen` / `doorsTotal` pour les équipements `door` (spec 190) et `windowsOpen` / `windowsTotal` pour les équipements `window` (spec 257).

`PUT /api/v1/equipments/:id` accepte `timedCommand` et le valide contre les liaisons de l'équipement : une configuration qui nomme un ordre absent est refusée là où elle est écrite, pas là où elle serait déclenchée.

```json
PUT /api/v1/equipments/eq-gate
{ "timedCommand": { "alias": "command", "value": null, "revertValue": null, "durationMs": 900000 } }
```

`null` l'efface. Une clé absente laisse la configuration en place.

### Data Bindings

| Method   | Path                                              | Description                                                                                                                                                                                              |
| -------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/equipments/:id/data-bindings`            | Ajoute un DataBinding. Body : `{ deviceDataId, alias }`.                                                                                                                                                 |
| `PATCH`  | `/api/v1/equipments/:id/data-bindings/:bindingId` | Dit ce que mesure une température ou une humidité (spec 245). Body : `{ category }`, une catégorie du même genre, ou `null` pour la valeur par défaut. Retourne 204 ; 400 pour un autre genre de mesure. |
| `DELETE` | `/api/v1/equipments/:id/data-bindings/:bindingId` | Supprime un DataBinding. Retourne 204.                                                                                                                                                                   |

### Order Bindings

| Method   | Path                                               | Description                                                                                                   |
| -------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/equipments/:id/order-bindings`            | Ajoute un OrderBinding. Body : `{ deviceOrderId, alias }`. 409 si le device est en mesures seules (spec 263). |
| `DELETE` | `/api/v1/equipments/:id/order-bindings/:bindingId` | Supprime un OrderBinding. Retourne 204.                                                                       |

---

### Images des caméras (spec 133)

Un plugin caméra donne à Sowel l'adresse de l'image (`camera_snapshot_url`) et du direct (`camera_stream_url`). Sowel va les chercher lui-même et renvoie le contenu au client connecté.

L'adresse ne quitte jamais le serveur, quel que soit le rôle : chez certains fabricants, elle suffit pour voir l'image. Partout où l'API ou le WebSocket porte l'une de ces deux valeurs, le client lit `"[private]"` à la place. Une valeur absente reste `null` : un client sait donc toujours si la caméra a une image à proposer.

| Méthode | Chemin                                                 | Description                                                                                                                                                                                                                                                                                               |
| ------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/api/v1/equipments/:id/camera/snapshot`               | Dernière image, dans le format envoyé par la caméra. `width` (480 ou 960) demande une vignette JPEG ; quand elle ne peut pas être faite, l'image entière est envoyée. `maxAge` (0 à 60 secondes, 0 par défaut) accepte une image que Sowel a déjà ; `X-Picture-Age` donne son âge en secondes (spec 253). |
| `GET`   | `/api/v1/equipments/:id/camera/stream`                 | Direct. Un manifeste HLS est réécrit pour que ses segments passent par la route suivante ; les autres formats sont transmis tels quels.                                                                                                                                                                   |
| `GET`   | `/api/v1/equipments/:id/camera/stream/segment?u=<ref>` | Segment ou sous-manifeste. `u` est la référence opaque écrite dans le manifeste : 400 pour toute autre valeur, ou pour une référence d'avant un redémarrage de Sowel. 403 si elle ne mène pas à la même origine que `camera_stream_url`.                                                                  |

`404` si l'équipement n'existe pas ou si la donnée n'y est pas liée, `400` si ce n'est pas une caméra, `409` si elle est hors ligne ou n'a pas encore d'adresse, `502` si l'image n'a pas pu être récupérée.

### Les liaisons sans rien derrière (spec 265)

Une entrée de `dataBindings[]` ou de `orderBindings[]` porte `missing` quand ce à quoi elle est liée n'est plus annoncé :

- `"device"` : l'intégration n'annonce plus le device. Il est `offline`, et un ordre vers lui échoue avec `Device "…" is no longer announced by its integration`. Il lève l'alarme d'un device hors ligne, et n'est jamais renvoyé à son retour.
- `"key"` : le device n'annonce plus cette valeur ou cet ordre depuis un jour, et la valeur n'est pas arrivée depuis. La liaison marche comme avant : une valeur qui arrive est prise, un ordre est envoyé.

Le champ est absent le reste du temps.

### Une lampe sur plusieurs modules (spec 266)

`POST /equipments/:id/orders/:alias` pilote la seule liaison qu'il nomme. Pour commander en entier une lampe liée à plusieurs modules, envoyez une intention (`turn_on`, `turn_off`, `toggle`) ou un ordre de zone, ou un ordre par liaison de catégorie `toggle_power`, comme le fait l'interface.

Une entrée de l'`orderBindings[]` d'une lampe porte `ofPlug: true` quand c'est le relais d'une prise qui mesure la lampe : un device qui mesure sans varier ni changer de couleur, à côté d'un autre qui varie ou change de couleur, ou d'un relais qui ne mesure rien. L'interface et les helpers de recettes ne la comptent pas comme un module. Quand c'est le premier ordre `toggle_power` de la lampe, ils envoient cet ordre seul, comme pour une lampe à un device. Les ordres de zone et les intentions la pilotent dans tous les cas. Le champ est absent le reste du temps.

Une entrée de `dataBindings[]` de catégorie `on_off_state` porte `ofMeter: true`, et vient après les autres, quand son device est en mesures seules (spec 263) et qu'un autre device commande l'équipement et dit s'il est allumé : ce n'est pas l'état de l'équipement. L'alias ne change pas. Pour savoir si un équipement est allumé, prenez la première entrée de cette catégorie, pas celle nommée `state`. Le champ est absent le reste du temps.

`allLightsBrightness` prend sa valeur sur l'échelle du premier variateur de chaque lampe. Les autres variateurs de la lampe reçoivent la même proportion de la leur.

### Le rôle submeter (`?role=submeter`)

`GET /api/v1/equipments?role=submeter` renvoie les sous-compteurs de consommation, ordonnés pinces d'abord, puis relais mesurants, puis autres charges mesurées, chaque groupe par nom : un client à capacité fixe qui tronque la liste garde ainsi les compteurs qui comptent. `?type=energy_meter` est honoré comme le même rôle, pour les firmwares plus anciens de l'afficheur d'énergie.

Chaque entrée porte un champ supplémentaire, que seuls ce rôle et la [batterie domestique](#la-mesure-de-la-batterie-domestique) ont :

| Champ                 | Signification                                                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `powerReadingCurrent` | `true` quand la mesure `power` peut être affichée comme une mesure en direct, `false` quand elle ne le peut pas (mesure plus ancienne que son budget de fraîcheur, ou équipement hors-ligne), `null` quand il n'y a pas de mesure `power` numérique à juger. |

Un client doit le consulter avant de dessiner un segment. Une mesure hors budget est un reliquat, pas une mesure, et l'erreur est silencieuse : un `0 W` périmé ressemble exactement à un appareil éteint. Le budget est le `freshnessBudgetMs` de la liaison elle-même, dérivé de la cadence à laquelle cette source remonte (spec 175) : un compteur est ainsi jugé sur son propre comportement, et non sur une constante choisie pour son type d'équipement (issues #744, #832 et #883).

Les liaisons de catégorie `power` portent ce `freshnessBudgetMs: number` sur toutes les routes équipements, pas seulement sur ce rôle : c'est l'âge maximal auquel cette mesure peut encore être affichée comme une mesure en direct. Il vaut `clamp(2,5 x cadence, 120 s, 30 min)`, la cadence étant l'intervalle médian entre les arrivées récentes, ou à défaut l'intervalle d'interrogation déclaré par l'intégration. Un compteur qui remonte à 1 Hz porte donc 120 000, un connecteur cloud sur un cycle de 300 s porte 750 000. Le champ est absent quand le moteur n'a pas pu le résoudre (source muette depuis le dernier redémarrage, sur une intégration qui ne déclare aucun intervalle) : un client doit alors retomber sur 10 minutes, jamais considérer la mesure comme sans limite.

Les équipements hors-ligne restent dans la liste volontairement, pour qu'un client puisse afficher une ligne « hors-ligne depuis », et ils répondent `false` : leur dernière mesure n'est pas une mesure en direct, si récente soit-elle.

Le verdict vient de `classifyPowerReading` dans `src/shared/reading-freshness.ts`, et la décomposition Live de l'UI web appelle la même fonction : les deux surfaces ne peuvent pas répondre différemment à propos d'un même appareil.

### La mesure de la batterie domestique

Dans `GET /api/v1/equipments`, avec ou sans `?type=home_battery`, un équipement `home_battery` (spec 258) porte aussi `powerReadingCurrent`. Aucun autre équipement ne l'a, et `GET /api/v1/equipments/:id` ne le donne pas. Il juge la liaison de catégorie `battery_power`, quel que soit l'appareil d'où vient la puissance. Lue à 9 h 20 UTC, la batterie de cet exemple se tait depuis huit minutes :

| Valeur  | Signification                                                                                                                                                                                                               |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `true`  | La puissance peut être affichée comme une mesure en direct.                                                                                                                                                                 |
| `false` | Elle ne le peut pas : plus ancienne que le `freshnessBudgetMs` de sa liaison, sans date, datée dans le futur, lue sur un appareil hors-ligne, contredite par les autres compteurs, ou au-delà de 100 kW, qui est un défaut. |
| `null`  | La batterie n'a pas de mesure de puissance numérique, quel que soit son statut.                                                                                                                                             |

```json
{
  "id": "3f0c…",
  "type": "home_battery",
  "status": "online",
  "dataBindings": [
    {
      "alias": "battery_power",
      "category": "battery_power",
      "value": 1850,
      "lastUpdated": "2026-12-28T09:12:04Z",
      "freshnessBudgetMs": 120000
    }
  ],
  "powerReadingCurrent": false
}
```

Un client qui calcule la consommation de la maison doit laisser la batterie de côté quand la valeur n'est pas `true`, comme le fait la page Live. Une batterie au repos qui répète `0 W` est à jour ; une batterie qui s'est tue à `0 W` ne l'est pas. Quand la puissance vient d'un compteur séparé, c'est lui seul qui décide : hors-ligne, il donne `false` alors que l'équipement n'est que `degraded` ; tant qu'il répond, la valeur reste `true` même si l'appareil de la batterie est hors-ligne, et seul le niveau est perdu.

Les liaisons d'un `home_battery` disent pourquoi, sur toutes les routes équipements, et seulement dans ce cas :

| Champ                 | Signification                                                                                                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deviceOffline: true` | L'appareil d'où vient cette mesure est hors-ligne.                                                                                                                                                                           |
| `contradicted: true`  | Sur la puissance : les autres compteurs disent qu'elle est fausse (`HomeBatteryWatch`), que l'arbitre de surplus soit activé ou non. Elle ne compte alors plus nulle part.                                                   |
| `suspect: true`       | Sur la puissance : elle n'a pas bougé depuis une heure et un compteur de production est muet ou bloqué, donc rien ne prouve qu'elle est fausse. Seul l'arbitre de surplus s'en passe : `powerReadingCurrent` reste à `true`. |

L'événement WebSocket `equipment.home_battery.changed` (`equipmentId`) dit que l'un des deux premiers a changé : relisez l'équipement.

La règle est `readHomeBattery` dans `src/shared/home-battery-contract.ts`, lue aussi par la page Live, l'arbitre de surplus et l'énergie enregistrée. Ces deux derniers diffèrent sur un point : ils gardent la dernière puissance d'un appareil hors-ligne deux minutes au plus.

## Zones

| Method   | Path                                 | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/zones`                      | Liste toutes les zones en arborescence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`    | `/api/v1/zones/:id`                  | Récupère une zone avec ses enfants.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST`   | `/api/v1/zones`                      | Crée une zone. Body : `{ name, parentId?, icon?, description?, displayOrder? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUT`    | `/api/v1/zones/:id`                  | Met à jour une zone. Body : `{ name?, parentId?, icon?, description?, displayOrder? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `DELETE` | `/api/v1/zones/:id`                  | Supprime une zone. Retourne 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUT`    | `/api/v1/zones/reorder`              | Réordonne des zones de même niveau. Body : `{ parentId, orderedIds }`. Retourne 204.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET`    | `/api/v1/zones/aggregation`          | Récupère les données agrégées de toutes les zones (température, mouvement, lightsOn, etc.).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST`   | `/api/v1/zones/:id/orders/:orderKey` | Exécute un ordre au niveau zone (par ex. `allLightsOff`, `allShuttersClose`, `allWindowsClose`, `allHeatersMode`). `allWindowsOpen` / `allWindowsStop` / `allWindowsClose` n'atteignent que les équipements `window`, jamais les volets (spec 257). Body : `{ value? }`, qui suit la règle des valeurs d'ordre de `POST /equipments/:id/orders/:alias` ; une valeur refusée compte comme une erreur pour l'équipement concerné. `allHeatersMode` prend un mode de radiateur (`comfort`, `comfort_minus_1`, `comfort_minus_2`, `eco`, `frost_protection`, `off`) ; toute autre valeur répond 400 et rien n'est envoyé. |

---

## Modes

| Method   | Path                                      | Description                                                                                                 |
| -------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/modes`                           | Liste tous les modes avec détails.                                                                          |
| `GET`    | `/api/v1/modes/:id`                       | Récupère un mode avec impacts et état.                                                                      |
| `POST`   | `/api/v1/modes`                           | Crée un mode. Body : `{ name, icon?, description?, group? }`.                                               |
| `PUT`    | `/api/v1/modes/:id`                       | Met à jour un mode. Body : `{ name?, icon?, description?, group? }` (`group: null` ou `""` sort du groupe). |
| `DELETE` | `/api/v1/modes/:id`                       | Supprime un mode. Retourne 204.                                                                             |
| `POST`   | `/api/v1/modes/:id/activate`              | Active le mode.                                                                                             |
| `POST`   | `/api/v1/modes/:id/deactivate`            | Désactive le mode.                                                                                          |
| `POST`   | `/api/v1/modes/:id/apply-to-zone/:zoneId` | Applique les impacts du mode à une zone spécifique.                                                         |

### Zone Mode Impacts

| Method   | Path                                 | Description                                                                         |
| -------- | ------------------------------------ | ----------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/zones/:zoneId/mode-impacts` | Récupère les impacts de mode d'une zone.                                            |
| `PUT`    | `/api/v1/modes/:id/impacts/:zoneId`  | Définit les actions d'impact de zone. Body : `{ actions: ZoneModeImpactAction[] }`. |
| `DELETE` | `/api/v1/modes/:id/impacts/:zoneId`  | Supprime un impact de zone. Retourne 204.                                           |

### Mode Triggers

| Method | Path                         | Description                                              |
| ------ | ---------------------------- | -------------------------------------------------------- |
| `GET`  | `/api/v1/modes/:id/triggers` | Récupère les liaisons de bouton qui déclenchent ce mode. |

---

## Calendar

| Method   | Path                                  | Description                                                     |
| -------- | ------------------------------------- | --------------------------------------------------------------- |
| `GET`    | `/api/v1/calendar/profiles`           | Liste tous les profils de calendrier.                           |
| `GET`    | `/api/v1/calendar/active`             | Récupère le profil actif et ses créneaux.                       |
| `PUT`    | `/api/v1/calendar/active`             | Définit le profil actif. Body : `{ profileId }`.                |
| `GET`    | `/api/v1/calendar/profiles/:id/slots` | Liste les créneaux d'un profil.                                 |
| `POST`   | `/api/v1/calendar/profiles/:id/slots` | Ajoute un créneau. Body : `{ days, time, modeActions }`.        |
| `PUT`    | `/api/v1/calendar/slots/:slotId`      | Met à jour un créneau. Body : `{ days?, time?, modeActions? }`. |
| `DELETE` | `/api/v1/calendar/slots/:slotId`      | Supprime un créneau. Retourne 204.                              |

---

## Recipes

### Recipe Definitions

| Method | Path                        | Description                                              |
| ------ | --------------------------- | -------------------------------------------------------- |
| `GET`  | `/api/v1/recipes`           | Liste les définitions de recettes disponibles (modèles). |
| `GET`  | `/api/v1/recipes/:recipeId` | Récupère une définition de recette avec slots et i18n.   |

Une définition porte `icon` (un nom Lucide) quand le manifeste de son paquet en déclare un (spec 198) ; la clé est absente sinon.

### Recipe Instances

| Method   | Path                                   | Description                                                                                                                                                                                      |
| -------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/v1/recipe-instances`             | Liste toutes les instances de recettes actives.                                                                                                                                                  |
| `POST`   | `/api/v1/recipe-instances`             | Crée une instance. Body : `{ recipeId, params }`.                                                                                                                                                |
| `PUT`    | `/api/v1/recipe-instances/:id`         | Met à jour les params de l'instance. Body : `{ params }`.                                                                                                                                        |
| `DELETE` | `/api/v1/recipe-instances/:id`         | Arrête et supprime l'instance. Retourne 204.                                                                                                                                                     |
| `POST`   | `/api/v1/recipe-instances/:id/enable`  | Active une instance désactivée.                                                                                                                                                                  |
| `POST`   | `/api/v1/recipe-instances/:id/disable` | Désactive (met en pause) une instance en cours.                                                                                                                                                  |
| `POST`   | `/api/v1/recipe-instances/:id/actions` | Envoie une action à une recette en cours. Body : `{ action, payload? }`. Ouvert aux utilisateurs `standard` (liste autorisée, #1211) ; les autres routes d'instance restent réservées à l'admin. |
| `GET`    | `/api/v1/recipe-instances/:id/log`     | Récupère le journal d'exécution. Query : `?limit=50`.                                                                                                                                            |

---

## Dashboard

| Method   | Path                              | Description                                                                                         |
| -------- | --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/dashboard/widgets`       | Liste tous les widgets du tableau de bord, ordonnés par display order.                              |
| `POST`   | `/api/v1/dashboard/widgets`       | Crée un widget (admin). Body : `{ type, equipmentId?, zoneId?, family?, label?, icon? }`.           |
| `PATCH`  | `/api/v1/dashboard/widgets/:id`   | Met à jour le label, l'icône ou la config d'un widget (admin). Body : `{ label?, icon?, config? }`. |
| `DELETE` | `/api/v1/dashboard/widgets/:id`   | Supprime un widget (admin). Retourne 204.                                                           |
| `PUT`    | `/api/v1/dashboard/widgets/order` | Réordonne les widgets (admin). Body : `{ order: string[] }`.                                        |

Les bodies des widgets sont validés par schéma (issue #597). `type` vaut `"equipment"` ou `"zone"`, et détermine le reste : `equipmentId` pour le premier, `zoneId` plus `family` (parmi `lights`, `shutters`, `awnings`, `windows`, `heating`, `sensors`) pour le second. Un body malformé répond `400 { "error": "..." }`.

Deux points qui ne vont pas de soi :

- Un équipement ou une zone référencés qui n'existent pas répondent **400**, pas 404. C'est le statut que cette route a toujours renvoyé, et la conversion ne l'a pas renuméroté.
- Les champs inconnus dans le body sont ignorés, pas rejetés.
- `label` et `icon` acceptent une chaîne ou `null` ; `config` est un objet quelconque, et `null` l'efface. Un `PATCH` sans body du tout est un no-op qui renvoie le widget inchangé.

Deux entrées auparavant acceptées répondent désormais 400. Les deux étaient des échecs silencieux plutôt que des fonctionnalités : un `label` non textuel était stocké tel quel, et `PUT /order` acceptait n'importe quel tableau, si bien que `{ "order": [1, 2] }` ne correspondait à aucune ligne et répondait `{ "ok": true }` sans rien avoir réordonné.

---

## Charts

| Method   | Path                 | Description                                           |
| -------- | -------------------- | ----------------------------------------------------- |
| `GET`    | `/api/v1/charts`     | Liste les configurations de graphiques sauvegardées.  |
| `GET`    | `/api/v1/charts/:id` | Récupère une configuration de graphique.              |
| `POST`   | `/api/v1/charts`     | Crée un graphique. Body : `{ name, config }`.         |
| `PUT`    | `/api/v1/charts/:id` | Met à jour un graphique. Body : `{ name?, config? }`. |
| `DELETE` | `/api/v1/charts/:id` | Supprime un graphique. Retourne 204.                  |

---

## Energy

| Method   | Path                                                   | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/v1/energy/status`                                | Statut du module énergie (disponibilité, sources, `tariffConfigured`). Spec 123 : `tariffConfigured` vaut `true` ssi au moins un de `prices.hp` / `prices.hc` est > 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`    | `/api/v1/energy/history`                               | Interroge l'historique d'énergie. Query : `?period=day&date=2026-01-15`. Périodes : `day` (un point par heure : 24, ou 23 et 25 les jours où l'heure change), `week`, `month`, `year`. Retourne la ventilation HP/HC et les données de production. **Spec 123** : chaque point et les totaux portent aussi `cost_hp` / `cost_hc` / `cost_total` (€, 4 décimales), calculés au moment de la requête à partir des `TariffPrices` courants. Coût par point = consommation brute × prix ; coût des totaux = consommation côté réseau (autoconso soustraite) × prix. Si aucun tarif n'est configuré, tous les champs de coût valent 0. **Spec 195** : `prod` additionne aussi la série `production` de chaque sous-compteur (écrite seulement tant qu'il est marqué `localProduction`, conservée après ; déjà comprise dans `autoconso` / `injection`). **Spec 258** : un intervalle mesuré avec une batterie domestique porte aussi `battery_to_house` (Wh donnés par la batterie à la maison), `battery_charged` (Wh qui l'ont chargée, soleil et réseau), `battery_from_grid` (la part achetée), `grid_hp` / `grid_hc` (l'import mesuré) et `cost_grid_hp` / `cost_grid_hc` (ses €), les deux parts par tarif (`battery_to_house_hp` / `_hc`, `battery_from_grid_hp` / `_hc` : les champs ci-dessus en sont les sommes) et leur prix, `cost_battery_to_house` et `cost_battery_from_grid` (€) ; les totaux portent `total_battery_to_house`, `total_battery_from_grid` et sa part dans `total_hp` et `total_hc`, `total_battery_from_grid_hp` / `_hc`. `total_hp` / `total_hc` et le coût des totaux sont alors l'import mesuré : la consommation moins `autoconso` n'est donc plus ce qui a été acheté. Ces champs sont absents, et non à 0, d'un intervalle ou d'une période sans batterie.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GET`    | `/api/v1/energy/by-usage`                              | Séries temporelles de consommation par sous-compteur pour les mêmes buckets de période que `/energy/history`. Query : `?period=day&date=2026-01-15`. Retourne une série par sous-compteur `energy_meter` plus un résidu `other` (`max(0, total - Σ submeters)`) et les totaux par équipement. **Spec 123** : chaque `SubmeterSeries` porte un `cost` (€) et `totals` ajoute `costByEquipment` / `otherCost` / `totalCost` (€). **Spec 202** : les coûts sont valorisés point par point, chaque intervalle au prix moyen €/kWh du compteur principal sur cet intervalle (`cost_total / ((hp + hc) / 1000)` du point `/energy/history` correspondant) : un compteur qui ne tourne qu'en heures creuses coûte donc le prix des heures creuses ; `totalCost` est la somme des coûts des points du compteur principal. Avant la spec 202, un seul taux moyen sur la période était appliqué à toutes les séries. Sans compteur principal ou sans consommation, tous les champs de coût valent 0. **Spec 179** : un équipement marqué `separateSupply` (via `PUT /api/v1/equipments/:id`) quitte `submeters`, Σ, `other` et tous les champs de coût, et revient dans un `separateSupply: SubmeterSeries[]` optionnel — séries brutes, `cost` figé à 0, clé omise quand aucun équipement ne porte le drapeau. **Spec 196** : chaque série porte aussi `colorIndex` (entier), sa place dans la palette de huit couleurs de séries (`colorIndex % 8`) : triée par id dans `submeters`, puis à la suite dans `separateSupply`. `color` ne change pas : le même hex qu'avant la spec 196, au même index (`#60A5FA`, `#34D399`, `#F87171`, `#A78BFA`, `#22D3EE`, `#FB7185`, `#FBBF24`, `#818CF8`) ; l'interface Sowel peint à partir de `colorIndex`, pour que la couleur suive le thème.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET`    | `/api/v1/energy/bilan`                                 | **Spec 200** : le Bilan énergie en une lecture. Query : `?period=day\|month\|year&date=2026-11-10` (400 sur une autre période, 404 sans compteur principal, 503 sans InfluxDB). Retourne `bill` (`total`, `hp`, `hc` : les € côté réseau des totaux de `/energy/history`), `avoided` (€ qu'aurait coûté le solaire autoconsommé, chaque point au prix moyen de ce point) et `selfConsumedWh` ; `points[]` avec `paidHp`, `paidHc`, `avoided` par bucket (vue année : `previousYearBill`, null si ce mois n'est pas couvert) ; `comparison` (`days` : facture moyenne des 7 jours précédents qui ont des données ; `month` : `projectedBill` dès le 3e jour du mois en cours et `previousYearBill` ; `year` : les mois entièrement écoulés avec des données tous les jours sauf deux au plus, les deux années, `months` en `YYYY-MM`, `bill`, `previousYearBill`), ou null ; `usage[]` (`id`, null pour Autres, `name`, `colorIndex`, `wh`, `paid`, `avoided`, triés par `paid` ; chaque compteur réparti par point) ; `arbiter` (`enabled`, `since`, `measured` : `none`/`partial`/`full`, `solarWh`, `avoided`, `loads[]`) ; `tariffConfigured`, `prices` (**spec 202** : ceux en vigueur le dernier jour de la période, aujourd'hui pour une période en cours), `hasProduction`. **Spec 202** : `arbiter.avoided` est valorisé à la lecture à partir des Wh comptés en heures pleines et en heures creuses, aux prix en vigueur le jour de chaque ligne ; ce qui a été compté en euros avant la migration 044 est ajouté tel quel. **Spec 205** : `fee` (`total` en € non arrondi, `days` comptés du début de la période au plus tôt de sa fin et d'aujourd'hui, `daysWithoutFee`, `kva` du dernier jour compté), chaque jour au `fixedFeeYear` de sa version divisé par la longueur de son année ; null en vue jour, pour une période à venir, et quand aucun jour compté n'a d'abonnement. `priceSpans[]` (`from`, `to` en `YYYY-MM-DD`, `hp`, `hc`, `fixedFeeYear`, `kva`) : les versions en vigueur sur la période, de la plus ancienne à la plus récente, bornées à la période. **Spec 207** : `energy` (`gridHpWh`, `gridHcWh` : les Wh achetés au réseau, les `total_hp` / `total_hc` de `/energy/history` ; `solarWh` : le solaire autoconsommé, chaque point borné à sa consommation ; `consumedWh` : réseau plus `solarWh`), et chaque `comparison` porte les Wh réseau de ses montants en € : `days` `averageGridWh` (mêmes jours que `averageBill`), `month` `projectedGridWh` (même rythme, null avec `projectedBill`) et `previousYearGridWh` (null avec `previousYearBill`) et `comparable` (les deux mois ont des données tous les jours sauf deux au plus, la règle de la vue année), `year` `gridWh` et `previousYearGridWh` (mêmes mois). **Spec 258** : avec une batterie domestique, `batteryAvoided` (€ qu'elle a fait économiser, moins ce qu'a coûté sa charge depuis le réseau, donc parfois négatif), `points[].batteryAvoided`, `energy.batteryWh` et `energy.batteryFromGridWh` (la part des Wh réseau qui l'a chargée, hors de `consumedWh`), répartie par tarif dans `energy.batteryFromGridHpWh` / `batteryFromGridHcWh` : `gridHpWh` moins la première est ce que la maison a pris au réseau en heures pleines. `bill.total + avoided + batteryAvoided` est la valeur de ce que la maison a utilisé. Dans `usage[]`, `avoided` couvre le soleil et la batterie, et la charge achetée au réseau n'appartient à aucune ligne. Absents sans batterie. |
| `GET`    | `/api/v1/settings/energy/tariff`                       | Récupère la configuration tarifaire : `schedules` (plages HP/HC) et `prices`. **Spec 202** : `prices` sont ceux de la version tarifaire en vigueur aujourd'hui. **Spec 204** : `summer` (`{ from, to, schedules }`) quand un planning saisonnier est enregistré ; `schedules` est alors celui de l'hiver. Réservé aux administrateurs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `PUT`    | `/api/v1/settings/energy/tariff`                       | Met à jour les plages HP/HC. Body : `{ schedules, summer?, prices? }`. **Spec 204** : le body est le planning entier, donc un body sans `summer` enregistre un seul planning pour toute l'année. `summer.schedules` est obligatoire, `summer.from` et `summer.to` (premier et dernier jour de l'été, `MM-DD`, inclus) valent `04-01` et `10-31` par défaut ; `from` après `to` répond `400`. **Spec 202** : `prices` est optionnel ; s'il est envoyé, il modifie sur place la version en vigueur aujourd'hui (ou crée la première), comme cette route l'a toujours fait.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET`    | `/api/v1/settings/energy/tariff/versions`              | **Spec 202** : les versions de prix datées, de la plus ancienne à la plus récente : `id`, `startDate` (date locale `YYYY-MM-DD`, `null` pour la première version, ouverte vers le passé), `prices` (`hp`, `hc`, €/kWh TTC), `fixedFeeYear` (€/an, nullable), `kva` (nullable), `origin` (`migration`, `manual`), `createdAt`, `updatedAt`. Réservé aux administrateurs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST`   | `/api/v1/settings/energy/tariff/versions`              | **Spec 202** : ajoute une version. Body : `{ startDate, prices: { hp, hc }, fixedFeeYear?, kva? }`. La toute première version créée est enregistrée sans date de début. `201` avec la version ; `400` pour une date qui n'est pas un jour réel `YYYY-MM-DD`, un prix hors de 0 à 5 €/kWh, un abonnement négatif ou une puissance qui n'est pas supérieure à 0 ; `409` quand une version commence déjà à cette date.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `PUT`    | `/api/v1/settings/energy/tariff/versions/:id`          | **Spec 202** : modifie une version (même body). Un `startDate`, `fixedFeeYear` ou `kva` omis garde sa valeur enregistrée ; `null` efface l'abonnement ou la puissance. La version sans date de début n'en reçoit pas. `404`, `400`, `409` comme ci-dessus.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `DELETE` | `/api/v1/settings/energy/tariff/versions/:id`          | **Spec 202** : supprime une version datée. **Spec 203** : la date d'une version issue du fichier de prix (`origin` `file:…`) est mise de côté, pour que la lecture suivante ne la repropose pas. `409` pour la version sans date de début, `404` si elle est inconnue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `GET`    | `/api/v1/settings/energy/contract`                     | **Spec 202** : le contrat en cours : `supplier` (`edf-tarif-bleu`, `other`), `contractType` (`hphc`, `base`), `kva` (nullable), `autoUpdate` (**spec 203** : suivre le fichier de prix ; toujours `false` pour `other`). Avant tout enregistrement : `other`, `hphc` si les plages comptent une heure creuse (`base` sinon), la puissance de la dernière version. Réservé aux administrateurs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `PUT`    | `/api/v1/settings/energy/contract`                     | **Spec 202** : enregistre le contrat (`supplier`, `contractType` et `kva` requis, `kva` supérieur à 0 ou `null` ; `autoUpdate` optionnel, `true` par défaut pour un fournisseur du fichier de prix). Le renvoie. **Spec 203** : une lecture du fichier de prix est lancée en arrière-plan. Il ne valorise rien : c'est ce sur quoi une source de prix fera sa correspondance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET`    | `/api/v1/settings/energy/price-file`                   | **Spec 203** : où en est la lecture quotidienne du fichier de prix de l'électricité : `following` (le fournisseur du contrat est dans le fichier, `autoUpdate` est actif, une puissance est renseignée), `lastCheckAt`, `lastSuccessAt`, `error` (pourquoi la dernière lecture a échoué, ou `null`), `latestStartDate` (dernier prix du fichier pour le contrat), `noPriceForContract`, `pending[]` (prix en attente de confirmation, du plus récent au plus ancien : `contractType`, `kva`, `startDate`, `hp`, `hc`, `fixedFeeYear`), `dismissedCount`. Réservé aux administrateurs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST`   | `/api/v1/settings/energy/price-file/check`             | **Spec 203** : lit le fichier de prix maintenant. Une période publiée depuis la dernière lecture, qui suit les versions existantes et fait varier le prix HP de moins de 30 %, est ajoutée d'elle-même (`origin: "file:<fournisseur>"`) ; tout autre nouveau prix est retenu dans `pending`. Renvoie l'état. Une lecture qui échoue ne change rien.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST`   | `/api/v1/settings/energy/price-file/apply`             | **Spec 203** : ajoute des prix retenus. Body : `{ startDates: string[] }`. Renvoie `{ created: TariffVersion[], status }`. `400` quand une date n'est pas en attente ; rien n'est alors créé.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST`   | `/api/v1/settings/energy/price-file/dismiss`           | **Spec 203** : met de côté des prix retenus pour ce contrat. Body : `{ startDates: string[] }`. Renvoie l'état.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST`   | `/api/v1/settings/energy/price-file/restore-dismissed` | **Spec 203** : propose de nouveau les prix mis de côté pour le contrat en cours. Renvoie l'état.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `GET`    | `/api/v1/energy/arbiter`                               | État de l'arbitre de surplus. `loads[]` : une entrée par charge pilotable avec `state` (`granted` / `granted-idle` / `pending` / `unmanaged` / `suspended` / `idle`), `watts`, `needW` et `shortfallW`, plus `engageAtIso` pendant la tenue avant octroi, et `modulation` / `budgetW` pour une charge qui suit un budget (spec 185). À côté : `enabled`, `state` (`degraded` quand le compteur principal, ou la batterie domestique s'il y en a une, est muet), `availableSurplusW` (**spec 258** : puissance de la batterie moins puissance du réseau, égal à l'export sans batterie), `battery` (**spec 258** : `null` sans batterie domestique, sinon `{ equipmentId, name, rank, powerW, level, fresh, contradicted }` ; `rank` est sa ligne parmi les charges pilotables, à partir de 1, `powerW` est positif en charge, `powerW` et `level` valent `null` quand ils sont inconnus, `contradicted` est vrai quand les autres compteurs contredisent sa puissance, qui ne compte alors plus (`fresh` est faux) ; la batterie n'est jamais dans `loads`), `productionDetected`, `dormant`, `engageMarginW`, `engageHoldS`, `journal`, `surplusSeries`. `grants`, `pending`, `suspensions` et `idle` sont **dépréciés**, remplacés par `loads`. Tout utilisateur authentifié.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `GET`    | `/api/v1/energy/arbiter/metrics`                       | **Spec 158** : métriques quotidiennes de l'arbitre sur `?from=YYYY-MM-DD&to=YYYY-MM-DD` (bornes incluses, 30 derniers jours par défaut, 400 jours au plus). Retourne `{ from, to, home[], loads[], estimates[] }`. Par charge et par jour local : `grants`, `revokes`, `shortCycles`, `grantedS`, `pendingS`, `unmanagedS`, `suspendedS`. Par jour pour la maison : `exportWh`, `importWh`, `waitingExportWh` (export pendant qu'une charge le demandait), `idleClaimableExportWh` (export pendant qu'une charge reportable était au repos), `samples`. **Spec 258** : avec une batterie domestique, `exportWh` et `importWh` sont les deux moitiés du solde (puissance de la batterie moins puissance du réseau), donc une charge compte comme export et une décharge comme import, et ce que la batterie chargeait n'entre pas dans `waitingExportWh` ni `idleClaimableExportWh` pour une charge placée au-dessous d'elle. Tout utilisateur authentifié.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`PUT /api/v1/settings/energy/tariff` est validé par schéma (issue #597). `schedules[].days` sont des entiers de 0 à 6, `schedules[].slots[]` exigent un `start` et un `end` non vides plus un `tariff` valant `hp` ou `hc`, et `prices`, quand il est présent (la spec 202 l'a rendu optionnel), porte des `hp` et `hc` numériques de 0 à 5. `summer` (spec 204) prend la même forme de `schedules`, et `from`/`to` doivent suivre `MM-DD` et désigner un jour qui existe (`04-31` est refusé, `02-29` accepté). Avec `summer`, `schedules` (l'hiver) ne doit pas être vide. Un body malformé répond `400 { "error": "..." }` ; les champs inconnus sont ignorés. Deux entrées auparavant acceptées sont désormais refusées, toutes deux absurdes en silence plutôt que fonctionnelles : un jour de semaine fractionnaire, que `getDay()` ne peut jamais valoir, et une borne de créneau non textuelle comme `5` ou `true`.

Le `PUT` n'a pas besoin de sa propre vérification admin : il est absent de la liste blanche des écritures standard, donc la barrière de rôle globale, fail-closed, refuse un non-admin en amont. Le `GET` à côté en porte une, parce que cette barrière ne couvre que les méthodes mutantes.

---

## Recharges de véhicules électriques

Spec 191. Une recharge par branchement sur une `ev_charger`, avec son énergie répartie en réseau heures pleines, réseau heures creuses et solaire (la voiture passe après la maison), son coût figé aux prix de chaque tranche de 5 minutes, et le véhicule auquel elle appartient. Tout rôle authentifié peut lire, et choisir l'attribution.

| Méthode | Chemin                                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`   | `/api/v1/ev-sessions`                 | Les recharges d'un mois, de la plus récente à la plus ancienne. Paramètres : exactement un de `chargerId` (toutes les recharges de la borne) ou `vehicleId` (celles attribuées à la voiture), et `month=YYYY-MM` (local, ce mois par défaut). Renvoie `{ sessions: EvChargeSession[] }` : énergie, `gridHpWh` / `gridHcWh` / `solarWh`, **spec 258** `batteryWh` (venue de la batterie de la maison, comptée 0 €, absente quand elle n'a rien donné ; à ne pas confondre avec `batteryStart` / `batteryEnd`, le niveau de la voiture), `costHpEur` / `costHcEur` / `costEur` (`null` sans tarif ; **spec 202** : calculés à la lecture à partir des Wh réseau de la session, aux prix en vigueur le jour où elle a commencé), `attribution` (`pending`, `vehicle`, `unattributed`, `other`), `attributionSource` (`auto`, `manual`), `attributionReason`, et `candidates` (chaque voiture connue à l'ouverture de la recharge, avec si elle a été vue en charge et sa batterie, du niveau juste avant le début au plus haut). |
| `GET`   | `/api/v1/ev-sessions/summary`         | Le mois d'une voiture : `vehicleId` (obligatoire), `month`. Totaux et répartition (`batteryWh` comme ci-dessus), `homePriceEurPerKwh`, `kWhPer100km` (mesurée), `eurPer100km`, ou `eurPer100kmUnavailable` (`plug-in-hybrid`, `no-home-session`, `not-learned`, `too-few-km`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET`   | `/api/v1/ev-sessions/current`         | Spec 192 — les recharges en cours d'une voiture : `vehicleId` (obligatoire). Les recharges ouvertes, et celles terminées encore dans leur délai de grâce, qui iraient à cette voiture — attribuées à la main pendant la recharge, ou que l'attribution automatique lancée maintenant lui donnerait. Renvoie `{ sessions: EvChargeSession[] }`, de la plus récente à la plus ancienne. Vide quand aucune ou plusieurs voitures correspondent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `PUT`   | `/api/v1/ev-sessions/:id/attribution` | Corps `{ "target": "vehicle", "vehicleId": "…" }`, `{ "target": "other" }` (un invité) ou `{ "target": "unattributed" }`. Définitif : l'attribution automatique ne le change plus. Ouvert aux utilisateurs `standard` (liste autorisée). 400 pour un véhicule qui n'est pas un `electric_vehicle`, 404 pour une recharge inconnue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Une voiture est déclarée hybride rechargeable (pas de coût aux 100 km) par `PUT /api/v1/equipments/:id` avec `{ "plugInHybrid": true }` (admin). Spec 193 : une borne désigne sa voiture habituelle avec `{ "usualVehicleId": "<id d'un electric_vehicle>" }`, ou `null` pour l'effacer (admin ; 400 sur un autre type ou un id qui n'est pas une voiture). Elle départage plusieurs voitures possibles, `attributionReason` `usual-vehicle`, après les signaux mesurés de la spec 194 : `power-match` (le `charge_power` de la voiture concorde avec la puissance de la borne) et `energy-match` (sa hausse de batterie × l'énergie par point apprise colle à l'énergie de la recharge).

Mises à jour en direct sur le topic WebSocket `energy` : `energy.ev_session.updated` (`{ session }`, au plus une fois par tranche de 5 minutes et par recharge en cours, puis à la fin et à l'attribution) et `energy.ev_session.deleted` (`{ sessionId, chargerId }`, une recharge de moins de 0,1 kWh supprimée à la fin).

---

## History

| Method | Path                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/history/status`                           | Statut du module historique (connexion, nombre de bindings historisés, stats).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GET`  | `/api/v1/history/retention`                        | Statut de rétention et de downsampling pour tous les buckets/tâches InfluxDB.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET`  | `/api/v1/history/bindings/:equipmentId`            | Liste les réglages d'historisation des data bindings d'un équipement, avec `enumValues` sur un enum. Une donnée publiée par une recette (spec 214) y figure avec `virtual: true`, toujours historisée.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `PUT`  | `/api/v1/history/bindings/:equipmentId/:bindingId` | Définit le flag d'historisation. Body : `{ historize }` (null, 0 ou 1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET`  | `/api/v1/history/zone/:zoneId`                     | Historique de la pièce (specs 231, 235) : toutes les séries historisées des équipements de la zone et de ses sous-zones, chacune avec son `zoneId` (puissance des sous-compteurs seulement ; un thermostat donne son état de marche, `on_off_state`, et son mode, toujours sous `operation_mode`), sur `from`/`to` (par défaut les dernières 24 h, 7 jours au plus, pas avant la rétention brute ; 400 sinon), avec `nights` et `offline`. Brut jusqu'à 26 h, moyennes horaires au-delà (états toujours bruts ; un état sans rien d'enregistré donne sa valeur actuelle depuis son dernier changement). |
| `GET`  | `/api/v1/history/sparkline/zone/:zoneId/:category` | Données de sparkline 24 h au niveau zone (par ex. tendance de température).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET`  | `/api/v1/history/sparkline/:equipmentId/:alias`    | Données de sparkline 24 h au niveau équipement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `GET`  | `/api/v1/history/:equipmentId`                     | Liste les alias historisés pour un équipement.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `GET`  | `/api/v1/history/:equipmentId/:alias`              | Interroge les données de série temporelle. Query : `?from=-24h&to=&aggregation=auto`. Agrégations : `raw`, `1h`, `1d`, `auto`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

---

## Integrations (Admin)

Routes admin uniquement pour gérer les plugins d'intégration de devices.

| Method   | Path                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/integrations`             | Liste toutes les intégrations avec statut, réglages et nombre de devices. `statusDetail`, s'il est présent, est la raison donnée par le plugin quand il n'est pas connecté. **Spec 243** : `connection` (comment elle est présentée : nom, groupe, `kind`, textes et limites de ses réglages), `lastSeen` (la dernière fois qu'un de ses appareils a répondu), `latestVersion` quand une plus récente est publiée, `sources` (d'où elle tire chaque besoin), `missing` (les besoins obligatoires qu'elle n'a pas, sauf si ses appareils répondent) et `serviceIssues` (tous les services gérés en panne, le premier à réparer d'abord). |
| `POST`   | `/api/v1/integrations/:id/start`   | Démarre une intégration (arrêtée d'abord : une intégration déjà lancée est redémarrée, pas dupliquée).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST`   | `/api/v1/integrations/:id/stop`    | Arrête une intégration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `POST`   | `/api/v1/integrations/:id/restart` | Redémarre une intégration (stop + start).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST`   | `/api/v1/integrations/:id/refresh` | Force un refresh des données (intégrations avec `supportsRefresh`). 500 avec la raison en cas d'échec.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET`    | `/api/v1/integrations/:id/pairing` | Dit si de nouveaux appareils sont autorisés : `{ open, secondsLeft, joining, networks? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `POST`   | `/api/v1/integrations/:id/pairing` | Autorise de nouveaux appareils. Corps `{ seconds?, network? }` : 254 s par défaut et au plus, le premier réseau par défaut. Répond avec l'état.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `DELETE` | `/api/v1/integrations/:id/pairing` | N'autorise plus de nouveaux appareils.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Les routes d'appairage sont réservées aux admins, et aux intégrations avec `supportsPairing`. Les refus portent un `code` : `pairing_unsupported` (400), `not_connected` (409), `pairing_failed` (502, avec la raison).

---

## Plugins (Admin)

Routes admin uniquement pour la gestion des plugins tiers.

| Method | Path                             | Description                                                                                                                                                                                                                                                               |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/plugins`                | Liste les plugins installés.                                                                                                                                                                                                                                              |
| `GET`  | `/api/v1/plugins/store`          | Liste les plugins disponibles (registre + sources personnelles, chacun avec un `tier`). **Spec 243** : une intégration porte `settings`, `requires` et `connection`.                                                                                                      |
| `POST` | `/api/v1/plugins/store/refresh`  | Lit tout de suite sur GitHub le registre et les releases des sources perso. `?auto=true` ne fait rien si GitHub a répondu il y a moins de 10 minutes (spec 249). Répond `{ count, source, checkedAt, skipped }` ; `source: "local"` veut dire que GitHub n'a pas répondu. |
| `GET`  | `/api/v1/plugins/sources`        | Liste les sources personnelles de plugins (spec 136).                                                                                                                                                                                                                     |
| `POST` | `/api/v1/plugins/sources`        | Ajoute une source personnelle. Body : `{ repo }` (`owner/repo` GitHub public).                                                                                                                                                                                            |
| `POST` | `/api/v1/plugins/sources/remove` | Retire une source personnelle. Body : `{ repo }`. Les plugins installés sont conservés.                                                                                                                                                                                   |
| `POST` | `/api/v1/plugins/install`        | Installe depuis GitHub. Body : `{ repo, confirmed?, expectedSha256? }`.                                                                                                                                                                                                   |
| `POST` | `/api/v1/plugins/:id/update`     | Met à jour un plugin. Body : `{ confirmed?, expectedSha256? }` (paquets perso seulement).                                                                                                                                                                                 |
| `POST` | `/api/v1/plugins/:id/uninstall`  | Désinstalle un plugin.                                                                                                                                                                                                                                                    |
| `POST` | `/api/v1/plugins/:id/enable`     | Active un plugin (le charge et le démarre).                                                                                                                                                                                                                               |
| `POST` | `/api/v1/plugins/:id/disable`    | Désactive un plugin (le stoppe et le décharge).                                                                                                                                                                                                                           |

Les bodies des routes plugins sont validés par schéma (issue #597). `repo` doit porter la forme `owner/repo` pour **ajouter une source personnelle** comme pour **installer** : la valeur est interpolée dans une URL `api.github.com/repos/<repo>` et jointe au répertoire des plugins, donc sa forme est une frontière de sécurité. La suppression n'a besoin que d'une clé non vide, puisqu'il s'agit d'une recherche dans ce qui est déjà stocké. Sur les deux routes `sources`, `repo` est trimé avant vérification, donc un copier-coller avec un retour à la ligne final fonctionne toujours, et un `repo` non textuel y répond désormais 400 là où il faisait planter le handler en 500 (l'installation répondait déjà 400).

`confirmed` et `expectedSha256`, sur l'installation et la mise à jour, acceptent leur propre type ou `null`, `null` valant absent comme auparavant. Une valeur du mauvais type est désormais refusée : `"confirmed": "true"` installait comme si l'admin avait confirmé, parce que le drapeau n'était lu que pour sa véracité, ce qui neutralisait silencieusement l'étape de confirmation. Un body qui n'est pas un objet est refusé sur la mise à jour, là où il était déstructuré en rien et la mise à jour effectuée quand même.

Toutes les écritures ici sont réservées aux admins, et la vérification s'applique avant la validation pour qu'un non-admin envoyant un body malformé apprenne d'abord qu'il n'y a pas droit. `GET /api/v1/plugins/:id/oauth/callback` fait exception et ne porte aucune session : c'est le fournisseur OAuth qui y redirige. Elle est liée au clic de l'admin : `GET /plugins/:id/oauth/url` pose un `state` aléatoire à usage unique (10 minutes, remplaçant celui que le plugin aurait mis dans son URL) et le callback refuse tout autre appel avec `?oauth_error=state`, avant d'appeler le plugin.

!!! note "Poignées de confirmation (409)"
`install` et `update` répondent `409` quand une confirmation explicite est requise :

    - `CommunityPluginConfirmationRequired` (spec 089) : plugin du registre publié par un owner non officiel. Réessayer avec `confirmed: true`.
    - `PersonalPluginConfirmationRequired` (spec 136) : plugin issu d'une source personnelle. La réponse contient `{ repo, owner, version, sha256 }` calculés depuis le tarball réel. Réessayer avec `confirmed: true` et `expectedSha256` égal au hash approuvé ; le tarball retéléchargé doit correspondre, et le hash est ensuite épinglé pour les vérifications d'intégrité futures.

---

## Settings (Admin)

Stockage clé-valeur des réglages admin (utilisé pour les configs d'intégration, les réglages maison, etc.).

| Method | Path               | Description                                                                                                                                                                                                                                                                                                    |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/settings` | Récupère tous les réglages.                                                                                                                                                                                                                                                                                    |
| `PUT`  | `/api/v1/settings` | Met à jour les réglages. Body : objet clé-valeur `{ "key": "value", ... }`. **Spec 243** : `400` avec `code: "invalid_setting"` et `settings: [{ key, reason, limit? }]` (`number`, `min`, `max`, `pattern`) quand une nouvelle valeur sort des limites déclarées par son intégration ; rien n'est enregistré. |

---

## Shared Access (spec 181)

Laisser quelqu'un qui n'est pas utilisateur de Sowel ouvrir un portail pour un temps. Désactivé par
défaut : tant que le réglage `sharedAccess.enabled` ne vaut pas `"true"`, **chaque route ci-dessous
répond exactement comme une route inconnue**, les publiques comprises, pour que la fonctionnalité ne
puisse pas être sondée de l'extérieur : les routes du propriétaire et la page (`/access/*`) répondent
`404` ; l'API publique (`/api/v1/shared-access/public/*`) répond `401` à un appelant anonyme, comme
toute route `/api` inconnue, et un appelant qui envoie un en-tête `Bearer` reçoit la réponse propre
du middleware d'authentification, la même que sur toute route `/api` inconnue. Guide utilisateur :
[Accès partagés](../user/shared-access.md).

Réglages (par `PUT /api/v1/settings`) : `sharedAccess.enabled`, `sharedAccess.publicBaseUrl` (l'hôte
vers lequel pointent les invitations), `sharedAccess.publicPath` (`/access/` par défaut). Le secret
de la maison dont dérivent les jetons de lien, `sharedAccess.linkSecret`, n'est jamais renvoyé par
`GET /api/v1/settings` et ne peut pas être écrit par `PUT /api/v1/settings`.

### Routes du propriétaire (admin uniquement, lectures comprises)

| Méthode  | Chemin                                                       | Description                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/shared-access/state`                                | `SharedAccessState` : les accès (codes en clair, liens d'invitation), les portails et leur interrupteur armé, les profils, les plugins auxquels un profil peut être accordé.                              |
| `GET`    | `/api/v1/shared-access/journal?accessId=&limit=`             | Ouvertures, refus et modifications, du plus récent au plus ancien. Gardés un an, 50 000 lignes au plus.                                                                                                   |
| `POST`   | `/api/v1/shared-access/accesses`                             | `{ label, gates: [{ equipmentId, value? }], withCode?, validFrom?, validUntil?, timeWindows? }` ; une plage est `{ from, to, days? }`, `days` = jours ISO 1–7, sans = tous les jours. `201` avec l'accès. |
| `PATCH`  | `/api/v1/shared-access/accesses/:id`                         | Mêmes champs. Sur un accès créé par un plugin : `label`, `gates`, `timeWindows`, et `earlyOpenAt` / `extendedUntil`, qui ne peuvent qu'élargir ses dates.                                                 |
| `POST`   | `/api/v1/shared-access/accesses/:id/{suspend,resume,revoke}` | Suspendre, reprendre, révoquer.                                                                                                                                                                           |
| `POST`   | `/api/v1/shared-access/accesses/:id/code`                    | `{ cutPhones }` — un nouveau code (s'il en a un) et un nouveau lien ; les téléphones gardés ou coupés.                                                                                                    |
| `GET`    | `/api/v1/shared-access/accesses/:id/phones`                  | `{ phones: [{ id, platform, tag, firstSeenAt, lastSeenAt }] }` — `platform` vaut `iphone`, `ipad`, `android`, `mac`, `windows` ou `other`.                                                                |
| `DELETE` | `/api/v1/shared-access/accesses/:id/phones/:phoneId`         | `204` — coupe ce téléphone seulement. `404 unknown_phone`.                                                                                                                                                |
| `DELETE` | `/api/v1/shared-access/accesses/:id`                         | `204`. `422 still_live` s'il n'est ni révoqué ni terminé.                                                                                                                                                 |
| `GET`    | `/api/v1/shared-access/equipment/:id`                        | `{ armed, people }` pour le panneau d'un portail.                                                                                                                                                         |
| `PUT`    | `/api/v1/shared-access/equipment/:id`                        | `{ armed }` — l'interrupteur armé du portail.                                                                                                                                                             |
| `GET`    | `/api/v1/shared-access/profiles`                             | `{ profiles }`.                                                                                                                                                                                           |
| `POST`   | `/api/v1/shared-access/profiles`                             | `{ name, gates?, validFrom?, validUntil?, timeWindows?, withCode?, pluginId? }`.                                                                                                                          |
| `PATCH`  | `/api/v1/shared-access/profiles/:id`                         | Mêmes champs.                                                                                                                                                                                             |
| `DELETE` | `/api/v1/shared-access/profiles/:id`                         | `204`. `422 default_profile` pour le profil par défaut. Les accès créés depuis ce profil gardent leurs portails.                                                                                          |
| `GET`    | `/api/v1/shared-access/app`                                  | `{ name, customIcon, version }` — la page du visiteur sur un écran d'accueil.                                                                                                                             |
| `PUT`    | `/api/v1/shared-access/app`                                  | `{ name?, icons?: { "180", "192", "512": PNG en base64 } \| null }` — `400 invalid_app` sauf si chacune est un PNG de sa taille, 256 Kio au plus.                                                         |

Les dates sont en ISO 8601, ou `YYYY-MM-DDTHH:MM` lu sur l'horloge de la maison ; `null` efface. Les
plages horaires s'écrivent `[{ "from": "08:00", "to": "20:00" }]`, sans traverser minuit ni se
chevaucher un jour qu'elles partagent. Une plage peut ajouter `"days": [5]` (jours ISO, 1 = lundi … 7 =
dimanche) ; sans cela, elle vaut tous les jours.

Les erreurs sont `{ "error": "<code>", "message": "..." }` : `no_gate`, `unknown_gate` (404),
`unsupported_equipment` (422, pas un `gate`), `no_command`, `invalid_value`, `label_required`,
`end_before_start`, `window_crosses_midnight`, `windows_overlap`, `invalid_days`, `shorten_refused`, `still_live`,
`revoked` (409), `default_profile`, `not_found` (404).

### Routes publiques (le téléphone du visiteur)

Hors authentification, **sans limite par IP** : derrière un reverse proxy, ce serait une seule limite
pour tout internet. Servies deux fois, sous `/api/v1/shared-access/public/*` et sous la page en
`/access/api/*`, pour qu'un hôte alias qui réécrit tout vers `/access/` n'ait besoin d'aucune autre
règle. Le jeton du téléphone passe en `Authorization: Bearer <jeton>`.

| Méthode | Chemin     | Description                                                                                                                                                                                                                                                                    |
| ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`  | `/enrol`   | `{ code }` ou `{ link }` → `{ token, session }`. `401 unknown_code`, `410 ended`, `429 too_many`, `409 too_many_phones` (50 téléphones déjà installés sur l'accès).                                                                                                            |
| `GET`   | `/session` | `{ label, status, gates, activeAt, nextOpeningAt, validUntil, travelS, presses }` — jamais l'état du portail, sauf `expected` / `outcome` d'un appui suivi de ce téléphone (spec 188, amende la spec 181 R4.16) ; `presses` sont ceux de ce téléphone. `401` s'il est inconnu. |
| `POST`  | `/open`    | `{ gate }` → `{ ok: true, outcome?, expected?, windowS? }`, ou `409 { ok: false, reason, activeAt?, nextOpeningAt? }`.                                                                                                                                                         |
| `GET`   | `/share`   | `{ url, qr }` — le lien d'invitation et son QR code en URI `data:image/svg+xml`. `409 ended`, `409 no_public_url`, `401` si inconnu.                                                                                                                                           |

**Résultat (spec 188).** Quand l'état du portail est connu à l'appui, `open` renvoie
`outcome: "pending"`, `expected: "open" | "close"` et `windowS` (le temps que le cœur attend la
preuve : 15 depuis fermé, 60 depuis ouvert), et cet appui dans `session.presses` porte ensuite
`outcome` — `pending`, `confirmed` ou `unconfirmed` — et `expected`. La page relit la session
toutes les 2 s, 70 s au plus, jusqu'à `confirmed`, et garde la sphère verrouillée sur la plus
longue de `travelS` et `windowS`, et tant que le résultat est en attente. Un rapport tardif
confirme encore un appui jusqu'à 5 min après sa fenêtre. Les entrées du journal du propriétaire
portent les mêmes `outcome` et `outcomeExpected` (`null` quand l'appui n'était pas suivi, ou qu'un
ordre suivi plus récent sur le portail l'a remplacé).

La raison d'un refus est l'une de `revoked`, `suspended`, `not_yet`, `expired`, `outside_hours`,
`no_gate`, `not_this_gate`, `refused_by_house` (le portail est désarmé), `too_many_opens` (12 par
heure par accès, 30 par heure par portail), `busy` (5 appuis attendent déjà sur ce portail),
`gate_error` (l'ordre du portail a échoué, ou n'a pas répondu en 15 s).

**Codes faux.** Seuls les échecs sont comptés, globalement, et un code juste n'est jamais ralenti.
Les dix premiers échecs en dix minutes sont répondus tout de suite, puis 1 s, 2, 4, 8, jusqu'à 10 s ;
32 réponses au plus sont retenues à la fois, au-delà un échec est répondu `429 too_many` sur-le-champ.
Au-delà de 25 échecs dans la fenêtre, un `system.alarm.raised` est émis sous la source
`shared-access`.

### La page

`GET /access/` (et `app.js`, `style.css`, `manifest.webmanifest`, `icon.svg`) — du HTML, du CSS et du
JavaScript à elle, avec `Content-Security-Policy: default-src 'none'; script-src 'self'; ...`,
`X-Robots-Tag: noindex`, `Cache-Control: no-store`, et aucun cookie. Le lien d'invitation porte son
jeton dans le fragment, `/access/#i=<jeton>`, qu'aucun serveur ni journal ne voit.

---

## Annexes (spec 230)

Une annexe est un boîtier [Solite](../user/annexes.md) rattaché à ce Sowel (l'interface
l'appelle **Solite** ; l'API garde `annex`). Lecture pour toute
session, écriture pour les administrateurs. Le jeton que le boîtier donne à Sowel n'apparaît dans
aucune réponse, aucun événement, aucune ligne de journal.

| Method   | Path                              | Description                                                                                                                  |
| -------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/annexes`                 | Liste les annexes, chacune avec le `status` de son lien et son `statusDetail`.                                               |
| `GET`    | `/api/v1/annexes/:id`             | Une annexe.                                                                                                                  |
| `GET`    | `/api/v1/annexes/:id/automations` | Ce qui tourne sur le boîtier : ses instances de recettes et ses modes, en lecture seule. Voir plus bas.                      |
| `GET`    | `/api/v1/annexes/discovered`      | Admin. Les boîtiers Solite entendus sur le réseau dans la dernière minute. Voir plus bas.                                    |
| `POST`   | `/api/v1/annexes`                 | Rattache un boîtier. Body : `{ address, code, name, parentZoneId }`. 201 pour une nouvelle annexe, 200 si elle l'était déjà. |
| `PUT`    | `/api/v1/annexes/:id`             | La modifie. Body : `{ address?, name?, parentZoneId? }`. Une nouvelle adresse est essayée aussitôt.                          |
| `DELETE` | `/api/v1/annexes/:id`             | La retire. Le boîtier est prié de révoquer le jeton, sans garantie. Retourne 204.                                            |

La forme `Annex` : `{ id, name, boxName, address, version, parentZoneId, zoneId, status,
statusDetail, boxMode, attachedAt, retypedMeters, updates }`. `boxMode` vaut `safe` quand la santé du
boîtier a dit, à la dernière connexion, que son moteur est arrêté (mode sans échec), `normal`
sinon, y compris pour un boîtier qui n'envoie pas de `mode` ; il est gardé en mémoire, relu à
chaque connexion, et un changement émet `annex.updated`. `retypedMeters` nomme les compteurs principaux ou de
production du boîtier, repris comme simples `energy_meter` (Sowel en garde un de chaque pour la
maison), d'après la dernière lecture du boîtier. `status` vaut `connecting`, `connected`, `unreachable` ou `detached` ;
`boxName` est le nom réseau du boîtier (`solite-<6 hex>`), son identité : le même boîtier rattaché à
nouveau garde son annexe. `zoneId` est la zone greffée, `null` tant que les pièces du boîtier n'ont pas été reprises une première fois.
`updates` (#1377) vaut `{ software: { latest, releaseUrl } | null, recipes: [{ id, name, version,
latestVersion }] }` : ce que Solite a à mettre à jour, lu sur ses `GET /system/version` et
`GET /plugins` à l'ouverture du lien, toutes les heures, 5 s après le démarrage, l'arrêt, la création ou
la suppression d'une instance de recette (une recette mise à jour redémarre ses instances), 30 s
après une lecture en échec, et pris de son
`system.update.available` dès qu'il arrive. `software` n'est rempli que tant que `latest` est plus
récente que `version`. Un changement émet `annex.updated`. Rien ne s'installe depuis Sowel.

`address` s'écrit `http://`, puis une adresse IPv4 privée (`10/8`, `172.16/12`, `192.168/16`,
`127/8`), `localhost` ou le nom du boîtier (`solite-<6 hex>`, seul ou suivi de `.local`, `.lan`,
`.home`, `.home.arpa`), puis un port facultatif. Un hôte seul vaut `http://<hôte>`. Tout le reste
reçoit 400 `Invalid address`, sans appel au boîtier. `code` est le code à 6 chiffres du boîtier.

### Boîtiers sur le réseau

`GET /api/v1/annexes/discovered` (admin seulement, 403 pour un utilisateur standard) répond les
boîtiers Solite que Sowel a entendus sur le réseau dans la dernière minute, pour le formulaire de
rattachement :

```ts
interface DiscoveredBox {
  boxName: string; // le `name` TXT du boîtier, sinon le nom de son instance mDNS
  address: string; // http://<IPv4 privée>[:port], comme POST /annexes la prend
  version: string | null; // la `version` TXT du boîtier
  attached: boolean; // une annexe de ce Sowel a ce boxName
  boxAttached: boolean | null; // l'`attached` TXT du boîtier : rattaché à un Sowel, celui-ci ou un autre
}
```

Sowel parcourt `_solite._tcp` en mDNS : il pose la question au démarrage et, au plus toutes les
10 s, quand cette route est lue ; l'adieu d'un boîtier le retire aussitôt. Un boîtier qui n'a
qu'une adresse IPv6 ou qu'une IPv4 publique est écarté, puisque la règle d'adresse la refuserait.
La liste est vide quand le processus de Sowel ne reçoit pas le multicast (le réseau bridge du
fichier compose livré), en mode shadow, et quand la socket mDNS n'a pas pu s'ouvrir (une seule
ligne warn).

Les refus du boîtier sont traduits, jamais en 401 (qui fermerait la session de l'appelant) :

| Le boîtier répond                                                         | Sowel répond                                                                                    |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 401 `Invalid pairing code`                                                | 400 `Invalid pairing code`                                                                      |
| 403 `Setup required`                                                      | 409 `The box has no account yet`                                                                |
| 409 `Already attached to Sowel`                                           | 409 `The box is already attached to a Sowel`                                                    |
| 429                                                                       | 429 `Too many attempts, retry in 1 minute`                                                      |
| 403 pour le `Host` avec lequel on l'appelle                               | 502 `The box refuses this address: use its IP address`                                          |
| 400 `Invalid name or url`                                                 | 502 `The box refused Sowel's name or address`                                                   |
| 411, 413, 415                                                             | 502 `The box refused the pairing request (HTTP <n>)`                                            |
| 503 `Safe mode: the engine is stopped` (un boîtier plus ancien seulement) | 503 `The box is in safe mode and refuses the pairing: update it, or restart it, then attach it` |
| Pas de réponse en 5 s, connexion refusée                                  | 502 `No answer from <address>`                                                                  |
| Le nom du boîtier ne donne aucune adresse IPv4 en 5 s                     | 502 `The name <host> was not found: try the box's IP address`                                   |
| Autre chose                                                               | 502 `No Solite box answers at <address>`                                                        |

Une neuvième annexe reçoit 409 `Annex limit reached (8)`. Événements, sur le topic `system` :
`annex.created`, `annex.updated` (`{ annex }`), `annex.removed` (`{ annexId }`),
`annex.status.changed` (`{ annexId, status, statusDetail }`), `annex.automations.changed`
(`{ annexId }`).

`PUT` avec un nouveau `name` renomme la zone greffée, avec un nouveau `parentZoneId` la déplace
(`zone.updated`). La zone parente ne peut pas être une zone d'annexe (400). `DELETE` supprime aussi
le miroir de l'annexe : ses équipements, zones et appareils (`equipment.removed`, `zone.removed`,
`device.removed`).

### Le miroir

Les pièces, équipements et appareils du boîtier sont des lignes de Sowel, relues sur le boîtier à
chaque connexion et après chaque changement de sa structure. Ils portent leur annexe :

- `Zone.annexId` et `Equipment.annexId` sur les zones (la zone greffée et ses pièces) et les
  équipements venus d'une annexe ; absent sur toute autre ligne.
- `Device.annexId` sur les appareils d'une annexe, dont `integrationId` et `source` valent
  `solite` et dont `sourceDeviceId` vaut `<annexId>/<id de l'appareil sur le boîtier>`.

Toute modification d'une telle ligne est refusée avec **409** `Managed by the annex "<name>":
change it on the box` : `PUT` et `DELETE` sur `/zones/:id`, `/equipments/:id` et `/devices/:id` ;
`POST /zones` et `POST /equipments` dans une zone d'annexe (ou avec un appareil d'annexe dans
`deviceIds`) ; `PUT /zones/:id` et `PUT /equipments/:id` qui y déplacent une ligne ;
`PUT /zones/reorder` entre les pièces d'une annexe ; `POST` et `DELETE` sur
`/equipments/:id/data-bindings` et `/order-bindings`, et la liaison d'une donnée ou d'un ordre
d'un appareil d'annexe à un autre équipement ; `PUT /history/bindings/:equipmentId/:bindingId`
sur un équipement d'annexe. Les lire, les mettre sur le tableau de bord, dans les paramètres
d'une recette ou l'impact d'un mode reste permis. `GET /integrations` liste une ligne `solite` du
cœur (`core: true`, sans réglages) tant qu'une annexe est rattachée.

### Ordres sur un équipement d'annexe

`POST /api/v1/equipments/:id/orders/:alias` sur un équipement qui a un `annexId` (et tout autre
appelant : ordres de zone, recettes, modes, actions temporisées) part vers la route d'ordres du
boîtier avec l'alias et la valeur reçus. Sowel n'applique aucun de ses propres contrôles ; le
boîtier applique les siens.

| Le boîtier                                                                         | Sowel répond                                                       | Événement                  |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------- |
| 200                                                                                | 200 `{ success: true }`                                            | `equipment.order.executed` |
| 400, 404, 502, 503 `Safe mode: ...`                                                | 502 `{ error: <le texte du boîtier> }`                             | `equipment.order.failed`   |
| 503 `Busy`                                                                         | renvoyé une fois après 500 ms                                      |                            |
| Le tour de l'ordre n'est pas venu en 10 s                                          | 502 `Annex busy: the order was not sent`                           | `equipment.order.failed`   |
| Envoyé, pas de réponse en 15 s (lien gardé)                                        | 502 `No answer from the annex: the order may still be carried out` | `equipment.order.failed`   |
| Lien coupé, pas de connexion, lien perdu avant le départ de l'ordre, jeton révoqué | 503 `Annex unreachable`, tout de suite                             | `equipment.order.failed`   |

Un ordre en échec n'est jamais envoyé plus tard, et `POST /api/v1/zones/:id/orders/:orderKey` le
compte dans `errors`. La nouvelle valeur revient par le flux du boîtier en
`equipment.data.changed`.

### Ce qui tourne sur le boîtier

`GET /api/v1/annexes/:id/automations` (toute session ; 404 `Annex not found`) répond ce que Sowel a
lu en dernier des instances de recettes et des modes du boîtier. Sowel lit `/recipes`,
`/recipe-instances` et `/modes` du boîtier après chaque réconciliation du miroir, et de nouveau
2 s après le dernier événement `recipe.instance.created`, `.removed`, `.started`, `.stopped`,
`.error` ou `mode.*` du boîtier (`recipe.instance.state.changed` ne relit les instances que pour une instance en erreur : elle ne tourne pas, donc son changement d'état est une activation ou désactivation faite sur le boîtier). Une route à laquelle le boîtier répond 404 est prise pour vide et n'est plus demandée avant le prochain déclencheur ; un autre échec garde le dernier connu et réessaie après 30 s. Il
les garde en mémoire, par annexe ; tant que l'annexe n'est pas connectée, la réponse est la
dernière connue (des listes vides avant la première lecture). Rien n'est écrit dans la base de
Sowel, et rien ici ne change le boîtier.

```ts
interface AnnexAutomations {
  recipeInstances: {
    id: string; // celui du boîtier
    recipeId: string;
    recipeName: string; // le nom de la recette du boîtier, dans la langue demandée quand il l'a
    icon?: string; // l'icône de la recette du boîtier
    zoneId: string | null; // la zone miroir de son premier paramètre de zone ; la racine du boîtier est la zone greffée
    enabled: boolean;
    error: string | null; // le dernier `recipe.instance.error` du boîtier, jusqu'à son prochain démarrage ou arrêt
  }[];
  modes: { id: string; name: string; active: boolean }[];
}
```

`?lang=fr` choisit la langue de `recipeName` (deux lettres) ; sans lui, la langue préférée de
l'utilisateur. `error` ne vient que du flux du boîtier : après un redémarrage de Sowel il vaut
`null` jusqu'au prochain signalement d'erreur du boîtier. L'événement `annex.automations.changed`
(`{ annexId }`, topic `system`) dit quand la réponse a changé. Les modes du boîtier ne sont pas
ceux de Sowel : `GET /api/v1/modes` ne les liste pas.

---

## Services gérés (spec 238)

Les programmes que Sowel installe et fait tourner à côté de lui. **Administrateurs seulement, lectures comprises** : elles portent des journaux, des adresses et, sur demande, des mots de passe.

| Méthode  | Chemin                                          | Description                                                                                                                         |
| -------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/services/availability`                 | Si Sowel peut installer des services ici, et sinon pourquoi : `{ available, reason, architecture, hostNetwork }`.                   |
| `GET`    | `/api/v1/services/catalog`                      | Le catalogue, chaque fiche avec `compatible`. `?refresh=true` lit d'abord celui qui est publié.                                     |
| `GET`    | `/api/v1/services/host/serial-devices`          | Les périphériques série USB de l'hôte, avec le type de coordinateur s'il est connu.                                                 |
| `GET`    | `/api/v1/services/instances`                    | Les services installés.                                                                                                             |
| `GET`    | `/api/v1/services/instances/:id`                | L'un d'eux.                                                                                                                         |
| `POST`   | `/api/v1/services/instances`                    | Installer. Corps : `{ serviceId, name, inputs?, requires?, start?, keptData?, plugins? }`. 202, puis des événements de progression. |
| `PUT`    | `/api/v1/services/instances/:id`                | Changer son nom, ses réglages ou ses sources ; le conteneur est recréé, les données gardées. 202.                                   |
| `DELETE` | `/api/v1/services/instances/:id`                | Désinstaller. Corps : `{ deleteData?, confirmName? }`. Les données sont gardées par défaut. 202.                                    |
| `POST`   | `/api/v1/services/instances/:id/start`          | Aussi `/stop` et `/restart`.                                                                                                        |
| `POST`   | `/api/v1/services/instances/:id/recreate`       | Recréer un conteneur disparu. Corps : `{ newData? }`. 202.                                                                          |
| `POST`   | `/api/v1/services/instances/:id/update`         | Passer à la version du catalogue, avec retour arrière. 202.                                                                         |
| `GET`    | `/api/v1/services/instances/:id/log-entries`    | Le journal rendu lisible : `{ entries, routine }`. `?since=<time d'une entrée>` donne la suite.                                     |
| `GET`    | `/api/v1/services/instances/:id/logs`           | Les dernières lignes du journal, en texte. `?all=true` le télécharge en entier.                                                     |
| `POST`   | `/api/v1/services/instances/:id/secrets/reveal` | Les mots de passe créés par Sowel, en clair. Inscrit au journal d'audit.                                                            |
| `POST`   | `/api/v1/services/instances/:id/ui-session`     | Ouvrir une session pour l'interface web du service, servie sous `/services/:id/ui/`.                                                |
| `POST`   | `/api/v1/services/:id/manual`                   | Les fichiers d'une installation à la main. Corps : `{ inputs?, external? }`.                                                        |
| `GET`    | `/api/v1/plugins/:id/requirements`              | Ce dont un plugin a besoin, et les services qui lui sont reliés.                                                                    |
| `PUT`    | `/api/v1/plugins/:id/requirements/:capability`  | Relier des services à un besoin. Corps : `{ instanceIds }` ; une liste vide détache.                                                |

Un 202 signifie que l'opération a commencé : les événements la suivent. Une seule opération tourne à la fois, une autre demande reçoit 409 `busy`. Les erreurs sont `{ error, code }`, où `code` est stable (`port_taken`, `device_missing`, `download_failed`, `kept_data`, `name_taken`...). `kept_data` donne pour chaque jeu de données son `name`, son `containerName` et son `createdAt`.

Une instance a un `state` : `installing`, `starting`, `running`, `unhealthy`, `stopped`, `updating`, `error`, `needs_attention` ou `missing`, avec un `stateReason`. `updateVersion` est renseigné quand le catalogue a une version plus récente. `undone` (`{ code, message, at }`) indique que sa dernière modification n'a pas marché et qu'il tourne comme avant, jusqu'à la prochaine opération ou un redémarrage de Sowel.

Événements, sur le topic `system`, livrés aux administrateurs seulement : `service.status.changed` (`instanceId`, `state`, `reason`), `service.removed` (`instanceId`) et `service.operation.progress` (`instanceId`, `operation`, `step`, `status`, `percent?`, `message?`). **Spec 243** : `service.setup.changed` (`job`, ou `null` quand un échec est écarté).

#### Une intégration et ses services d'un seul geste (spec 243)

| Méthode  | Endpoint                         | Description                                                                                                                                                                                                     |
| -------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/integrations/:id/setup` | Télécharge une intégration, installe les services dont elle a besoin, les relie, enregistre ses réglages, la démarre. Corps ci-dessous. 202 avec le travail ; tout est vérifié d'abord, un refus ne lance rien. |
| `GET`    | `/api/v1/integrations/setup`     | `{ job }` : celui en cours ou le dernier échoué, sinon `null`. Le travail porte sa `request`, sans aucun secret.                                                                                                |
| `DELETE` | `/api/v1/integrations/setup`     | Écarte un travail échoué. 409 s'il est en cours.                                                                                                                                                                |
| `GET`    | `/api/v1/services/capabilities`  | Par capacité : son libellé, les champs quand elle est ailleurs, comment l'essayer, avec quoi un appareil s'y connecte.                                                                                          |
| `GET`    | `/api/v1/services/external`      | Les services qui tournent ailleurs, lus dans les réglages en service : `key`, `capability`, `values` (sans secret), `integrations`, `instances`.                                                                |
| `PUT`    | `/api/v1/services/external/:key` | Nouvelles valeurs, pour tous ceux qui s'en servent. Corps : `{ values }` ; un secret laissé vide est conservé. 202 avec un travail.                                                                             |
| `POST`   | `/api/v1/services/probe`         | Essaie une adresse une fois. Corps : `{ capability, values }` ou `{ key, values? }`. Répond `{ result }` : `ok`, `unreachable`, `refused`, `malformed` (pas une adresse, rien n'a été essayé) ou `unknown`.     |

Corps d'une mise en place : `{ settings?, sources?, alsoFor?, confirmed? }`. Une intégration du registre qui n'est pas encore installée est d'abord téléchargée : l'appelant peut partir aussitôt (celle d'une source personnelle s'installe avant, par empreinte). `confirmed` accepte un plugin de la communauté. `sources` donne à chaque capacité l'un de :

- `{ kind: "instance", instanceIds, inputs? }` : des services installés, dont les réglages peuvent changer au passage ;
- `{ kind: "new", serviceId, name?, inputs?, keptData? }` : en installer un. Ce qu'il demande doit être dans `sources` aussi ;
- `{ kind: "external", key }` ou `{ kind: "external", values }` : sur une autre machine ;
- `{ kind: "none" }` : faire sans, pour un besoin facultatif.

`alsoFor` (`{ capacité: [integrationId] }`) donne la même source à d'autres intégrations. Un service géré qui tourne pour l'une d'elles et utilise cette capacité change avec elle. Les refus portent un `code` : `setup_running` (409, un à la fois), `unknown_plugin` (404), `sowel_too_old` (409), `community_confirmation` (409, avec `owner` : demander, puis renvoyer avec `confirmed`), `kept_data` (409, avec `kept` par service), `invalid_setting`, `requirement_unmet`, `invalid_requirement`. Un travail qui finit en `integration_not_loaded` a tout réglé, mais Sowel n'a pas pu charger l'intégration : ses journaux disent pourquoi. Après un échec, la même requête reprend : ce qui a été installé est repris tel quel. Un service choisi qui est arrêté est démarré, un service cassé est recréé. Le travail est en mémoire : après un redémarrage de Sowel, l'intégration indique ce qui manque (`missing`), et les services déjà installés se choisissent en `instance`. Un travail en échec porte `error: { code, message, port? }`, `port` étant celui qui est déjà pris.

---

## MQTT Brokers

Brokers MQTT externes pour la publication sortante.

| Method   | Path                       | Description                                                           |
| -------- | -------------------------- | --------------------------------------------------------------------- |
| `GET`    | `/api/v1/mqtt-brokers`     | Liste tous les brokers MQTT.                                          |
| `POST`   | `/api/v1/mqtt-brokers`     | Crée un broker. Body : `{ name, url, username?, password? }`.         |
| `PUT`    | `/api/v1/mqtt-brokers/:id` | Met à jour un broker. Body : `{ name?, url?, username?, password? }`. |
| `DELETE` | `/api/v1/mqtt-brokers/:id` | Supprime un broker. Retourne 204.                                     |

---

## MQTT Publishers

Publishers MQTT sortants qui poussent les données Sowel vers des brokers externes. Chaque publisher cible un seul topic MQTT et peut avoir plusieurs mappings de données (sources équipement, zone, ou recette). Quand `onChangeOnly` est activé, le publisher ne publie que lorsqu'une valeur change réellement, utile pour ne pas inonder les afficheurs externes de heartbeats périodiques.

Chaque mapping porte son propre flag `enabled` (par défaut `true`). Les mappings désactivés sont ignorés en publication live, dans le snapshot initial et dans le bouton manuel "Test", de sorte qu'une source saisonnière peut être mise en sourdine sans perdre son câblage source/clé. Le flag `enabled` au niveau du publisher l'emporte toujours : si le publisher est éteint, tous ses mappings le sont aussi, indépendamment de leur flag par mapping.

| Method   | Path                                              | Description                                                                                                                                                                |
| -------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/mqtt-publishers`                         | Liste tous les publishers avec leurs mappings.                                                                                                                             |
| `GET`    | `/api/v1/mqtt-publishers/:id`                     | Récupère un publisher avec ses mappings.                                                                                                                                   |
| `POST`   | `/api/v1/mqtt-publishers`                         | Crée un publisher. Body : `{ name, brokerId, topic, enabled?, onChangeOnly? }`.                                                                                            |
| `PUT`    | `/api/v1/mqtt-publishers/:id`                     | Met à jour un publisher. Body : `{ name?, brokerId?, topic?, enabled?, onChangeOnly? }`.                                                                                   |
| `DELETE` | `/api/v1/mqtt-publishers/:id`                     | Supprime un publisher. Retourne 204.                                                                                                                                       |
| `POST`   | `/api/v1/mqtt-publishers/:id/test`                | Test : publie un snapshot.                                                                                                                                                 |
| `POST`   | `/api/v1/mqtt-publishers/:id/mappings`            | Ajoute un mapping de données. Body : `{ publishKey, sourceType, sourceId, sourceKey, enabled? }`. `enabled` par défaut à `true` si omis.                                   |
| `PUT`    | `/api/v1/mqtt-publishers/:id/mappings/:mappingId` | Met à jour un mapping. Accepte `{ publishKey?, sourceType?, sourceId?, sourceKey?, enabled? }`. Le flag `enabled` bascule la publication on/off sans supprimer le mapping. |
| `DELETE` | `/api/v1/mqtt-publishers/:id/mappings/:mappingId` | Supprime un mapping. Retourne 204.                                                                                                                                         |

---

## Notification Publishers

Notifications push (actuellement Telegram) déclenchées par des changements de données.

| Method   | Path                                                      | Description                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/notification-publishers`                         | Liste tous les notification publishers avec leurs mappings.                                                                                                                                                                                                                                                                                                                                                                                     |
| `GET`    | `/api/v1/notification-publishers/:id`                     | Récupère un publisher avec ses mappings.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST`   | `/api/v1/notification-publishers`                         | Crée un publisher. Body : `{ name, channelType, channelConfig, enabled? }`.                                                                                                                                                                                                                                                                                                                                                                     |
| `PUT`    | `/api/v1/notification-publishers/:id`                     | Met à jour un publisher.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `DELETE` | `/api/v1/notification-publishers/:id`                     | Supprime un publisher. Retourne 204.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST`   | `/api/v1/notification-publishers/:id/test-channel`        | Teste le canal de notification (envoie un message de test).                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST`   | `/api/v1/notification-publishers/:id/test`                | Teste le publisher complet (déclenche les mappings).                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST`   | `/api/v1/notification-publishers/:id/mappings`            | Ajoute un mapping de déclenchement. Body : `{ message, sourceType, sourceId, sourceKey, throttleMs?, repeatMs?, repeatMax? }`. `repeatMs` renotifie toutes les N ms tant que la valeur reste active (null = jamais) ; `repeatMax` limite le nombre de rappels (null = sans limite, spec 128). Sur une donnée `camera_detection`, chaque détection notifie, `throttleMs` compte séparément pour chaque type et `repeatMs` est ignoré (spec 250). |
| `PUT`    | `/api/v1/notification-publishers/:id/mappings/:mappingId` | Met à jour un mapping.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `DELETE` | `/api/v1/notification-publishers/:id/mappings/:mappingId` | Supprime un mapping. Retourne 204.                                                                                                                                                                                                                                                                                                                                                                                                              |

### Web Push

Abonnements navigateur par utilisateur pour le canal `web-push` (spec 127). Le client doit être en contexte sécurisé (HTTPS).

| Method   | Path                             | Description                                                                                                                                            |
| -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`    | `/api/v1/push/vapid-public-key`  | La clé publique VAPID avec laquelle le navigateur s'abonne. Retourne `{ publicKey }`.                                                                  |
| `GET`    | `/api/v1/push/subscriptions`     | Les appareils de l'utilisateur, avec `label?`, `lastSentAt?`, `lastSuccessAt?`, `lastError?` et `consecutiveFailures` (spec 199).                      |
| `POST`   | `/api/v1/push/subscriptions`     | Enregistre cet appareil. Body : `{ endpoint, keys: { p256dh, auth }, userAgent? }`. Upsert par endpoint.                                               |
| `DELETE` | `/api/v1/push/subscriptions`     | Retire cet appareil. Body : `{ endpoint }`. Retourne 204.                                                                                              |
| `PATCH`  | `/api/v1/push/subscriptions/:id` | Nomme un appareil de l'appelant. Body : `{ label: string \| null }` (60 caractères max ; `null` ou vide l'efface). 404 si l'id n'est pas à l'appelant. |
| `DELETE` | `/api/v1/push/subscriptions/:id` | Retire un appareil de l'appelant par son id. Retourne 204 ; 404 si l'id n'est pas à l'appelant.                                                        |

Chaque envoi enregistre son résultat sur l'abonnement (spec 199) : `lastSuccessAt` est le dernier push **accepté** par le service push (2xx), ce qui ne prouve pas que l'appareil l'a affiché ; `lastError` et `consecutiveFailures` décrivent les échecs depuis. Un 404/410 supprime l'abonnement aussitôt, un cinquième refus d'affilée aussi (un 4xx autre que 429). Une erreur réseau, un 5xx ou un 429 est noté dans `lastError` sans compter.

---

## Button Actions

Mappe les appuis sur des boutons physiques (boutons Zigbee, etc.) à des actions (activation de mode, ordres d'équipement, basculement de recette).

| Method   | Path                                                | Description                                                                                                                                         |
| -------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/v1/equipments/:id/action-bindings`            | Liste les action bindings d'un équipement bouton.                                                                                                   |
| `POST`   | `/api/v1/equipments/:id/action-bindings`            | Crée une liaison. Body : `{ actionValue, effectType, config }`. Types d'effet : `mode_activate`, `mode_toggle`, `equipment_order`, `recipe_toggle`. |
| `PUT`    | `/api/v1/equipments/:id/action-bindings/:bindingId` | Met à jour une liaison.                                                                                                                             |
| `DELETE` | `/api/v1/equipments/:id/action-bindings/:bindingId` | Supprime une liaison. Retourne 204.                                                                                                                 |

---

## Activité

Événements moteur récents pour le panneau d'activité de la vue Zone. Rétention de 7 jours, plafonnée à 2000 entrées, persistée en SQLite et rechargée au démarrage. Voir [Zones — Fil d'activité](../user/zones.md#fil-dactivite) pour la description côté utilisateur.

| Method | Path               | Description                                                                                                                       |
| ------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/activity` | Liste les items d'activité. Query : `?zoneId=<uuid>&includeDescendants=true&limit=100`. `limit` est borné à [1, 200], défaut 100. |

Filtrage : les items dont le `zoneId` correspond au paramètre de query sont retournés, plus les items dont le `zoneId` vaut `null` (événements globaux : changements de mode, lever/coucher de soleil, alarmes système). Quand `includeDescendants=true` (défaut), les items des zones enfants sont aussi retournés.

Format de réponse :

```json
{
  "items": [
    {
      "id": "uuid",
      "timestamp": 1715864400000,
      "category": "order",
      "zoneId": "uuid-du-salon",
      "message": {
        "template": "order.executed",
        "params": { "equipmentName": "Lumière", "alias": "state", "value": "ON" }
      },
      "source": { "kind": "recipe", "instanceId": "...", "recipeName": "Motion Light" }
    }
  ]
}
```

Catégories : `order`, `motion`, `recipe`, `mode`, `sunlight`, `alarm`.

Sources : `recipe`, `mode`, `manual`, `button`, `external`. Le champ `source` n'est présent que sur les items `category=order`.

---

## Logs (Admin)

Accès aux logs admin uniquement depuis le ring buffer en mémoire.

| Method | Path                 | Description                                                                                                                                                              |
| ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/v1/logs`       | Interroge les logs. Query : `?limit=100&level=error&module=mqtt&search=text&since=ISO`. Retourne les entrées, la capacité, le niveau courant et les modules disponibles. |
| `GET`  | `/api/v1/logs/level` | Récupère le niveau de log runtime courant.                                                                                                                               |
| `PUT`  | `/api/v1/logs/level` | Change le niveau de log runtime. Body : `{ level }`. Valides : `debug`, `info`, `warn`, `error`, `fatal`, `silent`.                                                      |

---

## Backup (Admin)

Backup et restauration complète de la configuration, admin uniquement.

| Method | Path             | Description                                                                                                                 |
| ------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/backup` | Exporte la configuration complète. Retourne un ZIP (JSON SQLite + CSV InfluxDB) ou JSON s'il n'y a pas de données InfluxDB. |
| `POST` | `/api/v1/backup` | Restaure la configuration depuis un backup JSON. Body : payload de backup avec `{ version: 1, tables }`.                    |

---

## Health

Aucune authentification requise, mais la réponse en dépend.

| Method | Path             | Description                                                                                             |
| ------ | ---------------- | ------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/v1/health` | Vérification de santé du système. Répond toujours `200`, jamais `401`. Voir les deux formes ci-dessous. |

**Anonyme** — la vivacité seule, ce dont une sonde de démarrage ou un moniteur d'uptime a besoin :

```json
{ "status": "ok", "uptime": { "ms": 10212688, "human": "2h 50m" } }
```

**Authentifié** — envoyez un JWT ou un token d'API dans l'en-tête `Authorization` pour obtenir en
plus les statuts d'intégration, le nombre de devices et la version du moteur :

```json
{
  "status": "ok",
  "uptime": { "ms": 10212688, "human": "2h 50m" },
  "integrations": { "zigbee2mqtt": { "status": "connected" } },
  "alarms": [
    {
      "alarmId": "order-fail:eq1",
      "level": "error",
      "source": "order-confirmation",
      "message": "..."
    }
  ],
  "devices": { "total": 110, "online": 100, "offline": 4, "unknown": 6 },
  "version": "1.69.0"
}
```

`alarms` liste les alarmes levées et pas encore résolues (`system.alarm.raised` moins `system.alarm.resolved`, en mémoire, 200 au plus). L'interface reconstruit son bandeau depuis cette liste après une reconnexion, donc une alarme résolue pendant la coupure ne reste pas. Tous les rôles la reçoivent, comme ils reçoivent les événements d'alarme.

La version du moteur et la liste des plugins installés sont du matériau de reconnaissance, elles ne
sont donc pas servies anonymement (issue #926). Un token absent, malformé ou expiré retombe sur la
forme anonyme (un token restreint aussi) au lieu d'échouer : un moniteur n'est jamais cassé par un identifiant périmé.

---

## WebSocket

**Endpoint** : `ws://<host>:3000/ws?token=<jwt_or_api_token>`

L'authentification est passée via le paramètre de query `token`. Les tokens JWT et les tokens d'API (préfixe `swl_`, ou `swa_` pour un token restreint) sont tous deux acceptés. Un token supprimé par `DELETE /me/tokens/:id` ferme les sockets ouverts avec lui (code 1008).

### Connexion

À la connexion, le serveur envoie un message de bienvenue :

```json
{ "type": "connected", "message": "Connected to Sowel engine", "version": "0.1.0" }
```

Les clients sont automatiquement abonnés au topic `system`.

### S'abonner aux topics

Envoyez un message JSON pour vous abonner à des topics supplémentaires :

```json
{ "type": "subscribe", "topics": ["devices", "equipments", "zones", "modes", "recipes"] }
```

**Topics disponibles** : `devices`, `equipments`, `zones`, `modes`, `recipes`, `calendar`, `mqtt-publishers`, `system`, `logs`, `activity`, `energy`.

Le topic `system` est toujours inclus, indépendamment de l'abonnement.

### Sonde de vie

Un client qui revient de l'arrière-plan peut garder une socket qui paraît ouverte mais qui est morte (connexion semi-ouverte après la mise en veille du téléphone). Il envoie `{ "type": "ping" }` ; le serveur répond `{ "type": "pong" }` à ce seul client. L'UI abandonne et remplace une socket restée muette 5 secondes, et recharge tous les stores quand l'application est restée cachée 30 secondes ou plus.

### Livraison des événements

Les événements sont batchés toutes les 200 ms et envoyés sous forme de tableau JSON. Les événements de données à haute fréquence sont dédupliqués par batch, seule la dernière valeur par device/équipement/clé de zone est envoyée.

```json
[
  { "type": "device.data.updated", "deviceId": "...", "key": "temperature", "value": 22.5 },
  { "type": "equipment.data.changed", "equipmentId": "...", "alias": "state", "value": "ON" },
  { "type": "zone.data.changed", "zoneId": "...", "key": "temperature", "value": 21.8 }
]
```

### Clients à token assistant (spec 241)

Un client connecté avec un token `assistant` ne reçoit que les événements `equipment.*`, quel que soit le rôle de son propriétaire : aucun événement `system` ne lui parvient (ni configuration de publisher, ni accès partagé, ni service, ni mise à jour), et aucun autre topic. Le message de bienvenue n'est pas un événement et reste envoyé.

### Filtrage par rôle (audit de sécurité S01)

Deux choses liées au rôle d'un client sont appliquées à la livraison, et pas seulement au moment de l'abonnement.

**Flux réservés aux admins.** Les topics `mqtt-publishers` et `logs` sont silencieusement retirés de la demande d'abonnement d'un non-admin, et les événements `notification-publisher.*` ne lui sont jamais livrés bien qu'ils soient routés vers le topic partagé `system`, parce qu'ils transportent la configuration du canal du publisher (un token de bot Telegram, par exemple).

**Chaînes libres.** `system.error`, `system.update.error` et `system.update.progress` transportent du texte destiné à l'opérateur, assemblé au point d'appel plutôt que contraint par un schéma. Leur champ message est masqué et remplacé par `"[redacted]"` pour les clients non-admin. L'événement lui-même est toujours livré et ses champs structurés (`step`, par exemple) sont conservés : un client non-admin qui assiste à une mise à jour voit toujours l'overlay, ce qu'il cesse de recevoir est une chaîne que l'UI n'affichait pas. Aucun secret n'y circule aujourd'hui ; ce masquage existe pour que cela ne dépende plus de la vigilance de chaque auteur futur (issue #651).

**Ce qui n'est délibérément pas masqué.** `system.alarm.raised` et `.resolved` transportent eux aussi du texte libre, et c'est le plus exposé du lot : `equipment-manager.ts` y interpole une erreur de driver brute, et n'importe quel plugin tiers peut émettre ce type. Mais cette chaîne est _affichée_ : elle sert de texte de repli pour les alarmes dont l'UI n'a pas de clé i18n, donc la masquer viderait le bandeau d'incidents pour tout client non-admin, et ne fermerait rien puisque `activity-buffer.ts` recopie le même texte dans `activity.added`, sur un topic ouvert à tous les rôles. Considérez le texte d'alarme comme visible par tout client authentifié. Le vrai correctif est la migration vers `messageKey` / `messageParams`, pour que l'erreur de driver cesse d'être la charge utile.

### Flux d'activité

Quand on est abonné au topic `activity`, le serveur pousse chaque nouvel item au fil de l'eau. Chaque envoi est un événement unitaire (non batché), avec le même format que les items retournés par `GET /api/v1/activity` :

```json
{
  "type": "activity.added",
  "item": {
    "id": "uuid",
    "timestamp": 1715864400000,
    "category": "motion",
    "zoneId": "uuid-de-zone",
    "message": { "template": "motion.detected", "params": { "equipmentName": "PIR Salon" } }
  }
}
```

Les clients doivent filtrer le flux live par leur scope de zone courant (le serveur diffuse tous les items aux abonnés, sans filtrage par client).

### Streaming de logs

Quand on est abonné au topic `logs`, les entrées de log sont streamées individuellement (non batchées) :

```json
{
  "type": "log.entry",
  "level": "info",
  "module": "devices",
  "msg": "Device discovered",
  "time": 1700000000
}
```
