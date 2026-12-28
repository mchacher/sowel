# Zones

Les zones représentent la **structure spatiale** de votre maison. Elles organisent vos équipements en pièces, étages et espaces, et elles calculent automatiquement un statut en temps réel pour chaque espace.

## Créer des zones

Allez dans **Administration > Zones**.

### Construire votre arbre de zones

Les zones forment une hiérarchie (structure arborescente). Une configuration typique :

```
Home
  Ground Floor
    Living Room
    Kitchen
    Hallway
    Bathroom
  First Floor
    Master Bedroom
    Kids Room
    Office
  Outdoor
    Garden
    Terrace
    Garage
```

Pour créer une zone :

1. Cliquez sur **Ajouter une zone**
2. Saisissez un nom
3. Sélectionnez une zone parent (ou aucune pour une zone racine)

Vous pouvez imbriquer les zones sur n'importe quelle profondeur, mais 2 à 3 niveaux suffisent généralement (Maison > Étage > Pièce).

### Réorganiser les zones

Les zones ont un ordre d'affichage qui contrôle leur apparition dans la barre latérale. Vous pouvez réordonner les zones d'un même parent en les glissant dans la liste.

### Modifier et supprimer

- Cliquez sur une zone pour modifier son nom ou la déplacer vers un autre parent
- La suppression retire la zone et **désaffecte** ses équipements (ils ne sont pas supprimés)

!!! warning

    Vous ne pouvez pas supprimer une zone qui a des zones enfants. Supprimez ou déplacez d'abord les enfants.

## Agrégation de zone

C'est l'une des fonctionnalités les plus puissantes de Sowel. Chaque zone calcule automatiquement des **données agrégées** à partir des équipements qu'elle contient. Aucune configuration n'est nécessaire.

### Ce qui est agrégé

