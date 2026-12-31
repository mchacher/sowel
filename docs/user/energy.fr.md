# Suivi énergétique

Sowel intègre un suivi énergétique qui mesure la consommation électrique de votre maison et (en option) votre production solaire dans le temps. Il prend en charge la classification tarifaire heures pleines / heures creuses, le suivi de l'autoconsommation, et un découpage par usage lorsque vous instrumentez des circuits dédiés.

## Les trois types d'équipement énergie

Le suivi énergétique de Sowel est indépendant de l'intégration. N'importe quel plugin qui remonte des données d'énergie ou de puissance peut alimenter le pipeline, du moment que le device est lié à l'un des trois types d'équipement ci-dessous.

| Type d'équipement         | Ce qu'il représente                                                     | Données device requises                                        |
| ------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------- |
| `main_energy_meter`       | Votre compteur principal (import / export réseau pour toute la maison)  | Énergie cumulée (Wh), ou delta d'énergie réseau signé par tick |
| `energy_meter`            | Un sous-compteur sur un circuit dédié (PAC, piscine, recharge VE, etc.) | Énergie cumulée (Wh) **ou** puissance instantanée (W)          |
| `energy_production_meter` | Votre compteur de production solaire (ou autre production locale)       | Énergie de production cumulée (Wh)                             |

Vous pouvez mixer : une installation avec uniquement un compteur principal fonctionne, vous n'avez pas besoin de solaire pour utiliser la page Énergie. Inversement, vous pouvez avoir plusieurs sous-compteurs sans compteur principal, vous perdrez juste la barre "Autre" sur la vue par usage.

!!! info "Sous-compteurs en puissance seule"

    Les pinces zigbee bon marché qui ne remontent que `power` (W) et pas `energy` (Wh) sont supportées en sous-compteur. Sowel intègre localement le signal de puissance en un flux Wh attribué à l'équipement sous-compteur, à la même cadence par minute que le compteur principal. L'état survit aux redémarrages. Une pince peut n'émettre que lorsque sa puissance change : Sowel garde donc la dernière valeur pendant environ une heure. Ensuite, une pince muette ne compte plus rien jusqu'à son prochain relevé.

## Comment les données circulent

```
Device compteur d'énergie (toute intégration)
  -> Le plugin remonte `energy` (Wh) ou `power` (W)
    -> HistoryWriter écrit des points minute par minute dans InfluxDB
      -> EnergyAggregator calcule les cumuls heure / jour / mois / année
        -> La page Énergie affiche graphiques et totaux
```

InfluxDB stocke les points bruts dans un bucket à rétention courte, puis des tâches de downsampling automatiques agrègent en buckets horaire et journalier avec des rétentions bien plus longues. La page Énergie choisit le bon bucket de manière transparente selon la fenêtre temporelle affichée.

!!! info "InfluxDB est automatique"

    InfluxDB est obligatoire et démarre avec Sowel via Docker Compose. Au premier lancement, Sowel crée automatiquement les buckets requis, les tâches de downsampling et les tâches d'agrégation énergétique. Aucune configuration manuelle d'InfluxDB n'est nécessaire.

## Configurer le suivi énergétique

### Étape 1 : connecter une intégration énergie

Ajoutez une intégration qui fournit des devices de compteur d'énergie depuis **Administration > Connexions**. Toute intégration qui expose un device avec des données `energy` ou `power` convient.

### Étape 2 : créer le compteur d'énergie principal

Allez dans **Administration > Équipements** et créez un équipement :

- **Type** : Compteur d'énergie principal
- **Zone** : typiquement la racine Maison, ou une zone Local technique
- **Liez** à la donnée `energy` du device de votre compteur réseau

Une fois lié, Sowel commence à écrire un point d'énergie par minute dans InfluxDB.

### Étape 3 : (facultatif) ajouter un compteur de production

Si vous avez une production locale (panneaux solaires en général), créez un équipement de type **Compteur de production d'énergie** et liez-le au device de votre compteur de production. Avec un compteur principal et un compteur de production en place, Sowel calcule :

- **Consommation réseau** : énergie tirée du réseau
- **Autoconsommation** : énergie produite et consommée à la maison
- **Injection réseau** : énergie produite renvoyée vers le réseau
- **Consommation totale** : réseau + autoconsommation

### Étape 4 : (facultatif) configurer votre contrat, vos prix et vos heures creuses

Allez dans **Administration > Contrat**, carte **Tarifs énergie** :

![Configuration tarifaire](../screenshots/energy-tariff-settings-fr.png)

1. **Contrat.** Choisissez votre fournisseur, le type de contrat (heures creuses, ou Base) et votre puissance souscrite. Ils décrivent votre contrat ; ils ne valorisent rien par eux-mêmes. Avec **EDF, Tarif Bleu**, cochez **Mettre à jour les prix automatiquement** : Sowel lit alors, une fois par jour, les prix publiés par la CRE pour votre type de contrat et votre puissance, et la ligne sous la case indique la date de la dernière vérification et le dernier prix connu. **Vérifier maintenant** les lit tout de suite.
2. **Prix.** Les prix sont un historique : chaque ligne vaut de sa date de début jusqu'à la veille de la suivante, et chaque consommation est valorisée au prix en vigueur à sa date. Un changement de prix ne revalorise donc jamais le passé.
   - **Ajouter un changement de prix** quand vos prix changent : saisissez la date de début, les prix HP et HC par kWh TTC, et si vous le souhaitez l'abonnement annuel et la puissance. Vous pouvez le saisir à l'avance, ou en retard : les jours déjà mesurés sont alors revalorisés à partir de cette date.
   - Le crayon corrige une ligne ; la corbeille la supprime. La ligne la plus ancienne, **Origine**, couvre tout ce qui précède le premier changement daté : elle se corrige, elle ne se supprime pas.
   - La liste montre les trois derniers prix et défile pour les plus anciens.
   - **Prix trouvés pour votre contrat.** Avec la mise à jour automatique, une nouvelle période (chaque février et chaque août) s'ajoute toute seule, à sa vraie date de début, et vous êtes notifié. Tout le reste vous attend dans un encadré au-dessus de la liste : les prix passés la première fois (après une mise à jour, ou quand vous réglez votre contrat), un prix publié en retard qui commence avant un changement saisi par vous, et un écart de 30 % ou plus. **Ajouter ces prix** les ajoute ; **Ignorer** les met de côté, et ils ne sont plus proposés sauf si vous le demandez (**Les proposer de nouveau**) ou si vous changez de contrat. Vérifiez d'abord votre puissance souscrite : elle fixe l'abonnement de chaque ligne.
   - La mise à jour automatique ne modifie jamais une ligne existante. Si vous prenez l'historique pour une puissance puis changez de puissance, les dates sont déjà prises et rien n'est proposé : corrigez les abonnements à la main, ou supprimez les lignes et reprenez la liste. Une ligne venue du fichier de prix que vous supprimez est mise de côté : elle ne revient pas le lendemain.
   - Avec un contrat Base, un seul prix est demandé. Les lignes passées qui portent un prix HP et un prix HC gardent les deux.
