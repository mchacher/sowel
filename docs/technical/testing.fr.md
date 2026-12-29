# Stratégie de tests { #testing-strategy }

Quel niveau de test attrape quoi, et où ajouter le vôtre.
{ .sowel-lead }

| Niveau                                 | La question à laquelle il répond                                 | Où                                                    | Quand il tourne                                         |
| -------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------- |
| [Unitaire](#unit)                      | Cette fonction ou ce service fait-il son travail ?               | `*.test.ts` à côté du code                            | À chaque pull request                                   |
| [Filet de sécurité](#safety-net)       | Que fait Sowel de chaque type d'équipement, sur chaque surface ? | `src/test-helpers/safety-net/`, `ui/src/safety-net/`  | À chaque pull request                                   |
| [Contrats figés](#frozen-contracts)    | Un nom dont d'autres dépendent est-il toujours là ?              | `equipment-contracts.test.ts`, `former-names.test.ts` | À chaque pull request                                   |
| [Essai de mise à jour](#upgrade-trial) | Une maison existante vit-elle pareil après la mise à jour ?      | `scripts/upgrade-trial/`                              | Pull requests qui touchent au moteur, et chaque release |
| [Interface](#interface)                | L'écran affiche-t-il et envoie-t-il ce qu'il faut ?              | `*.test.tsx` dans `ui/src/`                           | À chaque pull request                                   |
| [InfluxDB réel](#real-influxdb)        | L'énergie est-elle bien comptée, jusque dans les courbes ?       | `e2e/`                                                | À la main, avec Docker                                  |

`npm run validate` lance les niveaux de chaque pull request, avec les vérifications de types et le lint.

## Unitaire { #unit }

Le service testé est le vrai, sur une base SQLite en mémoire passée par toutes les migrations, avec de faux timers. Ce qui est hors de Sowel est simulé : un plugin, un broker, un cloud. Un correctif commence par le test qui montre le défaut.

Une route se teste avec sa vraie validation et son vrai gestionnaire. Un gestionnaire simulé accepte ce que le vrai refuse.

## Filet de sécurité { #safety-net }

Des tables écrites à la main disent, pour chaque type d'équipement et les appareils qui existent pour lui, ce que le formulaire associe, ce que chaque écran affiche et ce que chaque commande envoie au plugin. Le backend et l'interface lisent les mêmes tables.

Un refactoring ne change aucune ligne. Un changement fait pour être vu change ses lignes, et le diff des tables montre au relecteur ce qui bouge. Ce que Sowel fait mal aujourd'hui est rangé à part, dans `known-defects.ts`, avec son issue.

## Contrats figés { #frozen-contracts }

Les plugins, les recettes, les graphiques, les boutons et les boîtiers Solite vivent hors de ce dépôt et se servent de noms définis ici.

- Les **rôles** des 34 types d'équipement sont listés tels que publiés : on peut en ajouter un, jamais en renommer ni en supprimer.
- Les **catégories** peuvent changer, si l'ancien nom reste compris. `former-names.ts` le traduit, et son test liste tous les anciens noms.
- `plugin-declarations.json` garde ce que déclarent les plugins publiés. Le filet de sécurité et l'essai de mise à jour le lisent tous les deux.

## Essai de mise à jour { #upgrade-trial }

Les niveaux précédents testent le nouveau code seul. Celui-ci démarre pour de vrai la dernière version publiée, y construit une maison, puis vit la même journée sur les deux versions et compare : ce que répond l'API, et ce qu'envoie chaque commande, ordre de zone, mode, bouton et recette. Il revient ensuite à la dernière version publiée.

```bash
npm run test:upgrade
npm run test:upgrade -- --db /chemin/vers/la/copie.db
```

Une différence est un échec, sauf si `expected.json` l'annonce avec sa raison. Ce fichier est donc la liste de ce qu'une mise à jour change dans une maison existante. Le [README](https://github.com/mchacher/sowel/blob/main/scripts/upgrade-trial/README.md) (en anglais) donne les options et ce que l'essai ne voit pas.

Sur une pull request, le job ne fait pas partie des vérifications obligatoires et ne bloque pas un merge. Regardez-le avant de merger : s'il est rouge, une installation verra la différence. **Sur une release, il arrête tout** : aucune image n'est construite. Lancez-le sur `main` avant de poser le tag.

## Interface { #interface }

Les composants sont montés dans jsdom avec les vrais stores et les vraies traductions, et les requêtes sont interceptées. On vérifie ce qui est affiché et ce qui est envoyé, pas l'aspect : un changement visuel se regarde sur un Sowel qui tourne, en clair et en sombre, à la largeur d'un téléphone.

Quelques tests lisent le code source plutôt qu'un écran : contraste des couleurs, traductions manquantes, boutons et formes qui sortent du [design system](https://github.com/mchacher/sowel/tree/main/design-system).

## InfluxDB réel { #real-influxdb }

`npm run test:e2e` démarre un Sowel compilé et InfluxDB dans Docker, et vérifie l'énergie d'une maison avec panneaux et batterie, changements d'heure compris. À lancer quand `src/energy/`, `src/history/` ou une tâche d'agrégation change.

## Quel niveau pour mon changement ? { #which-level }

- **Une nouvelle fonction ou un correctif** : un test unitaire.
- **Un nouveau type d'équipement, ou un appareil qui s'associe autrement** : une ligne dans le filet de sécurité.
- **Un nom renommé ou supprimé** : à refuser pour un rôle. Pour une catégorie, traduisez l'ancien nom, puis annoncez-le dans l'essai de mise à jour.
- **Une migration, ou un changement dans ce qui est stocké** : lancez l'essai de mise à jour.
- **Un nouvel écran ou une nouvelle commande** : un test d'interface, et un coup d'œil sur un vrai Sowel.
