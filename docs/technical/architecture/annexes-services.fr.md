# Boîtiers Solite et services { #annexes-and-services }

Ce qui tourne à côté du moteur : les boîtiers des dépendances, et les programmes que Sowel installe pour lui-même.
{ .sowel-lead }

## Annexes { #annexes-spec-230 }

Spec 230. Un boîtier Solite automatise seul une dépendance et répond à une partie de l'API de Sowel. Sowel est son client (`src/annexes/`). L'interface l'appelle **Solite** (**Administration > Solite**, route `/solite`). Le code, les tables et l'API disent `annex`.

```mermaid
flowchart LR
  accTitle: Sowel et un boîtier Solite
  accDescr: Le client d'annexe garde un WebSocket et une file de requêtes par boîtier. Le miroir copie les pièces, appareils et équipements du boîtier dans les tables de Sowel, et le lecteur d'automatisations garde en mémoire ce qui tourne sur le boîtier. Un ordre sur un équipement en miroir repart vers le boîtier par la même file.
  box["Boîtier Solite"]:::outside
  client["AnnexClient<br/>un par boîtier"]:::key
  mirror["AnnexMirror<br/>pièces, appareils,<br/>équipements"]
  reader["AnnexAutomationsReader<br/>recettes et modes<br/>du boîtier"]
  core["Gestionnaires de Sowel<br/>zones, historique, recettes"]:::quiet
  box -- "WebSocket, HTTP" --> client
  client --> mirror --> core
  client --> reader
  core -- "ordres" --> client
```

### Rattacher un boîtier { #annex-attach }

`AnnexManager` tient la table `annexes` (migration `048`) et ses règles : l'appairage (`annex-pairing.ts`), 8 boîtiers au plus, le retrait, qui détache aussi le boîtier, et l'état de chaque lien, en mémoire, avec ses événements `annex.*`. Un boîtier rattaché de nouveau sous le même `boxName` garde son annexe et reçoit un nouveau jeton. Les refus du boîtier sont traduits pour qu'aucun ne soit un 401.

Le gestionnaire démarre une fois que le serveur écoute et s'arrête avec lui. Il ne démarre pas en mode shadow : une copie d'une vraie installation ne doit pas prendre une place sur les boîtiers, ni révoquer le jeton de l'original lors d'un retrait.

L'adresse doit être celle que le boîtier accepte lui-même comme `Host` (`annex-address.ts`) : une adresse IPv4 privée, `localhost` ou `solite-<6 hex>`, en `http` simple. Un nom n'est résolu qu'en IPv4 (`annex-lookup.ts`), parce qu'un boîtier ne répond pas à une question IPv6, et Sowel appelle ensuite l'adresse IP.

### Le lien { #annex-link }

`AnnexClient` garde un WebSocket vers le `/ws` du boîtier, avec le jeton dans l'en-tête `Authorization` et sans `Origin`. Il envoie aussi les requêtes HTTP, une à la fois.

| Cas                                       | Ce qui se passe                                         |
| ----------------------------------------- | ------------------------------------------------------- |
| Une requête sans réponse                  | Abandonnée après 10 s                                   |
| Le boîtier répond 503 `Busy`              | Renvoyée une fois                                       |
| Aucune trame depuis 45 s                  | Le lien est perdu, avec un nouvel essai toutes les 10 s |
| Le boîtier ferme avec 4001, ou répond 401 | `detached`, sans nouvel essai                           |

### Le miroir { #annex-mirror }

`AnnexMirror` garde les appareils, pièces et équipements du boîtier sous forme de lignes de Sowel. Il lit `/devices`, `/zones` et `/equipments`, écrit la différence dans une transaction, puis émet les événements habituels des gestionnaires, ou aucun si rien n'a changé.

- Il passe quand le lien s'établit, 2 s après le dernier événement de structure du boîtier, et quand un événement nomme un appareil ou une clé que Sowel ne connaît pas. Une lecture en échec ne change rien et recommence 30 s plus tard.
- La zone racine du boîtier devient la zone qui porte le nom de l'annexe, sous sa zone parente. Les identifiants du boîtier sont gardés dans `annex_remote_id`.
- Les valeurs et les états passent par `DeviceManager.updateDeviceData` et `updateDeviceStatus`, comme ceux d'une intégration. Données d'équipement, résumés de zone, historique et recettes n'ont besoin d'aucun code à part.
- Après 60 s injoignable, ou tout de suite si le boîtier est détaché, les appareils de l'annexe passent hors ligne.

