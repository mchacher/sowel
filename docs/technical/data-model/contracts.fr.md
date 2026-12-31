# Les contrats des équipements

Ce que lit chacun des 34 types d'équipement, les commandes qu'il accepte, et sous quels noms.
{ .sowel-lead }

## Un exemple : une ventilation { #example }

Une ventilation a deux vitesses. Elle est câblée sur un module à deux relais, un pour chaque vitesse.

Les deux relais disent la même chose : allumé ou éteint. Ils ont donc la même **catégorie**, `on_off_state`.

Mais ils ne font pas le même travail. L'un est la petite vitesse, l'autre la grande. La ventilation leur donne donc deux noms différents, leurs **rôles** : `low` et `high`.

Mettez maintenant le même module sur deux lampes. Le module n'a pas changé, ses catégories non plus. Les noms ont changé, car une lampe a un seul marche/arrêt, et il s'appelle `state`.

| Le module publie | Catégorie      | Rôle sur une ventilation | Rôle sur deux lampes         |
| ---------------- | -------------- | ------------------------ | ---------------------------- |
| `state_l1`       | `on_off_state` | `low`                    | `state` de la première lampe |
| `state_l2`       | `on_off_state` | `high`                   | `state` de la deuxième lampe |

La liste des rôles d'une ventilation est son **contrat**. Grâce à lui, une recette demande `high` à n'importe quelle ventilation, sans savoir de quel relais il s'agit.

## Les mots { #words }

| Mot            | Ce que c'est                                                                      | Qui décide                                  | Sur la ventilation            |
| -------------- | --------------------------------------------------------------------------------- | ------------------------------------------- | ----------------------------- |
| **Appareil**   | Le matériel présent sur le réseau                                                 | Le plugin le trouve                         | Le module à deux relais       |
| **Donnée**     | Une valeur que publie un appareil                                                 | L'appareil                                  | `state_l1` est allumé         |
| **Commande**   | Ce qu'on peut demander à un appareil. Le code l'appelle `order`                   | L'appareil                                  | Allumer `state_l1`            |
| **Catégorie**  | De quoi parle une donnée ou une commande : son sens, son unité, ses valeurs       | Le plugin la choisit dans la liste de Sowel | `on_off_state` : marche/arrêt |
| **Équipement** | Une chose de la maison, d'un seul type, reliée à un ou plusieurs appareils        | Vous le créez                               | La ventilation de la maison   |
| **Type**       | La sorte de chose qu'est un équipement                                            | Vous le choisissez à l'ajout                | `vmc`                         |
| **Rôle**       | Le nom d'une donnée ou d'une commande dans un équipement. L'API l'appelle `alias` | Le contrat                                  | `low`, `high`                 |
| **Contrat**    | La liste des rôles d'un type                                                      | Sowel, une fois par type                    | `low`, `high`, `speed`, …     |

Les catégories sont listées sur la [page des appareils](devices.md) (en anglais).

## Lire un contrat { #reading }

Chaque type a un tableau, avec une ligne par rôle. Les colonnes **Donnée** et **Commande** donnent les catégories que prend le rôle. Une case vide veut dire qu'il n'en a pas.

La colonne **Présence** dit quand un équipement a ce rôle :

| Présence              | Ce que cela veut dire                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| **Requis**            | L'équipement ne fait pas son travail sans lui                                                            |
| **Si publié**         | Sowel l'ajoute à la création de l'équipement, si un appareil le donne                                    |
| **Calculé par Sowel** | Aucun appareil ne le donne. Sowel le calcule à partir des autres                                         |
| **Ajouté à la main**  | Sowel ne l'ajoute jamais de lui-même. Le propriétaire l'ajoute sur la page de l'équipement, s'il le veut |

Une mise à jour n'ajoute jamais de rôle à un équipement qui existe. Quand un contrat en gagne un, la page de l'équipement annonce **1 nouvelle liaison disponible depuis ses appareils**.

### Les noms donnés par l'appareil { #names }

La plupart des rôles tiennent leur nom du contrat, quel que soit celui que l'appareil donne à la valeur : c'est ainsi que `state_l1` devient `low`. D'autres gardent le nom que leur donne l'appareil : les sondes d'un capteur, les réglages d'une caméra. Le tableau montre alors le nom habituel, et la ligne en dessous le dit. La plupart des mesures électriques gardent aussi leur nom.

Quand un nom est pris, le suivant reçoit un numéro : `battery`, puis `battery_2`.

### Ce que consomme un équipement { #own-use }

Une lampe, une pompe ou une vanne n'est pas là pour mesurer. Mais son relais le fait souvent, et l'équipement reçoit alors `power`, `energy`, `voltage` et `current`, à deux conditions :

1. **L'appareil commande une seule chose.** Avec plusieurs relais et une seule mesure, rien ne dit quel relais consomme. Les deux vitesses d'une ventilation comptent pour une seule chose.
2. **Aucun autre équipement n'a la puissance ou l'énergie de cet appareil.** La maison compterait deux fois la même consommation.

Le radiateur électrique est un cas à part. Son relais ne fait que piloter le fil pilote, et dirait 0 W pendant que le radiateur chauffe. Un radiateur prend donc ses mesures d'un module fil pilote, qui l'alimente, ou d'une pince.

Ces règles valent pour ce que Sowel fait de lui-même. Le propriétaire peut toujours ajouter une mesure à la main. Une prise, un chauffe-eau et un compteur ne sont pas concernés : mesurer est leur travail.

## Les 34 types { #types }

<!-- contracts: generated from src/shared/equipment-contracts.ts -->

<!-- prettier-ignore-start -->

<div class="grid cards sowel-links" markdown>