| Donnée                           | Logique                                          | Exemple                                    |
| -------------------------------- | ------------------------------------------------ | ------------------------------------------ |
| **Température**                  | Moyenne de tous les capteurs de température      | 21,5 °C (moyenne de 2 capteurs Aqara)      |
| **Humidité**                     | Moyenne de tous les capteurs d'humidité          | 45 %                                       |
| **Luminosité**                   | Moyenne de tous les capteurs de lumière          | 320 lx                                     |
| **Mouvement**                    | OU sur tous les capteurs de mouvement            | "Mouvement" si un PIR détecte une présence |
| **Durée de mouvement**           | Temps écoulé depuis le dernier changement d'état | "Calme depuis 15 min"                      |
| **Lumières allumées**            | Nombre de lumières actives                       | 2 / 5 lumières allumées                    |
| **Volets ouverts**               | Nombre de volets ouverts                         | 1 / 3 volets ouverts                       |
| **Portes motorisées ouvertes**   | Nombre de portes motorisées non fermées          | 1 / 2 portes ouvertes                      |
| **Fenêtres motorisées ouvertes** | Nombre de fenêtres motorisées non fermées        | 1 / 5 fenêtres ouvertes                    |
| **Position moyenne des volets**  | Position moyenne sur tous les volets             | 65 %                                       |
| **Portes ouvertes**              | Nombre de contacts de porte ouverts              | 1 porte ouverte                            |
| **Fenêtres ouvertes**            | Nombre de contacts de fenêtre ouverts            | 2 fenêtres ouvertes                        |
| **Fuite d'eau**                  | OU sur tous les capteurs de fuite                | Alerte si un capteur détecte de l'eau      |
| **Fumée**                        | OU sur tous les capteurs de fumée                | Alerte si un capteur détecte de la fumée   |
| **Puissance**                    | Somme des sous-compteurs de consommation         | 48 W (arrivée d'un gîte + sa plaque)       |

### Ce qui compte comme température de la pièce

La température et l'humidité d'une zone sont celles de l'air de ses pièces. Les sondes extérieures, l'eau d'un chauffe-eau, le sol et la puce d'un appareil n'y entrent pas.

Sowel ne peut pas deviner qu'un thermomètre est dans un congélateur ou une boîte fermée. Dites-le sur la page du capteur : **Configuration > Ce que mesure le capteur**, puis **Autre chose**. La mesure reste sur sa page et dans son historique, et sort de la moyenne de la zone. Voir [Capteurs](equipments.md#capteurs).

### Agrégation récursive

L'agrégation est **récursive** : une zone parent fusionne automatiquement les données de toutes ses zones enfants.

**Exemple** : la zone "First Floor" agrège les données de Master Bedroom, Kids Room et Office. S'il y a du mouvement dans l'une de ces pièces, le First Floor affiche "Mouvement". La température affichée est la moyenne sur les trois pièces.

Cela signifie que vous pouvez jeter un œil à une zone d'étage et connaître le statut global sans vérifier chaque pièce individuellement.

### Comment cela apparaît dans l'UI

Dans la vue **Maison**, chaque zone affiche un **bandeau d'état** avec les données agrégées présentées sous forme de pastilles colorées :

- Pastille **Température** (par ex. "21,5 °C")
- Pastille **Humidité** (par ex. "45 %")
- Pastille **Mouvement** avec durée ("Mouvement" ou "Calme 15 min")
- Pastille de comptage **Lumières** (par ex. "2/5") ; une lumière à plusieurs canaux compte une seule fois, allumée dès qu'un de ses canaux l'est
- Pastille de comptage **Volets** (par ex. "1/3") ; un volet à deux moteurs compte une seule fois, ouvert dès qu'un des deux l'est
- Pastille de comptage **Portes** pour les portes motorisées (par ex. "1/2"), distincte de l'alerte des capteurs d'ouverture
- Pastille de comptage **Fenêtres** pour les fenêtres motorisées (par ex. "1/5"), distincte de l'alerte des capteurs d'ouverture de fenêtre
- Pastilles **Alerte** pour portes/fenêtres ouvertes, fuites d'eau, fumée
- Pastille **Puissance** (par ex. « 47 W », ou « 2.4 kW » au-dessus du kilowatt) dès que la zone possède au moins un compteur

#### Historique de la pièce

Avec l'historique activé (InfluxDB), une pièce montre ce qu'elle a enregistré sur une page, **Historique**. On l'ouvre en touchant une pastille (le groupe de la pastille touchée passe en premier), avec le bouton **Historique** tout à droite de la ligne des commandes de la pièce (une icône d'horloge seule sur téléphone), ou par son adresse, `/home/<pièce>/history`, qu'on peut mettre en favori. Le geste retour, la flèche à côté du titre ou le fil d'Ariane ramènent à la pièce. Sur téléphone ou tablette, le bouton de menu (☰) ouvre aussi l'arbre des zones depuis cette page, pour aller à une autre pièce.