**Une ligne en miroir ne se modifie que sur le boîtier.** Les gestionnaires de zones, d'équipements et d'appareils refusent tout autre changement, d'où qu'il vienne, avec un 409 : `Managed by the annex "<name>": change it on the box` (`src/shared/annex-ownership.ts`). Le miroir écrit par des méthodes `mirror*`, qui rendent leurs événements pour qu'il les émette après la transaction. Les plugins n'ont pas accès à ces méthodes, par leur `DeviceManager` restreint.

Les appareils appartiennent à `solite`, une intégration du moteur (`solite-integration.ts`) sans réglage, connectée quand une annexe l'est. Elle refuse `executeOrder` : les ordres vont aux équipements du boîtier, comme ci-dessous.

### Ordres vers un boîtier { #annex-orders }

`EquipmentManager.runOrder` remet un ordre sur un équipement en miroir à `AnnexManager`, juste après les contrôles « introuvable » et « désactivé ». Sowel n'y fait rien d'autre : ni découpage de vitesse de ventilation, ni recherche de liaison, ni contrôle de valeur, ni inversion. Le boîtier reçoit `POST /api/v1/equipments/<son id>/orders/<alias>` avec `{ value }` tel quel, et sa réponse devient `equipment.order.executed` ou `equipment.order.failed`. Routes, ordres de zone, recettes, modes et actions temporisées passent tous par là.

L'ordre prend son tour dans la file du client.

| Cas                                                           | Résultat                                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------ |
| Le lien est coupé                                             | Échoue aussitôt avec `Annex unreachable`, un 503 de la route |
| Son tour n'est pas venu après 10 s                            | Échoue sans être envoyé                                      |
| Le boîtier répond 503 `Busy`                                  | Renvoyé une fois, après 500 ms                               |
| La connexion ne peut pas se faire                             | Échoue avec `Annex unreachable`, et le lien est abandonné    |
| La connexion est coupée une fois l'ordre écrit                | Compte comme envoyé : personne ne sait ce qu'il est devenu   |
| Pas de réponse après 15 s (le boîtier abandonne à 12 s)       | Échoue, effet inconnu, et le lien est gardé                  |
| Le lien est perdu pendant l'attente, ou avant le second essai | Jamais envoyé sur le lien suivant                            |