3. **Heures pleines et heures creuses.** Définissez vos créneaux horaires : quelles heures sont HP et lesquelles sont HC, avec autant de créneaux que nécessaire pour couvrir les 24 h de la journée. **Enregistrer les horaires** n'enregistre que les horaires.
   - Si vos heures creuses ne sont pas les mêmes en été et en hiver (la réforme des heures creuses d'Enedis donne deux plannings à beaucoup de compteurs, avec des heures creuses en début d'après-midi l'été), cochez **Mes heures creuses changent entre l'été et l'hiver**. Deux blocs apparaissent l'un sous l'autre, **Hiver** (du 1er novembre au 31 mars) et **Été** (du 1er avril au 31 octobre), chacun avec sa frise et ses créneaux ; la saison en vigueur aujourd'hui porte **En cours**. La première fois que vous cochez la case, l'été reprend vos créneaux actuels. Décochez-la pour revenir à un seul planning toute l'année.
   - Un changement d'horaires s'applique à partir de son enregistrement : l'énergie déjà enregistrée garde la répartition qu'elle a reçue.

Les prix servent aux vues en euros ; la répartition HP / HC fonctionne sans eux. Sans horaires configurés, toute la consommation est classée en HP par défaut, et vous ne voyez pas la répartition.

À la mise à jour depuis une version qui n'avait qu'un couple de prix, Sowel les conserve dans la ligne **Origine** : vos chiffres ne bougent pas tant que vous n'ajoutez ou ne corrigez pas un prix.

### Étape 5 : (facultatif) ajouter des sous-compteurs pour une répartition par usage

Pour savoir comment la consommation de votre compteur principal se répartit entre les circuits, ajoutez un équipement `energy_meter` pour chaque circuit instrumenté.

1. Installez une pince zigbee, une prise intelligente ou un compteur Wi-Fi sur le circuit dédié
2. Allez dans **Administration > Équipements** et créez un équipement de type **Compteur d'énergie**
3. Liez-le à la donnée `energy` (Wh) du device, ou à sa donnée `power` si votre device ne remonte que `power` (W) : Sowel intègre automatiquement le signal de puissance en flux Wh

Dès qu'un sous-compteur est configuré, le bouton **Par usage** apparaît sur la page Consommation. Le bouton est masqué tant qu'aucun sous-compteur n'existe.

## Utiliser la section Énergie

La barre latérale regroupe les vues énergie sous **Énergie** :

- **En direct** : flux instantané entre réseau, production et consommation maison
- **Bilan** : ce que l'électricité a coûté, ce que le solaire a évité et ce que l'arbitre a rapporté, par jour, mois ou année
- **Consommation** : consommation historique avec répartition HP/HC et autoconsommation
- **Production** : production solaire historique avec répartition autoconsommation / injection

### Vue En direct

La vue En direct affiche les puissances du moment, mises à jour en continu via WebSocket.

![Flux énergétique en temps réel](../screenshots/energy-live-fr.png)

En haut de la carte, une ligne donne l'état de la maison : **Import réseau**, **Export réseau** ou **Autonome**, avec la puissance en grands chiffres et une phrase dessous (« Le soleil couvre 4 % des 5 kW consommés », « La maison consomme 800 W, tout vient du soleil » ou « Pas de production solaire »). Sans compteur de production, ou sans compteur principal, la ligne affiche la consommation seule. Quand une mesure derrière elle est en retard, la phrase se termine par son âge ; le bandeau décrit plus bas dit le reste.

Sous cette ligne, le diagramme montre trois cases (Réseau, Consommation, Production). Le mot **import** ou **export** sous la valeur du réseau dit dans quel sens elle circule (rien à moins de 5 W de l'équilibre). Chaque trajet parcouru par de la puissance est un ruban d'une largeur unique ; une vague de couleur le parcourt, plus vite quand il en passe davantage, et une pointe de flèche à son arrivée donne le sens, même sur un écran figé. Avec le réglage système qui réduit les animations, la vague s'arrête et le ruban prend une couleur plus soutenue ; sa pointe dit encore dans quel sens, et les barres dessous combien. Les parts sont sous les valeurs : une petite barre sous la consommation la répartit entre le réseau et le soleil, avec les deux pourcentages à ses bouts (une seule couleur la nuit ou à l'export), et pendant l'export une barre sous la production la répartit entre la maison et le réseau. Les couleurs sont portées par les icônes et les trajets ; les valeurs sont dans la couleur du texte, pour rester lisibles dans les deux thèmes. Un lecteur d'écran entend tout le flux en une phrase.

Sur un écran large (à partir de 1024 px), le flux et la décomposition de la consommation sont côte à côte, les barres par phase d'un compteur triphasé sous la décomposition ; sur tablette et téléphone, ils s'empilent. Sur tous les écrans, la légende de la décomposition se place sous l'anneau, centrée dans sa carte. La décomposition ne liste que les charges qui consomment, de la plus forte à la plus faible. Celles à 0 W sont nommées ensemble sur une ligne dessous (« À l'arrêt : Piscine, Congélateur »), et **Autre**, la consommation qu'aucun sous-compteur ne mesure, vient en dernier, marquée « non mesuré ». Une charge dont la mesure est en retard ou hors ligne garde sa propre ligne et le dit, sans chiffre : un vieux 0 W ressemblerait à un appareil éteint. Une mesure est en retard après deux fois et demie l'intervalle habituel de sa source, entre 2 et 30 minutes, et après 10 minutes tant que Sowel ne connaît pas encore cet intervalle.

Les cases sont masquées quand l'équipement correspondant n'est pas configuré : sans compteur de production, seules Réseau et Consommation sont affichées.

#### Avec une batterie domestique { #live-battery }

Une maison équipée d'une [batterie domestique](equipments.md#home-battery) a une quatrième case, **Batterie**, entre le réseau et la production, et ses propres trajets en violet. Les panneaux la chargent, puis le réseau ; elle alimente la maison, et le réseau quand elle exporte. Sous sa puissance viennent un mot (**en charge** ou **en décharge**) et son niveau, avec une petite barre. Quand rien ne passe, le mot est **au repos**, ou **pleine** à partir de 99,5 %, et la case s'estompe, comme les panneaux la nuit. Son niveau et sa barre restent lisibles.

