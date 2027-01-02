# Accueil

L'Accueil est la page qui s'ouvre au lancement de Sowel, une grille de widgets avec les informations et les commandes les plus utiles à votre foyer.

## Vue d'ensemble

Contrairement à la vue Maison (organisée par zones), l'Accueil vous laisse choisir exactement ce que vous voulez voir, peu importe la pièce ou le type d'équipement. Vous pouvez placer les lumières de votre cuisine à côté de la température extérieure et du portail de garage, le tout sur un même écran. Sur ordinateur, une ligne sous le titre résume toute la maison : combien de lumières sont allumées, quels volets sont ouverts.

![Accueil avec un mélange de widgets équipement et zone](../screenshots/dashboard-overview-fr.png)

## Types de widgets

### Widget d'équipement

Affiche un équipement unique avec son état courant et ses contrôles rapides.

- **Lumières** : interrupteur, curseur de luminosité (pour les lumières variables)
- **Volets** : affichage de la position avec contrôles ouvrir/fermer
- **Capteurs** : valeurs actuelles avec icônes et unités appropriées
- **Thermostats** : affichage de température, consigne avec boutons − / +, marche/arrêt
- **Interrupteurs** : badge d'état on/off

Les équipements on/off (lumières, interrupteurs, prises, chauffe-eau, vannes, radiateurs, pompes de piscine, lecteurs multimédia, portails à action unique) changent d'état quand vous cliquez **n'importe où sur la tuile**, et pas seulement sur le bouton sous l'icône. Un radiateur sur module fil pilote ouvre plutôt son panneau, pour choisir parmi ses modes. Une prise qui mesure sa puissance et une TV qui offre plus que la marche/arrêt ouvrent aussi leur panneau (voir plus bas). Les tuiles à plusieurs contrôles (volets, thermostats, volets de piscine, VMC) gardent leurs boutons. En mode édition la tuile n'agit plus, pour que vous puissiez la déplacer et la renommer sans risque.