- [Lumières et prises](#lights-and-plugs)

    [Lumière (marche/arrêt)](#light_onoff)<br>[Lumière (Dimmable)](#light_dimmable)<br>[Lumière (Couleur)](#light_color)<br>[Prise ou relais](#switch)<br>[Bouton ou télécommande](#button)

- [Volets, portes et portail](#openings)

    [Volet](#shutter)<br>[Store banne](#awning)<br>[Porte](#door)<br>[Fenêtre](#window)<br>[Portail](#gate)<br>[Volet de piscine](#pool_cover)

- [Capteurs et météo](#sensors-and-weather)

    [Capteur](#sensor)<br>[Station météo](#weather)<br>[Prévisions météo](#weather_forecast)

- [Chauffage, air et eau](#heating-air-water)

    [Thermostat](#thermostat)<br>[Radiateur électrique](#heater)<br>[Chauffe-eau](#water_heater)<br>[Ventilation (VMC)](#vmc)<br>[Vanne d'arrosage](#water_valve)

- [Piscine](#pool)

    [Pompe de piscine](#pool_pump)<br>[Pompe à chaleur piscine](#pool_heat_pump)

- [Énergie](#energy)

    [Compteur d'énergie (sous-compteur)](#energy_meter)<br>[Compteur d'énergie (principal)](#main_energy_meter)<br>[Compteur d'énergie (production)](#energy_production_meter)<br>[Panneau photovoltaïque](#solar_panel)<br>[Batterie](#home_battery)<br>[Onduleur](#ups)

- [Voiture électrique](#car)

    [Borne de recharge](#ev_charger)<br>[Véhicule électrique](#electric_vehicle)

- [Machines, écrans et caméras](#machines-screens-cameras)

    [Lave-linge](#washing_machine)<br>[Électroménager](#appliance)<br>[Lecteur multimédia](#media_player)<br>[Afficheur Sowel](#display)<br>[Caméra](#camera)

</div>

<!-- prettier-ignore-end -->

<div class="sowel-contracts" markdown>

## Lumières et prises { #lights-and-plugs }

### Lumière (marche/arrêt) { #light_onoff }

Une lumière qui s'allume et s'éteint. La zone compte les lumières allumées, et les allume ou les éteint toutes.

`light_onoff`, proposé pour un appareil avec une commande marche/arrêt.

| Rôle                                    | Ce que c'est                                      | Donnée                                  | Commande       | Présence   |
| --------------------------------------- | ------------------------------------------------- | --------------------------------------- | -------------- | ---------- |
| `state`                                 | Allumé ou éteint.                                 | `on_off_state`                          | `toggle_power` | **Requis** |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                | Si publié  |

### Lumière (Dimmable) { #light_dimmable }

Une lumière dont l'intensité se règle. La zone peut aussi régler l'intensité de toutes ses lumières.

`light_dimmable`, proposé pour un appareil avec une commande marche/arrêt.

| Rôle                                    | Ce que c'est                                      | Donnée                                  | Commande         | Présence   |
| --------------------------------------- | ------------------------------------------------- | --------------------------------------- | ---------------- | ---------- |
| `state`                                 | Allumé ou éteint.                                 | `on_off_state`                          | `toggle_power`   | **Requis** |
| `brightness`                            | L'intensité de la lumière.                        | `light_brightness`                      | `set_brightness` | **Requis** |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                  | Si publié  |

### Lumière (Couleur) { #light_color }

Une lumière dont l'intensité et la couleur se règlent. La zone la traite comme une lumière à variateur.

`light_color`, proposé pour un appareil avec une commande marche/arrêt.

| Rôle                                    | Ce que c'est                                      | Donnée                                  | Commande         | Présence   |
| --------------------------------------- | ------------------------------------------------- | --------------------------------------- | ---------------- | ---------- |
| `state`                                 | Allumé ou éteint.                                 | `on_off_state`                          | `toggle_power`   | **Requis** |
| `brightness`                            | L'intensité de la lumière.                        | `light_brightness`                      | `set_brightness` | **Requis** |
| `color`                                 | La couleur, dans le format de l'appareil.         | `light_color`                           | `set_color`      | Si publié  |
| `color_temp`                            | Blanc chaud ou froid.                             | `light_color_temp`                      | `set_color_temp` | Si publié  |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                  | Si publié  |

### Prise ou relais { #switch }

Une prise, ou un relais qui commande une chose pour laquelle Sowel n'a pas de type. Mesurer fait partie de son travail.

`switch`, proposé pour un appareil avec une commande marche/arrêt.

| Rôle                                    | Ce que c'est                                                                      | Donnée                                  | Commande       | Présence         |
| --------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------- | -------------- | ---------------- |
| `state`                                 | Allumé ou éteint.                                                                 | `on_off_state`                          | `toggle_power` | **Requis**       |
| `solar_state`                           | Si le canal solaire est allumé.                                                   | `solar_state`                           |                | Ajouté à la main |
| `solar`                                 | Allume ou éteint le canal solaire. Un marche/arrêt ordinaire ne l'atteint jamais. |                                         | `solar_toggle` | Ajouté à la main |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme.                                                                | `power`, `energy`, `voltage`, `current` |                | Si publié        |

### Bouton ou télécommande { #button }

Un bouton mural ou une télécommande. Un appui peut changer de mode, lancer une recette ou envoyer une commande.

`button`, proposé pour un appareil qui publie `action`.

| Rôle      | Ce que c'est                                                 | Donnée    | Commande | Présence   |
| --------- | ------------------------------------------------------------ | --------- | -------- | ---------- |
| `action`  | L'appui, avec les mots de l'appareil : simple, double, long. | `action`  |          | **Requis** |
| `battery` | La pile à remplacer. Une pile faible déclenche une alerte.   | `battery` |          | Si publié  |

[Nommés par l'appareil](#names) : `action`.

## Volets, portes et portail { #openings }

### Volet { #shutter }

Un volet roulant. La zone compte les volets ouverts, et les ouvre, les arrête ou les ferme tous.

`shutter`, proposé pour un appareil avec une commande de mouvement ou de position.

| Rôle       | Ce que c'est                                                                                | Donnée             | Commande               | Présence   |
| ---------- | ------------------------------------------------------------------------------------------- | ------------------ | ---------------------- | ---------- |
| `state`    | Ouvrir, fermer, arrêter. C'est seulement une commande : la position dit où en est le volet. |                    | `shutter_move`         | **Requis** |
| `position` | Son ouverture : 100 est ouvert, 0 est fermé.                                                | `shutter_position` | `set_shutter_position` | Si publié  |
| `battery`  | La pile de son module, quand le module commande un seul moteur.                             | `battery`          |                        | Si publié  |

### Store banne { #awning }

Un store banne. Il fonctionne comme un volet, mais la zone ne le compte jamais comme tel.

`awning`, proposé pour les mêmes appareils qu'un volet.

| Rôle       | Ce que c'est                                                                | Donnée             | Commande               | Présence   |
| ---------- | --------------------------------------------------------------------------- | ------------------ | ---------------------- | ---------- |
| `state`    | Déployer, rétracter, arrêter. `CLOSE` déploie le store, `OPEN` le rétracte. |                    | `shutter_move`         | **Requis** |
| `position` | Sa sortie : 100 est déployé, 0 est rétracté.                                | `shutter_position` | `set_shutter_position` | Si publié  |
| `battery`  | La pile de son module, quand le module commande un seul moteur.             | `battery`          |                        | Si publié  |

### Porte { #door }

Une porte motorisée, celle d'un garage par exemple. La zone la compte comme ouverte, sauf si elle la sait fermée.

`door`, proposé pour les mêmes appareils qu'un volet.

| Rôle       | Ce que c'est                                                                                      | Donnée             | Commande               | Présence   |
| ---------- | ------------------------------------------------------------------------------------------------- | ------------------ | ---------------------- | ---------- |
| `state`    | Ouvrir, fermer, arrêter. Il dit aussi si la porte est ouverte, fermée, en mouvement ou en défaut. | `opening_state`    | `shutter_move`         | **Requis** |
| `position` | Son ouverture : 100 est ouvert, 0 est fermé.                                                      | `shutter_position` | `set_shutter_position` | Si publié  |

### Fenêtre { #window }

Une fenêtre motorisée. Elle fonctionne comme une porte, et la zone la compte à part des contacts de fenêtre.

`window`, proposé pour les mêmes appareils qu'un volet.

| Rôle       | Ce que c'est                                                                                        | Donnée             | Commande               | Présence   |
| ---------- | --------------------------------------------------------------------------------------------------- | ------------------ | ---------------------- | ---------- |
| `state`    | Ouvrir, fermer, arrêter. Il dit aussi si la fenêtre est ouverte, fermée, en mouvement ou en défaut. | `opening_state`    | `shutter_move`         | **Requis** |
| `position` | Son ouverture : 100 est ouvert, 0 est fermé.                                                        | `shutter_position` | `set_shutter_position` | Si publié  |

### Portail { #gate }

Un portail commandé par impulsion : la même commande l'ouvre, l'arrête et le ferme. Les contacts disent où il en est.

`gate`, proposé pour un appareil avec une commande d'impulsion ou de marche/arrêt, ou avec un contact.

| Rôle      | Ce que c'est                                       | Donnée                             | Commande                         | Présence          |
| --------- | -------------------------------------------------- | ---------------------------------- | -------------------------------- | ----------------- |
| `command` | L'impulsion qui ouvre, arrête ou ferme le portail. |                                    | `gate_trigger` ou `toggle_power` | **Requis**        |
| `contact` | Les contacts qui disent si le portail est fermé.   | `contact_door` ou `contact_window` |                                  | Si publié         |
| `state`   | Où en est le portail, d'après ses contacts.        | `opening_state`                    |                                  | Calculé par Sowel |

[Nommés par l'appareil](#names) : `contact`.

### Volet de piscine { #pool_cover }

Le volet d'une piscine. Il peut se refermer sur quelqu'un, donc ses commandes sont à part : fermer les volets d'une zone ne le fait jamais bouger.

`pool_cover`, proposé pour les mêmes appareils qu'un volet.

| Rôle          | Ce que c'est                                                                                                          | Donnée             | Commande                                        | Présence          |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------- | ----------------- |
| `state`       | Ouvrir, fermer, arrêter. Sur un simple module de volet, Sowel donne à la commande la catégorie d'un volet de piscine. |                    | `pool_cover_move` ou `shutter_move`             | **Requis**        |
| `position`    | Son ouverture : 100 est ouvert, 0 est fermé.                                                                          | `shutter_position` | `pool_cover_position` ou `set_shutter_position` | Si publié         |
| `cover_state` | Ouvert, fermé ou entre les deux, d'après la position.                                                                 | `opening_state`    |                                                 | Calculé par Sowel |

## Capteurs et météo { #sensors-and-weather }

### Capteur { #sensor }

Tout ce qui mesure ou détecte dans une pièce. Ses données font les moyennes, le mouvement et les alertes de la zone.

`sensor`, proposé pour un appareil qui publie une des données du tableau autre que `motion_sensitivity` ou `battery`.

| Rôle          | Ce que c'est                                                              | Donnée                                                                        | Commande                 | Présence  |
| ------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------ | --------- |
| `occupancy`   | Quelqu'un est là.                                                         | `motion`                                                                      |                          | Si publié |
| `sensitivity` | La facilité avec laquelle le détecteur de mouvement réagit.               | `motion_sensitivity`                                                          | `set_motion_sensitivity` | Si publié |
| `contact`     | Le contact d'une porte ou d'une fenêtre. `true` veut dire fermé.          | `contact_door` ou `contact_window`                                            |                          | Si publié |
| `water_leak`  | Une fuite d'eau.                                                          | `water_leak`                                                                  |                          | Si publié |
| `smoke`       | De la fumée.                                                              | `smoke`                                                                       |                          | Si publié |
| `temperature` | Seul l'air de la pièce, `temperature`, compte dans la moyenne de la zone. | `temperature`, `temperature_water`, `temperature_soil` ou `temperature_other` |                          | Si publié |
| `humidity`    | Seul l'air de la pièce, `humidity`, compte dans la moyenne de la zone.    | `humidity`, `humidity_soil` ou `humidity_other`                               |                          | Si publié |
| `pressure`    | La pression de l'air.                                                     | `pressure`                                                                    |                          | Si publié |
| `illuminance` | La lumière dans la pièce.                                                 | `luminosity`                                                                  |                          | Si publié |
| `co2`         | Le CO₂ dans l'air.                                                        | `co2`                                                                         |                          | Si publié |
| `voc`         | Les composés volatils dans l'air.                                         | `voc`                                                                         |                          | Si publié |
| `noise`       | Le niveau de bruit.                                                       | `noise`                                                                       |                          | Si publié |
| `battery`     | La pile à remplacer. Une pile faible déclenche une alerte.                | `battery`                                                                     |                          | Si publié |

[Nommés par l'appareil](#names) : `occupancy`, `sensitivity`, `contact`, `water_leak`, `smoke`, `temperature`, `humidity`, `pressure`, `illuminance`, `co2`, `voc`, `noise`.

### Station météo { #weather }

Une station météo. Les moyennes de la zone n'en tiennent pas compte.

`weather`, proposé pour un appareil qui publie une des données du tableau autre que `co2` ou `battery`.

| Rôle            | Ce que c'est                                                        | Donnée                                 | Commande | Présence  |
| --------------- | ------------------------------------------------------------------- | -------------------------------------- | -------- | --------- |
| `temperature`   | Dehors, ou dans la pièce d'un module intérieur.                     | `temperature` ou `temperature_outdoor` |          | Si publié |
| `humidity`      | Dehors, ou dans la pièce d'un module intérieur.                     | `humidity` ou `humidity_outdoor`       |          | Si publié |
| `pressure`      | La pression de l'air.                                               | `pressure`                             |          | Si publié |
| `wind_strength` | La vitesse du vent. Sa direction et ses rafales sont gardées aussi. | `wind`                                 |          | Si publié |
| `rain`          | La pluie de l'heure. Les cumuls de la station sont gardés aussi.    | `rain`                                 |          | Si publié |
| `noise`         | Le niveau de bruit.                                                 | `noise`                                |          | Si publié |
| `co2`           | Le CO₂ dans l'air.                                                  | `co2`                                  |          | Si publié |
| `battery`       | La pile à remplacer. Une pile faible déclenche une alerte.          | `battery`                              |          | Si publié |

[Nommés par l'appareil](#names) : `temperature`, `humidity`, `pressure`, `wind_strength`, `rain`, `noise`, `co2`.

### Prévisions météo { #weather_forecast }

La météo des cinq prochains jours. Le tableau montre le premier jour. Les autres ont les mêmes rôles, de `j2_` à `j5_`.

`weather_forecast`, proposé pour un appareil qui publie `j1_condition`.

| Rôle            | Ce que c'est                                                   | Donnée                | Commande | Présence   |
| --------------- | -------------------------------------------------------------- | --------------------- | -------- | ---------- |
| `j1_condition`  | Le temps prévu.                                                | `weather_condition`   |          | **Requis** |
| `j1_temp_max`   | La température la plus haute. La plus basse est `j1_temp_min`. | `temperature_outdoor` |          | Si publié  |
| `j1_rain_prob`  | La probabilité de pluie, en %.                                 | `rain`                |          | Si publié  |
| `j1_wind_gusts` | Les rafales prévues.                                           | `wind`                |          | Si publié  |

[Nommés par l'appareil](#names) : `j1_condition`, `j1_temp_max`, `j1_rain_prob`, `j1_wind_gusts`.

## Chauffage, air et eau { #heating-air-water }

### Thermostat { #thermostat }

Un thermostat, une climatisation ou un poêle : on lui donne une température à atteindre. La zone peut tous les régler d'un coup. Le nom `power` y est deux fois, pour une commande et pour une donnée.

`thermostat`, proposé pour un appareil qui a un `setpoint` ou accepte `set_setpoint`.

| Rôle                           | Ce que c'est                                                    | Donnée                         | Commande             | Présence   |
| ------------------------------ | --------------------------------------------------------------- | ------------------------------ | -------------------- | ---------- |
| `setpoint`                     | La température à atteindre.                                     | `setpoint`                     | `set_setpoint`       | **Requis** |
| `temperature`                  | La température de la pièce.                                     | `temperature`                  |                      | Si publié  |
| `outsideTemperature`           | La température extérieure.                                      | `temperature_outdoor`          |                      | Si publié  |
| `state`                        | S'il est en marche.                                             | `on_off_state`                 |                      | Si publié  |
| `power`                        | L'allume ou l'éteint.                                           |                                | `toggle_power`       | Si publié  |
| `operationMode`                | Auto, chaud, froid, sec, ventilation ou arrêt.                  | `operation_mode`               | `set_operation_mode` | Si publié  |
| `power`                        | Ce qu'il consomme maintenant, en watts.                         | `power`                        |                      | Si publié  |
| `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use).               | `energy`, `voltage`, `current` |                      | Si publié  |
| `humidity`                     | L'humidité de la pièce. Elle compte dans la moyenne de la zone. | `humidity`                     |                      | Si publié  |
| `battery`                      | La pile à remplacer. Une pile faible déclenche une alerte.      | `battery`                      |                      | Si publié  |

Toutes les autres commandes de l'appareil sont gardées aussi, avec ses données en `generic`, sous le nom que leur donne l'appareil. [Nommés par l'appareil](#names) : `humidity`.

### Radiateur électrique { #heater }

Un radiateur électrique commandé par son fil pilote, avec un relais ou un module fil pilote. Un seul des deux rôles requis suffit. La zone règle le mode de tous ses radiateurs.

`heater`, proposé pour un appareil qui publie `generic`, `on_off_state` ou `pilot_wire_mode`.

| Rôle                                    | Ce que c'est                                                                                                   | Donnée                                  | Commande              | Présence   |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------- | ---------- |
| `state`                                 | Le relais du fil pilote. Allumé veut dire éco, éteint veut dire confort.                                       | `on_off_state`                          | `toggle_power`        | **Requis** |
| `pilot_wire_mode`                       | L'ordre du fil pilote, de confort à arrêt.                                                                     | `pilot_wire_mode`                       | `set_pilot_wire_mode` | **Requis** |
| `power`, `energy`, `voltage`, `current` | Ce que le radiateur consomme, d'après un module fil pilote ou une pince, [jamais d'après un relais](#own-use). | `power`, `energy`, `voltage`, `current` |                       | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

### Chauffe-eau { #water_heater }

Un ballon d'eau chaude commandé par un relais. Un second relais peut être réservé au surplus solaire. Mesurer fait partie de son travail.

`water_heater`, proposé pour un appareil avec une commande marche/arrêt.

| Rôle                                    | Ce que c'est                                                                      | Donnée                                  | Commande       | Présence         |
| --------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------- | -------------- | ---------------- |
| `state`                                 | Allumé ou éteint.                                                                 | `on_off_state`                          | `toggle_power` | **Requis**       |
| `solar_state`                           | Si le canal solaire est allumé.                                                   | `solar_state`                           |                | Ajouté à la main |
| `solar`                                 | Allume ou éteint le canal solaire. Un marche/arrêt ordinaire ne l'atteint jamais. |                                         | `solar_toggle` | Ajouté à la main |
| `water_temperature`                     | L'eau du ballon.                                                                  | `temperature` ou `temperature_water`    |                | Si publié        |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme.                                                                | `power`, `energy`, `voltage`, `current` |                | Si publié        |

### Ventilation (VMC) { #vmc }

Une ventilation à une ou deux vitesses, avec un relais pour chacune. Pour changer de vitesse, Sowel éteint un relais avant d'allumer l'autre.

`vmc`, proposé pour un appareil avec une ou deux commandes marche/arrêt. Dans l'ordre de leurs noms, la première devient `low` et la seconde `high`.

| Rôle                                    | Ce que c'est                                                                          | Donnée                                  | Commande       | Présence          |
| --------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------- | -------------- | ----------------- |
| `low`                                   | La petite vitesse.                                                                    | `on_off_state`                          | `toggle_power` | **Requis**        |
| `high`                                  | La grande vitesse.                                                                    | `on_off_state`                          | `toggle_power` | Si publié         |
| `speed`                                 | La vitesse, d'après les deux relais. Elle peut aussi se régler : `off`, `v1` ou `v2`. | `generic`                               |                | Calculé par Sowel |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use).                                     | `power`, `energy`, `voltage`, `current` |                | Si publié         |

### Vanne d'arrosage { #water_valve }

Une vanne d'arrosage. La zone compte les vannes ouvertes et additionne leur débit. Les réglages d'une vanne d'irrigation ont leurs propres noms : `duration`, `interval`, `capacity`, `cycles` et `autoCloseOnShortage`.

`water_valve`, proposé pour un appareil qui donne un débit ou un réglage d'irrigation.

| Rôle                                    | Ce que c'est                                               | Donnée                                  | Commande       | Présence   |
| --------------------------------------- | ---------------------------------------------------------- | --------------------------------------- | -------------- | ---------- |
| `state`                                 | Allumé veut dire ouverte, éteint veut dire fermée.         | `on_off_state`                          | `toggle_power` | **Requis** |
| `flow`                                  | Le débit d'eau.                                            | `water_flow`                            |                | Si publié  |
| `battery`                               | La pile à remplacer. Une pile faible déclenche une alerte. | `battery`                               |                | Si publié  |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use).          | `power`, `energy`, `voltage`, `current` |                | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

## Piscine { #pool }

### Pompe de piscine { #pool_pump }

La pompe de filtration d'une piscine, sur un relais.

`pool_pump`, proposé pour un appareil avec une commande marche/arrêt.

| Rôle                                    | Ce que c'est                                      | Donnée                                  | Commande       | Présence          |
| --------------------------------------- | ------------------------------------------------- | --------------------------------------- | -------------- | ----------------- |
| `state`                                 | Allumé ou éteint.                                 | `on_off_state`                          | `toggle_power` | **Requis**        |
| `runtime_daily`                         | Son temps de marche du jour.                      | `runtime_daily`                         |                | Calculé par Sowel |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use). | `power`, `energy`, `voltage`, `current` |                | Si publié         |

### Pompe à chaleur piscine { #pool_heat_pump }

La pompe à chaleur d'une piscine. On lui donne une température d'eau à atteindre. Elle peut aussi lire le relais de la filtration, pour savoir quand l'eau circule.

`pool_heat_pump`, proposé pour un appareil qui a une consigne et une température d'eau, et ne mesure aucune pièce.

| Rôle                                    | Ce que c'est                                                      | Donnée                                  | Commande       | Présence   |
| --------------------------------------- | ----------------------------------------------------------------- | --------------------------------------- | -------------- | ---------- |
| `temperature`                           | L'eau de la piscine.                                              | `temperature_water`                     |                | **Requis** |
| `setpoint`                              | La température à atteindre.                                       | `setpoint`                              | `set_setpoint` | **Requis** |
| `mode`                                  | Son mode, avec les mots du fabricant.                             | `operation_mode`                        |                | Si publié  |
| `outdoor_temperature`                   | L'air extérieur.                                                  | `temperature_outdoor`                   |                | Si publié  |
| `state`                                 | Le relais de la pompe de filtration. Ici, Sowel le lit seulement. | `on_off_state`                          |                | Si publié  |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme, à [deux conditions](#own-use).                 | `power`, `energy`, `voltage`, `current` |                | Si publié  |

[Nommés par l'appareil](#names) : `mode`, `outdoor_temperature`.

## Énergie { #energy }

### Compteur d'énergie (sous-compteur) { #energy_meter }

Un compteur sur un circuit ou une machine. Il compte comme une consommation de la maison.

`energy_meter`, proposé pour un appareil qui publie `energy` ou `power`.

| Rôle                                    | Ce que c'est                | Donnée                                  | Commande | Présence  |
| --------------------------------------- | --------------------------- | --------------------------------------- | -------- | --------- |
| `power`, `energy`, `voltage`, `current` | Ce que le circuit consomme. | `power`, `energy`, `voltage`, `current` |          | Si publié |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil. Celle qui porte le nom d'une donnée du tableau, ou d'un chiffre que Sowel calcule, reçoit un numéro : `energy_day_2`.

### Compteur d'énergie (principal) { #main_energy_meter }

Le compteur entre la maison et le réseau. Une maison en a un seul.

`main_energy_meter`, proposé pour un appareil qui publie `energy`.

| Rôle                                    | Ce que c'est                                                                       | Donnée                                  | Commande | Présence  |
| --------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------- | -------- | --------- |
| `power`, `energy`, `voltage`, `current` | Ce que la maison prend au réseau. La puissance est négative quand elle en renvoie. | `power`, `energy`, `voltage`, `current` |          | Si publié |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil. Celle qui porte le nom d'une donnée du tableau, ou d'un chiffre que Sowel calcule, reçoit un numéro : `energy_day_2`.

### Compteur d'énergie (production) { #energy_production_meter }

Le compteur de ce que produisent les panneaux solaires. Une maison en a un seul, et il ne compte jamais comme une consommation.

`energy_production_meter`, proposé pour un appareil qui publie `energy` ou `power`.

| Rôle                                    | Ce que c'est                                        | Donnée                                  | Commande | Présence  |
| --------------------------------------- | --------------------------------------------------- | --------------------------------------- | -------- | --------- |
| `power`, `energy`, `voltage`, `current` | Ce que les panneaux produisent, en valeur positive. | `power`, `energy`, `voltage`, `current` |          | Si publié |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil. Celle qui porte le nom d'une donnée du tableau, ou d'un chiffre que Sowel calcule, reçoit un numéro : `energy_day_2`.

### Panneau photovoltaïque { #solar_panel }

Un panneau solaire, pour le suivre à part des autres. Il ne compte jamais comme une consommation.

`solar_panel`, proposé pour un appareil qui mesure une puissance et n'accepte aucune commande, ou une voie d'un onduleur solaire.

| Rôle                                    | Ce que c'est                          | Donnée                                  | Commande | Présence  |
| --------------------------------------- | ------------------------------------- | --------------------------------------- | -------- | --------- |
| `power`, `energy`, `voltage`, `current` | Ce que le panneau produit.            | `power`, `energy`, `voltage`, `current` |          | Si publié |
| `temperature`                           | La température de l'onduleur solaire. | `temperature_device`                    |          | Si publié |

[Nommés par l'appareil](#names) : `temperature`.

### Batterie { #home_battery }

La batterie d'une maison. Elle n'est ni une consommation, ni une production. Une maison en a une seule en service.

`home_battery`, proposé pour un appareil qui donne la puissance d'une batterie, ou un compteur placé sur elle.

| Rôle               | Ce que c'est                                                                                                        | Donnée                     | Commande            | Présence   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------- | ---------- |
| `battery_power`    | Positive en charge, négative en décharge.                                                                           | `battery_power` ou `power` |                     | **Requis** |
| `battery_level`    | Sa charge, en %.                                                                                                    | `battery_level`            |                     | Si publié  |
| `battery_setpoint` | La puissance demandée à la batterie, de même signe que `battery_power` : 0, elle est au repos. Seul Sowel l'envoie. | `battery_setpoint`         | `set_battery_power` | Si publié  |
| `cell_voltage_min` | La tension de sa cellule la plus basse. Elle chute quand la batterie est presque vide, quoi que dise son niveau.    | `battery_cell_voltage`     |                     | Si publié  |
| `cell_voltage_max` | La tension de sa cellule la plus haute. Un écart avec la plus basse trahit une cellule faible.                      | `battery_cell_voltage`     |                     | Si publié  |
| `temperature`      | Sa température.                                                                                                     | `temperature_device`       |                     | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil. [Nommés par l'appareil](#names) : `cell_voltage_min`, `cell_voltage_max`, `temperature`.

### Onduleur { #ups }

Un onduleur, qui garde les ordinateurs allumés pendant une coupure. Sowel le lit seulement.

`ups`, proposé pour un appareil qui publie `ups_status`, `battery_runtime` ou `ups_load`.

| Rôle              | Ce que c'est                                                               | Donnée               | Commande | Présence   |
| ----------------- | -------------------------------------------------------------------------- | -------------------- | -------- | ---------- |
| `status`          | Sur secteur, sur batterie, batterie faible, etc.                           | `ups_status`         |          | **Requis** |
| `battery`         | La charge de sa batterie, en %.                                            | `battery`            |          | Si publié  |
| `battery_runtime` | Le temps pendant lequel il peut encore tenir.                              | `battery_runtime`    |          | Si publié  |
| `load`            | La part de sa puissance nominale utilisée, en %. Jamais des watts.         | `ups_load`           |          | Si publié  |
| `input_voltage`   | La tension du secteur. Les autres tensions qu'il donne sont gardées aussi. | `voltage`            |          | Si publié  |
| `ups_temperature` | Sa température.                                                            | `temperature_device` |          | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil. [Nommés par l'appareil](#names) : `status`, `battery_runtime`, `load`, `input_voltage`, `ups_temperature`.

## Voiture électrique { #car }

### Borne de recharge { #ev_charger }

Une borne de recharge pour une voiture. Une borne qui ne dit rien d'elle-même peut être suivie par un simple compteur.

`ev_charger`, proposé pour un appareil qui publie `ev_vehicle_state` ou accepte `set_ev_charge_current`, ou un appareil qui mesure une puissance.

| Rôle                                    | Ce que c'est                                                          | Donnée                                  | Commande                | Présence  |
| --------------------------------------- | --------------------------------------------------------------------- | --------------------------------------- | ----------------------- | --------- |
| `state`                                 | Si la charge est autorisée.                                           | `on_off_state`                          | `toggle_power`          | Si publié |
| `vehicle`                               | Ce que la borne voit de la voiture : débranchée, branchée, en charge. | `ev_vehicle_state`                      |                         | Si publié |
| `charge_current`                        | Le courant demandé. Celui qui est mesuré est `current`.               | `ev_charge_current`                     | `set_ev_charge_current` | Si publié |
| `session_energy`                        | L'énergie depuis le branchement.                                      | `session_energy`                        |                         | Si publié |
| `charger_temperature`                   | Sa température.                                                       | `temperature` ou `temperature_device`   |                         | Si publié |
| `power`, `energy`, `voltage`, `current` | Ce que la charge consomme.                                            | `power`, `energy`, `voltage`, `current` |                         | Si publié |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

### Véhicule électrique { #electric_vehicle }

Une voiture électrique, telle que le service du constructeur la décrit. Elle ne compte jamais comme une consommation : la borne la mesure déjà.

`electric_vehicle`, proposé pour un appareil qui publie `ev_range`, `ev_plugged` ou `ev_charging_state`.

| Rôle             | Ce que c'est                                              | Donnée              | Commande              | Présence   |
| ---------------- | --------------------------------------------------------- | ------------------- | --------------------- | ---------- |
| `battery_level`  | Sa charge, en %.                                          | `battery_level`     |                       | **Requis** |
| `range`          | La distance qu'elle peut encore faire.                    | `ev_range`          |                       | Si publié  |
| `plugged`        | Si elle est branchée.                                     | `ev_plugged`        |                       | Si publié  |
| `charging_state` | Ce que la voiture dit de sa charge.                       | `ev_charging_state` |                       | Si publié  |
| `reported_at`    | La date de son dernier relevé.                            | `ev_reported_at`    |                       | Si publié  |
| `at_home`        | Si elle est à la maison.                                  | `ev_at_home`        |                       | Si publié  |
| `mileage`        | Son kilométrage.                                          | `ev_mileage`        |                       | Si publié  |
| `charge_limit`   | Le niveau auquel sa charge s'arrête.                      | `ev_charge_limit`   | `set_ev_charge_limit` | Si publié  |
| `charge_power`   | La puissance de charge que la voiture annonce.            | `ev_charge_power`   |                       | Si publié  |
| `wake`           | Réveille la voiture.                                      |                     | `wake`                | Si publié  |
| `charge_start`   | Démarre la charge.                                        |                     | `ev_charge_start`     | Si publié  |
| `refresh`        | Relit le dernier relevé de la voiture, sans la réveiller. |                     | `ev_refresh`          | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

## Machines, écrans et caméras { #machines-screens-cameras }

### Lave-linge { #washing_machine }

Une machine qui fait des cycles. Sowel la lit et ne la commande jamais.

`washing_machine`, proposé pour un appareil qui publie `appliance_state`, `cycle_phase` ou `power`.

| Rôle                                    | Ce que c'est                                                                       | Donnée                                  | Commande | Présence   |
| --------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------- | -------- | ---------- |
| `state`                                 | Ce que fait la machine.                                                            | `appliance_state`                       |          | **Requis** |
| `on`                                    | Allumée ou éteinte. Le nom `state` est pris par ce que fait la machine.            | `on_off_state`                          |          | Si publié  |
| `phase`                                 | L'étape du cycle.                                                                  | `cycle_phase`                           |          | Si publié  |
| `progress`                              | L'avancement du cycle, en %.                                                       | `cycle_progress`                        |          | Si publié  |
| `remaining_time`                        | Le temps restant.                                                                  | `cycle_remaining_time`                  |          | Si publié  |
| `cycle_energy`                          | L'énergie depuis le début du cycle.                                                | `session_energy`                        |          | Si publié  |
| `cycle_water`                           | L'eau depuis le début du cycle.                                                    | `cycle_water`                           |          | Si publié  |
| `door`                                  | La porte de la machine. Elle ne compte jamais comme une porte ouverte de la pièce. | `appliance_door`                        |          | Si publié  |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme.                                                                 | `power`, `energy`, `voltage`, `current` |          | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

### Électroménager { #appliance }

Toute autre machine de la maison, avec le contrat d'un lave-linge. Une recette peut déduire `state` de la puissance d'une prise.

`appliance`, proposé pour un appareil qui publie `appliance_state`, `cycle_phase` ou `power`.

| Rôle                                    | Ce que c'est                                                                       | Donnée                                  | Commande | Présence   |
| --------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------- | -------- | ---------- |
| `state`                                 | Ce que fait la machine.                                                            | `appliance_state`                       |          | **Requis** |
| `on`                                    | Allumée ou éteinte. Le nom `state` est pris par ce que fait la machine.            | `on_off_state`                          |          | Si publié  |
| `phase`                                 | L'étape du cycle.                                                                  | `cycle_phase`                           |          | Si publié  |
| `progress`                              | L'avancement du cycle, en %.                                                       | `cycle_progress`                        |          | Si publié  |
| `remaining_time`                        | Le temps restant.                                                                  | `cycle_remaining_time`                  |          | Si publié  |
| `cycle_energy`                          | L'énergie depuis le début du cycle.                                                | `session_energy`                        |          | Si publié  |
| `cycle_water`                           | L'eau depuis le début du cycle.                                                    | `cycle_water`                           |          | Si publié  |
| `door`                                  | La porte de la machine. Elle ne compte jamais comme une porte ouverte de la pièce. | `appliance_door`                        |          | Si publié  |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme.                                                                 | `power`, `energy`, `voltage`, `current` |          | Si publié  |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

### Lecteur multimédia { #media_player }

Une télévision, une barre de son ou un amplificateur. Rien n'est requis : un appareil peut ne savoir que s'allumer et s'éteindre.

`media_player`, proposé pour un appareil avec un volume, une source, une chaîne, un mode muet ou des touches de télécommande.

| Rôle                                    | Ce que c'est                   | Donnée                                  | Commande       | Présence  |
| --------------------------------------- | ------------------------------ | --------------------------------------- | -------------- | --------- |
| `state`                                 | Allumé ou éteint.              | `on_off_state`                          | `toggle_power` | Si publié |
| `input_source`                          | La source.                     | `media_input`                           | `set_input`    | Si publié |
| `volume`                                | Le volume.                     | `media_volume`                          | `set_volume`   | Si publié |
| `mute`                                  | Le son est coupé.              | `media_mute`                            | `toggle_mute`  | Si publié |
| `channel`                               | La chaîne.                     | `media_channel`                         |                | Si publié |
| `key`                                   | Une touche de la télécommande. |                                         | `media_key`    | Si publié |
| `power`, `energy`, `voltage`, `current` | Ce qu'il consomme.             | `power`, `energy`, `voltage`, `current` |                | Si publié |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil.

### Afficheur Sowel { #display }

Un petit écran qui montre la maison.

`display`, proposé pour un appareil qui publie `display_brightness`, `language` ou `rssi`.

| Rôle               | Ce que c'est                   | Donnée               | Commande                 | Présence  |
| ------------------ | ------------------------------ | -------------------- | ------------------------ | --------- |
| `brightness`       | La luminosité de l'écran.      | `display_brightness` | `set_display_brightness` | Si publié |
| `language`         | La langue de l'écran.          | `language`           | `set_language`           | Si publié |
| `wake`             | Réveille l'écran.              |                      | `wake`                   | Si publié |
| `rssi`             | La force de son signal radio.  | `rssi`               |                          | Si publié |
| `uptime`           | Le temps depuis son démarrage. | `uptime`             |                          | Si publié |
| `firmware_version` | La version de son logiciel.    | `firmware_version`   |                          | Si publié |

Les autres données du fabricant, publiées en `generic`, sont gardées sous le nom que leur donne l'appareil. [Nommés par l'appareil](#names) : `brightness`, `language`, `wake`, `rssi`, `uptime`, `firmware_version`.

### Caméra { #camera }

Une caméra. Sowel montre son image et sa vidéo. Ce qu'elle détecte, son éclairage et sa sirène sont ajoutés par le propriétaire, s'il le veut.

`camera`, proposé pour un appareil qui publie une des données du tableau.

| Rôle            | Ce que c'est                                                                      | Donnée                     | Commande                       | Présence         |
| --------------- | --------------------------------------------------------------------------------- | -------------------------- | ------------------------------ | ---------------- |
| `snapshot_url`  | L'image fixe.                                                                     | `camera_snapshot_url`      |                                | Si publié        |
| `stream_url`    | La vidéo en direct.                                                               | `camera_stream_url`        |                                | Si publié        |
| `monitoring`    | Si la caméra surveille.                                                           | `camera_monitoring`        | `set_camera_monitoring`        | Si publié        |
| `own_detection` | Si la caméra cherche les mouvements. L'image reste quand elle ne le fait pas.     | `camera_detection_enabled` | `set_camera_detection_enabled` | Si publié        |
| `presets`       | Les positions gardées dans la caméra.                                             | `camera_presets`           |                                | Si publié        |
| `preset_go`     | Va à une position gardée.                                                         |                            | `go_to_camera_preset`          | Si publié        |
| `preset_save`   | Garde la position actuelle.                                                       |                            | `save_camera_preset`           | Si publié        |
| `preset_delete` | Supprime une position gardée.                                                     |                            | `delete_camera_preset`         | Si publié        |
| `ptz`           | Tourne la caméra ou zoome.                                                        |                            | `move_camera`                  | Si publié        |
| `detection`     | Ce qui vient d'être détecté : une personne, un animal, un véhicule, un mouvement. | `camera_detection`         |                                | Ajouté à la main |
| `light_mode`    | Le mode de son éclairage.                                                         | `camera_light_mode`        | `set_camera_light_mode`        | Ajouté à la main |
| `siren`         | Déclenche la sirène.                                                              |                            | `trigger_camera_siren`         | Ajouté à la main |

[Nommés par l'appareil](#names) : `snapshot_url`, `stream_url`, `monitoring`, `own_detection`, `presets`, `preset_go`, `preset_save`, `preset_delete`, `ptz`, `detection`, `light_mode`, `siren`.

</div>

<!-- /contracts -->
