# Guide utilisateur

Ce guide couvre l'installation, la configuration et l'utilisation de Sowel au quotidien.

## Qu'est-ce que Sowel ?

Sowel est un moteur de domotique. Au lieu de vous laisser gérer des centaines de devices un par un, il organise votre maison en trois couches :

- **Devices** : le matériel physique sur votre réseau (capteurs, interrupteurs, variateurs, thermostats). Découverts automatiquement depuis vos intégrations.
- **Équipements** : les unités fonctionnelles avec lesquelles vous interagissez ("Spots Cuisine", "Volets Chambre"). Chaque équipement se lie à un ou plusieurs devices.
- **Zones** : la structure spatiale de votre maison (Maison > Étage > Pièce). Les zones agrègent automatiquement les données de leurs équipements.

Vous raisonnez alors en pièces et en fonctions plutôt qu'en adresses Zigbee et en topics MQTT.

## Que peut faire Sowel ?

| Fonctionnalité          | Description                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Auto-découverte**     | Les devices apparaissent automatiquement depuis les intégrations configurées (Zigbee2MQTT, Panasonic CC, MCZ Maestro, Netatmo, et bien d'autres) |
| **Agrégation de zones** | État de la pièce en temps réel (température, mouvement, nombre de lumières, position des volets), calculé automatiquement                        |
| **Accueil**             | Page d'accueil personnalisable basée sur des widgets pour l'usage quotidien                                                                      |
| **Recettes**            | Modèles d'automatisation prêts à l'emploi, à remplir avec une zone, une lumière et un délai par exemple                                          |
| **Modes**               | Profils de fonctionnement nommés (Confort, Absence, Nuit) avec impacts par zone et planification calendaire                                      |
| **Suivi énergétique**   | Suivez la consommation avec ventilation HP/HC et autoconsommation                                                                                |
| **Accès distant**       | Accès sécurisé depuis n'importe où via Cloudflare Tunnel                                                                                         |

## Sections du guide

<!-- prettier-ignore-start -->

<div class="grid cards" markdown>

-   **[Préparer l'hôte](host-setup.md)**

    Installation de Docker et Mosquitto sur Raspberry Pi, Debian ou Ubuntu. À sauter si vous avez déjà les deux.

-   **[Premiers pas](getting-started.md)**

    Installation, première connexion et configuration initiale.

-   **[Équipements](equipments.md)**

    Création et gestion des équipements, liaison aux devices, types d'équipements.

-   **[Accueil](dashboard.md)**

    Widgets, personnalisation, mode édition.

-   **[Zones](zones.md)**

    Création de zones, affectation des équipements, agrégation automatique.

-   **[Modes](modes.md)**

    Profils de fonctionnement, impacts, planification calendaire.

-   **[Suivi énergétique](energy.md)**

    Suivi de la consommation, tarifs HP/HC, autoconsommation.

-   **[Accès distant](remote-access.md)**

    Accès sécurisé depuis l'extérieur de votre réseau domestique.

</div>

<!-- prettier-ignore-end -->
