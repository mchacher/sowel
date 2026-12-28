# Guide technique

Comment Sowel est construit, comment l'appeler, l'étendre et le faire tourner.
{ .sowel-lead }

## Quelle page pour quel travail { #sections }

<!-- prettier-ignore-start -->

<div class="grid cards" markdown>

-   :material-sitemap-outline: **[Comprendre le moteur](architecture.md)**

    Le trajet d'un message, les parties du moteur et où est leur code. À lire en premier.

-   :material-database-outline: **[Lire le modèle de données](data-model.md)**

    Appareils, équipements, zones, modes et recettes : types, tables et événements. En anglais.

-   :material-lightning-bolt-outline: **[Suivre l'énergie](architecture/energy.md)**

    Qui reçoit le soleil, ce que ça coûte, et comment une recharge de voiture est comptée.

-   :material-api: **[Appeler l'API](api-reference.md)**

    Toutes les routes REST, les rôles qui y ont droit, et le WebSocket.

-   :material-puzzle-outline: **[Écrire un plugin](plugin-development.md)**

    Faire entrer une marque ou un protocole de plus dans Sowel.

-   :material-script-text-outline: **[Écrire une recette](recipe-development.md)**

    Une automatisation que chacun peut installer et régler.

-   :material-server-outline: **[Faire tourner un serveur](deployment.md)**

    Installer, mettre à jour, sauvegarder, restaurer et réparer.

-   :material-source-pull: **[Modifier le code](contributing.md)**

    Installation de développement, conventions, tests et pull requests.

-   :material-history: **[Savoir pourquoi c'est ainsi](../specs-index.md)**

    Une ligne par fonctionnalité conçue, avec sa spécification.

</div>

<!-- prettier-ignore-end -->

## Le fonctionnement, en une image { #vue-densemble }

Un **plugin** traduit chaque protocole ou service cloud. À partir de là, tout message suit la même chaîne, et chaque étape prévient la suivante d'un changement par un événement.

```mermaid
flowchart LR
  accTitle: Le trajet d'un message dans Sowel
  accDescr: Un appareil parle à son plugin, qui met à jour le gestionnaire d'appareils. Le gestionnaire d'équipements, les zones et les recettes suivent, chacun déclenché par un événement. Une recette peut envoyer un ordre, qui repart vers l'appareil par le plugin.
  D["Appareil<br/>un capteur, un relais"]:::outside --> P["Plugin<br/>traduit"]
  P --> E["Équipement<br/>ce qui est dans la pièce"]
  E --> Z["Zone<br/>résume la pièce"]
  E --> R["Recette<br/>décide"]:::key
  Z --> R
  R -- ordre --> E
```

- **Un appareil est sur le réseau, un équipement est dans la pièce.** Les personnes et les recettes n'ont affaire qu'aux équipements. Voir [Concepts clés](architecture.md#concepts-metier-cles).
- **Les changements circulent sous forme d'événements**, sur un bus typé. Voir [Le pipeline réactif](architecture.md#pipeline-reactif).
- **Chaque intégration et chaque recette est un plugin**, dans son propre dépôt. Un Sowel neuf n'en a aucun. Voir [Plugins et paquets](architecture/plugins.md).

## Index des specs { #index-des-specs }

Chaque fonctionnalité commence par une spécification, dans `specs/NNN-nom/` du dépôt. Ce guide cite leurs numéros, et l'[index des specs](../specs-index.md) les liste toutes, avec un résumé et un statut.