Une **consigne** se règle partout de la même façon (thermostat, pompe à chaleur de piscine, chauffage d'une zone, courant d'une borne, limite de charge d'une voiture) : des boutons − / +, de 44 px sur une tuile et de 56 px dans le panneau du téléphone. Touchez autant de fois que nécessaire : la valeur bouge tout de suite, en bleu avec un point tant que l'appareil ne l'a pas confirmée, et **un seul** ordre part après le dernier toucher, environ 0,6 s plus tard pour un appareil joint par le cloud de son fabricant (Panasonic, MCZ, Legrand, Renault…), environ 0,15 s pour un appareil sur votre réseau. Fermer le panneau juste après le dernier toucher l'envoie quand même. Un appareil cloud ne remonte sa valeur qu'à sa prochaine interrogation : la valeur demandée reste affichée jusque-là (90 s au plus) au lieu de revenir en arrière entre-temps. Le chauffage d'une zone la garde jusqu'à ce que la moyenne de ses thermostats l'atteigne, pas seulement jusqu'au premier qui répond. Si l'ordre échoue, l'ancienne valeur revient avec « Consigne non appliquée ». La limite de charge d'une voiture dit plutôt pourquoi, avec les mots du constructeur, une seule fois. Sur une tuile, la consigne s'écrit comme la température à côté d'elle : « 20,5° ».

Sur téléphone, les cartes thermostat et pompe à chaleur de piscine affichent la consigne à côté de la température : « 21,0° → 20,0° », ou « 21,0° – arrêt » quand l'unité est éteinte.

Un thermostat ouvre son panneau quand vous touchez sa carte sur téléphone, ou cliquez sa tuile en dehors des boutons sur ordinateur. Le panneau reprend les commandes de sa page équipement : la consigne, le mode de fonctionnement (auto, chaud, froid…) et, repliés sous **Autres réglages**, tous les autres réglages de l'appareil, comme la vitesse de ventilation d'une pompe à chaleur ou le profil d'un poêle.

Un **capteur** ouvre son panneau de la même façon, sur téléphone comme sur ordinateur. Le panneau liste tout ce que le capteur remonte : ses mesures avec leur courbe sur 24 heures, sa batterie quel que soit son niveau et, repliées sous **Autres données**, les autres informations, comme la tension ou la force du signal. Quand plusieurs sources remontent la même chose, deux contacts de fenêtre par exemple, chacune a sa ligne avec son nom. **Voir la fiche ›**, en bas, mène à l'historique complet.

Un **lave-linge** ou un autre appareil électroménager ouvre son panneau de la même façon : son état, son cycle et, sous **Autres données**, ce que seule sa marque fournit.

Une **prise qui mesure sa puissance** ouvre son panneau au clic ou au toucher, pour qu'un geste involontaire ne coupe jamais une pompe d'aquarium ou un congélateur. Sur ordinateur, le bouton sous l'icône la commute toujours tout de suite. Sur téléphone, le bouton est dans le panneau. Le panneau montre l'état de la prise, ses mesures en direct (puissance, tension, courant) et ses cumuls d'énergie, selon ce qu'elle fournit. Une prise qui ne mesure rien change toujours d'état au toucher.

Une **batterie domestique** et un **compteur d'énergie** (principal, production ou sous-compteur) ouvrent un panneau au clic ou au toucher, avec tout ce qu'ils fournissent. Celui de la batterie montre ce qu'elle fait, sa puissance, son niveau et ce que son fabricant ajoute, comme la température des cellules ou l'état de santé. Celui du compteur montre ses mesures en direct, ses cumuls d'énergie et ses autres mesures, comme la fréquence. Ces panneaux ne font que lire : rien n'y commande ni n'y change quoi que ce soit. Un compteur créé avant que Sowel ne prenne ces autres mesures demande de les [ajouter une fois](equipments.md#ajouter-les-liaisons-manquantes).

Un **lecteur multimédia** (TV, barre de son, ampli AV) ouvre sa télécommande au clic ou au toucher. Son bouton, sous l'icône sur ordinateur et à côté d'elle sur téléphone, l'allume ou l'éteint tout de suite et n'ouvre rien. La tuile montre la source en cours, et la chaîne s'il y en a une, « TV – 5 Channel 5 » sur téléphone. Le panneau est le même partout et ne montre que ce que l'appareil possède : marche/arrêt, source, volume et muet, chaîne, flèches ou chiffres, lecture. Quand le lecteur est éteint, seuls la marche/arrêt et la source agissent. Un lecteur qui n'a que la marche/arrêt change toujours d'état au clic. Voir [Multimédia](equipments.md#multimedia).

Une **caméra** montre son image, rafraîchie toutes les minutes. Quand sa surveillance est coupée, sa dernière vue est floutée sous un bouclier barré. Sur ordinateur, l'interrupteur sous l'image active ou coupe la surveillance, et un clic sur l'image ouvre la caméra. Sur téléphone, le toucher ouvre un panneau avec l'image, le direct et l'interrupteur. Toutes les caméras ensemble sont dans l'[onglet Caméras](equipments.md#la-page-cameras).

Un équipement **hors ligne** a la même tuile quel que soit son type : plus pâle que les autres, avec son icône et « Déconnecté » en gris, sans sa dernière valeur ni ses commandes. Un clic ou une tape n'envoie jamais d'ordre : il ouvre le panneau de l'équipement s'il en a un, avec « Déconnecté » à côté du titre, sinon il ne fait rien. Un capteur garde son signe de batterie faible sur ordinateur, et un panneau solaire affiche toujours « Veille », car son onduleur peut se déconnecter chaque nuit. Une tuile temporisée ne peut pas être lancée ; un compte à rebours déjà en cours reste affiché et peut être annulé. Si l'équipement répond malgré tout, sa fiche garde son bouton marche/arrêt. Le panneau d'un équipement qui ne répond qu'en partie affiche « Dégradé » à côté de son titre.

Quand une recette pilote l'équipement et a un mode, sa carte affiche ce mode dans une petite pastille sous le titre, à gauche : « Cocoon » sur le poêle tant que presence-thermostat est en cocoon, « Éco » quand il y revient. Elle suit la recette en direct, sur ordinateur comme sur téléphone, et disparaît quand vous désactivez la recette. Sur ordinateur, un clic sur la pastille passe au mode suivant, comme sur la page de la zone. Sur téléphone, le toucher ouvre le panneau de l'équipement, où la même pastille, à côté du titre, change le mode. Quand le toucher agit tout de suite (une prise qui ne mesure rien s'allume ou s'éteint), il n'y a pas de panneau : changez le mode depuis la tuile de la recette ou la page de la zone. Seul l'équipement que la recette pilote l'affiche, jamais les boutons ou capteurs qu'elle ne fait que lire, et seulement pour les recettes qui disent à quel équipement leur mode s'applique (presence-thermostat et smart-socket-heating).

Sur téléphone, un petit signe dans le coin en haut à droite de chaque tuile indique ce que fait une tape, avant de toucher :

- **symbole marche** : la tape agit tout de suite : elle allume ou éteint l'équipement, ou envoie à un portail sa commande unique ;
- **›** : la tape ouvre un panneau avec les contrôles de la tuile (variateur, volet, thermostat, borne...) ou son détail (capteurs, météo, lave-linge, caméra, batterie domestique, compteur d'énergie, prise qui mesure sa puissance), ou la télécommande d'une TV, dont la tuile porte aussi son bouton marche/arrêt ;
- **bouclier** : la tape demande de glisser pour confirmer avant que quoi que ce soit ne bouge : un portail à commande unique dont la **Confirmation avant action** est activée, et la tuile temporisée d'un tel portail. Un portail protégé à plusieurs commandes affiche **›** : son panneau s'ouvre, et ses boutons demandent là.

Une tuile sans signe ne fait rien à la tape, et ne s'enfonce pas sous le doigt : panneaux solaires, onduleurs. Un équipement désactivé ne se commande jamais depuis sa tuile. Une voiture dont le dernier relevé est ancien affiche son âge au bout de la ligne d'état.

Pour aller sur la fiche de l'équipement (son graphique des dernières 24 heures, ses réglages), cliquez sur le **titre de la tuile** sur ordinateur, ou touchez **Voir la fiche ›** au pied du panneau qu'ouvre une tuile sur téléphone. **Retour** sur cette fiche ramène à l'accueil.

Quand un panneau contient plus qu'il ne peut montrer, faites glisser le petit trait en haut du panneau vers le **haut** pour l'agrandir, au doigt ou à la souris. Faites-le glisser vers le **bas** pour revenir à la hauteur habituelle, et plus bas encore pour fermer le panneau. Un **clic** sur le trait passe aussi d'une hauteur à l'autre ; au clavier, sélectionnez le trait, puis appuyez sur **Entrée**, **↑** ou **↓**. Il s'ouvre à sa hauteur habituelle la fois suivante.

Une tuile qui affiche une **puissance** en watts (prise avec mesure, chauffe-eau, panneau solaire, compteur) ne l'affiche que tant que la mesure est récente. Au-delà, le chiffre laisse place à un tiret et la tuile indique l'âge de la dernière mesure, plutôt que de présenter une valeur ancienne comme actuelle. Le délai suit la cadence réelle de la source : deux minutes pour un compteur qui remonte en continu, dix pour tout le reste, car plusieurs intégrations interrogent leur source toutes les cinq minutes et un appareil en bon état ne doit pas clignoter à chaque interrogation. Les mesures qui partagent un appareil vieillissent ensemble : une tuile solaire retire le courant et la tension avec la puissance, et le panneau de mesures d'une page d'équipement fait de même, car elles ont toutes cessé d'arriver en même temps. Quand l'équipement est hors ligne, sa page affiche un tiret pour toutes, avec l'âge de la dernière mesure sous la puissance. Un panneau qui s'est simplement arrêté pour la nuit affiche toujours **Veille**, pas une mesure ancienne : il a cessé de produire, mais Sowel reçoit toujours de ses nouvelles. C'est la même règle que la décomposition de consommation de la page Énergie.

La tuile **prévisions météo** affiche demain, et indique à quel point les modèles s'accordent sur cette journée : une pastille en pied de tuile (vert fiable, orange assez fiable, rouge peu fiable). Cliquez ou touchez la tuile, sur ordinateur comme sur téléphone, pour ouvrir un panneau qui montre les cinq jours de prévision côte à côte, chacun avec sa condition, son maximum, son minimum, son vent et une pastille de fiabilité, ainsi que le modèle d'où vient la prévision. C'est la même pastille que sur la page de l'équipement.

La fiabilité est publiée par le plugin météo à partir de la version 2.0. Avec un plugin plus ancien, la tuile n'affiche aucune fiabilité et le panneau n'affiche aucune pastille : un jour non qualifié ne doit jamais ressembler à un jour fiable.

Un **pluviomètre** (un équipement météo qui ne mesure que la pluie, comme un pluviomètre à augets ou un module pluie Netatmo seul) a sa propre tuile : la pluie tombée aujourd'hui en grand, le cumul sur 24 h glissantes en dessous, et un point qui pulse s'il a plu dans l'heure. Si le pluviomètre ne remonte pas le cumul du jour, la tuile affiche le cumul sur 24 h à la place. Cliquez ou touchez la tuile pour ouvrir un panneau qui reprend la pluie du jour et les 24 h glissantes, ajoute les 7 et 30 derniers jours, le dernier jour de pluie (cherché sur six mois) et 30 barres, une par jour ; survolez ou touchez une barre pour lire le cumul de ce jour-là. Ces chiffres viennent de l'historique du capteur de pluie : un pluviomètre installé depuis peu indique sur combien de jours il a mesuré, et n'affirme jamais « aucune pluie » au-delà de son premier jour de mesure. Une station qui mesure aussi la température, le vent ou l'humidité garde sa tuile habituelle.

#### Portails qui demandent confirmation { #gate-confirmation }

Sur tablette ou ordinateur, une tuile de portail dit ce que fait un clic : un bouton sous l'état indique **Ouvrir**, **Fermer** ou **Actionner** (quand Sowel ne voit pas l'état du portail), et un portail à plusieurs commandes les affiche en toutes lettres (**Ouvrir**, **Fermer**, **Arrêter**) et non sous leur valeur brute.

Quand un administrateur a activé la **Confirmation avant action** sur la page de l'équipement, chaque appui qui ferait bouger le portail demande d'abord. Sur téléphone ou tablette, un panneau s'ouvre avec un curseur à glisser pour confirmer ; à la souris ou au pavé tactile, une boîte de dialogue demande avec **Annuler** et un bouton qui nomme l'action (Entrée confirme, Échap annule). La question dit ce que l'appui va faire : _Fermer Portail ?_ sur un portail ouvert, _Ouvrir Portail ?_ sur un portail fermé, _Actionner Portail ?_ quand l'état est inconnu et, sur un portail à plusieurs commandes, celle sur laquelle vous avez appuyé. Rien n'est envoyé avant la confirmation. **Arrêter** ne demande jamais rien : un arrêt qui attend une confirmation arrive trop tard, il part tout de suite.

Cela vaut partout où une seule tape ou un seul clic fait bouger le portail : sa tuile de l'Accueil quelle que soit la taille de l'écran et le panneau qu'elle ouvre, la tuile temporisée au lancement (annuler un décompte en cours ne demande rien), la ligne du portail dans la vue Maison, la liste des Équipements et la page de l'équipement. Sur téléphone, un petit bouclier dans le coin de la tuile signale un portail à commande unique qui demande, ainsi que la tuile temporisée d'un tel portail ; un portail à plusieurs commandes affiche › et demande dans son panneau. Un portail ne demande rien quand un mode est activé, quand l'automatisme d'une recette le fait bouger, quand un invité l'ouvre depuis une page d'accès partagé, ni quand vous appuyez sur le petit bouton de mode d'une tuile de recette.

### Widget de zone

Affiche les données agrégées d'une zone entière. Vous choisissez quelle **famille** de données afficher :

| Famille           | Ce qui est affiché                                                                                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Lumières**      | Nombre de lumières allumées / total, avec une action rapide "tout éteindre" ; quand toutes sont variables, leur niveau moyen et un curseur qui donne à chacune le même pourcentage                                                              |
| **Volets**        | Nombre de volets ouverts / total, position moyenne                                                                                                                                                                                              |
| **Stores bannes** | Nombre de stores déployés / total, avec rétracter, stop et déployer pour tous les stores de la zone et de ses sous-zones                                                                                                                        |
| **Fenêtres**      | Nombre de fenêtres ouvertes / total, avec ouvrir, stop et fermer pour toutes les fenêtres de la zone et de ses sous-zones                                                                                                                       |
| **Chauffage**     | Température moyenne, statut de chauffage ; avec des radiateurs, leur mode commun (ou « Mixte ») et un bouton flamme pour tous les mettre dans un mode ; le bouton marche/arrêt seulement si un thermostat de la zone peut être allumé et éteint |
| **Capteurs**      | Température et humidité moyennes, statut de mouvement ; ouvre un panneau avec chaque capteur                                                                                                                                                    |

Un widget **Capteurs** couvre la zone et ses sous-zones, et signale un mouvement dès qu'un de leurs capteurs en détecte un. Quand un détecteur de fumée ou de fuite est en alerte, la tuile le dit en premier, en rouge, avec le dessin de ce détecteur. Un capteur hors ligne ne compte ni dans les moyennes, ni dans le statut de mouvement, ni dans les alertes. Cliquez ou touchez-le pour ouvrir son panneau : les moyennes, puis une ligne par capteur avec ses propres mesures, pour qu'une pièce froide ne se cache pas derrière une pièce chaude. Une batterie faible est signalée sur la ligne de son capteur, et un capteur hors ligne affiche « Déconnecté » à la place de ses dernières mesures. Une ligne ouvre la fiche du capteur.

### Tuile de recette

Certaines recettes proposent leur propre tuile : un créneau livreur sur un portail, un cycle de filtration, un mode de chauffage. Seules les recettes qui en déclarent une apparaissent dans le sélecteur : la plupart des automatisations n'ont rien à montrer d'un coup d'œil et n'en proposent pas.

Ce qu'affiche une tuile de recette est choisi par la recette elle-même, parmi trois éléments :

- une **ligne d'état** : ce que l'automatisation est en train de faire, en une phrase ;
- un **décompte** : le moment où elle agira toute seule, qui descend à la seconde ;
- un ou plusieurs **boutons** qui font défiler les modes de la recette, actionnables directement depuis l'Accueil.

Quand une tuile ne porte qu'**un seul** bouton, inutile de le viser : un clic n'importe où sur la tuile fait la même chose. Sur une tuile qui en porte deux, seuls les boutons agissent : elle ne peut pas deviner lequel des deux vous vouliez. En mode édition, un clic ne déclenche rien.

Une recette qui ouvre quelque chose de réel (un portail, une porte) demande confirmation avant d'agir : sur téléphone ou tablette, une tape sur la tuile ouvre un panneau « glisser pour confirmer » qui annonce ce qu'elle s'apprête à faire, pour qu'un appui dans la poche n'ouvre jamais le portail ; à la souris, un clic sur la tuile ouvre une boîte de dialogue qui pose la même question. Le petit bouton agit toujours tout de suite, quelle que soit la recette.

Vous répondez à cette question **une seule fois, sur l'équipement**. Une recette dont la tuile ouvre votre portail lit la **Confirmation avant action** de ce portail : activez-la là, et la tuile demande confirmation, comme toutes les autres tuiles, lignes et boutons qui font bouger ce portail ([Portails qui demandent confirmation](#gate-confirmation)) ; désactivez-la, et aucun ne le fait. Aucune recette ne peut passer outre ce que vous avez décidé pour votre propre portail. Seule une recette qui agit sur plusieurs équipements à la fois, ou sur aucun en particulier, utilise son propre réglage, placé avec les autres paramètres de l'automatisation.

Une tuile dont l'instance est désactivée s'affiche grisée et garde sa place. Si une recette cesse de proposer une tuile après une mise à jour, le widget le dit au lieu de disparaître ; supprimez-le vous-même si vous n'en voulez plus.

## Ajouter des widgets

1. Entrez en **mode édition** : sur ordinateur, cliquez sur **Modifier** en haut à droite de l'Accueil ; sur téléphone ou tablette, touchez **Modifier l'accueil** sous la dernière tuile
2. Cliquez sur **Ajouter un widget**
3. Dans la fenêtre, choisissez entre :
   - **Équipement** : parcourez et sélectionnez n'importe quel équipement
   - **Zone** : sélectionnez une zone et une famille de données
   - **Recette** : choisissez l'une des instances de recette qui proposent une tuile

Le widget apparaît à la fin de votre grille.

## Personnaliser les widgets

### Réorganiser

En mode édition, glissez-déposez les widgets pour les réorganiser. L'ordre est enregistré automatiquement.

### Étiquettes et icônes personnalisées

Chaque widget peut avoir une étiquette et une icône personnalisées qui remplacent le nom par défaut de l'équipement ou de la zone. C'est utile pour mettre des noms plus courts sur l'Accueil.

Le sélecteur d'icônes propose d'abord les icônes dessinées qui correspondent au type d'équipement, puis toutes les autres sous **Autres icônes** : une prise qui pilote un compresseur d'air ou une imprimante 3D peut donc porter la machine plutôt qu'une prise. Un lecteur multimédia peut porter un ampli home cinéma ou une enceinte, une batterie domestique la batterie maison, un onduleur une batterie maison ou un onduleur / chargeur, et un capteur qui relève ces onduleurs l'onduleur / chargeur.

La **batterie maison** montre le niveau de la batterie : ses trois modules se remplissent avec la charge, aussi écrite à côté. Un éclair indique qu'elle charge, une flèche vers le bas que la maison tourne dessus. Sur une **batterie domestique**, le niveau et le sens sont ceux que sa tuile écrit. Un onduleur peut aussi donner le courant de sa batterie (une donnée `battery_current`, en A, positive en charge) : une flèche à côté monte ou descend et s'épaissit avec le courant, jusqu'au courant maximal de la batterie (sa donnée `max_charge_current` ou `max_discharge_current`, sinon 100 A) ; le sens suit alors le courant, donc une batterie qui alimente la maison la nuit apparaît en décharge. Elle prend l'orange ou le rouge de l'état de l'onduleur en cas d'alerte. La tuile d'un onduleur ou d'une batterie domestique dessine l'icône choisie sur ordinateur comme sur téléphone.

Une icône choisie suit l'équipement exactement comme celle qu'elle remplace : allumez le compresseur et son dessin s'allume, fermez le portail et le dessin choisi se ferme. Les vignettes du sélecteur sont des aperçus figés ; une tuile montre toujours l'état courant.

### Configuration des widgets de capteur

Pour les widgets d'équipements capteurs, vous pouvez choisir quelles liaisons de données afficher. Par défaut, toutes les liaisons sont affichées. Si un capteur remonte température, humidité et pression mais que seule la température vous intéresse, vous pouvez masquer les autres. Cela ne change que la tuile : son panneau liste toujours tout.

### Supprimer des widgets

En mode édition, cliquez sur le bouton de suppression d'un widget pour le retirer de l'Accueil.

## Mode édition

Le mode édition est réservé aux administrateurs. Sur ordinateur, il se bascule avec le bouton **Modifier** de l'en-tête de l'Accueil. Sur téléphone ou tablette, le bouton **Modifier l'accueil** se trouve sous la dernière tuile, à l'écart des tuiles dont vous vous servez chaque jour. Quand il est actif :

- Un bouton **Ajouter un widget** apparaît : dans l'en-tête sur ordinateur, dans une barre qui reste en bas de l'écran sur téléphone ou tablette
- Chaque widget affiche un bouton **suppression**
- Les widgets peuvent être **glissés** pour être réordonnés
- Cliquez sur **Terminé** (à côté de **Ajouter un widget**) pour quitter le mode édition ; les changements sont déjà enregistrés

![Accueil en mode édition : poignées de glisser-déposer, boutons supprimer, action Ajouter](../screenshots/dashboard-edit-fr.png)

!!! tip

    Il y a un seul Accueil pour toute la maison : tous les utilisateurs voient les mêmes widgets, dans le même ordre. Seul un administrateur peut le modifier ; les autres utilisateurs ne voient pas le bouton d'édition.

## Astuces

- **Restez sélectif** : l'Accueil fonctionne mieux avec 6 à 12 widgets. Avec trop de widgets, il se lit moins bien d'un coup d'œil.
- **Utilisez les widgets de zone pour l'aperçu** : un widget "Capteurs" de zone pour chaque étage vous donne la température de toute la maison en un coup d'œil.
- **Utilisez les widgets d'équipement pour le contrôle** : mettez les lumières et volets que vous utilisez le plus sur l'Accueil pour un accès en un seul geste.
- **Adapté au mobile** : sur un téléphone, les widgets deviennent des tuiles compactes, deux par ligne ; une tablette en affiche trois par ligne. Placez vos widgets les plus importants en haut.

![L'Accueil sur un téléphone : tuiles compactes, deux par ligne](../screenshots/dashboard-mobile-fr.png)

L'Accueil suit le thème choisi dans **Mon compte → Profil** : Clair, Sombre ou Système (celui de votre appareil).

## Animation à l'ouverture

L'application installée montre le logo de Sowel qui cligne de l'œil pendant environ une seconde et demie à chaque ouverture ; un onglet de navigateur le fait à la première visite et après 8 heures d'absence. Pour arriver tout de suite sur la page, désactivez **Animation à l'ouverture** dans **Mon compte → Profil**. Le choix suit votre compte : un autre appareil montre l'animation la première fois, puis plus.

![L'Accueil en thème sombre](../screenshots/dashboard-dark-fr.png)