- **La consommation de la maison ne compte pas la charge.** 4,2 kW de soleil, dont 1,9 kW vers la batterie et 780 W exportés, donnent une maison qui consomme 1,5 kW. La décomposition utilise le même total.
- **La ligne du haut dit ce que fait la batterie** : « La maison consomme 1,5 kW et la batterie se charge à 1,9 kW », ou « Le soleil couvre 30 % des 2,4 kW consommés, la batterie 33 % ». Une nuit sur la batterie s'affiche **Autonome**.
- **Le réseau est à l'équilibre sous 50 W**, au lieu de 5 W : une batterie suit la maison avec un léger retard, et ces quelques watts ne sont ni un import ni un export. Quand la maison tourne surtout sur le réseau, batterie au repos et sans soleil, l'import s'affiche quelle que soit sa taille.
- **Les barres ont jusqu'à trois parts** : réseau, batterie et soleil sous la consommation ; maison, batterie et réseau sous la production.
- **Une batterie muette ou hors ligne sort des chiffres** : sans sa puissance, personne ne sait ce que la maison consomme, et **Consommation** affiche « – ». La case de la batterie affiche aussi « – », avec l'âge de son dernier relevé et son niveau, et le bandeau le signale. Sous l'import ou l'export du réseau, la ligne du haut dit alors **La batterie ne donne plus de mesure : la consommation de la maison est inconnue**, et aucune part n'est affichée, puisqu'il manque une source. Quand le réseau est lui aussi à l'équilibre, elle affiche **Batterie sans mesure**. La décomposition aussi, tant que cela dure : elle donne la puissance de chaque charge, sans pourcentage, puisque le total de la maison est inconnu.
- **Une batterie que les autres compteurs contredisent** sort des chiffres de la même façon, sa case affiche son niveau sans âge, et le bandeau dit pourquoi : une charge supérieure au soleil plus l'import, par exemple, est impossible. Comparez d'abord avec l'application de la batterie. Si elle dit la même chose que Sowel, la batterie a raison et un autre compteur est faux ou manque : ne touchez pas à son sens. Si elle dit l'inverse, [inversez le sens](equipments.md#home-battery). Si elle dit autre chose, le cloud du fabricant est peut-être en panne. **Chaque panneau doit avoir son compteur de production** : un soleil que rien ne mesure fait passer une vraie charge pour fausse. Cela marche aussi quand l'arbitre de surplus est désactivé, environ deux minutes après que les chiffres ont cessé de s'accorder, ou au moins une heure sans compteur de production. Tant qu'un compteur de production est muet ou bloqué, rien n'est écarté ici : seul l'arbitre de surplus attend.
- **Sans compteur de production**, la case Production reste, grisée.
- **Les charges de la décomposition laissent le violet à la batterie** : à partir de la quatrième charge, leurs couleurs changent le jour où une batterie est ajoutée.

Un bandeau apparaît au-dessus du diagramme quand une mesure n'est plus fiable, une ligne par
source et chacune avec son propre âge. Il dit l'une de ces trois choses :

- **« aucune mesure reçue depuis 12 min »** : plus rien n'arrive de ce compteur depuis plus
  longtemps que son intervalle habituel ne le permet (la même règle que pour les charges ci-dessus).
  Un compteur interrogé toutes les cinq minutes est en retard après 12 à 13 minutes : il ne
  déclenche donc pas ce bandeau tant qu'il fonctionne.
  La nuit, un compteur de production peut cesser de répéter `0 W` pendant quelques minutes : rien ne
  s'affiche tant que son compteur d'énergie continue d'arriver sans rien ajouter.
- **« mesure figée sur la même valeur depuis 3 h »** : les mesures continuent d'arriver, mais la
  valeur qu'elles portent a cessé de bouger. C'est une source qui parle encore sans mesurer, et
  aucun horodatage ne peut le révéler. Sowel compare la valeur telle qu'elle est stockée, en pleine
  précision, jamais le chiffre arrondi dessiné sur le diagramme : une production affichée à 2,4 kW
  peut varier de 49 W sans que l'affichage ne bouge. Deux cas sont laissés de côté : une mesure
  exactement nulle, qu'un compteur de production donne normalement toute la nuit, et tout ce qui dure
  moins d'une heure, pour qu'un onduleur qui reste à son plafond d'écrêtage un midi de grand soleil
  ne déclenche rien.
- **« plus de connexion depuis 20 min »** : l'appareil du compteur a quitté le réseau.

Une batterie domestique est surveillée comme les compteurs, à une différence près : elle n'est jamais dite
figée, car une batterie qui charge à sa limite garde longtemps la même valeur.

Seules les mesures de puissance dessinées par le diagramme sont surveillées : un compteur simplement
en retard sur une tension ou un index d'énergie ne déclenche rien ici.

### Vue Bilan

La page Bilan donne ses chiffres en euros, avec les kilowattheures à côté, pour un **Jour**, un **Mois** ou une **Année** (les flèches changent de date, et la période et la date sont les mêmes que sur la page Consommation). Elle a besoin d'un tarif : sans tarif, elle invite à le renseigner dans **Administration > Contrat**.

- **La facture.** Le grand chiffre est ce que le réseau a coûté sur la période. C'est le même total que la vue € de la page Consommation. Une barre le répartit entre heures pleines et heures creuses, chacune avec son montant, puis vient le **prix moyen payé** : la facture divisée par les kWh achetés, et avec l'abonnement quand chaque jour compté en a un (« Prix moyen payé : 0,194 €/kWh, 0,223 €/kWh avec l'abonnement. »). En dessous, une comparaison : pour un jour, la moyenne des 7 jours précédents ; pour le mois en cours, ce que coûtera le mois à ce rythme, et le même mois un an plus tôt ; pour une année, les mois qui ont des relevés presque tous les jours les deux années (« De mai à octobre : 474 €, contre 939 € en 2025 (−50 %) »).
- **Abonnement.** En vue Mois et Année, quand vos prix portent un abonnement annuel, une ligne sous la facture donne ce qu'il a coûté sur la période (« Abonnement 9 kVA », « Part fixe au prorata, 31 jours »), puis le **Total avec l'abonnement**. Chaque jour compte le montant annuel des prix en vigueur ce jour-là divisé par le nombre de jours de son année, jusqu'à aujourd'hui pour une période en cours. Le grand chiffre reste la consommation, et la comparaison en dessous ne compare que la consommation. Les jours dont les prix n'ont pas d'abonnement sont signalés dans la légende, avec un lien vers **Administration > Contrat**. La vue Jour n'affiche pas d'abonnement.
- **Électricité consommée.** À côté de la facture (en dessous sur un téléphone), la même période en kilowattheures : ce que la maison a consommé, réseau et solaire ensemble, puis une barre aux couleurs du graphique découpée en heures pleines et heures creuses achetées au réseau et solaire consommé sur place, chacune avec ses kWh (« 706 kWh achetés au réseau, 214 kWh produits et consommés sur place (23 %). »). Sans compteur de production, la barre a les deux parts du réseau et le chiffre est celui des kWh achetés. En dessous, la comparaison de la facture, en kWh achetés au réseau (« Octobre 2025 : 1 036 kWh achetés (−32 %). » ; le rythme du mois en cours, la moyenne des 7 jours, les mois comparables de l'année), pour qu'un changement de prix ne cache pas un changement de consommation ; l'écart en pourcentage n'apparaît que si les deux mois ont des relevés presque tous les jours. Sur un ordinateur, les deux colonnes se répondent : chiffre, barre, montants, phrase et comparaison sont à la même hauteur des deux côtés.
- **Économie solaire** et **Gain de l'arbitre.** Deux tuiles donnent ce que le solaire a évité, les kilowattheures solaires consommés sur place au prix qu'ils auraient coûté à ce moment-là (« Sans panneaux, la facture aurait été de … »), et la part de l'arbitre (voir [Ce que rapporte l'arbitre](#ce-que-rapporte-larbitre)). La tuile de l'arbitre apparaît lorsque l'arbitre est activé, ou lorsque la période contient un gain mesuré pendant qu'il l'était.
- **Coût par heure, par jour ou par mois.** Des barres empilées : payé en heures pleines, payé en heures creuses, et évité par le solaire au-dessus. En vue Année, un trait pointillé marque la facture de l'année précédente pour le même mois. Quand de nouveaux prix commencent pendant la période, une ligne verticale en pointillé, **Nouveaux prix**, marque le jour (vue Mois) ou le mois (vue Année) où ils commencent.
- **Par usage.** Une ligne par sous-compteur, plus **Autres** : ses kilowattheures, ce qu'il a coûté, ce que le solaire a évité pour lui, triés par montant payé. Chaque heure (vue Jour), chaque jour (vue Mois) ou chaque mois (vue Année), la part solaire de la maison est appliquée à chaque sous-compteur : ces montants sont donc un peu plus précis que les € par usage de la page Consommation, qui valorisent les kilowattheures de chaque sous-compteur en entier, solaire compris.
- **Comment ces montants sont calculés.** La dernière carte (repliée sur un téléphone) donne les prix utilisés et ces règles. Quand les prix ont changé pendant la période, elle le dit et liste chaque partie avec ses prix et son abonnement (« Du 1er février au 31 juillet : heures pleines 0,2065 €/kWh, heures creuses 0,1578 €/kWh, abonnement 235,92 € par an. »). Quand un abonnement est affiché, elle explique comment il est compté.

#### Avec une batterie domestique { #costs-battery }

Dans une maison avec une [batterie domestique](equipments.md#home-battery), sa part est en violet, entre ce qui a été payé et ce que le soleil a évité.

- **La facture est ce que le réseau a livré**, au prix du moment. L'énergie de la batterie ne coûte rien quand elle est utilisée ; ce qui l'a chargée au réseau est payé quand il est acheté.
- **Électricité consommée** gagne une part **Batterie**. Le total est ce que la maison a consommé, et les parts en dessous font ce total : heures pleines et heures creuses n'y comptent que ce que la maison a pris au réseau. La phrase dit ce qui a été acheté en tout, et combien pour charger la batterie : « 12 kWh achetés au réseau, dont 7 kWh pour charger la batterie. 6 kWh rendus par la batterie, 2 kWh du soleil en direct : 8 % de la consommation sans acheter au réseau. » Le pourcentage tient compte de cette charge. La facture, elle, compte tous les achats.
- **Économie batterie** a sa propre tuile : ce que les kilowattheures rendus auraient coûté, moins le prix de la charge au réseau. Une nuit de charge rend la journée négative jusqu'à ce que la batterie rende l'énergie ; la tuile dit alors, le jour même, que la batterie est **chargée pour plus tard**, et une fois la journée finie que la charge a coûté plus que ce qu'elle a évité.
- **Dans le graphique**, une heure ou un jour qui a plus chargé qu'économisé descend sous zéro.
- **Par usage**, la colonne « évité » couvre le soleil et la batterie ensemble, comme le disent les deux couleurs sous le titre. Chaque usage en reçoit la même part que la maison entière. Ce qui a chargé la batterie est dans la facture et dans aucun usage.
- **Sans panneaux**, la page montre la batterie seule.

### Vue Consommation

Choisissez une période (Jour, Sem, Mois, Année) et naviguez avec les flèches. Sur un téléphone, les commandes s'empilent en une colonne alignée à gauche, les onglets de période sur toute la largeur.

La carte s'ouvre sur la consommation totale de la période en grand, avec « aujourd'hui », « cette semaine »… à côté (ou la date, pour une période passée), puis une phrase qui la détaille : `9,44 kWh en heures pleines – 1,97 kWh en heures creuses – 3 % autoconsommé`. Le graphique en dessous affiche une barre par intervalle de temps de la période sélectionnée, avec ses axes et leurs graduations.

![Consommation journalière](../screenshots/energy-consumption-day-fr.png)

Code couleur sur le graphique **Total** :

| Couleur    | Signification                                                |
| ---------- | ------------------------------------------------------------ |
| Bleu foncé | Consommation réseau en heures pleines                        |
| Bleu clair | Consommation réseau en heures creuses                        |
| Vert       | Autoconsommation (uniquement avec un compteur de production) |

La légende sous le graphique a une pastille par couleur, heures pleines et heures creuses comprises, avec les noms seuls : les chiffres sont dans l'en-tête au-dessus. Le thème sombre garde les mêmes significations avec ses propres nuances : les heures pleines restent le bleu vif et les heures creuses le bleu pâle, assez éloignés pour distinguer deux barres empilées. Le survol d'une barre ouvre une infobulle avec les mêmes pastilles ; ses libellés et ses valeurs sont dans la couleur du texte, car le bleu pâle serait illisible.

Le total compte tout ce que la maison a consommé, réseau et soleil ; la part autoconsommée est celle du soleil.

#### Avec une batterie domestique { #consumption-battery }

Une part violette montre ce que la batterie a donné à la maison, entre le soleil à la base de la barre et le réseau en haut. L'en-tête ajoute sa part : `46 % depuis la batterie`.

- **Le total est ce que la maison a consommé**, quelle qu'en soit la source. Charger la batterie n'est pas une consommation : elle compte quand la batterie rend l'énergie.
- **La phrase détaille ce total** : les heures pleines, les heures creuses, la batterie et le soleil l'expliquent en entier. La charge au réseau a sa propre ligne, à partir de 1 % du total : `En plus, 7 kWh achetés pour charger la batterie.`
- **En €**, les barres font le total de la facture : une nuit de charge apparaît aux heures où elle a été achetée, et une soirée sur la batterie ne coûte rien. Les heures pleines et les heures creuses contiennent alors la charge, et cette ligne le dit : `La facture comprend 7 kWh achetés pour charger la batterie.`
- **Le passé reste.** Une période qui commence avant la batterie la montre à partir du jour où elle a été ajoutée, et une batterie supprimée depuis garde son passé.
- **Par usage** laisse le violet à la batterie : un compteur a la même couleur sur cette vue et sur la page En direct.

#### Bascule Wh / €

Un sélecteur segmenté **Wh / €** est placé à côté du sélecteur de période en haut de la page. En mode **€**, chaque valeur en kWh du graphique (axe Y, hauteur de barre, infobulle) et de l'en-tête est remplacée par le coût correspondant en euros, calculé à partir des prix saisis dans **Administration > Contrat**. La bascule est désactivée, avec une infobulle qui renvoie vers les réglages, tant qu'aucun des prix HP / HC n'a de valeur non nulle.

La valorisation est appliquée au moment de l'affichage, chaque consommation au prix en vigueur à sa date ([historique des prix](#etape-4-facultatif-configurer-votre-contrat-vos-prix-et-vos-heures-creuses)) : un changement de prix s'applique à partir de sa date de début, et corriger un prix passé ne revalorise que la consommation de cette période. Dans les vues mois et année, la première heure ou les deux premières heures de la nuit d'un changement restent valorisées à l'ancien prix. L'autoconsommation n'a pas de coût facturé, elle est donc masquée du graphique en mode € et laissée hors du total en € : l'en-tête donne alors la facture, répartie en heures pleines et heures creuses, la part autoconsommée restant un pourcentage d'énergie.

#### Bascule Total / Par usage

Quand au moins un sous-compteur est configuré, un bouton **Total / Par usage** apparaît à côté de l'en-tête. Ce bouton, la bascule Wh / €, les onglets de période (ici et sur la page Analyse) et les boutons de fenêtre de la prévision utilisent tous le même sélecteur segmenté. La vue **Par usage** remplace la répartition HP / HC par une pile par sous-compteur, plus une pile **Autre** pour le résidu vu par le compteur principal mais non comptabilisé par les sous-compteurs. L'en-tête donne alors le total de ces piles, l'énergie réseau mesurée par le compteur principal, sans la phrase heures pleines / heures creuses.

![Répartition par usage](../screenshots/energy-consumption-by-usage-fr.png)

Les sous-compteurs prennent leurs couleurs dans une palette de huit couleurs de séries, dans un ordre fixe (trié par équipement), afin qu'un même circuit garde la même couleur d'un jour à l'autre, d'une vue à l'autre et dans la répartition En direct. La palette n'a ni rouge, ni orange, ni ambre, ni vert solaire, couleurs qui ont un sens ailleurs, et chaque couleur a une variante claire et une variante sombre. La page Analyse utilise la même palette ; un graphique enregistré avec l'ancienne palette affiche la nouvelle couleur à la même position. La pile "Autre" est bornée à zéro, donc un sous-compteur qui dépasserait brièvement le compteur principal (à cause d'un décalage d'échantillonnage) ne peut pas la rendre négative.

En €, chaque sous-compteur est valorisé heure par heure (jour par jour dans les vues semaine et mois, mois par mois dans la vue année), au prix moyen payé par la maison sur cette même heure : une charge qui tourne en heures creuses est valorisée au prix des heures creuses. Les kilowattheures solaires restent comptés au prix du réseau : une borne de recharge qui charge sur le surplus solaire coûte donc moins que ce chiffre. Son coût exact, réparti heures pleines / heures creuses / solaire et par voiture, est sur les fiches de la borne et de la voiture ([recharges](equipments.md#recharges-et-cout-par-voiture)).

##### Quand un compteur en alimente un autre

Les tableaux électriques s'emboîtent : une pince mesure un gîte, et une seconde mesure son chauffe-eau, alimenté depuis ce même tableau. Les deux sont des sous-compteurs : sans autre réglage, les kilowattheures du chauffe-eau seraient comptés deux fois, une par pile, et le résidu "Autre" en perdrait tout autant.

Dites-le sur le compteur intérieur : ouvrez sa page d'équipement et choisissez, sous **Déjà compté par**, le compteur qui l'alimente. La répartition affiche alors le compteur extérieur **déduction faite de l'intérieur** (le gîte moins son chauffe-eau), tandis que l'intérieur garde sa mesure entière, et les deux piles cessent de se recouvrir. Sa légende indique "déduction faite de ses sous-compteurs", pour distinguer la part affichée de la carte du compteur, qui continue d'afficher ce que mesure sa pince.

Les chaînes fonctionnent : avec un tableau qui alimente un gîte qui alimente un chauffe-eau, chaque niveau est affiché déduction faite de celui qui est directement dedans, et les trois s'additionnent toujours pour redonner le tableau.

La même soustraction s'applique à la répartition en direct de cette page, pour que le donut et les barres du jour concordent.

Supprimer le compteur extérieur efface la déclaration portée par ceux qui sont à l'intérieur, et ils sont de nouveau comptés deux fois : redéclarez leur nouveau parent si le câblage est toujours imbriqué. Les cartes d'équipement affichent toujours ce que chaque pince mesure, pour qu'une carte ne contredise jamais son propre capteur.

##### Quand un compteur est alimenté par un autre réseau

La topologie inverse existe aussi : une pince sur un circuit alimenté par **un autre compteur du fournisseur**, par exemple une prise de recharge VE sur un second abonnement. Ses kilowattheures ne passent jamais par votre compteur principal : les compter dans la répartition invente une consommation que le principal n'a jamais vue, écrase le résidu "Autre" jusqu'à zéro, et facture au tarif principal l'énergie d'un autre réseau.

Dites-le sur le compteur : ouvrez sa page d'équipement et cochez **Alimenté par un autre compteur**. Le compteur sort alors de la répartition par usage et du donut en direct, et s'affiche **à part**, dans son propre groupe sous chacun des deux, en kWh seulement, jamais en € (Sowel ne connaît pas le tarif de l'autre réseau). Sa carte, son historique et ses graphiques ne changent pas : la mesure est aussi réelle qu'une autre, elle appartient juste à un autre bilan.

Un compteur sur alimentation séparée ne peut pas être choisi sous **Déjà compté par** : rien de ce que la répartition affiche ne peut être « dans » un compteur d'un autre réseau.

##### Quand un panneau solaire est raccordé derrière un sous-compteur

Un petit panneau peut être raccordé derrière un sous-compteur plutôt que via le compteur de production : quelques modules sur le toit du local piscine, derrière la pince de la piscine. Quand le panneau produit plus que le circuit ne consomme, la pince lit une puissance **négative**. Par défaut, Sowel prend une valeur négative pour une pince montée à l'envers et en compte la valeur absolue comme consommation : la production du panneau gonflerait la part du circuit, réduirait d'autant "Autre", et n'apparaîtrait jamais comme production.

Dites-le sur le compteur : ouvrez sa page d'équipement et cochez **Une production locale passe par ce compteur**. À partir de là :

- la part du circuit garde la partie positive de sa mesure. La pince mesure le circuit **net du panneau** : tant que le panneau couvre une partie de la consommation de la pompe, cette part n'apparaît ni en consommation ni en production ;
- la partie négative compte comme **production solaire** de la maison : elle s'ajoute à la production totale, à l'autoconsommation et à la consommation de la maison qui en est déduite ;
- sur la page en direct, la ligne du circuit n'affiche que sa consommation et la production du panneau rejoint le flux solaire.

Cela fonctionne que le circuit consomme ou produise à un instant donné : chaque intervalle entre deux mesures est découpé au point où la puissance passe par zéro. Cela s'applique à partir du moment où la case est cochée : l'historique n'est pas réécrit, et la décocher plus tard garde ce qui a déjà été compté. Il faut qu'un équipement **Compteur d'Énergie (production)** soit configuré, puisque c'est là que l'autoconsommation est enregistrée.

La case n'est proposée que sur un compteur qui remonte une puissance seule (Sowel en calcule l'énergie) : un compteur doté de son propre index d'énergie ne peut pas être découpé par le signe. Ce n'est pas combinable avec **Alimenté par un autre compteur** : la production de ce panneau n'atteint jamais votre compteur principal. Si le compteur est déclaré dans un autre (**Déjà compté par**), la pince englobante voit aussi le panneau et n'est pas découpée : cochez la case sur le compteur le plus interne, celui qui porte seul le panneau.

Les totaux (HP / HC, autoconsommation) restent identiques entre les deux modes.

#### Périodes plus longues

Passer en **Mois** ou **Année** garde les mêmes couleurs et totaux, mais chaque barre représente un jour (vue Mois) ou un mois (vue Année).

![Consommation mensuelle](../screenshots/energy-consumption-month-fr.png)

### Vue Production

La page Production regroupe tout ce qui concerne vos panneaux. Sa carte s'ouvre sur l'énergie produite sur la période ; sur la vue Jour d'aujourd'hui, elle se lit face à la prévision, `0,39 kWh sur 7,93 kWh attendus aujourd'hui`, et la phrase en dessous la répartit entre autoconsommation (produite et consommée sur place) et injection réseau. Le graphique en dessous garde ses axes. Sur la vue Jour d'aujourd'hui, son échelle monte au moins jusqu'à l'heure la plus productive de la prévision : les premières barres du matin s'inscrivent dans le cadre de la journée annoncée au lieu de remplir un cadre d'un demi-kilowattheure.

Avec une [batterie domestique](equipments.md#home-battery), une part violette montre le soleil qu'elle a stocké, entre ce que la maison a consommé directement et ce qui est parti au réseau, et la phrase dit combien : `10,2 kWh autoconsommés – 11 kWh vers la batterie – 0,49 kWh injectés`. Le total est ce que les panneaux ont produit. Ce que le réseau a mis dans la batterie n'apparaît pas ici, ni ce que la batterie envoie au réseau : ce soleil a déjà été compté le jour où elle l'a stocké.

Depuis la v1.57.0 elle porte aussi deux panneaux, tous deux calculés à partir de votre propre installation plutôt que d'un modèle générique :

- **Prévision**, une courbe horaire de production attendue jusqu'à cinq jours (« Attendu » en pointillé gris, la production mesurée « Réalisé » en trait plein vert, le vert des barres au-dessus), apprise sur votre historique. Elle demande le plugin `weather-forecast` en 2.3.0 ou plus, et environ six semaines de production avant que le modèle ne se stabilise. En attendant, Sowel affiche une estimation ciel clair provisoire et le dit.
- **Santé**, qui signale quand les panneaux cessent de produire ce que votre propre historique laisse attendre. Déclarer un nouveau pan de toiture dans **Administration > Installation solaire**, ou changer la puissance crête, ré-estime le gain sur les jours qui suivent au lieu d'attendre que la fenêtre glisse.

La carte de santé est décrite [plus bas](#panel-health).

**Lire la justesse.** Sous les deux totaux journaliers, le panneau de prévision indique de combien il s'est trompé : `± 1,15 kWh (5,2 %) sur 9 jours complets, prévus la veille`. C'est l'erreur sur l'**énergie d'une journée**, moyennée sur les jours terminés de la fenêtre, et le pourcentage rapporte cette erreur à ce que ces jours ont réellement produit. Seuls les jours complets comptent : une journée que le compteur n'a pas couverte de bout en bout est écartée plutôt que mise sur le dos du modèle.

Le jour en cours a sa propre ligne, `Aujourd'hui à cette heure`, qui compare ce qui avait été prévu la veille pour les heures déjà écoulées à ce qui a été mesuré sur ces mêmes heures. Elle répond à « est-ce que la journée est dans les clous », ce que la moyenne sur plusieurs jours ne peut pas dire.

Avant la v1.68.0, ce chiffre était une moyenne d'erreurs de puissance horaire, en watts. La moitié environ d'une fenêtre est de la nuit, où rien n'est attendu et rien n'est produit : ces heures parfaites divisaient le nombre par deux, et il s'améliorait tout seul chaque automne à mesure que les nuits s'allongeaient. Un total d'énergie ne peut pas être dilué ainsi.

Les boutons au-dessus du graphe choisissent la profondeur d'historique affichée : un jour, trois jours, une semaine, un mois ou trois mois. Ils ne zooment que la courbe. La justesse, elle, regarde toujours au moins une semaine en arrière : zoomer sur une seule journée ne la prive donc pas des jours terminés dont elle a besoin.

#### Santé des panneaux { #panel-health }

Un panneau perdu peut se cacher derrière un mois nuageux. Une fois par jour, Sowel divise ce que les panneaux ont produit par la lumière qui les a atteints, sur les seules heures claires de mi-journée, et compare le résultat au meilleur niveau que votre installation a montré sur ses derniers jours clairs. Un jour couvert ne donne pas de verdict, et la carte le dit.

Quand la production reste plus de 10 % sous cette référence pendant trois jours clairs de suite, Sowel lève une seule alarme : une notification, une bannière et une ligne dans le fil d'activité. Il la ferme quand la production revient.

![Le panneau de prévision et la carte de santé pendant une panne simulée : la production d'un panneau en moins](../screenshots/pv-monitoring-fr.png)

**Déclarer les panneaux.** Dans **Administration > Installation solaire**, donnez l'inclinaison, l'orientation et la puissance crête, avec une entrée par pan de toit. L'ombrage ne se déclare pas : Sowel le mesure. Si vous avez déjà un historique de production, **Réapprendre depuis mon historique** construit la référence à partir de lui.

![La déclaration : orientation, inclinaison et puissance crête par pan de toit](../screenshots/pv-settings-fr.png)

Ce que la carte ne peut pas vous dire :

- **Quelle pièce est en panne.** Un panneau mort, une voie de micro-onduleur et un connecteur oxydé se ressemblent vus du compteur. La carte donne l'ampleur de la perte.
- **Une réponse rapide en hiver.** Les jours clairs sont alors rares. La carte dit en combien de temps une perte serait confirmée au rythme du moment, environ trois jours en été.
- **Une perte de moins de 10 %.** Un encrassement lent ou un onduleur qui dérive de 3 % se perd dans les variations de la météo, donc rien n'est signalé.

Le calcul est détaillé dans [Santé des panneaux](../technical/architecture/pv-health.md), dans le guide technique.

## Arbitrage du surplus

L'**arbitre de surplus** partage votre surplus solaire entre les charges que vous choisissez, dans l'ordre que vous décidez. L'article [Optimiser votre production photovoltaïque](https://sowel.org/fr/articles/optimiser-votre-production-photovoltaique/) explique pourquoi une maison en a besoin.

Il est **désactivé par défaut** et ne change rien tant que vous ne l'activez pas. Sur une maison sans production solaire, il reste masqué.

### Déclarer une charge pilotable

Sur un équipement dont le type est une charge pilotable (pompe de piscine, chauffe-eau, vanne d'eau, VMC, borne de recharge, radiateur ou thermostat), ouvrez sa fiche et activez **Pilotage énergie**. Vous réglez :

- **Puissance nominale** : pré-remplie depuis la mesure de l'équipement quand une pince est associée.
- **Import toléré (W)** : combien d'import réseau cette charge accepte pour démarrer sur un **surplus partiel**. L'arbitre l'engage dès que le surplus couvre « puissance nominale + marge − import toléré ». À `0` (défaut), elle attend un surplus complet ; monter cette valeur la fait démarrer plus tôt, en acceptant d'acheter un peu de réseau. C'est le curseur confort / économie de la charge, réglé une fois ici et respecté par toute automatisation qui la pilote.
- **Marche / arrêt minimum** : durée minimale de marche une fois démarré, et de repos avant redémarrage (protège un compresseur des cycles courts).
- **Délai d'extinction (min)**, facultatif : le temps pendant lequel cette charge consomme encore après que l'arbitre l'a relâchée (par exemple un chauffe-eau thermodynamique, dont la pompe à chaleur tourne environ 30 min après l'ouverture de son contact solaire). Laissez-le vide pour une charge qui s'arrête tout de suite ; renseignez-le pour les autres, et l'arbitre ne signalera pas leur arrêt lent comme un ordre ignoré. **Si la charge consomme encore après son arrêt et n'a pas de mesure de puissance, renseignez-le** : sinon, quand une plus grosse charge attend sa place, Sowel la croit arrêtée, la redémarre, et la plus grosse n'a jamais son tour.

La façon dont l'arbitre traite la charge est **dérivée de son type**, il n'y a donc rien à choisir :

- un **relais** dont marche/arrêt est une commande (pompe de piscine, chauffe-eau, borne de recharge) peut être coupé et relancé plus tard sur le surplus, et un on/off inattendu est lu comme une reprise en main manuelle ;
- une charge **auto-régulée** (un thermostat ou une climatisation) voit son fonctionnement normal seulement complété par le surplus, et l'arbitre n'interprète pas ses propres cycles marche/arrêt comme une action de votre part.

Un type d'équipement sans comportement énergétique (une simple lumière ou un interrupteur générique) ne peut pas être déclaré charge pilotable.

Activer ceci ne fait que _déclarer_ la charge. Rien ne la pilote tant que l'arbitre lui-même n'est pas activé.

![Le pilotage énergie sur la fiche d'un équipement](../screenshots/arbiter-energy-profile-fr.png)

### Activer l'arbitre et définir la priorité

Allez dans **Administration > Installation solaire**, activez l'**Arbitre de surplus**, et ordonnez vos charges pilotables dans la liste de priorité. La liste se lit dans les deux sens : le surplus est offert de haut en bas, et quand il manque, la charge du bas s'efface la première. Les seuils de temporisation avancés sont dans une section repliée, avec des valeurs par défaut raisonnables. Chacun est expliqué dans [Chaque réglage, documenté](../technical/architecture/surplus-arbiter.md#chaque-reglage-documente).

![Les réglages de l'arbitre : ordre de priorité et seuils avancés](../screenshots/arbiter-settings-fr.png)

Avec une **batterie domestique**, la batterie est aussi une ligne de cette liste, marquée _Se règle seule. Les charges placées dessous attendent ce qu'elle laisse._ Quand [Sowel gère la batterie](#battery-control), la ligne le dit et la règle est la même. Sa place décide qui prend le soleil en premier : les charges au-dessus d'elle démarrent avant que la batterie soit pleine, celles au-dessous attendent ce que la batterie laisse. Elle se déplace comme les autres lignes. Par défaut, elle se place juste avant la première borne de recharge, ou en dernier s'il n'y en a pas. Où qu'elle soit, aucune charge ne démarre sur l'énergie stockée dans la batterie. Les règles sont détaillées dans [Arbitre de surplus](../technical/architecture/surplus-arbiter.md#avec-une-batterie-domestique), dans le guide technique.

### Laisser Sowel gérer la batterie domestique { #battery-control }

Une batterie qui ne sait pas ce que la maison consomme donne une puissance fixe : avec 200 W donnés et 700 W consommés, vous achetez 500 W qu'elle aurait pu fournir. Sowel lit votre compteur général, il peut donc lui demander la bonne puissance à chaque instant. Cela marche avec une batterie dont le plugin prend des ordres, pour l'instant celui de Zendure, et c'est une bêta : rien ne se passe tant que vous ne l'activez pas.

1. **Coupez la gestion d'énergie de la batterie dans l'application de sa marque.** Deux commandes se gêneraient. Cela peut changer les limites de la batterie elle-même : sur une Zendure, la puissance de décharge est passée de 900 à 2 400 W.
2. Dans **Administration > Installation solaire**, sur la carte **Batterie domestique**, vérifiez la puissance max de décharge, puis activez l'interrupteur. La carte n'apparaît qu'avec une batterie que Sowel peut gérer, et dit ce qui manque si elle ne peut pas démarrer.

La batterie donne alors ce que la maison prend au réseau, jusqu'à son maximum, et se recharge avec le soleil que la maison laisse. La puissance baisse tout de suite et monte en une vingtaine de secondes, pour donner le moins possible au réseau. Une fois en charge, elle suit le soleil à chaque mesure du compteur, à la hausse comme à la baisse.

| Réglage                       | Ce qu'il fait                                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Puissance max de décharge     | Ce que la batterie donne au plus. Plus bas, elle dure plus longtemps le soir. Au départ, ce qu'elle acceptait quand vous avez activé l'option                                            |
| Puissance max de recharge     | Ce qu'elle prend au plus sur le soleil. Jamais au-dessus de ce que la batterie accepte                                                                                                   |
| Niveau minimum                | La batterie s'arrête de donner à ce niveau, 10 % au départ, et redonne 3 points au-dessus                                                                                                |
| Tension minimum d'une cellule | Protège la batterie quand son niveau est faux, voir plus bas. 3,10 V au départ, ce qui convient à une batterie lithium fer phosphate. Seulement avec une batterie qui donne ses cellules |
| Décharge                      | À toute heure, ou en heures pleines seulement : en heures creuses, la batterie garde alors son énergie, et le soleil la recharge toujours. Seulement avec un tel tarif                   |
| Recharge complète             | Tous les 7, 14 ou 30 jours, ou jamais. 14 jours au départ. Voir plus bas                                                                                                                 |

La page de la batterie dit ce que fait Sowel : _suit la maison_, _gardée pour les heures pleines_, _à son niveau minimum_, _presque vide_, ou pourquoi la batterie est au repos. Sowel la met au repos quand le compteur général ou la batterie ne donne plus de mesure depuis une minute, quand les autres compteurs contredisent sa puissance, ou quand autre chose la commande. Elle repart d'elle-même, et une alarme vous prévient au bout de dix minutes.

**Le niveau peut être faux.** Une batterie estime son niveau, et l'estimation dérive quand elle n'a pas été pleine depuis des semaines : celle qui dit 10 % peut être vide. Elle se protège alors en achetant au réseau, quoi que Sowel lui demande, et sa page dit _La batterie se recharge seule sur le réseau_. Trois choses l'en éloignent :

- **La tension de sa cellule la plus basse** chute quand elle est presque vide, quoi que dise son niveau. Quand elle reste une minute sous le minimum, Sowel laisse la batterie donner deux fois moins, puis encore deux fois moins, puis plus rien. Un four qui démarre la fait baisser quelques secondes, ce qui ne change rien. La batterie redonne après avoir gagné 10 points.
- **Une recharge complète** recale le niveau. Le soleil la fait gratuitement presque toute l'année. Quand la batterie n'a pas été pleine depuis 14 jours, Sowel la recharge à 100 % sur le réseau en heures creuses, ou à partir de 2 h si votre tarif n'en a pas, dès la première nuit. La maison reste sous 80 % de sa puissance souscrite : la batterie laisse la place à la voiture ou au chauffe-eau. En triphasé, Sowel ne sait pas sur quelle phase est la batterie : baissez sa puissance max de recharge si elle peut faire disjoncter celle-ci. Pour une batterie de 2,4 kWh, elle achète au plus 2,8 kWh, environ 0,36 €, dont l'essentiel revient à la maison le lendemain.
- **Le niveau minimum de l'application de la marque** doit être plus bas que celui de Sowel : la batterie achète au réseau jusqu'à celui-là. Montez celui de Sowel en hiver, quand le soleil remplit rarement la batterie.

- **Couper l'option** met la batterie au repos. Elle attend alors l'application de sa marque : réactivez-y sa gestion d'énergie.
- **Arrêter ou mettre à jour Sowel** met d'abord la batterie au repos.
- **Si la machine de Sowel meurt ou se fige**, rien ne le dit à la batterie : elle garde sa dernière puissance jusqu'au retour de Sowel, ou jusqu'à être pleine ou à son propre minimum. Réglez aussi une puissance maximum et un niveau minimum dans l'application de la marque : ils tiennent quoi qu'il arrive.

### La lire sur la page En direct

La page **Énergie > En direct** gagne un panneau d'arbitrage du surplus en trois parties :

- un **tableau** listant chaque charge pilotable dans votre ordre de priorité, avec son état et ses chiffres ;
- un **historique** des dernières heures : le surplus et le déficit en courbe, puis un couloir par charge pilotable ;
- un **journal des décisions** en langage clair, qui couvre tout ce que fait l'arbitre.

![Le panneau d'arbitrage du surplus : états, historique et journal des décisions](../screenshots/arbiter-live-fr.png)

La pastille à côté du titre dit où en est la maison : _Surplus 1,2 kW_ sur une teinte verte quand elle exporte, _Déficit 4,8 kW_ sur le bleu ardoise du réseau quand elle importe. Un déficit est l'état normal d'un matin ou d'un soir, pas une panne, donc rien ne passe au rouge ; le rouge est réservé à une charge dont le surplus a été retiré. Tant que la maison importe, une ligne sous le titre dit _Aucune charge ne peut démarrer tant que la maison importe._

Le tableau vous dit qui a le surplus et ce qui retient la charge suivante. Survolez un en-tête de colonne pour sa définition en une phrase.

| Colonne            | Ce qu'elle dit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Il manque**      | Ce qui manque encore à une charge en attente, en watts. Tant que la maison importe, une charge en attente affiche _déficit_ à la place : il leur manque à toutes le déficit entier, et le chiffre revient avec le surplus. Quand rien ne manque, elle le dit avec un mot : _couvert_ pour une charge qui a déjà le surplus, _non demandé_ pour une charge qu'aucune automatisation n'a réclamée, ou la raison qui la retient (anti-cycle court, pilotage manuel, ou _laisse la place_ quand le surplus est gardé pour une charge qui passe avant elle). Une charge dont le surplus est là mais qui sert encore sa tenue avant octroi affiche le temps restant (`3:20`) au-dessus d'une fine barre de la tenue déjà écoulée ; elle passe à _Accordé_ dès la fin du décompte. |
| **Puissance**      | Ce que la charge consomme : mesuré quand elle tourne, sa puissance nominale au repos.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Surplus requis** | Le surplus qu'il faut pour la démarrer : **puissance + marge d'engagement − import toléré**. L'infobulle de l'en-tête de colonne donne la marge, vous pouvez donc vérifier le calcul sur n'importe quelle ligne. Une charge qui tolère plus d'import qu'elle ne consomme n'a besoin d'aucun surplus et affiche 0 W. Dessous, en petit, l'**import toléré** : l'import réseau qu'elle accepte, tel que réglé dans sa gestion d'énergie.                                                                                                                                                                                                                                                                                                                                      |

Le numéro devant chaque nom est son rang dans votre liste de priorité, comme le dit l'infobulle de l'en-tête _Équipement_. Sur un écran étroit, le tableau garde l'équipement, son état et ce qu'il lui manque, et laisse tomber le reste. _Prochaine bascule_ nomme la première charge en attente et le surplus dès lequel elle démarrera (_Démarrera dès 600 W de surplus_), ou, quand son surplus est déjà là, _Besoin couvert, temporisation en cours_ : le temps restant est dans le tableau.

Avec une **batterie domestique**, la batterie a sa propre ligne, à sa place dans votre liste. Elle ne porte pas d'état : elle ne demande rien et ne reçoit jamais d'octroi. La ligne dit si elle est en charge, en décharge, au repos ou pleine, son niveau et sa puissance. Le surplus de la pastille compte alors ce qui charge la batterie : une charge placée au-dessous peut donc attendre pendant que la pastille affiche _Surplus 1,8 kW_, la ligne sous le titre dit _La batterie prend 1,8 kW de ce surplus_, et celle sous _Prochaine bascule_ dit _Passe après la batterie. Démarre dès qu'elle laisse 1 100 W_. Quand la maison tourne sur la batterie ou le réseau, la pastille affiche _Pas de surplus_, sans chiffre : une batterie qui couvre la maison n'est pas un déficit dont il faut s'inquiéter. L'import toléré disparaît du tableau, car il n'abaisse plus le surplus dont une charge a besoin. Si la batterie ne donne plus de mesure, sa ligne affiche _Sans mesure_, ou _Mesure écartée_ quand les autres compteurs contredisent sa puissance. L'arbitre est alors en pause jusqu'à son retour, et _Prochaine bascule_ disparaît en attendant.

La nuit, l'arbitre se met en veille : il n'y a pas de surplus à distribuer, chaque charge est _au repos_, et le panneau indique quand il reprend.

#### L'historique

La courbe est à l'échelle : le zéro se place là où le mettent les pics de la fenêtre, un watt a la même hauteur au-dessus et au-dessous de la ligne, et chaque moitié porte ce que vaut son bord (_+0,3 kW_ en haut, _4,8 kW import_ en bas). Sur la fenêtre en direct, la courbe va jusqu'à maintenant et finit sur un point qui porte le chiffre actuel, celui de la pastille. Avec une batterie domestique, la courbe suit le même surplus que la pastille, charge de la batterie comprise ; sous zéro, elle affiche _déficit_ au lieu d'_import_, car il peut s'agir de la batterie qui se décharge. La batterie n'a pas de couloir.

Chaque couloir dessine une suite de quarts d'heure dans le même état comme une seule barre : une nuit au repos se lit comme une longue barre pâle plutôt que quarante cases. La légende ne liste que les états présents dans la fenêtre, plus _Au repos_. Le vert plein dit que la charge a utilisé le surplus accordé ; un vert plus clair, qu'elle l'avait depuis plus de cinq minutes sans rien consommer, par exemple une pompe qui n'a jamais démarré. Une charge sans mesure de puissance reste en vert plein, sauf si sa recette dit qu'elle n'a besoin de rien : le vert plein ne prouve alors pas qu'elle a tourné. Une charge en attente de surplus pendant que l'arbitre était en veille (soleil couché, rien d'exporté) se lit _au repos_ sur ces quarts d'heure aussi, comme le tableau la montrait à ce moment-là : elle n'attendait rien qui pouvait venir avant le lever du soleil.

Pointez l'historique à la souris pour lire un quart d'heure : son heure, l'import ou le surplus, et ce que faisait chaque charge. Sur un téléphone, touchez un quart d'heure pour faire remonter ses décisions dans le journal. Au clavier, chaque couloir est un seul arrêt de tabulation : les flèches gauche et droite passent d'un quart d'heure à l'autre, Entrée les montre dans le journal. Les flèches au-dessus de la courbe remontent les 48 dernières heures, 6 heures à la fois sur un téléphone et 12 heures dès une tablette.

### Ce que rapporte l'arbitre

Chaque minute, Sowel note l'énergie solaire consommée par les charges que l'arbitre a lancées, et si cette minute était en heures pleines ou en heures creuses. Sa valeur en euros est calculée à l'affichage, aux prix en vigueur ce jour-là. Les charges sont servies **en dernier** par le soleil : quand la maison importe, l'import leur est attribué d'abord, si bien que le chiffre ne revendique jamais le solaire que la maison a consommé elle-même. Le résultat s'accumule par jour et par charge et s'affiche sur la page Bilan, dans la tuile **Gain de l'arbitre**, avec les deux charges qui ont rapporté le plus. Il fait partie de l'économie solaire, il ne s'y ajoute pas. Une charge est comptée à sa puissance mesurée quand elle a son propre compteur ; sans compteur, à sa puissance apprise ou déclarée tant qu'elle est autorisée, si bien qu'une charge qui s'arrête d'elle-même (un chauffe-eau dont le thermostat coupe) est surestimée jusqu'à ce qu'elle soit libérée.

La mesure commence le jour où la version qui l'apporte est installée : les périodes antérieures affichent « Pas encore mesuré ».

### Vous avez toujours le dernier mot

Si vous allumez ou éteignez vous-même une charge pilotable (dans l'application, avec un bouton physique ou avec l'interrupteur mural), l'arbitre s'efface et la laisse tranquille pendant deux heures. Sa fiche d'équipement affiche _Manuel jusqu'à HH:MM_ avec un bouton **reprendre le pilotage** si vous voulez la lui rendre plus tôt.

Si le compteur du réseau devient muet, l'arbitre retire le surplus accordé et n'accorde plus rien jusqu'à son retour.

## Pipeline de données

Le trajet des données, utile en cas de problème :

```
Le plugin remonte energy ou power
  -> Points minute par minute écrits dans le bucket InfluxDB "sowel" (rétention 7 jours)
    -> Tâche sowel-energy-sum-hourly
      -> Bucket "sowel-energy-hourly" (rétention 2 ans)
        -> Tâche sowel-energy-sum-daily
          -> Bucket "sowel-energy-daily" (rétention 10 ans)
```

La page Énergie choisit le bucket selon la période :

- **Vue Jour** pour aujourd'hui et les jours récents : interroge le bucket brut pour la précision temps réel
- **Vue Jour** pour les jours plus anciens : interroge le bucket horaire
- **Mois / Année** : interroge le bucket journalier pour des requêtes rapides sur longue plage

L'agrégateur garde aussi en mémoire les cumuls (heure, jour, mois, année) que la vue En direct et les widgets de la page Maison lisent directement, rafraîchis à chaque nouveau tick d'énergie.

## Dépannage

### Aucune donnée n'apparaît sur la page Énergie

1. Vérifiez que l'intégration qui fournit votre device de compteur est connectée (**Administration > Connexions** ne signale rien pour elle)
2. Vérifiez que l'équipement existe (Compteur principal et/ou Compteur de production) et qu'il est lié à un device qui émet réellement la donnée `energy`
3. Attendez au moins un cycle de remontée ; la fréquence exacte dépend du plugin, mais c'est typiquement quelques minutes au maximum
4. Consultez **Administration > Logs** pour les messages des modules `history-writer` ou `energy-aggregator`

### La répartition HP / HC affiche tout en HP

Cela signifie qu'aucune grille tarifaire n'est configurée. Allez dans **Administration > Contrat** et définissez vos créneaux.

### Les anciennes données sont manquantes

Les données antérieures à 7 jours ne vivent que dans les buckets horaire et journalier (downsamplés). S'ils sont vides, c'est que les tâches de downsampling n'ont pas encore tourné (elles s'exécutent une fois par heure et une fois par jour). Vérifiez qu'InfluxDB tourne et est joignable, et inspectez les logs du module `history-writer` au démarrage : Sowel y indique si les tâches ont été créées ou existaient déjà.

### Le résidu "Autre" est très important sur la vue par usage

Cela veut dire que vos sous-compteurs ne couvrent pas la majorité de la consommation du compteur principal, ce qui est normal : le compteur principal voit tout ce qui consomme dans la maison, alors que les sous-compteurs ne couvrent typiquement que des circuits dédiés à forte puissance. Le résidu correspond aux "autres circuits".

Si le résidu est **négatif** (borné à zéro dans le graphique), c'est qu'un de vos sous-compteurs remonte plus que ce que voit le compteur principal, généralement à cause d'une pince câblée à l'envers ou d'un défaut de calibration. Une pince à puissance seule qui lit une valeur négative est intégrée en valeur absolue, avec un WARN logué une fois, sauf si elle est déclarée comme [voyant une production locale](#quand-un-panneau-solaire-est-raccorde-derriere-un-sous-compteur).