- **Une piste par mesure**, toutes sur un seul axe de temps : les courbes (température avec la consigne en pointillés, humidité, luminosité en échelle logarithmique, CO₂, puissance), puis les bandes (présence, climat avec le mode écrit dedans, lumières, portes et fenêtres) et la position moyenne des volets. Chaque courbe est cadrée sur ses propres valeurs ; sur ordinateur, l'échelle est à droite. La nuit est grisée.
- **La valeur au curseur** s'affiche à côté du nom de chaque piste. La page s'ouvre avec le curseur sur maintenant, et les valeurs sont alors celles des pastilles. Pour une courbe, ↓ et ↑ donnent la valeur la plus basse et la plus haute sur la fenêtre affichée, marquées par deux petits ronds ; un appui sur l'une y amène le curseur.
- **Le curseur** suit le pointeur, ou le doigt glissé sur les pistes, et reste là où on le laisse. Son heure s'affiche sur l'axe, en haut, qui reste visible quand on défile. Les flèches du clavier le déplacent quand le tracé a le focus.
- Chaque groupe trace une seule ligne pour la pièce, calculée comme la pastille : la moyenne des thermomètres, la présence dès qu'un capteur détecte un mouvement, le climat au mode le plus chaud parmi les radiateurs et les climatiseurs, le nombre de lumières allumées. Quand un groupe compte plusieurs équipements, son nom porte un chevron (« Température › ») : un appui ouvre une ligne par équipement en dessous, chacune avec sa valeur au curseur et toutes à la même échelle, un second les referme.
- **Climat** regroupe les radiateurs, les climatiseurs et les poêles. Un climatiseur est tracé tant qu'il tourne : orange quand il chauffe (« Chaud »), bleu quand il refroidit (« Froid »), gris en auto, déshumidification ou ventilation. Un poêle, qui n'a pas de mode, affiche « Chaud » tant qu'il tourne. Tant que le mode n'est pas connu, la bande indique « en marche ».
- Une zone qui a des sous-zones (un étage, toute la maison) lit ses propres équipements et ceux de toutes les zones en dessous, comme ses pastilles : la présence de la maison s'allume dès qu'un capteur détecte un mouvement, où qu'il soit. Son détail compte alors une ligne par sous-zone (« RDC », « Étage 1 ») plutôt qu'une par équipement, et le nom d'une sous-zone ouvre l'historique de cette sous-zone. Dans toute zone, comme dans ses pastilles, la puissance n'additionne que les consommateurs (jamais le compteur général ni la production solaire), la température laisse de côté la sonde d'un chauffe-eau ou d'un poêle, et la consigne en pointillé est celle du thermostat de la zone.
- **24 h | 7 j** change la période ; les flèches reculent d'une période, jusqu'aux sept jours de données brutes conservés. Sur sept jours, les courbes sont des moyennes horaires et les bandes gardent chaque changement.
- Un groupe sans rien d'enregistré dans la fenêtre n'est pas tracé : une ligne sous les pistes le nomme (« Pas encore d'historique : Présence, Lumières »). La présence, les lumières, les modes des radiateurs et les contacts de portes et fenêtres sont enregistrés depuis la mise à jour qui a ajouté l'historique de la pièce ; le mode d'un climatiseur, depuis celle qui l'a ajouté à cette page.
- La page est lue à l'ouverture ou au changement de période ; elle ne se met pas à jour toute seule.

![Historique d'un séjour, les trois thermomètres ouverts](../screenshots/room-history-fr.png)

Le lever et le coucher du soleil ne sont pas une pastille de zone : ils figurent dans la barre du haut, sur toutes les pages (par ex. « 07:22 – 17:17 », une lune la nuit). Sur téléphone, ils s'effacent quand deux de ces éléments occupent déjà la barre : pastilles d'alerte, de mise à jour ou de redémarrage, heure de la maison (affichée quand vous êtes dans un autre fuseau), indicateur de connexion.

Quand un équipement est hors ligne, il est retiré des pastilles qu'il alimente, et ces pastilles portent un petit point orange. Sur ordinateur, le survol de la pastille nomme les équipements hors ligne. Avec l'historique activé, toucher la pastille ouvre l'historique de la pièce (ci-dessus), qui les nomme sous ses pistes. Sans historique, toucher la pastille les nomme sur une ligne sous les pastilles ; touchez-la à nouveau pour les masquer. Une zone dont toutes les lumières (ou tous les volets) sont hors ligne garde la pastille, grisée avec un tiret, pour qu'on puisse suivre le point de la zone parente jusqu'à la pièce d'où il vient. Seules les vraies lumières comptent : une pompe de piscine dont l'état ressemble à celui d'une lumière n'est pas comptée comme lumière hors ligne.

Sous le bandeau, les équipements sont regroupés par [famille](equipments.md#families) (Éclairages, Ouvrants, Climat, Eau, Énergie, Capteurs, puis Multimédia, Électroménager, Prises, Commandes et Afficheurs) avec des contrôles intégrés. Chaque panneau (Équipements, Comportements, Activité) porte son titre sur un bloc à part, avec le nombre d'éléments qu'il contient ; chaque famille forme un bloc en dessous, son titre et son icône à la couleur de la famille. Le carré de l'icône d'un équipement prend la teinte pâle de sa famille, et sa couleur pleine quand l'équipement est en marche (une lumière allumée, un radiateur qui chauffe, une vanne ouverte).

Touchez ou cliquez n'importe où sur la ligne d'un équipement pour ouvrir sa page, sauf sur l'une de ses commandes (interrupteur, boutons d'un volet, variateur, consigne, minuterie), qui agit sur l'équipement sans quitter la vue. Les volets, stores bannes, volets de piscine, portes et portails montrent leur état dans l'icône de la ligne : les lames du volet descendent à mesure qu'il se ferme, l'icône d'un portail ou d'une porte est dessinée ouverte ou fermée, et l'icône nomme l'état pour les lecteurs d'écran (« Ouvert à 40 % »). Sur téléphone, leur pastille d'état est retirée de toutes les lignes du type, et l'état se lit sur l'icône ; à partir de 640 px de large, la pastille revient. Une porte en défaut ou en mouvement, et un portail dont l'état est inconnu, gardent leur pastille partout. Une fenêtre motorisée ne dessine pas son état dans l'icône : sa pastille reste sur tous les écrans. Pour tout le reste, sur un écran étroit, les relevés cèdent la place en premier : la ligne montre moins de jours de prévision et laisse tomber ses valeurs secondaires, et une ligne sans commande garde toujours sa première valeur. Les commandes ne sont jamais masquées ; quand elles ne tiennent pas à côté du nom, le nom passe sur une deuxième ligne au lieu d'être coupé. Un nom encore trop long pour deux lignes passe sur une seule ligne : sur téléphone ou tablette, il défile lentement en boucle, en s'arrêtant un instant sur ses premiers mots à chaque tour, et seulement quand il est à l'écran ; avec une souris, il se termine par « … » et défile quand vous pointez la ligne ou l'atteignez au clavier. Si les animations sont réduites dans les réglages de votre système, il ne bouge jamais et se termine par « … ». Le nom d'une recette dans le panneau Comportements fait de même sur son unique ligne.

### Agrégation de puissance

La pastille de puissance répond à « combien tire cette partie de la maison en ce moment ». Elle somme les équipements de la zone qui mesurent une **charge** (un `energy_meter` dédié, une prise avec mesure, tout équipement qui remonte des watts) sur la zone et toutes ses descendantes. C'est ce qui permet à une seule zone de totaliser deux circuits alimentés depuis des tableaux différents, ce qu'aucun compteur seul ne sait faire.

Trois règles méritent d'être connues :

- **Le compteur principal et les compteurs de production ne comptent jamais.** Une zone qui contient votre compteur réseau ou votre compteur solaire ne les additionne pas : un total ne mélange donc pas ce que la maison consomme avec ce qu'elle soutire ou produit.
- **Pas de compteur, pas de pastille, et non « 0 W ».** Une zone qui ne mesure rien n'affiche rien. Une zone dont tous les compteurs lisent zéro affiche `0 W` : c'est une mesure, et la différence compte.
- **Une mesure qui n'arrive plus est écartée, pas comptée comme zéro.** Une pince devenue muette ne dit rien sur le fait que sa charge tourne ou non : elle sort de la somme plutôt que de la tirer vers le bas. Sowel revérifie chaque minute, donc un compteur qui meurt disparaît du total même dans une zone silencieuse.

!!! warning "Un compteur d'arrivée et ses propres sous-compteurs se comptent deux fois"

    Si une zone contient à la fois un compteur sur un circuit et un compteur sur une charge alimentée par ce circuit, la charge est comptée deux fois : une fois dans l'arrivée, une fois pour elle-même. Sowel n'a pas de hiérarchie de compteurs : gardez les deux dans des zones différentes, ou lisez le total en sachant ce qu'il recouvre. Le même recouvrement affecte déjà le résidu « Autre » de la page Énergie.

## Fil d'activité

Chaque zone dispose d'un panneau **Activité** en direct sur le côté droit de la vue Maison. C'est un widget de coup d'œil qui montre ce qui vient de se passer dans la zone : ordres dispatchés, mouvement détecté, recettes démarrées, changements de mode, lever/coucher de soleil, alarmes.

Le panneau se lit comme un journal, du plus récent au plus ancien : une ligne par événement, son heure à gauche, un fil discret qui relie les événements. Quand le journal passe à un autre moment de la journée, un petit repère l'indique : « Ce matin », « Cette nuit », « Hier soir », « Lundi après-midi ». Le moment de la journée en cours n'en porte pas. Les moments suivent l'heure locale : la nuit avant 6 h, le matin jusqu'à midi, l'après-midi jusqu'à 18 h, le soir ensuite.

Le journal garde les événements les plus récents, pas une durée fixe : les 100 derniers sur ordinateur, les 10 derniers sur téléphone, jamais plus vieux que 7 jours. Le sous-titre à côté du titre dit jusqu'où il remonte, d'après le plus ancien événement affiché : « depuis 14:05 », « depuis hier 18:12 », « depuis lundi 07:30 ». Dans une maison active, cent événements peuvent ne couvrir que quelques heures. La valeur d'un ordre s'écrit comme partout ailleurs dans l'app : « Marche » / « Arrêt », « 20,5° » pour une consigne.

![Vue zone avec le panneau Activité dans la colonne droite](../screenshots/activity-zone-view-fr.png)

### Ce qui est tracé

| Catégorie        | Déclencheur                                                                               | Exemple                                                       |
| ---------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **Ordre**        | Tout ordre dispatché sur un équipement par une recette, un mode, un bouton, l'API         | `Lumière → Marche manuel`, `Lumière → Arrêt par Motion Light` |
| **Mouvement**    | Front montant d'un capteur de présence (catégorie binding `motion`)                       | `Mouvement détecté sur PIR Salon`                             |
| **Recette**      | Démarrage ou arrêt d'une instance de recette                                              | `Recette Motion Light démarrée`                               |
| **Mode**         | Activation ou désactivation d'un mode                                                     | `Mode Nuit activé`                                            |
| **Soleil**       | Lever ou coucher du soleil                                                                | `Coucher du soleil`                                           |
| **Alarme**       | Alarme système, erreur de recette, détection fuite d'eau ou fumée                         | `Détecteur Cuisine : Fumée détectée`                          |
| **Alarme levée** | La fin de la même alarme — secteur revenu, batterie remontée, plugin de nouveau joignable | `nut : Retour secteur — ups est réalimenté (batterie à 58 %)` |

Chaque ligne indique **qui a déclenché l'événement** : nom de la recette, nom du mode, « manuel » pour les actions directes via l'UI, identifiant du bouton, ou « externe » pour un MQTT entrant.

Une alarme qui appartient à une pièce, comme la batterie faible d'un capteur rattaché à un équipement, nomme aussi cette pièce : `Capteur porte : Batterie faible : 10 % · Chambre`. Quand deux pièces portent le même nom, le parent est ajouté (`Étage 1 › Chambre`). La feuille des alarmes, ouverte depuis la pastille d'alarme de la barre du haut, montre la même pièce à côté de la source, avec un lien vers la pièce. Une alarme sans pièce (une intégration, un appareil rattaché à aucun équipement) n'en montre pas.

### Fusion des ordres simultanés

Quand une recette dispatche plusieurs ordres identiques en rafale (par exemple Motion Light qui éteint trois appliques au même instant), le fil regroupe le tout en une seule ligne avec un compteur : `Applique x 1 ×3 → Arrêt par Motion Light`. La fenêtre est de 500 ms ; même alias, même valeur et même source sont requis pour la fusion.

### Basculer l'activité des sous-zones

Par défaut, le panneau n'affiche que les événements de la zone que vous consultez, plus les événements globaux (changements de mode, lever/coucher de soleil, alarmes système). Quand vous êtes sur une zone parent (par exemple « Maison »), activez le petit bouton avec l'icône Network dans l'en-tête pour inclure aussi les événements de toutes les sous-zones — c'est ce que montre la capture ci-dessus, avec le bouton rempli en bleu.

Le bouton n'apparaît que sur les zones qui ont des enfants. Votre choix est mémorisé entre les navigations (stocké dans le navigateur).

### Mobile

Sur mobile, le panneau se situe sous la section **Comportements** et n'affiche que les 10 événements les plus récents. C'est un coup d'œil, pas un historique. Pour aller plus loin, utilisez la page **Journaux**.

![Panneau Activité sur mobile (cap à 10 items)](../screenshots/activity-mobile-fr.png)

### Statut live

La pastille en haut à droite affiche `● live` quand l'application est connectée à Sowel via WebSocket. Si la connexion est perdue, elle bascule en `○ offline` et le panneau cesse de recevoir de nouveaux événements jusqu'à la reconnexion.

### Fenêtre mémoire

Le moteur Sowel garde les **7 derniers jours** d'événements (avec un plafond à 2000 entrées) et **les conserve au redémarrage**. Pour remonter plus loin, utilisez la page Journaux.

## Ordres de zone

Chaque zone expose des ordres automatiques que vous pouvez utiliser depuis l'UI ou dans les automatisations :

| Ordre                          | Effet                                                                  |
| ------------------------------ | ---------------------------------------------------------------------- |
| **Tout éteindre**              | Éteint tous les équipements de la zone (et des zones enfants)          |
| **Toutes lumières éteintes**   | Éteint tous les équipements lumière de la zone                         |
| **Toutes lumières allumées**   | Allume tous les équipements lumière de la zone                         |
| **Tous les radiateurs : mode** | Met tous les radiateurs de la zone (et des zones enfants) dans un mode |

Une lumière à plusieurs canaux est allumée ou éteinte sur tous ses canaux.

**Tous les radiateurs.** Dans la vue Maison, le bouton flamme de la barre de commandes ouvre les modes que les radiateurs de la zone savent prendre, le mode actuel coché quand ils le partagent tous. Un radiateur sur relais ne prend que Confort et Éco : tout autre mode le laisse tel quel. Un radiateur sur module fil pilote prend les modes qu'il accepte, et garde son mode pour les autres. Les radiateurs désactivés ne sont pas commandés.

Ils sont disponibles dans la vue Maison, dans l'API, et comme actions dans les recettes et les modes.

## Une zone venue de Solite

Un [Solite](annexes.md) rattaché à Sowel devient une zone sous la zone parente choisie, et ses
pièces deviennent des sous-zones de cette zone. Elles portent la marque **Solite : <nom>** et
n'ont pas de boutons de modification : elles se renomment, se déplacent, s'ajoutent et se
suppriment sur Solite, et Sowel suit en quelques secondes. **Ouvrir Solite** y mène. Sowel refuse
toute modification avec « Géré par le Solite « <nom> » : se modifie sur Solite », et aucune zone
ni aucun équipement de Sowel ne peut y être placé.

Le nom du Solite et sa place dans l'arborescence sont ceux de Sowel : ils se changent depuis
**Administration > Solite**. Ses pièces s'agrègent comme toute zone, et la zone parente compte
les lumières, volets, présences et températures du Solite avec les siennes.

Le panneau **Comportements** d'une pièce d'un Solite liste aussi, sous **Tourne sur Solite**, les
recettes de Solite réglées sur cette pièce, avec leur état, en lecture seule : elles se modifient
sur Solite (voir [Ce qui tourne sur Solite](annexes.md#what-runs-on-the-box)).

## Astuces

- **Calquez la disposition physique** : les zones doivent refléter la façon dont vous pensez votre maison. Si vous dites "la cuisine", ça doit être une zone.
- **N'imbriquez pas trop** : deux ou trois niveaux (Maison > Étage > Pièce) suffisent en général. Les arbres trop profonds sont moins faciles à parcourir.
- **Zones extérieures** : créez une zone "Outdoor" pour les capteurs du jardin, le portail et tout équipement extérieur.
- **L'agrégation crée la valeur** : plus vous affectez de capteurs et d'équipements aux zones, plus le statut agrégé est riche. Même un seul capteur de température dans une pièce rend le bandeau de zone utile.