Le [suivi des ordres](plugins.md#order-delivery-when-an-integration-is-unreachable) laisse ces ordres de côté : ils ne sont jamais retenus, renvoyés ni surveillés.

### Ce qui tourne sur le boîtier { #annex-automations }

`AnnexAutomationsReader` (`annex-automations.ts`) lit `/recipe-instances`, `/recipes` et `/modes` du boîtier après chaque passage du miroir, et 2 s après le dernier événement de recette ou de mode. Chaque événement ne relit que ce qu'il concerne. Les lectures se suivent dans la file du client, donc un ordre attend derrière l'une d'elles au plus.

`recipe.instance.state.changed` ne provoque une lecture que pour une instance en erreur, parce qu'une instance arrêtée n'envoie pas de `.stopped` quand on la désactive. `recipe.instance.error` donne son erreur à une instance jusqu'à ce qu'elle démarre ou s'arrête de nouveau.

Le résultat est gardé en mémoire, le dernier connu tant que le lien est coupé, et servi par `GET /api/v1/annexes/:id/automations`, avec les zones retrouvées par `annex_remote_id` et les noms dans la langue demandée. `annex.automations.changed` dit qu'il a changé. Rien n'est écrit dans la base, et les modes et recettes de Sowel ne voient jamais ceux du boîtier.

### Trouver les boîtiers du réseau { #annex-discovery }

`AnnexDiscovery` (`annex-discovery.ts`) cherche `_solite._tcp` en mDNS (`multicast-dns`), sur le port UDP 5353, partagé avec le répondeur du système.

- Il demande au démarrage et quand `GET /api/v1/annexes/discovered` est lu, au plus toutes les 10 s. Il demande aussi l'adresse d'un boîtier entendu sans elle.
- Il réunit les enregistrements PTR, SRV, TXT et A, dans quelque paquet qu'ils arrivent, et répond `http://<IPv4 privée>[:port]`. Les clés TXT qu'il lit sont `name`, `version` et `attached`, toutes facultatives.
- Un boîtier est gardé une minute après avoir été entendu, et retiré aussitôt s'il dit au revoir. 64 sont gardés au plus.
- Un socket en échec (port refusé, pas de multicast) écrit un avertissement, et la liste reste vide. Il en va de même dans le réseau bridge de Docker, qui n'entend rien : l'adresse se tape alors à la main.
- Il ne démarre pas en mode shadow.

Voir aussi le [guide utilisateur](../../user/annexes.md), l'[API](../api-reference.md#annexes-spec-230) et la [spec 230](https://github.com/mchacher/sowel/tree/main/specs/230-solite-annexes).

## Services gérés { #managed-services-spec-238 }

Spec 238. `src/services/` installe et fait tourner les programmes dont un logement a besoin à côté de Sowel, Mosquitto et Zigbee2MQTT, par le socket Docker. La page est **Administration > Connexions** (spec 243), route `/connections`, où mènent aussi `/integrations`, `/plugins` et `/services`. Le code ne connaît aucune intégration ni aucun service par son nom, et un test le vérifie.

!!! warning "Le socket Docker donne la main sur la machine"

    Qui contrôle Sowel contrôle l'hôte. La mise à jour automatique en dépendait déjà.

| Classe             | Rôle                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| **ServiceCatalog** | Lit `services/registry.json` depuis `main`, avec un cache et la copie livrée dans l'image en secours                               |
| **DockerHost**     | Le seul module qui parle à Docker, pour les services et pour la mise à jour. Il ne touche à rien qui n'ait les étiquettes de Sowel |
| **ServiceManager** | Tient les instances (`managed_service_instances`) et mène leurs opérations une à la fois                                           |
| **ServiceWiring**  | Relie les instances aux plugins qui en ont besoin, et écrit les réglages des plugins                                               |
| **SetupRunner**    | Exécute un formulaire de la page Connexions, du téléchargement au démarrage (spec 243)                                             |

- **Une entrée du catalogue n'est que des données** : une image épinglée par son digest, des saisies, ports, volumes, fichiers, variables, contrôle de santé, sauvegarde, et les capacités qu'elle fournit et demande. `manifest.ts` la compare à une liste d'autorisations (pas de conteneur privilégié, pas de chemin de l'hôte, propriétaires officiels seulement) et écarte ce qu'il refuse.
- **D'une instance à un conteneur.** `container-spec.ts` ajoute `no-new-privileges` et aucune capacité Linux au-delà de celles de l'entrée. `service-state.ts` déduit l'état de ce que Docker annonce : ses événements, et un contrôle au démarrage puis toutes les 60 s.
- **Une mise à jour peut revenir en arrière.** Elle copie les données, démarre la nouvelle image et attend qu'elle soit saine. Sinon l'image et les données précédentes reviennent. La copie est gardée jusqu'à ce que la nouvelle version ait fait ses preuves, même après un redémarrage de Sowel.
- **Raccordement.** Le manifest d'un plugin demande une capacité (`requires`), et le lien écrit ses réglages (`integration.<id>.*`). Une liste, comme celle des topics de base, change sur place, parce que son ordre fait partie de l'identité des appareils. Le raccordement dit aussi à une intégration quel service l'empêche de se connecter.
- **Un formulaire, un travail.** `SetupRunner` télécharge l'intégration, installe les services dans l'ordre, les relie, enregistre les réglages et démarre l'intégration. Il vérifie tout d'abord et mène un travail à la fois, en mémoire. Un échec garde ce qui est fait, et la même demande repart de là. `services/capabilities.json` dit comment chaque capacité est nommée, remplie et essayée. Il est livré avec Sowel et jamais téléchargé : un champ nouveau dans `services/registry.json` ferait refuser l'entrée par les versions déjà installées.
- **Sauvegarde.** `BackupManager` demande leurs données aux services (`services/<id de l'instance>/` dans l'archive). Une restauration les met de côté pour le démarrage suivant, où chaque instance manquante est refaite.
- **Les interfaces web** des services passent par `/services/<id de l'instance>/ui/` (`service-ui-proxy.ts`), HTTP et WebSocket, pour la session d'un administrateur seulement. Le cookie et l'en-tête `Authorization` de Sowel sont retirés au passage, et le relais se ferme avec la session.
- **Le mode shadow** liste les instances et ne change rien.

Voir aussi le [guide utilisateur](../../user/services.md), l'[API](../api-reference.md#services-geres-spec-238), l'[exploitation](../deployment.md#services-geres-spec-238) et la [spec 238](https://github.com/mchacher/sowel/tree/main/specs/238-managed-services).
