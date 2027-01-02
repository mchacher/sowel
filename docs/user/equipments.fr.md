# Équipements

Les équipements sont le concept central de Sowel. Un équipement est une **unité fonctionnelle** avec laquelle vous interagissez au quotidien : "Spots Cuisine", "Volets Chambre", "Capteur Cuisine".

**Un device est ce qui est sur le réseau, un équipement est ce qui est dans la pièce.** Vous ne pensez jamais au module variateur Zigbee installé derrière le mur, vous pensez aux lumières de votre cuisine.

![Page admin Équipements regroupée par zone et par type](../screenshots/equipments-fr.png)

## Créer un équipement

Allez dans **Administration > Équipements** et cliquez sur **Ajouter un équipement**.

### Étape 1 : Informations de base

| Champ       | Obligatoire | Description                                                                             |
| ----------- | ----------- | --------------------------------------------------------------------------------------- |
| Type        | Oui         | La catégorie de l'équipement (voir [Types d'équipements](#types-dequipements) plus bas) |
| Nom         | Oui         | Un nom parlant comme "Spots Cuisine" ou "Capteur Cuisine"                               |
| Zone        | Oui         | À quelle pièce ou zone cet équipement appartient                                        |
| Description | Non         | Une note pour vous-même                                                                 |

!!! info "Le type ne peut pas être modifié après création"

    Choisissez le type avec soin, il détermine quels devices sont compatibles et comment l'équipement est affiché. Seule exception : un volet, un store banne, une porte et une fenêtre peuvent être changés l'un en l'autre depuis le formulaire **Modifier** de l'équipement, car ils se lient de la même façon (voir [Porte](#acces)).

### Étape 2 : Sélectionner les devices

Cliquez sur **Suivant : Sélectionner les devices** pour voir la liste des devices compatibles. Sowel filtre automatiquement les devices selon le type d'équipement.

- Sélectionnez un ou plusieurs devices
- Cliquez sur **Créer**

Sowel lie les valeurs et les commandes utiles à ce type d'équipement (température, humidité, batterie...), et elles y sont aussitôt disponibles. En cas de problème, aucun équipement n'est créé et le formulaire dit pourquoi.

!!! tip "Vous pouvez ignorer la sélection de device"

    Vous pouvez créer un équipement sans device et en lier un plus tard depuis la page de détail.

### Liaison multi-devices

Un seul équipement peut se lier à **plusieurs devices**.

**Exemple :** Trois modules variateurs IKEA séparés alimentent les spots de votre cuisine. Créez un seul équipement "Spots Cuisine" et liez les trois. Un seul interrupteur allume les trois, et un seul curseur les fait varier.

Une lampe sur plusieurs modules, ou sur plusieurs canaux d'un même module, est une seule lampe partout : sa page, sa ligne, sa tuile, le téléphone, les commandes de zone, les recettes et les assistants.

- Elle est **allumée** dès qu'un module l'est. Un module hors ligne ne compte pas, sauf s'ils le sont tous.
- Le bouton envoie le même ordre à chaque module. Si l'un ne répond pas, les autres basculent quand même, et Sowel lève pour lui son alarme « ordre non confirmé ».
- Le curseur montre le niveau du premier variateur. Chacun des autres prend la même proportion de sa propre plage.

Une **prise qui mesure**, liée avec une ampoule, n'est pas un de ses modules, sinon chaque appui couperait l'alimentation d'une ampoule connectée. Une prise est un simple relais qui mesure ; ce qui varie ou change de couleur est toujours un module, même s'il mesure aussi. Quand une lampe n'a que des relais et qu'ils mesurent tous, ce sont tous des modules.

- Quand c'est la prise qui est liée sous `state`, le bouton pilote la prise seule, quel que soit le nombre d'ampoules derrière elle, et la lampe est montrée allumée quand la prise l'est.
- Quand c'est une ampoule qui est liée sous `state`, le bouton pilote les ampoules et ne touche pas à la prise. Avec deux ampoules, il pilote les deux.
- L'action « tout éteindre » de la zone coupe la prise et les ampoules dans les deux cas.

Une prise qui **ne mesure rien** compte comme un module, comme une applique sur son propre relais à côté d'un plafonnier à variateur. Si une telle prise ne fait qu'alimenter une ampoule connectée, activez **Mesures seules** sur la page de la prise, ou ne la liez pas. Le bouton commande alors l'ampoule, et la lampe s'affiche allumée ou éteinte comme l'ampoule.

---

## Types d'équipements

Sowel a une liste fermée de types. Chaque équipement de la maison en a un, qui décide des commandes affichées et des données attendues. La [page des contrats](../technical/data-model/contracts.md) détaille ce que chaque type lit et accepte.

### Familles { #families }

Chaque type appartient à une **famille** : ce sur quoi l'équipement agit ou ce qu'il mesure. La vue d'une pièce regroupe les équipements par famille, une section chacune, qui porte son nom, et la famille colore le titre de la section et le carré de l'icône de l'équipement.

| Famille (couleur)      | Types                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Éclairages** (ambre) | lumières marche/arrêt, à variateur et couleur                                                                      |
| **Ouvrants** (indigo)  | volet, store banne, porte, fenêtre, portail, volet de piscine                                                      |
| **Climat** (brique)    | thermostat, radiateur, VMC                                                                                         |
| **Eau** (turquoise)    | vanne d'eau, pompe de piscine, pompe à chaleur de piscine, chauffe-eau                                             |
| **Énergie** (vert)     | compteurs d'énergie, panneau photovoltaïque, onduleur, batterie domestique, borne de recharge, véhicule électrique |
| **Capteurs** (violet)  | capteur, station météo, prévisions météo, caméra                                                                   |

Les lecteurs multimédia, l'électroménager, les prises et relais, les boutons et télécommandes, et les afficheurs n'ont pas de famille : ils ont leurs propres sections (**Multimédia**, **Électroménager**, **Prises**, **Commandes**, **Afficheurs**), sans couleur.

Au repos, le carré de l'icône prend la teinte pâle de sa famille. Quand l'équipement **est en marche**, il prend la couleur pleine : une lumière allumée, un radiateur qui chauffe (confort), un thermostat ou une VMC en marche, une vanne ouverte, une pompe ou un chauffe-eau en marche, une borne ou une voiture qui charge. Les ouvrants, les compteurs et les capteurs ne se remplissent jamais : leur état est la pastille de la ligne. Le carré d'un équipement sans famille ne change jamais ; son état se lit sur ses commandes.

Une **prise ou un relais** peut recevoir une famille, parce que la même prise alimente un radiateur dans une pièce et une box dans une autre : sur la page de la prise, **Configuration → Famille** (administrateurs). Une prise mise en **Climat** rejoint la section Climat, à ses couleurs, et se remplit quand elle est allumée. **Aucune** la laisse avec les prises.

### Lumières

#### Lumière (On/Off)

- **Contrôles :** Bascule Marche / Arrêt
- **Données attendues :** état (on/off)

#### Lumière (Variateur)

- **Contrôles :** Bascule Marche / Arrêt + curseur de luminosité
- **Données attendues :** état, niveau de luminosité

#### Lumière (Couleur)

Lumière à couleur réglable, avec température de couleur en option.

- **Contrôles :** Bascule + curseur de luminosité + contrôles de couleur
- **Données attendues :** état, luminosité, couleur, température de couleur

---

### Volets

#### Volet

Volet roulant motorisé, store ou volet.

- **Contrôles :** Boutons Ouvrir / Stop / Fermer, affichage de la position
- **Données attendues :** position (0 % = fermé, 100 % = ouvert)

#### Store banne

Store banne extérieur motorisé.

- **Contrôles :** Boutons Rétracter / Stop / Déployer, affichage de la position
- **Données attendues :** position (0 % = rétracté, 100 % = déployé)

Le store banne se pilote comme le volet (même liaison `shutter_position`, mêmes boutons OPEN/STOP/CLOSE) mais affiche son propre vocabulaire dans toute l'UI : pastilles _Déployé / Rétracté_, boutons _Déployer / Rétracter_, groupe "Stores bannes" séparé dans la vue zone. Correspondance : RF-up = rétracter = position 0, RF-down = déployer = position 100. Le plugin [somfy-rts](https://github.com/mchacher/sowel-plugin-somfy-rts) couvre les deux familles (volets + stores) sur le même matériel Somfy RTS.

#### Fenêtre

Fenêtre motorisée, par exemple une fenêtre de toit Velux pilotée par une box Somfy TaHoma.

- **Contrôles :** Boutons Ouvrir / Stop / Fermer, pastille d'état, curseur si un ordre de position est lié
- **Données attendues :** position (0 % = fermée) et/ou état de fin de course

Elle se lie et se pilote comme une porte, avec la même pastille (Ouverte, Fermée, En mouvement, Défaut ; la position quand aucun mot n'est envoyé). Elle est rangée avec les autres ouvrants dans la vue zone, mais comptée à part : la zone affiche une pastille fenêtres (« 1/5 »), distincte des volets et des capteurs d'ouverture de fenêtre, et aucune commande « fermer tous les volets » ne l'atteint. Les commandes de zone **Ouvrir les fenêtres**, **Stop** et **Fermer les fenêtres** n'agissent que sur les fenêtres de la zone et de ses sous-zones. Une fenêtre ouverte à 5 % compte comme ouverte.

---

### Climatisation

#### Thermostat

Contrôle de chauffage ou de climatisation : climatiseur, poêle à granulés, pompe à chaleur.

- **Contrôles :** Affichage de la température, consigne (− / +), allumage/extinction, mode
- **Cœur :** température courante, consigne, état de marche, alimentation, mode de fonctionnement
- **Extras** (selon le device) : tout le reste, vitesse du ventilateur, ioniseur, profil de poêle…

Un thermostat a un **cœur** et des **extras**. Le cœur est le petit ensemble que tous les thermostats partagent et que toutes les parties de Sowel utilisent : `temperature`, `setpoint`, `state`, `power`, `operationMode`, plus `outsideTemperature` quand l'unité a une sonde extérieure. Sowel reconnaît un device comme thermostat dès qu'on peut lui donner une consigne, quel que soit le nom de la clé chez le plugin. Tout ce que le device offre en plus (une vitesse de ventilation, un ioniseur, le programme et la remise à zéro d'alarme d'un poêle à granulés, un réglage d'un fabricant que Sowel n'a jamais rencontré) est lié aussi, mais comme **extra** : la carte montre d'abord le cœur et liste les extras dans une section secondaire, un contrôle par commande liée (des boutons pour un choix, un interrupteur pour un marche/arrêt, un bouton d'action pour un déclenchement, des boutons − / + pour un nombre) et une puce par mesure. Les extras varient d'un thermostat à l'autre et ne définissent jamais le type. Le mode de fonctionnement utilise un vocabulaire commun : `auto`, `heat`, `cool`, `dry`, `fan`, et `off` sur les unités dont l'arrêt est un mode.

Sur un thermostat, l'état marche/arrêt rapporté par le device lui-même est lié sous l'alias `state`, le même alias marche/arrêt que les équipements à relais. C'est important sur un thermostat **avec sous-compteur** (une pompe à chaleur mesurée par une pince) : l'alias `power` y porte la puissance instantanée, et une puissance en watts ne dit pas à l'interface si l'unité est allumée ou en veille. Si la carte du thermostat ne passe jamais à « Marche », ouvrez le panneau des liaisons manquantes de l'équipement et ajoutez la donnée d'alimentation du device : elle est proposée sous `state`. Les thermostats existants dont le booléen est lié directement sous `power` continuent de fonctionner sans changement.

La consigne a les mêmes boutons − / + sur la page de l'équipement, dans les lignes de Maison, sur l'Accueil et dans son panneau sur téléphone, comme les extras numériques d'un thermostat, le courant d'une borne et la limite de charge d'une voiture. La valeur suit chaque toucher tout de suite et un seul ordre part après le dernier : environ 0,6 s plus tard pour un appareil cloud, 0,15 s pour un appareil local. Voir [Accueil](dashboard.md#widget-dequipement).

#### Radiateur

Radiateur électrique individuel sur fil pilote, piloté par un relais ou par un module fil pilote. C'est un seul type d'équipement ; ce qu'offre le device décide des contrôles.

- **Relais :** bascule Confort / Éco, d'après l'état du relais (ON = éco, OFF = confort). Tant que Sowel n'a pas lu l'état du relais, le radiateur affiche « Inconnu » plutôt que Confort : un appui le met en confort, et son panneau propose les deux modes.
- **Module fil pilote** (NodOn SIN-4-FP-21 et similaires, via Zigbee2MQTT) : un bouton par mode accepté parmi Confort, Confort -1 °C, Confort -2 °C, Éco, Hors gel et Arrêt. Sowel lie le mode et les mesures de puissance / énergie, et laisse de côté le `state` marche/arrêt du module : il n'y signifie ni confort ni éco. Un radiateur créé avant que Sowel connaisse ces modes montre son mode sans boutons : ouvrez son panneau des liaisons manquantes et ajoutez ce qu'il propose, puis retirez l'ancienne liaison `state`, sinon une recette pourrait encore le commander.
- La consigne reste réglée sur le radiateur : un mode abaisse la cible, il n'en fixe pas. Certains radiateurs ne suivent le fil pilote qu'en programmation externe, et d'anciens modèles peuvent ignorer Confort -1 et -2. Sowel affiche l'ordre envoyé par le module.
- La recette Chauffage présence ne pilote que les relais ; elle refuse un radiateur sans `state` marche/arrêt.

#### Chauffe-eau

Chauffe-eau / cumulus piloté par un relais on/off. Le canal on/off est lié automatiquement (ainsi que sa puissance/énergie si le relais les mesure).

- **Contrôles :** Bascule Marche / Arrêt, plus une bascule **Solaire** dédiée lorsqu'un canal solaire est lié
- **Données attendues :** état du relais on/off, température d'eau optionnelle (affichage seul, exclue de la moyenne de température ambiante de la zone), puissance/énergie optionnelles
- **Canal solaire (optionnel) :** un second on/off indépendant, lié sur un contact dédié (par exemple un relais Zigbee contact sec SONOFF MINI-ZBD qui pilote l'entrée photovoltaïque d'un chauffe-eau thermodynamique). Il est distinct de la marche normale de l'appareil : sur un chauffe-eau en alimentation permanente, seule la bascule Solaire apparaît. La carte affiche une bascule par canal lié (Marche/Arrêt si présent, Solaire si présent).
- La consigne réglable est volontairement hors périmètre (ce serait un thermostat). L'équipement fournit le canal de commande solaire (l'actionneur) ; la logique de pilotage sur surplus solaire reste dans une recette qui pilote ce canal via l'arbitre d'énergie.

---

### Accès

#### Portail

Portail, portail coulissant, ou porte de garage.

- **Contrôles :** Bouton Ouvrir/Fermer avec indicateur d'état
- **Données attendues :** état du portail (ouvert, fermé ; dessiné ouvert, sans mot, quand il est inconnu)

!!! tip "Icône sur l'Accueil"

    Vous pouvez choisir une icône spécifique pour les portails sur l'Accueil : portail standard, portail coulissant, ou porte de garage.

Un portail peut être piloté par n'importe quel relais on/off : un module contact sec Zigbee (par ex. SONOFF MINI-ZBD), un canal de relais LoRa, ou une télécommande Somfy RTS. Le bouton de commande agit en impulsion ; configurez le comportement d'impulsion (inching / auto-off) sur le module lui-même. Si la page du portail indique **Cette commande ne fait pas bouger le portail**, vérifiez d'abord les modes, les recettes et les boutons qui l'utilisent, car ils le feront bouger une fois réparé. Appuyez ensuite sur **Changer d'appareil** et choisissez de nouveau le même appareil. Si l'un d'eux fait bouger le portail aujourd'hui avec l'ordre `state`, remplacez-le ensuite par `command` : la réparation retire `state`. Associez un capteur d'ouverture (par ex. SONOFF SNZB-04P) au même équipement pour obtenir l'état ouvert/fermé ; sans capteur, l'état s'affiche comme inconnu.

Un administrateur peut activer la **Confirmation avant action** sur la page de l'équipement du portail. Chaque appui qui ferait bouger le portail demande alors une confirmation. C'est le cas sur l'Accueil, dans la vue Maison, dans la liste des Équipements et sur la page de l'équipement, avec un curseur à glisser sur un écran tactile et une boîte de dialogue à la souris. **Arrêter** ne demande jamais rien : l'ordre part tout de suite. Voir [Portails qui demandent confirmation](dashboard.md#gate-confirmation).

#### Porte

Porte motorisée qui reçoit des ordres explicites Ouvrir / Fermer / Stop et remonte sa position : porte de poulailler à fins de course, porte de garage pilotée par son propre protocole moteur.

- **Contrôles :** Boutons Ouvrir / Stop / Fermer, pastille d'état, curseur si une position est liée
- **Données attendues :** état de fin de course (ouverte, fermée, en ouverture, en fermeture, défaut) et/ou position (0 % = fermée)

Elle se lie comme un volet sans en être un : elle a son propre groupe « Portes » dans la vue zone, son propre comptage de zone (« portes 1/2 »), et aucune commande « fermer tous les volets » ne l'atteint. Une porte de garage pilotée par une seule impulsion sur un contact sec reste un **portail**.

La pastille lit d'abord le mot de la porte (Ouverte, Fermée, En mouvement, Défaut), et sa position quand elle n'envoie pas de mot. Dans le comptage de zone, une porte est ouverte tant qu'elle n'est pas prouvée fermée : en mouvement, en défaut ou dans un état inconnu, elle compte comme ouverte.

!!! tip "Passer un volet en porte ou en fenêtre"

    Un volet, un store banne, une porte et une fenêtre peuvent être changés l'un en l'autre depuis le formulaire **Modifier** de l'équipement : le sélecteur de type propose ces quatre-là. L'équipement garde ses liaisons, son historique, ses recettes et ses tuiles. Pour tout autre type, le sélecteur reste verrouillé. Une recette dont l'emplacement n'accepte que des volets continue de tourner, mais son sélecteur ne propose plus l'équipement la prochaine fois que vous la modifiez.

---

### Capteurs

#### Capteur

Capteur générique qui affiche une ou plusieurs valeurs mesurées. Sowel adapte l'affichage automatiquement selon ce que le device expose.

- **Contrôles :** Affichage en lecture seule avec icônes et unités appropriées
- **Données typiques :** température, humidité, pression, CO2, COV, luminosité, bruit, batterie

- **Capteurs booléens :** mouvement (Mouvement/Calme), contact (Ouvert/Fermé), fuite d'eau, fumée. Un capteur qui n'a encore rien envoyé affiche un tiret (–), jamais « OK » ni « Fermé » : si un détecteur de fumée ou de fuite garde ce tiret, Sowel ne l'a jamais entendu depuis son ajout. Un contact dans ce cas a l'icône ouverte

**Ce que mesure le capteur.** Un équipement qui lit la température ou l'humidité d'une pièce a une ligne **Ce que mesure le capteur** dans sa carte Configuration (admins uniquement). Elle indique **Air de la pièce** par défaut, et la mesure compte dans la moyenne de la zone. Choisissez **Extérieur**, **Eau**, **Sol**, **L'appareil lui-même** ou **Autre chose** (un congélateur, une boîte fermée) pour l'en sortir.

**Sensibilité du détecteur.** Quand un détecteur de mouvement expose un réglage de sensibilité, la page de son équipement affiche une ligne **Sensibilité du détecteur** dans la carte Configuration (admins uniquement), avec Basse, Moyenne et Haute. Un détecteur sur pile dort entre deux détections : il reçoit la nouvelle valeur à son prochain réveil, c'est-à-dire au prochain mouvement détecté, et la ligne affiche **En attente du capteur** d'ici là. Baissez-la quand un détecteur se déclenche sans personne.

#### Station météo

Capteur météo extérieur qui fournit les conditions actuelles.

- **Contrôles :** Affichage multi-valeurs
- **Données typiques :** température, humidité, pression, pluie, vent, bruit, batterie
- La pluie s'affiche en cumul sur 24 h et sur 1 h, plus « Pluie aujourd'hui » (depuis minuit) quand la station la remonte. Son historique se lit en barres, par heure ou par jour, chaque jour coupé à minuit heure locale.
- Les températures (extérieure et intérieure) affichent en dessous le minimum et le maximum mesurés depuis minuit, sur le widget du dashboard comme sur la page de détail. Fonctionne avec toute station qui remonte une température, sans configuration.
- Une station qui ne mesure que la pluie (un pluviomètre seul) a sa propre tuile sur l'Accueil : pluie du jour, cumul sur 24 h, et au clic les 7 et 30 derniers jours et la dernière pluie. Voir [Accueil](dashboard.md#widget-dequipement).

#### Prévision météo

Prévision météo sur plusieurs jours depuis une intégration API (par ex. plugin Open-Meteo).

- **Contrôles :** Cartes de prévisions jour par jour avec icônes des conditions
- **Données par jour (J+1 à J+5) :** condition météo, températures min/max, probabilité de pluie, rafales de vent

#### Bouton ou télécommande

Bouton physique ou télécommande. Pas piloté directement, utilisé comme déclencheur d'automatisations.

- **Données :** événements d'action (appui simple, double appui, appui long)
- **Usage :** Déclencher des [recettes](../technical/recipe-development.md) ou basculer des [modes](modes.md)

---

### Énergie

#### Compteur d'énergie

Suit la consommation d'énergie d'un circuit ou d'un device spécifique. Souvent utilisé comme **sous-compteur** sur une ligne dédiée (pompe à chaleur, piscine, borne VE) pour alimenter la [ventilation par usage](energy.md#bascule-total-par-usage) sur la page Énergie.

- **Contrôles :** Affichage de la puissance (W) et de l'énergie quotidienne (Wh/kWh)
- **Données attendues :** énergie cumulée (Wh)

#### Compteur d'énergie principal

Le compteur principal du réseau de votre maison. Un seul autorisé par système.

- **Contrôles :** Identique au compteur d'énergie, plus alimentation de la page [Suivi énergétique](energy.md)
- **Données attendues :** puissance, énergie (avec classification tarifaire HP/HC)

#### Compteur d'énergie de production

Panneau solaire ou autre source de production. Un seul autorisé par système.

- **Contrôles :** Affichage de la production avec calcul d'autoconsommation
- **Données attendues :** puissance de production, production cumulée

#### Batterie domestique { #home-battery }

Une **batterie domestique** stocke l'électricité de toute la maison : elle se charge sur le soleil ou sur le réseau, et rend l'énergie plus tard. Sa tuile, sa ligne et sa fiche disent les trois mêmes choses : ce qu'elle fait (**En charge**, **En décharge**, **Au repos** sous 5 W, ou **Pleine** au repos à partir de 99,5 %), la puissance sans signe, et le niveau. L'éclair de son icône n'apparaît que pendant la charge. Sa fiche ajoute ce que le fabricant remonte en plus, comme la température ou le nombre de cycles, et la [vue En direct](energy.md#live-battery) donne à la batterie sa propre case. Un lien mène à ce qu'elle fait économiser, sur la [page Bilan](energy.md#costs-battery).

- **Données attendues :** puissance, positive en charge et négative en décharge ; niveau en %. Une batterie qui ne remonte pas son niveau fonctionne sans.
- **Deux façons de la mesurer.** Son intégration (la batterie elle-même, ou son onduleur hybride), ou un **compteur à part** posé sur son câble, comme une pince. Vous pouvez prendre les deux pour une même batterie : le compteur donne alors la puissance, la batterie son niveau, et la fiche dit sur quel appareil la puissance est lue.
- **Vérifiez le sens une fois**, sur la fiche, pendant que la batterie se charge ou se décharge : si son application dit l'inverse, la consommation de la maison est fausse aussi. Appuyez sur **Inverser le sens** dans la carte Configuration. Ce qui est enregistré ensuite est juste ; ce qui l'était déjà reste tel quel. Quand les compteurs contredisent la batterie, le plus souvent le soir, sa puissance est écartée partout, énergie enregistrée comprise, l'arbitre de surplus se met en pause, et la fiche le dit. Comparez avec l'application de la batterie avant d'inverser quoi que ce soit : des panneaux sans compteur de production, ou un autre compteur faux, donnent le même message, et inverser un sens juste fausserait l'énergie enregistrée.
- **Une batterie qui ne répond plus** affiche **Sans mesure**, avec l'âge de son dernier relevé à la place de la puissance, et garde son dernier niveau. C'est vrai au repos aussi : un 0 W qui n'est plus publié peut venir d'un plugin arrêté. Avec un compteur séparé, la puissance disparaît quand le compteur est hors ligne, et le niveau seul quand c'est l'appareil de la batterie.

**Avec un compteur à part.** Choisissez le compteur dans la liste des appareils en créant la batterie. Sowel montre ce qu'il indique et demande ce que fait la batterie : une pince lit une valeur positive ou négative selon la façon dont elle est posée. Si la batterie est au repos, ou si vous ne savez pas, créez-la quand même et vérifiez le sens plus tard. Trois choses à savoir :

- Le compteur doit passer en **négatif** quand le courant change de sens, et envoyer une mesure au moins une fois par minute environ, même quand rien ne change. Une prise qui n'affiche que des valeurs positives ne convient pas, ni pour l'instant un compteur qui ne donne que deux index, un à l'entrée et un à la sortie.
- Le compteur mesure la batterie et rien d'autre sur ce câble.
- Un compteur déjà utilisé par un autre équipement est refusé, sinon la charge de la batterie compterait comme une consommation. Si vous l'aviez déclaré comme compteur d'énergie, supprimez d'abord ce compteur.

Sowel affiche la batterie, et [la gère si vous le demandez](energy.md#battery-control) quand son plugin prend des ordres. Une maison a une seule batterie au plus, et aucune n'est créée sans puissance.

La batterie domestique est en **bêta** : elle a été testée sur une maison simulée, et les premières vraies installations l'essaient. Comparez les chiffres avec l'application de votre batterie les premiers jours, et [signalez](https://github.com/mchacher/sowel/issues/1593) ce qui ne correspond pas.

#### Véhicule électrique

Un **véhicule électrique** est une voiture électrique ou hybride rechargeable, lue depuis le cloud du constructeur. Sa carte dessine la voiture comme sa propre jauge : la carrosserie se remplit avec le niveau de batterie (ambre pendant la charge, rouge sous 20 %), et une borne avec son câble apparaît tant que la voiture est branchée. Dessous viennent le niveau de batterie, l'autonomie électrique, l'état de charge (_Branché_, _En attente de courant_, _En charge_…) et, quand le dernier relevé de la voiture a plus de 15 minutes, son ancienneté : une voiture endormie ne remonte rien, et un niveau de batterie ancien n'est pas celui d'aujourd'hui. Sa fiche ajoute les boutons **Réveiller** et **Démarrer la charge** et un réglage de la limite de charge quand la voiture le permet, ainsi qu'un petit bouton de relecture qui lit aussitôt le dernier relevé de la voiture (il ne réveille pas une voiture endormie), et montre la limite de charge sur la barre de batterie. Un clic sur la carte ouvre cette fiche, sur ordinateur comme sur mobile.

- **Contrôles :** Réveiller, démarrer la charge, limite de charge, relecture (selon la voiture)
- **Données attendues :** niveau de batterie, autonomie, branché, état de charge, heure du dernier relevé, à la maison (oui/non, sans coordonnées), kilométrage, limite de charge

Ce n'est ni un compteur d'énergie ni une charge pilotable : c'est la borne qui mesure et qui est pilotée. Le carburant et la climatisation d'une hybride restent visibles en extra.

#### Borne de recharge

Une **borne de recharge** pour véhicule électrique, portable ou murale. Sa carte indique si une voiture est branchée (_Débranchée_, _Branchée_, _En charge_), la puissance pendant la charge et l'énergie délivrée sur la session ; sa fiche ajoute la marche/arrêt et un réglage du courant de charge, borné par la plage de la borne. Sur mobile, un appui ouvre la fiche : lancer une charge ne se fait jamais d'un appui accidentel. Une borne ne propose pas de commande temporisée : sa charge est pilotée par une recette et l'arbitre énergétique.

- **Contrôles :** Marche/arrêt, état du véhicule, puissance, énergie de la session, courant de charge
- **Données attendues :** marche/arrêt (`state`), état du véhicule (`vehicle`), puissance (`power`), historique d'énergie (`energy`), courant de charge (`charge_current`), énergie de la session (`session_energy`), courant et tension mesurés

Sowel définit ce que porte une borne, quelle que soit l'intégration : une intégration qui publie ces données fournit une borne que Sowel reconnaît seul, et le sélecteur de devices la propose en premier. Le reste (code d'état, température, dernière session) reste visible en extra. C'est une charge pilotable et un sous-compteur, **reportable** par défaut pour l'[arbitre énergétique](energy.md).

Une borne allumée ne suffit pas à charger une voiture : c'est la voiture qui décide. Quand un ordre de marche ne lance aucune charge en 30 secondes environ alors qu'une voiture est branchée, l'alerte indique que la voiture ne demande pas de courant : sa batterie est pleine, elle est endormie, ou une charge est programmée dans la voiture ou dans l'application du constructeur. L'alerte disparaît dès que la voiture commence à charger.

La première borne prise en charge est la borne portable dé, via l'intégration [Tuya (local)](https://github.com/mchacher/sowel-plugin-tuya) à partir de sa version 0.2.0 (les versions antérieures publient la borne sans ces catégories). Charger sur le surplus solaire ou en heures creuses est le rôle d'une recette, via l'arbitre ; l'équipement ne fait qu'exposer et commander.

**Une borne qui ne remonte rien** (une wallbox sans connexion, par exemple) peut quand même être suivie par un compteur d'énergie sur sa ligne : une pince ampèremétrique ou un compteur modulaire que Sowel lit déjà. Créez une borne de recharge et choisissez ce compteur : le sélecteur de devices liste les compteurs d'énergie après les bornes, marqués _mesure seule_. Une telle **borne mesurée** affiche sa puissance et son énergie, sans marche/arrêt, et ses recharges sont détectées par sa puissance (plus bas). Une pince mesure une phase : sur une borne triphasée, elle ne voit qu'un tiers de l'énergie. N'y activez la gestion de l'énergie que si le compteur coupe aussi la ligne (un relais avec mesure) : sinon Sowel ne peut pas la couper.

#### Recharges et coût par voiture

Chaque branchement sur une borne est une **recharge**, du branchement au débranchement : les pauses et reprises (surplus solaire, nuages, heures creuses) restent une seule recharge, et une recharge de moins de 0,1 kWh n'est pas gardée. Son énergie est celle que mesure la borne, pertes comprises, puisque c'est ce que vous payez. Chaque tranche de 5 minutes est comptée à son tarif (heures pleines ou creuses), et **le solaire est gratuit** : la voiture passe après la maison, elle ne paie que ce que la maison a dû acheter au réseau à cause d'elle. Dans une maison équipée d'une batterie, **ce que la batterie donne à la voiture est gratuit aussi** et s'affiche à part du soleil ; l'énergie que la batterie achète au réseau n'est jamais comptée à la voiture. Le coût est calculé à l'affichage, aux prix en vigueur le jour où la recharge a commencé ([historique des prix](energy.md#etape-4-facultatif-configurer-votre-contrat-vos-prix-et-vos-heures-creuses)) : un changement de prix ultérieur ne touche pas les recharges passées, et corriger le prix de cette période les corrige. Une recharge qui traverse un changement de prix est valorisée en entier aux prix de son début. Une recharge peut durer plusieurs jours (une voiture restée branchée le week-end) : sa fin s'affiche alors avec son jour, comme dans _7 nov. 12:11 → 9 nov. 11:55_.

Sowel détermine ensuite **quelle voiture a chargé**, d'après ce que les voitures remontent par le cloud du constructeur : branchée, en charge, batterie qui monte, à la maison. Une voiture qui a dit être en charge ou branchée quelques minutes avant l'ouverture de la recharge compte aussi, sauf si une autre recharge était en cours à ce moment-là. Sowel attend deux heures après le débranchement, car le cloud d'une voiture remonte souvent en retard, et ne tranche que s'il est sûr ; sinon la recharge reste **À attribuer**. Toutes les voitures connues de Sowel sont candidates sur toutes les bornes.

- **La fiche de la borne** liste ses recharges mois par mois, avec la voiture de chacune (_auto_, _corrigée_, ou _À attribuer_ avec la raison). Un appui sur une recharge permet de choisir la voiture, **Autre véhicule** pour un invité (compté pour aucune voiture), ou **À attribuer plus tard**. Tout utilisateur peut le faire, pas seulement un administrateur, et le choix est définitif : Sowel ne le modifie plus.
- **La fiche de la voiture** a une section **Recharges à la maison** : le coût et l'énergie du mois, une barre réseau heures creuses / réseau heures pleines / solaire (et batterie, quand elle a donné de l'énergie) avec les kWh et les € de chaque part, le **coût aux 100 km**, et les recharges du mois.
- **La recharge en cours** apparaît aussi sur la fiche de la voiture, au-dessus du bilan, dès que Sowel sait à quelle voiture il l'attribuerait : la puissance en direct pendant la charge ; pendant une pause, depuis quand et pourquoi (borne coupée, limite de charge de la voiture atteinte, ou en attente de la voiture) ; après le débranchement, l'heure à laquelle elle sera attribuée, avec un bouton **C'est bien …** pour l'attribuer tout de suite. Elle ne compte dans le bilan du mois qu'une fois attribuée.

- **Une borne mesurée** ne dit pas quand une voiture est branchée : sa recharge commence quand sa puissance atteint 500 W et se termine après 30 minutes sous 500 W, datée de sa dernière minute active ; une pause de moins de 30 minutes reste dans la recharge. Le reste est identique : coût, part solaire, attribution, carte sur la voiture (sans la raison d'une pause).
- **Deux bornes.** Une voiture ne charge que sur une borne à la fois : une voiture que Sowel donne à une recharge sur une borne n'est pas candidate pour une recharge au même moment sur une autre. Et une borne peut avoir une **voiture habituelle** (sur sa fiche, pour un administrateur) : quand plusieurs voitures ont pu charger pendant une de ses recharges, la recharge lui revient (_voiture habituelle_). Elle ne prend jamais une recharge qu'aucune voiture ne revendique, celle d'un invité par exemple.
- **Deux voitures qui chargent en même temps** sur deux bornes remontent leurs relevés aux deux recharges. Sowel les distingue par ce qui est mesuré : la puissance à laquelle chaque voiture dit charger, comparée à celle de chaque borne (quand son intégration la remonte), puis l'énergie prise par la batterie de chaque voiture, comparée à l'énergie de chaque recharge (une fois que Sowel a appris l'énergie par point de batterie de chaque voiture). La liste affiche alors _auto (puissance)_ ou _auto (énergie)_. Quand rien ne les sépare nettement, les deux restent à attribuer. La voiture habituelle ne sert qu'à une borne qui charge toujours la même voiture.
- **Quand Sowel suppose, il le dit.** Une recharge attribuée par la voiture habituelle s'affiche _voiture habituelle_, comme celle de l'autre borne qu'elle a tranchée. Une voiture que Sowel a vue hors de la maison en dernier doit y être revue avant de pouvoir prendre une recharge. Quand deux voitures chargent en même temps, elles se partagent l'import réseau de la maison et son solaire.

Le coût aux 100 km est le prix payé par kWh à la maison, multiplié par la consommation de la voiture, que Sowel mesure lui-même : la batterie utilisée par km en roulant, et le nombre de kWh d'un point de batterie, appris sur vos recharges à la maison. Recharger ailleurs (au travail, sur autoroute) ne le fausse pas : un trajet pendant lequel la batterie est montée est écarté. Il apparaît après une première recharge à la maison d'au moins 10 % et 50 km mesurés dans le mois. Pour une **hybride rechargeable** (case sur sa fiche, pour un administrateur), il n'est pas affiché : une partie de ses km se fait à l'essence.

Les recharges commencent à l'installation de cette fonction : les mois précédents ne sont pas reconstitués. Énergie → Par usage compte tous les kilowattheures de la borne, solaire compris, au prix payé par la maison à chaque heure : son coût y diffère donc de la somme de ses recharges.

---

### Multimédia

#### Lecteur multimédia

TV, barre de son, ampli AV, ou autre appareil multimédia (par ex. TV Samsung SmartThings).

- **Contrôles :** allumage/extinction, source (entrées et applications), volume, muet, chaîne, flèches, chiffres, lecture
- **Données attendues :** état d'alimentation, source en cours, niveau de volume, muet, chaîne, mode image
- **Ordres :** allumer/éteindre, changer de source, régler le volume, couper le son, envoyer une touche

La page de l'équipement et le panneau de sa [tuile sur l'Accueil](dashboard.md) portent la même télécommande. Elle ne montre que ce que l'appareil et son plugin proposent.

- **Source** : une seule liste pour les entrées et les applications. Vous pouvez en choisir une TV éteinte, si son plugin sait l'allumer.
- **Volume** : − et + changent le niveau tout de suite, et un seul ordre part après le dernier toucher. Le niveau est dans l'unité de l'appareil, « 18 » sur une TV, « −30,5 dB » sur un ampli AV. Changer le niveau pendant que le son est coupé rétablit le son.
- **Flèches / Chiffres** : le sélecteur choisit les touches affichées. La TV reçoit les chiffres dans l'ordre où vous les pressez.
- Une touche est envoyée une seule fois. Si la TV ne l'a pas reçue, Sowel dit pourquoi et ne la renvoie jamais plus tard, pas plus qu'un volume : un chiffre en retard changerait de chaîne. Les touches ne laissent aucune ligne dans le fil d'activité.

Une TV configurée avant cette télécommande garde les commandes qu'elle avait. Ajoutez les données et les ordres manquants depuis sa page pour obtenir les autres.

**Une prise de mesure à côté d'une TV.** Si vous liez la prise à l'équipement de la TV pour suivre sa consommation, sa commande marche/arrêt est liée aussi, sous le nom `state_2`. Le bouton marche/arrêt commande la TV, pas la prise, mais tout ce qui envoie `state_2` coupe le courant de la TV. Pour l'exclure, ouvrez la page de la prise dans **Administration > Appareils** et activez **Mesures seules** : Sowel retire la commande après confirmation, garde les mesures et ne propose plus la commande. Voir [Measures only](devices.md#measures-only) (en anglais).

Pour retirer la commande de cette TV seulement, faites-le à la main. Sowel la proposera de nouveau dans **Liaisons** :

1. Ouvrez la page de la TV et dépliez **Liaisons**.
2. Sous **Commandes**, trouvez la ligne qui nomme la prise et cliquez sur l'icône de déliaison, à son extrémité. Elle apparaît quand la souris est sur la ligne. Les mesures de la prise, sous **Données**, restent liées.

Dans les deux cas, sur une TV créée avant Sowel 1.109.0, la prise peut avoir pris l'alias `state`, et la commande de la TV est là sous le nom `state_2`. Retirez aussi cette dernière, sous **Commandes**, puis utilisez **Ajouter** pour la lier de nouveau avec l'alias `state`.

---

### Électroménager

#### Lave-linge

Lave-linge connecté, ou lave-linge derrière une prise mesurée.

- **Contrôles :** Affichage de statut en lecture seule
- **Données attendues :** état de marche, phase (lavage, rinçage, essorage...), progression (%), temps restant, énergie et eau consommées par le cycle, porte, puissance et énergie

#### Appareil électroménager

Les mêmes données, pour toute autre machine qui exécute un cycle (sèche-linge, lave-vaisselle).

La tuile et la page de l'équipement affichent l'état, puis la phase, la progression et le temps restant pendant un cycle. Toucher ou cliquer la tuile ouvre le panneau. Ce qu'une seule marque fournit, comme le programme, la vitesse d'essorage ou les niveaux de lessive, y est listé sous **Autres données** et reste visible quand la machine est éteinte.

**Passer d'Appareil électroménager à Lave-linge.** Le formulaire de modification ne propose pas ce changement. Un appareil existant continue de fonctionner tel quel, avec le même panneau ; choisissez **Lave-linge** quand vous créez un nouvel équipement. Si la recette `appliance-cycle` doit le suivre, mettez d'abord cette recette à jour en 0.2.0, car ses anciennes versions refusent ce type.

**État de marche depuis une prise mesurée.** Une machine qui ne fournit pas son état (un lave-linge derrière une prise mesurée) peut en recevoir un d'une recette qui lit sa puissance et publie l'état sur l'équipement, par exemple `off` / `ready` / `running` / `finished`. La carte, le panneau et l'historique l'affichent alors comme un état venu de la machine. Avec une prise, la carte montre la machine allumée dès 1 W, même sans état.

!!! tip "Notification de fin de cycle"

    Utilisez une recette de surveillance d'état sur l'état de marche, avec la valeur `finished`. Un lave-linge SmartThings la fournit à partir de la version 2.2.0 de son plugin ; une alarme déjà réglée sur `ready` continue de fonctionner.

---

### Eau

#### Vanne d'eau

Vanne d'arrosage connectée pour le jardin. Conçue pour des devices comme la SONOFF SWV qui exposent `state`, `flow`, et les propriétés `irrigation_*`.

- **Contrôles :** Bascule Marche / Arrêt ; sur une vanne Zigbee, action minutée "Arroser X min" qui ouvre la vanne et laisse le firmware du device la refermer automatiquement après la durée configurée
- **Mesures en direct, affichées si elles sont liées :** débit (m³/h), batterie, statut device (normal / manque d'eau / fuite)
- **Alias standards :** `state`, `flow`, `battery`, `status`, `duration`, `cycles`, `interval`, `capacity`, `autoCloseOnShortage`. Seul `state` est requis : l'UI s'adapte à ce qui est lié
- **Agrégation de zone :** compte les vannes ouvertes/totales et additionne le débit en direct sur l'arbre des zones
- **Base pour** de futures recettes d'arrosage automatique (planification qui tient compte de la pluie)

#### Pompe à chaleur de piscine

- **Contrôles** : température d'eau demandée
- **Données attendues** : température de l'eau, consigne, mode, relais de la pompe de filtration

La sonde ne mesure le bassin que lorsque l'eau circule. Quand la filtration s'arrête, tous les écrans gardent la dernière température mesurée pendant que l'eau circulait. Après 24 heures sans nouvelle mesure, un tiret la remplace.

Sowel sait que l'eau circule grâce au relais de la pompe de filtration, celui que vous choisissez en créant l'équipement. Au démarrage de la pompe, la température est actualisée avec la première mesure qui suit. Si plusieurs relais sont liés, ou aucun, ou si le relais appartient au même appareil que la sonde, Sowel se fie au mode de la pompe à chaleur.

### Caméras

#### Caméra

Type générique, indépendant du fabricant : tout plugin caméra qui remonte les bonnes données peut s'y lier.

- **Contrôles (si liés) :** vue en direct, actualisation de l'aperçu, activer/désactiver la surveillance, activer/désactiver la détection par la caméra, spot lumineux, sirène, orientation, zoom, positions mémorisées
- **Données attendues (si liées) :** aperçu, flux en direct, état de surveillance, détection par la caméra, mode du spot, dernière détection, positions mémorisées

!!! tip "Chaque fonctionnalité est activée à la carte, par caméra"

    Qu'une caméra propose un flux en direct, un bouton de surveillance ou remonte des détections dépend uniquement des données/ordres que vous liez, avec le même mécanisme de liaison que pour tous les autres types d'équipement. Créer une caméra à partir d'un device détecté lie automatiquement l'aperçu, le flux en direct et la bascule de surveillance ; le spot, la sirène et les détections restent à activer manuellement depuis la page de détail ("Ajouter une liaison") si vous le souhaitez. Une fonctionnalité non liée reste inaccessible même via l'API, pas seulement masquée dans l'interface. C'est un choix de confidentialité délibéré.

L'aperçu et le flux en direct passent par le backend de Sowel : votre navigateur ne parle jamais directement à la caméra et n'apprend jamais son adresse réseau.

##### Détection par la caméra

Quand la caméra peut activer et couper sa propre détection, sa page a un interrupteur **Détection par la caméra** à côté de celui de la surveillance. Contrairement à la surveillance, le couper garde l'image : la caméra filme toujours, elle cesse seulement de chercher des mouvements, des personnes ou des animaux, et l'application de son fabricant ne vous alerte plus. Comme l'interrupteur de surveillance, il est lié à la création de la caméra, et il bouge tout de suite, puis attend que la caméra confirme. Il affiche « inconnue » quand la caméra ne dit pas si sa détection est active.

Ne le confondez pas avec **Recevoir des notifications** (voir [Être prévenu d'une détection](#etre-prevenu-dune-detection)), qui choisit seulement ce que Sowel dit à vos téléphones. Les deux sont liés : quand sa détection est coupée, la caméra peut ne plus rien signaler à Sowel, et les notifications de Sowel pour cette caméra s'arrêtent aussi.

##### Orienter, zoomer, positions mémorisées

Une caméra qui pivote affiche des flèches sur les bords de son image, en direct ou non : chaque appui la fait tourner d'un petit pas dans ce sens, et l'image est relue une seconde après. Seules les directions que la caméra accepte ont une flèche. Pendant un mouvement, les flèches attendent, pour que les appuis ne s'empilent pas. Un appui que la caméra n'a pas pu suivre n'est pas renvoyé plus tard : la caméra ne tourne jamais seule quelques minutes après.

Les boutons `−` et `+` dans le coin zooment. Quand la caméra zoome elle-même, ils le lui demandent. Sinon, Sowel agrandit l'image sur votre écran, ×2 puis ×4 : faites-la glisser pour regarder une autre partie. Ce zoom n'envoie rien à la caméra et revient à ×1 quand la caméra est éteinte.

Quand la caméra mémorise des positions, elles sont listées sous l'image : un appui et la caméra s'y rend. **Mémoriser cette vue** garde la vue actuelle sous un nom (32 caractères au plus) ; **Modifier** affiche une × pour supprimer une position, après confirmation. Ce sont les positions de la caméra elle-même, celles que montre aussi l'application de son fabricant.

Créer une caméra à partir d'un appareil qui le permet lie les mouvements et les positions avec l'image ; pour une caméra créée avant, ajoutez-les depuis sa page (« Ajouter une liaison »). Flèches, zoom et positions sont masqués quand la surveillance est coupée.

##### La page Caméras

Dès que la maison a une caméra activée, une entrée **Caméras** apparaît : un onglet dans la barre du bas sur téléphone, une ligne dans le menu sur ordinateur. La page montre toutes les caméras, les unes sous les autres sur téléphone, avec leur dernière image (renouvelée toutes les 30 secondes), l'âge de cette image et, si la caméra le permet, un interrupteur qui active ou coupe la surveillance. L'interrupteur bouge tout de suite et Sowel écrit « Coupure en cours » jusqu'à ce que la caméra annonce son nouvel état, en quelques secondes ou jusqu'à une minute selon l'intégration. Si la caméra n'a pas confirmé au bout de 70 secondes, l'interrupteur revient à l'état réel et Sowel le dit. Une caméra sans cet interrupteur affiche sa pièce à la place. Touchez une image pour ouvrir la page de la caméra, où se trouvent le direct et les autres commandes. Chaque caméra reste aussi dans sa pièce, comme tout autre équipement.

Sur téléphone, la barre tient cinq onglets au plus. Dans une maison qui a à la fois des caméras et des données d'énergie, **Modes** passe en tête du menu **Plus**.

Quand la surveillance d'une caméra est coupée, Sowel montre sa dernière vue, floutée, avec « Surveillance coupée » : rien n'est en panne, réactivez la surveillance pour retrouver l'image. Seule une copie minuscule de cette vue, de 32 pixels de large, est gardée sur votre téléphone ou votre ordinateur, et la déconnexion l'efface. Un appareil qui n'a pas encore affiché cette caméra montre un fond gris et « Pas d'image ».

##### Être prévenu d'une détection

Activez **Recevoir des notifications** sur la page de la caméra, ou au moment de l'ajouter. Chaque téléphone ou ordinateur qui a activé les notifications dans **Mon compte** est alors prévenu de ce que voit la caméra, par exemple « Personne détectée ». Un appui sur la notification ouvre la caméra.

Sous l'interrupteur, choisissez parmi ce que votre caméra sait distinguer (personnes, animaux, véhicules, mouvements) et le délai entre deux notifications d'un même type, cinq minutes par défaut. Chaque type compte à part : un chat ne masque pas la personne qui arrive une minute après. Une deuxième personne pendant ce délai n'envoie rien, ni sur le moment ni plus tard. L'interrupteur est coupé au départ, et seul un administrateur le voit. La notification ne contient pas d'image, et sa rapidité dépend de l'intégration de la caméra.

Pour Telegram, ou pour un texte à vous, liez la détection sur la page de la caméra et ajoutez une notification dessus dans **Administration**, **Notifications**. Telegram est toujours en anglais. Dans ce cas, coupez l'interrupteur, sinon vos téléphones sont prévenus deux fois.

### Autre

#### Prise ou relais

Simple relais marche/arrêt ou prise connectée.

- **Contrôles :** Bascule Marche / Arrêt avec badge d'état
- **Données attendues :** état (on/off)

Une prise reste dans la section **Prises** tant que vous ne lui donnez pas de [famille](#families) (**Configuration → Famille**) : une prise qui alimente un radiateur va dans **Climat**.

#### Onduleur

Un onduleur (via le plugin NUT) a une page de détail en lecture seule, construite sur le même schéma de flux que la page Énergie en direct. Sa première ligne donne l'état (Sur secteur, Sur batterie, Batterie faible…) et, en grands chiffres, l'autonomie restante, puis la charge et le niveau de batterie. Dessous, le schéma relie le secteur, la batterie et les équipements protégés : le trajet qui porte la puissance est un ruban terminé par une pointe de flèche vers les équipements, et une petite barre sous les équipements et sous la batterie montre leur niveau, dans la couleur d'alerte ou de défaut pendant la coupure. Quand la batterie se recharge, elle l'indique sous sa valeur. Sowel n'envoie jamais d'ordre à l'onduleur : l'arrêt propre revient à `upsmon` sur chaque machine protégée.

---

## Gérer les équipements

Dans la liste, un équipement dont aucun appareil ne répond est marqué « Déconnecté ». Un capteur n'affiche alors plus ses dernières mesures, seulement sa batterie si elle est faible. Le bouton marche/arrêt d'une lumière, d'une prise, d'un chauffe-eau ou d'une vanne d'arrosage reste, en gris : son dernier état n'est peut-être plus le bon. Sur la fiche de l'équipement, il dit alors ce qu'il fait (« Éteindre », « Fermer ») au lieu d'un état. Le dernier débit d'une vanne n'est plus affiché. Un petit signe d'avertissement indique qu'une partie de ses appareils ne répond plus, ou que des mesures ne sont plus à jour.

### Page de détail

Cliquez sur n'importe quel équipement pour voir sa page de détail. Elle met d'abord ce qui sert, et la configuration en dernier :

- **Usage** : l'en-tête donne le type et la pièce (« Thermostat, Salon »), puis viennent les contrôles adaptés au type (valeur, consigne, mode, boutons), la commande temporisée quand elle est réglée, les recharges d'une voiture ou d'une borne, et le **graphique d'historique**, ouvert sur la série principale des dernières 24 heures (température d'un thermostat, puissance d'une borne, position d'un volet, puissance d'une batterie domestique, batterie d'une voiture). Les réglages fins restent repliés : les **Autres réglages** d'un thermostat (ouverts ou fermés, mémorisé par équipement), les **Détails de la borne**. Le graphique permet toujours de choisir une autre série ou une autre durée.
- **Énergie** : sur un compteur ou un équipement mesuré, une seule carte avec les cumuls d'énergie et les mesures électriques en direct. Sur un compteur, elle se termine par ce que son fabricant fournit en plus, comme la fréquence ou les autres phases.
- **Configuration** (administrateurs) : une carte en bas de page. Chaque réglage y est une ligne repliée qui dit où il en est (« Commande temporisée, Désactivée ») : confirmation avant action, suivi du résultat des ordres, accès partagés, commande temporisée, inversion du sens, déjà compté par, pilotage énergie, actions du bouton, puis les appareils, l'historique et les liaisons. Un **?** à côté d'un réglage l'explique. **Supprimer l'équipement** est au pied de cette carte ; **Modifier** reste dans l'en-tête.

Le lien **Retour** ramène d'où l'on vient : la pièce, l'accueil, un mode, la liste des équipements. Ouverte depuis un lien direct, la page renvoie à la pièce de l'équipement (« Retour à Salon »). La barre latérale et le fil d'Ariane suivent la même règle : la page est rangée sous **Maison › pièce**, et sous Administration seulement quand on l'a ouverte depuis la liste des équipements ou des appareils.

La page charge l'équipement une fois, puis suit ses valeurs en direct sans redemander au serveur. Seul ce premier chargement, ou un **Réessayer**, peut échouer. Si le serveur est occupé ou injoignable à ce moment, la page le dit (« Serveur occupé », « Connexion impossible ») et propose **Réessayer**, sauf si Sowel a déjà l'équipement en main : la page l'affiche alors et le garde à jour, sans message. « Équipement introuvable » veut dire que l'équipement n'existe vraiment pas.

### Un équipement d'un Solite

Un équipement venu d'un [Solite](annexes.md) porte la marque **Solite : <nom>** sur sa page.
Solite en est maître : son nom, son type, sa pièce et ses liaisons se règlent sur Solite, donc la
page n'a ni **Modifier**, ni carte de configuration, ni suppression. **Ouvrir Solite** mène aux
pages de Solite. Ses valeurs, son état et son historique sont ceux de Sowel comme pour tout
équipement, il peut aller sur le tableau de bord, dans les réglages d'une recette ou dans un mode,
et il passe hors ligne quand Solite est injoignable depuis une minute. Ses ordres partent à
Solite, qui applique ses propres règles : un refus affiche la raison donnée par Solite, et tant
que Solite est injoignable un ordre échoue tout de suite avec **Solite injoignable** (voir
[Piloter les équipements d'un Solite](annexes.md#ordering-the-annex)). Ses réglages propres à
Sowel (choix d'historique, confirmation, profil énergie) restent pour l'instant à leurs valeurs
par défaut.

### Changer d'appareil

Depuis la page de détail, cliquez sur **Changer d'appareil** pour relier l'équipement à un ou plusieurs devices différents. Sowel remplace toutes ses liaisons par celles des nouveaux devices. En cas d'échec, ou si les nouveaux devices n'offrent rien d'utilisable à cet équipement, rien ne change et Sowel dit pourquoi.

Sur un device à plusieurs voies, choisissez celle que vous voulez. Sinon, Sowel prend la première qui a encore une commande libre. Sur un variateur à deux voies, choisissez-la toujours : une lampe qui ne fait qu'allumer la voie 1 laisse sa luminosité libre, et Sowel peut reprendre la voie 1.

!!! warning

    Les liaisons sont reconstruites de zéro : les alias personnalisés et les
    réglages d'historisation par liaison sont perdus. Pour récupérer de
    nouvelles valeurs sans les perdre, utilisez **Ajouter les liaisons
    manquantes** ci-dessous.

### Quand un device est renommé ou disparaît { #device-gone }

**Renommé dans Zigbee2MQTT**, un device garde ses équipements, son historique et sa place dans les recettes. Il prend aussi son nouveau nom dans Sowel, sauf si vous lui en aviez donné un ici.

**Désactivé, retiré ou absent de la liste** de son intégration, un device dont un équipement se sert n'est pas supprimé. Il est montré hors ligne, et son équipement aussi. À son retour, tout est comme vous l'aviez laissé. S'il a disparu pour de bon, utilisez **Changer d'appareil** sur son équipement, ou supprimez le device depuis sa page. Un device dont aucun équipement ne se sert est supprimé aussitôt.

**Remplacé par un autre appareil Zigbee du même genre**, retirez l'ancien de Zigbee2MQTT, puis donnez le même nom au nouveau, avant de vous en servir dans Sowel : il reprend les équipements de l'ancien. Si l'ancien est encore dans la liste sous un autre nom, il garde les équipements, et vous devez les lier à nouveau à la main.

Après une mise à jour, un device peut cesser de fournir une valeur ou une commande. Dans la section **Liaisons**, la liaison porte au bout d'un jour « N'est plus annoncé par l'appareil », et le compte à côté du titre dit combien sont sans source. Retirez la liaison, ou ajoutez la valeur qui la remplace.

### Ajouter les liaisons manquantes

La mise à jour d'un plugin peut publier des valeurs que le device ne remontait pas avant. Ces valeurs arrivent bien jusqu'au device, mais un équipement lié avant leur apparition ne les récupère pas tout seul.

Ouvrez **Configuration > Liaisons** sur la page de détail. Quand il manque quelque chose, Sowel le signale et propose **Examiner** :

- chaque valeur manquante est listée, cochée par défaut
- décochez ce que vous ne voulez pas, puis confirmez
- les valeurs qui seront enregistrées dans l'historique sont marquées, et leur nombre est indiqué avant de confirmer

Rien n'est ajouté tant que vous n'avez pas confirmé : une valeur que vous aviez retirée volontairement ne revient que si vous le demandez. Sur un device multi-canal, seul le canal déjà utilisé par cet équipement est proposé.

**Ce qu'un équipement consomme.** Une lumière, une pompe, une VMC ou une vanne créée sur un relais qui mesure prend aussi sa puissance, son énergie, sa tension et son courant, quand le relais ne commande qu'une chose et qu'aucun autre équipement ne les compte déjà. Un compteur d'énergie sur le même relais n'est plus nécessaire : si vous en créez un, indiquez-le avec **Déjà compté par**, sinon la consommation compte deux fois. Un équipement créé avant Sowel 1.110.0 n'est pas modifié : ajoutez-les ici si vous voulez voir sa consommation sur sa page et dans la répartition de l'énergie. Il en va de même pour la batterie d'un volet et pour l'humidité d'un thermostat, qui compte alors dans la moyenne de sa pièce.

**Ce qu'un compteur fournit au-delà de ses mesures.** Un nouveau compteur d'énergie prend aussi les autres mesures de son appareil, comme la fréquence, et les affiche sous **Autres mesures**. Elles n'entrent dans aucun total et ne sont pas enregistrées dans l'historique par défaut. Pour un compteur que vous avez déjà, ajoutez-les ici. Retirez celles dont vous n'avez pas besoin dans les liaisons.

Si vous ne voulez jamais les commandes d'un appareil, une prise avec mesure par exemple, activez **Mesures seules** sur sa page, dans **Administration > Appareils** : elles ne sont plus proposées. Voir [Measures only](devices.md#measures-only) (en anglais).

### Historisation

Chaque valeur de donnée est historisée vers InfluxDB par défaut, selon sa catégorie (température, humidité, puissance, mouvement, état des lumières et des radiateurs, mode fil pilote, contacts de portes et fenêtres...). Depuis la page de détail, vous pouvez surcharger ce comportement par liaison :

- **Défaut** : suit la règle de la catégorie
- **Forcer ON** : toujours historiser cette valeur
- **Forcer OFF** : ne jamais historiser cette valeur

### Commande temporisée

Un équipement peut agir maintenant et revenir en arrière au bout d'un délai : ouvrir le portail pour un quart d'heure, allumer la lumière extérieure une demi-heure, arroser vingt minutes. C'est le moteur qui tient l'échéance, donc un redémarrage ou une coupure ne la perd pas, et une échéance dépassée pendant l'arrêt est honorée au retour, une fois l'intégration de l'équipement connectée. Il en va de même pour une échéance qui tombe pendant que l'intégration est coupée. Si cela dure plus d'une minute, une alerte et une notification vous préviennent, et l'alerte se termine quand l'équipement est remis en place.

Un portail piloté par une impulsion unique est un cas à part : refermé à la main pendant la coupure, il serait rouvert par une impulsion en retard. Sowel attend donc que son contact ait parlé deux fois, à une minute d'intervalle au moins. Une minute plus tard, il envoie l'impulsion si le portail est encore ouvert. Il n'envoie rien s'il est fermé. Un contact sur pile peut y mettre une heure ou plus : l'alerte vous dit de vérifier le portail en attendant. Un portail sans contact n'est pas refermé en retard : Sowel envoie une alerte et vous laisse la main.

Activez-la depuis la page équipement, sous **Commande temporisée**. Elle est désactivée par défaut. Vous choisissez la commande, celle qui la défait, et la durée. Sur un portail coulissant piloté par une impulsion unique, les deux commandes sont la même et le panneau le dit.

Le panneau n'apparaît que sur un équipement qui remonte un état pour cette commande. Sans cet état, un retour fait à la main passerait inaperçu et l'échéance agirait sur un équipement qui a bougé depuis, ce qui sur un portail à impulsion revient à rouvrir ce que vous venez de fermer.

Une fois activée, la commande apparaît à deux endroits :

- Sur la vue **Maison**, à côté de l'équipement sur sa ligne, avec le temps restant pendant le créneau.
- Sur l'**Accueil**, sous forme de tuile que vous épinglez à côté de la tuile ordinaire, pour que « ouvrir » et « ouvrir quinze minutes » restent deux boutons distincts.

Appuyer de nouveau sur la tuile pendant le créneau prolonge le délai au lieu d'agir deux fois. Annuler envoie tout de suite la commande de fermeture.

#### Paliers : chaque appui demande plus longtemps

Avec une durée unique, vous ne pouvez pas dire combien de temps il vous faut encore. Cochez **Paliers** sous la commande temporisée et choisissez les durées que les appuis parcourent, par exemple un quart d'heure, une demi-heure et une heure. Ensuite :

- le **premier appui** agit et lance la durée la plus courte ;
- **chaque appui suivant** passe à la durée au-dessus, comptée à partir de cet instant, et n'envoie rien ;
- un **appui au-delà de la dernière** arrête le décompte et laisse l'équipement exactement tel qu'il est : le portail reste ouvert, et plus rien ne le refermera.

Ce dernier appui n'est pas la même chose qu'annuler : annuler envoie la commande de fermeture, arrêter le décompte non. Les deux sont sur la tuile, côte à côte.

De deux à six paliers, du plus court au plus long. Le premier est la durée, donc le sélecteur de durée le suit au lieu d'annoncer une valeur à lui. Modifier les paliers pendant qu'un créneau court ne le dérange pas : le créneau garde sa propre échéance et l'appui suivant repart du palier le plus proche.

!!! warning "Un contact qui ne certifie qu'un seul sens"

    Le contact d'un portail prouve en général qu'il est fermé et ne fait que suggérer qu'il est ouvert. Si le contact dit le portail fermé à l'échéance, Sowel n'envoie rien. Si vous fermez le portail à la main sans que le contact le voie, le créneau continue de courir et rouvrira le portail à l'échéance. Terminez le créneau depuis Sowel plutôt qu'à la main quand cela compte.

### Résultat d'un ordre { #order-outcome }

Pour deux sortes d'ordres, Sowel lit ce que l'appareil rapporte ensuite pour savoir si l'ordre a
fait bouger quelque chose, et l'écrit en une ligne sous le nom de la tuile (bureau, téléphone et
tuile temporisée) et sur la page de l'équipement. C'est actif par défaut sur un **portail** et une
**porte**, inactif sur un volet, une fenêtre ou un store ; un admin le règle équipement par équipement sur la
page de l'équipement (« Suivre le résultat des ordres »).

- **Une impulsion de portail** (un ordre de valeur `pulse` sur un portail), quand l'état du
  portail est connu (son capteur de position, `closed`, ou son `state`). Fermé, le portail doit
  s'ouvrir en 15 s ; ouvert, il doit se fermer en 60 s (une impulsion sur un portail ouvert peut
  l'arrêter ou l'inverser avant qu'il se ferme). Toute autre valeur envoyée à un portail reste
  comme avant.
- **Ouvrir ou Fermer sur une porte** (ou sur un volet ou un store une fois activé), quand son état
  parle le vocabulaire de fin de course : elle a rapporté `CLOSED`, `OPENING`, `CLOSING` ou `FAULT`
  au moins une fois depuis le démarrage de Sowel, comme la porte LoRa du poulailler. Elle doit
  atteindre `OPEN` / `CLOSED` (ou la position 100 / 0) en 60 s. Un volet qui ne renvoie que
  `OPEN` / `CLOSE`, comme la plupart des volets Zigbee, reste silencieux même activé.

| La ligne affiche                                                 | Quand                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| « Envoyée… »                                                     | l'ordre est parti, la fenêtre court                                                  |
| « En mouvement… »                                                | la porte rapporte qu'elle va vers la cible                                           |
| « ✓ Ouverture confirmée » / « ✓ Fermeture confirmée »            | l'état attendu est arrivé (disparaît après 4 s)                                      |
| « Défaut : contact bas » / « Défaut : câblage » / « Défaut »     | l'appareil a rapporté `FAULT` (son `why` donne la raison ; `NONE` n'en donne aucune) |
| « Pas de mouvement : commande perdue ou portail bloqué »         | une impulsion sur un portail fermé n'a rien vu en 15 s                               |
| « Toujours ouvert : commande perdue ou portail arrêté en route » | une impulsion sur un portail ouvert ne l'a pas vu fermé en 60 s                      |
| « Sans confirmation »                                            | un ordre de porte n'a pas atteint sa fin de course en 60 s                           |
| « Arrêté »                                                       | quelqu'un a arrêté la porte en route (`STOP`)                                        |

Un défaut ou une confirmation manquante lève aussi une alarme, envoyée comme les autres, qui se
retire d'elle-même quand l'état attendu finit par arriver, même tard. L'alarme dit ce qu'a fait le
portail ou la porte (« Portail : toujours ouvert après la commande, perdue ou arrêtée en route »,
« Porte du poulailler : défaut (contact bas) ») : dans votre langue dans le bandeau et le fil
d'activité, et dans la notification push dans la langue de l'utilisateur qui l'a activée (sa
préférence **Langue**). Telegram la reçoit en anglais. Une porte arrêtée (`STOP`) ne lève pas
d'alarme.

**Une impulsion de portail n'est jamais renvoyée** : une deuxième impulsion inverserait le portail.
Ouvrir ou Fermer sur une porte est absolu : l'ordre est renvoyé une fois s'il s'est perdu pendant
que l'appareil ou son intégration était hors ligne, comme tout autre ordre (pas après un défaut :
la porte a répondu). Une deuxième
impulsion dont Sowel ne peut pas encore lire l'état du portail (l'état est inconnu jusqu'au rapport
suivant) n'annule pas le suivi de la première : son résultat arrive quand même. Un ordre qui n'a pas
pu partir du tout (intégration hors ligne) n'affiche aucune ligne : l'erreur est revenue quand il a
été donné. L'état ne distingue pas une commande perdue d'une commande que le moteur n'a pas pu
exécuter : les deux s'affichent pareil. La ligne est en direct : un rechargement n'affiche rien
jusqu'au prochain ordre.

### Désactiver un équipement

Un équipement désactivé :

- Reste affiché dans la vue Maison, sur le tableau de bord et sur sa page, mais sans commande
- Est exclu de l'[agrégation de zone](zones.md)
- Ne déclenche pas les recettes ni les impacts de mode
- Reste consultable et modifiable

### Supprimer un équipement

**Supprimer l'équipement** se trouve au pied de la carte **Configuration** de la page de détail. La suppression retire l'équipement de Sowel. Les devices sous-jacents ne sont **pas** affectés, ils restent disponibles pour de nouveaux équipements.

!!! warning

    Supprimer un équipement supprime également toutes les instances de recettes et impacts de mode qui le référencent.
