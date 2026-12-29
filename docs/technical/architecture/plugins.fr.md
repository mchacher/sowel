# Plugins et paquets { #plugin-architecture-v2-current }

Comment une intégration ou une recette est trouvée, vérifiée, installée, démarrée et mise à jour.
{ .sowel-lead }

Chaque intégration et chaque recette est un paquet distribué depuis GitHub (spec 053). Un Sowel neuf n'en a aucun : il télécharge ce que le propriétaire choisit dans un registre. Pour en écrire, voir [Développement de plugins](../plugin-development.md) et [Développement de recettes](../recipe-development.md).

## Cycle de vie d'une intégration { #integration-lifecycle }

```mermaid
flowchart TB
  accTitle: Cycle de vie d'un plugin d'intégration
  accDescr: Un paquet est choisi dans le registre ou dans une source personnelle, téléchargé, comparé à son SHA-256 et décompressé. Il est ensuite chargé puis, une fois ses réglages remplis, démarré. Le registre des intégrations relève son état et annonce chaque passage entre connecté et déconnecté. Une mise à jour décharge le plugin, remplace ses fichiers et le recharge. Une désinstallation le décharge et supprime ses fichiers.
  source["Registre ou source personnelle"]:::outside
  check["Télécharger<br/>SHA-256, version, archive"]
  load["Charger<br/>createPlugin, enregistrement"]
  start["Démarrer<br/>se connecte, déclare ses appareils"]
  up["Connecté"]:::key
  down["Déconnecté"]:::quiet
  unload["Décharger<br/>tout est fermé"]
  gone["Fichiers supprimés"]:::quiet
  source --> check --> load --> start --> up
  up -- "lien perdu" --> down
  down -- "lien revenu" --> up
  up -- "arrêt" --> unload
  unload -- "mise à jour" --> check
  unload -- "désinstallation" --> gone
```

1. **Charger.** Au démarrage, `PluginLoader.loadAll()` parcourt la table `plugins`, importe le fichier d'entrée de chaque paquet activé, appelle `createPlugin(deps)` et enregistre le résultat dans `IntegrationRegistry`. Un paquet dont les fichiers manquent, après une restauration par exemple, est d'abord téléchargé.
2. **Démarrer.** `IntegrationRegistry.startAll()` démarre les plugins configurés l'un après l'autre et attend chaque `start()`. Ceux qui interrogent un service reçoivent un `pollOffset`, 10 s de plus pour chacun, pour ne pas appeler tous leur cloud en même temps. Ce décalage porte sur leurs lectures et ne retarde aucun démarrage.
3. **Connecté.** Que `start()` soit terminé ne veut pas dire que le plugin est joignable : les connexions MQTT et les authentifications cloud finissent plus tard. Le registre relève `getStatus()` et émet `system.integration.connected` ou `system.integration.disconnected` à chaque changement, quoi que le plugin émette lui-même.
4. **Fonctionner.** Le plugin envoie ses valeurs par `deviceManager.updateDeviceData()`. Les ordres lui arrivent par `plugin.executeOrder()`.
5. **Mettre à jour.** Le plugin est déchargé, `PackageManager.updateFiles()` remplace ses fichiers, et il est rechargé. Si le téléchargement échoue, la version précédente redémarre.
6. **Désinstaller.** Le plugin est déchargé, puis `PackageManager.removeFiles()` supprime ses fichiers.

`stop()` arrête les minuteries et ferme les connexions. Les réglages d'une intégration sont des lignes de la table `settings`, nommées `integration.<id>.<clé>`, et se modifient dans l'interface.

## Les quatre services { #core-services }

| Service                 | Fichier                                    | Rôle                                                                                                                                      |
| ----------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **PackageManager**      | `src/packages/package-manager.ts`          | Télécharge, installe, met à jour et supprime les paquets, intégrations comme recettes. Garde leur état dans la table `plugins`.           |
| **PluginLoader**        | `src/plugins/plugin-loader.ts`             | Charge les intégrations : importe `dist/index.js`, appelle `createPlugin`, enregistre. Télécharge au démarrage les fichiers qui manquent. |
| **RecipeLoader**        | `src/recipes/recipe-loader.ts`             | Fait de même pour les recettes.                                                                                                           |
| **IntegrationRegistry** | `src/integrations/integration-registry.ts` | Tient les intégrations en marche, les démarre et les arrête, relève leur état.                                                            |

## Distribution { #distribution-model }

Chaque paquet a son propre dépôt GitHub, comme `mchacher/sowel-plugin-zigbee2mqtt`, et chaque version y porte une archive prête à l'emploi. Le **registre** est la liste des paquets disponibles. Sowel le lit à deux endroits :

- `plugins/registry.json` sur la branche `main` du dépôt de Sowel, gardé en cache une heure. Ouvrir Connexions ou Recettes le relit aussitôt par l'API GitHub, au plus toutes les 10 minutes, tout comme « Rafraîchir » (spec 249).
- la copie de ce fichier livrée dans l'image Docker, quand GitHub ne répond pas.

Installer un paquet depuis **Administration > Connexions**, ou depuis **Recettes**, se passe ainsi :

1. `PackageManager` demande à GitHub la version nommée par le registre, même si le dépôt en a publié une plus récente.
2. Il télécharge l'archive et compare son SHA-256 au registre.
3. Il la décompresse dans `plugins/<id>/`, sur le volume `sowel-plugins`.
4. Il ajoute une ligne à la table `plugins`.
5. Le chargeur importe le paquet et l'enregistre.

## Niveaux de confiance { #trust-tiers-specs-089-136 }

L'origine d'un paquet décide de ce qui prouve son intégrité (specs 089 et 136).

| Niveau         | Source                                             | Preuve d'intégrité                                            | À l'installation                                |
| -------------- | -------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------- |
| **Officiel**   | Registre central, propriétaire de la liste blanche | SHA-256 dans le registre, relecture du mainteneur             | Rien à confirmer                                |
| **Communauté** | Registre central, autre propriétaire               | SHA-256 dans le registre, relecture du changement de registre | Une confirmation, une fois                      |
| **Personnel**  | Un dépôt GitHub ajouté par un admin                | SHA-256 épinglé à la première installation                    | Une confirmation, puis une à chaque mise à jour |

Une **source personnelle** (spec 136) est un dépôt GitHub public qu'un admin ajoute, hors du registre central. `PersonalSourceManager` (`src/packages/personal-sources.ts`) tient la table `plugin_sources` et une vue en cache de la dernière version de chaque dépôt.

- **La première installation fait foi.** Sowel télécharge l'archive, montre son SHA-256 dans une confirmation, puis l'épingle dans `plugins.pinned_sha256`. Une mise à jour dont l'archive diffère demande une nouvelle confirmation. Une restauration télécharge la version installée et la compare au hash épinglé. Si cette version est introuvable, ne contient pas de paquet ou n'est pas l'archive épinglée, la dernière est essayée avec le même hash.
- **Les contrôles de la spec 089 s'appliquent tels quels** : hash, options de décompression, refus des liens symboliques qui sortent du dossier.
- **Trois contrôles de plus** ne concernent que ces paquets : le `repo` du manifest doit être celui de la source, l'id ne doit pas être un de ceux du registre, et `sowelVersion` doit accepter ce Sowel.
- Un paquet installé porte `plugins.source`, `registry` ou `personal`. Les versions d'un paquet personnel se lisent dans son propre dépôt, jamais dans le registre.

## Manifest { #plugin-manifest-format }

Chaque paquet a un `manifest.json` avec ses `id`, `type` (`integration` ou `recipe`), `name`, `description`, `icon` (un nom Lucide), `author`, `repo`, `version` et `tags`. Le [schéma du manifest](../plugin-development.md#schema-du-manifest) décrit chaque champ.

## Livraison des ordres quand une intégration est injoignable { #order-delivery-when-an-integration-is-unreachable }

Un ordre envoyé à une intégration déconnectée ne quitte jamais Sowel. Le suivi des ordres (spec 141) le garde, et le renvoie **une fois** si l'intégration se connecte peu après. Une commande programmée rejouée longtemps après son heure ferait plus de mal qu'une commande perdue. L'appelant reçoit son erreur dans les deux cas.

Certains ordres ne sont jamais renvoyés : l'impulsion d'un portail (spec 188), les touches d'une télécommande (`media_key`), un volume (`set_volume`, spec 256), les pas d'une caméra (`move_camera`) et les ordres sur ses positions enregistrées (spec 261).

Au démarrage, les instances de recettes partent en dernier, parce qu'une instance évalue et envoie ses ordres dès qu'elle commence. Sowel attend d'abord que les intégrations se disent connectées, pendant un temps limité, pour qu'un service cloud injoignable ne retienne pas toutes les automatisations. Un ordre parti trop tôt malgré tout est rattrapé par la règle ci-dessus. L'API et la liste des recettes n'attendent pas.

### Un ordre en échec ou sans réponse { #a-failed-or-unanswered-order }

`EquipmentManager` essaie une deuxième fois, 2 s plus tard, un ordre qui a échoué, sauf l'impulsion d'un portail, une touche de télécommande, un pas ou une position enregistrée de caméra : un plugin qui annonce une erreur a peut-être quand même envoyé le premier. Ce qui peut être renvoyé, ici et au retour d'un appareil, est décidé à un seul endroit, `src/equipments/order-repeat.ts`.

Sowel attend `executeOrder` pendant 65 s, plus longtemps qu'aucun plugin publié n'attend un de ses propres appels. Ensuite l'ordre compte comme échoué, avec une alarme sur l'intégration et `noAnswer: true` dans `equipment.order.failed`. Il a peut-être été exécuté : il n'est donc jamais renvoyé, quel qu'il soit. Une réponse plus tardive est seulement écrite dans les logs.

Un ordre de zone part vers toutes les intégrations en même temps. Dans une même intégration, les ordres gardent leur suite et chacun attend le précédent, 20 s au plus.

### Où l'effet d'un ordre est observé { #where-an-orders-effect-is-observed }

Quand `executeOrder` réussit, l'ordre est arrivé à l'intégration. Pour savoir si l'appareil a agi, le suivi guette l'apparition de la valeur demandée, et lève une alarme si elle ne vient pas. Il choisit la mesure à guetter dans cet ordre :

1. la liaison de données qui porte l'alias de l'ordre, **sur l'appareil auquel l'ordre est parti** ;
2. la même liaison sur un autre appareil, quand son type pourrait annoncer la valeur demandée ;
3. la donnée de l'appareil qui porte la clé de l'ordre. Un thermostat cloud y publie un état que personne n'a lié.

Sans aucune des trois, l'ordre est toujours suivi et renvoyé, mais ne lève pas d'alarme, puisque rien ne pourrait ensuite la résoudre.

La deuxième règle regarde le type parce qu'un alias peut porter deux choses. Sur un appareil muni d'une pince de mesure, `power` est à la fois le booléen envoyé et les watts relus, et les deux ne correspondent jamais (issue #901).

## Paquets officiels { #current-official-plugin-ecosystem }

La liste est `plugins/registry.json`, à la racine du dépôt, et l'interface la montre sous **Connexions > Ajouter** et **Recettes**. Un paquet officiel est un paquet dont le dépôt appartient à un propriétaire cité dans `OFFICIAL_OWNERS` (`src/packages/registry-types.ts`) ; le registre contient aussi des paquets écrits par des contributeurs.
