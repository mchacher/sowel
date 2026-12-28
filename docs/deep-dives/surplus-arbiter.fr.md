# L'arbitre de surplus

_Comment Sowel décide, toutes les dix secondes, lequel de vos appareils mérite le surplus solaire, et pourquoi un seul arbitre vaut mieux que quatre automatisations astucieuses._

---

## Partie 1 : Ce que ça vous apporte

### Le problème qu'il résout

Une maison avec des panneaux solaires et quelques grosses charges pilotables (une pompe de piscine, un chauffe-eau, une ou deux pompes à chaleur) se pose la même question toute la journée : **il y a du courant solaire en trop en ce moment ; qui doit en profiter ?**

La réponse naïve consiste à donner à chaque appareil sa propre automatisation « marche sur solaire ». Elle échoue d'une manière prévisible : chaque automatisation voit le _même_ surplus et le revendique en même temps. Trois charges s'allument pour 800 W disponibles, la maison se met à importer, les trois automatisations voient l'import et s'éteignent, le surplus réapparaît, et le cycle recommence. Chaque automatisation a raison localement, et la maison a tort globalement.

La réponse de Sowel est un arbitre unique : l'**arbitre de surplus**. Les automatisations n'allument plus rien « parce que solaire » : elles _demandent de la capacité_. L'arbitre connaît le seul vrai surplus, votre ordre de priorité, et ce que chaque charge consomme réellement, et il accorde ou retire la capacité une décision à la fois. Les recettes demandent ; **l'ordre vous appartient**.

### Ce que vous voyez

La page Énergie › En direct répond d'un coup d'œil à « qui reçoit le surplus en ce moment, et pourquoi » :

![La carte d'arbitrage du surplus : états courants, frise du jour et journal des décisions](../screenshots/arbiter-live-fr.png)

Trois étages, de haut en bas :

- **La table d'état** : chaque charge pilotable avec son état du moment (_Accordé_, _Accordé, inactif_, _En attente_, _Au repos_), ce qu'elle a demandé, ce qu'elle consomme réellement, et l'import réseau qu'elle est autorisée à tolérer. La table et la frise disent le même mot pour le même état : ce sont deux vues d'une même lecture, pas deux lectures.
- **La frise** : la journée en créneaux de 15 minutes par charge, face à la courbe de surplus/déficit. On y voit la pompe de piscine prendre le surplus du matin, le chauffe-eau la rejoindre à midi, la PAC de piscine attendre son tour. Le vert plein dit que la charge a bien consommé le surplus qu'on lui a accordé ; un vert plus clair dit qu'elle l'avait, et que sa mesure de puissance ne montre rien — un chauffe-eau dont le disjoncteur est resté ouvert, une pompe qui n'a jamais démarré. Il faut cinq minutes sans consommation pour passer au vert clair, si bien qu'un thermostat qui cycle ne fait pas clignoter la frise, et un peu plus d'une minute de consommation pour revenir au vert plein. Une charge sans mesure de puissance restait en vert plein, au motif que Sowel n'affiche pas une information qu'il n'a pas. Depuis la spec 166, la recette qui détient l'octroi peut dire si sa charge a réellement besoin de courant : une charge non mesurée qui déclare n'avoir besoin de rien est donc dessinée comme ne consommant pas, elle aussi. Quand une mesure existe, elle l'emporte toujours sur la déclaration.
- **Le journal des décisions** : chaque octroi et chaque retrait, horodatés, en toutes lettres. Quand vous vous demandez « pourquoi la PAC s'est arrêtée à 15 h 04 », la réponse y est écrite.

### Ce que vous configurez

Trois points de contact, par ordre croissant de « vous n'en aurez probablement jamais besoin » :

**1. Déclarer une charge pilotable.** Sur la fiche de l'équipement, cochez _Charge pilotable_ et donnez la puissance nominale. C'est tout le ticket d'entrée :

![Le profil énergie par équipement](../screenshots/arbiter-energy-profile-fr.png)

**2. Ordonner vos priorités.** Dans Administration › Installation solaire, classez vos charges dans l'ordre qui correspond à votre vie. La charge du haut reçoit le surplus en premier ; celle du bas s'éteint en premier. Cette liste est la décision la plus importante que vous prenez, et elle est à vous, pas à un algorithme :

![Les réglages de l'arbitre : ordre de priorité et seuils avancés](../screenshots/arbiter-settings-fr.png)

**3. Les seuils avancés.** Sept molettes avec des valeurs par défaut raisonnables, expliquées en partie 2. La plupart des installations n'y touchent jamais.

### Les comportements que vous avez gratuitement

- **Votre main gagne toujours.** Allumez ou éteignez une charge à la main : l'arbitre s'efface pour cette charge pendant deux heures, puis reprend discrètement. Il ne se bat jamais contre vous.
- **Pas de cycles courts.** Une charge accordée tourne une durée minimale avant de pouvoir être retirée, et se repose une durée minimale avant d'être ré-accordée. Les compresseurs et les garnitures de pompe coûtent cher ; les faire clignoter pour courir après les nuages n'est pas de l'optimisation.
- **La puissance réelle, pas la puissance déclarée.** L'arbitre apprend ce que chaque charge consomme vraiment au fil de ses marches et budgète avec la mesure : une pompe déclarée à 600 W qui tire en réalité 650 W ne pousse pas silencieusement la maison vers l'import.
- **Il échoue du bon côté.** Si le compteur devient muet, l'arbitre cesse d'accorder. Si l'état réel d'une charge contredit sa décision, parce que quelqu'un a utilisé l'interrupteur mural, il se retire plutôt que de se battre contre le mur. La frise le dit dans sa propre couleur, **pilotage manuel** : une charge dont l'arbitre s'est retiré n'est pas la même chose qu'une charge qui tourne simplement hors arbitrage, et seule la première se règle avec « reprendre le pilotage ».

---

## Partie 2 : Comment ça marche, précisément

_Cette section documente l'algorithme réel et chaque réglage, avec les décisions de conception et leurs raisons. Historique de la fonctionnalité : specs 140 (arbitre), 148 (frise), 158 (métriques de référence), 164 (accordée mais inactive), 165 (modèle d'état unique), 166 (besoin déclaré par la recette), 258 (batterie domestique), 270 (passage de relais) dans l'[index des specs](../specs-index.md)._

### Architecture

Un seul `CapacityArbiter` tourne dans le moteur Sowel. Les recettes et les automatisations d'équipement ne commandent jamais « allume parce que solaire » ; elles soumettent une **demande de capacité** (charge, watts souhaités). L'arbitre possède toute la boucle décision-action :

```
compteur ──► surplus lissé ──► boucle de décision ──► octroi / retrait ──► ordres
                                      ▲
   demandes (recettes, profils) ──────┘
```

Les décisions sont des événements sur le bus du moteur, persistées dans la frise, poussées à l'UI par WebSocket, et journalisées. La carte En direct est un pur modèle de lecture : tout ce qu'elle montre est ce que l'arbitre a réellement fait, pas une estimation parallèle.

### Ce que « surplus » veut dire : un seul nombre, mesuré

Le surplus de l'arbitre est **l'échange réseau signé mesuré au compteur principal** : positif en export, négatif en import. Ce n'est délibérément _pas_ « production moins consommation » calculée depuis des compteurs séparés (deux compteurs dérivent ; l'écrêtage à la minute fait mentir leur différence), et le surplus affiché partout dans Sowel (la pastille, la courbe, l'API des recettes) est ce même nombre mesuré. La comptabilité interne des réservations (la part du surplus déjà promise aux charges accordées) existe mais n'est jamais affichée comme « surplus » : montrer le résidu faisait contredire la pastille par le compteur sur le mur, et c'est le compteur qui gagne.

### Avec une batterie domestique

Une batterie en autoconsommation charge et décharge pour garder le compteur près de zéro. Le compteur seul cache alors le surplus comme le déficit. Quand un équipement `home_battery` existe (spec 258), l'arbitre lit les deux et travaille sur leur **solde** :

```
solde = puissance batterie - puissance réseau      (batterie : + en charge ; réseau : + en import)
```

C'est ce que le soleil donne au-delà de l'usage de la maison, où que cela aille : dans la batterie ou sur le réseau. La pastille, la courbe et l'API d'état publient ce nombre ; sous zéro, la pastille dit _Pas de surplus_ au lieu d'un chiffre. Sans batterie, c'est l'échange réseau mesuré décrit plus haut, et rien ne change dans l'arbitre.

**La batterie est une ligne de votre liste de priorité, mais Sowel ne la pilote pas.** Elle ne demande rien et ne reçoit jamais d'octroi. Sa place dit quelles charges prennent le soleil avant elle :

| Place de la charge       | Ce qu'elle peut utiliser  | En pratique                                                                                   |
| ------------------------ | ------------------------- | --------------------------------------------------------------------------------------------- |
| Au-dessus de la batterie | Tout le solde             | Elle peut prendre le soleil qui charge la batterie. La batterie réduit sa charge d'elle-même. |
| Au-dessous               | Ce que la batterie laisse | Elle attend un vrai export : batterie pleine, ou déjà en charge à son maximum.                |

Tant que vous ne la déplacez pas, la batterie se place juste avant la première borne de recharge, après vos autres appareils, ou en dernier s'il n'y a pas de borne. Un chauffe-eau a besoin de quelques kWh puis s'arrête ; une voiture peut absorber toute la journée.

Les règles qui en découlent :

- **Une décharge est un déficit pour toutes les charges**, quelle que soit leur place. Une charge ne démarre jamais sur la batterie, et celle qui finit par tourner dessus est retirée après la tenue avant retrait habituelle (et sa marche mini).
- **Un import toléré ne couvre que le réseau.** Tant que la batterie peut se décharger, les watts qu'une charge tolère viendraient d'elle, toute la soirée. Avec une batterie, la tolérance n'abaisse donc plus le surplus qu'une charge attend, et n'excuse jamais une décharge.
- **Les charges au-dessous de la batterie s'effacent les premières**, puis celles du dessus, chacune sur le déficit qui reste une fois les premières parties.
- **Aucune charge ne cède sa place à une autre quand les deux sont au-dessous de la batterie.** Les watts libérés iraient d'abord à la batterie, et la charge qui les demandait pourrait ne pas démarrer.
- **Une batterie muette arrête l'arbitre**, comme un compteur muet : il manque une des deux mesures, le solde est inconnu. Le journal dit laquelle. Les délais diffèrent : un compteur est muet après _compteur muet après_ (300 s par défaut), une batterie après 2 à 30 minutes selon son rythme habituel, et une batterie déconnectée dès que sa dernière puissance a deux minutes. Une coupure de quelques secondes n'arrête donc rien. Tant que la batterie est déconnectée, aucune charge ne démarre et aucun budget n'augmente. Une batterie au repos doit continuer à annoncer ses 0 W : dès qu'elle se tait, il peut tout aussi bien s'agir d'un plugin arrêté.
- **Une mesure de batterie que les autres compteurs contredisent vaut un silence.** Quand le cloud du fabricant est en panne, un plugin peut répéter une ancienne puissance. Une charge supérieure au soleil plus l'import, ou la nuit un appareil qui tourne sans que le réseau ni la batterie ne l'alimente, c'est impossible : au bout de deux minutes environ, l'arbitre ignore la batterie et retire les octrois. Il lui refait confiance quand sa valeur bouge et s'accorde avec les compteurs. Un plugin qui lit le sens de la batterie à l'envers est repéré de la même façon, le soir. Une puissance juste à côté d'un compteur faux ou manquant l'est aussi, et la carte invite donc à comparer d'abord avec l'application de la batterie. Il faut pour cela que chaque panneau ait son compteur de production. Sans compteur de production, seule une puissance inchangée depuis une heure, et que l'import n'explique pas, est ignorée. Ce verdict ne sert pas qu'à l'arbitre : la page Live et l'énergie enregistrée le suivent, arbitre activé ou non. L'arbitre est plus prudent qu'elles dans un cas : quand un compteur de production est muet ou bloqué, une puissance de batterie inchangée depuis une heure ne prouve rien, et seul l'arbitre l'ignore.

**Limite connue.** Une charge placée au-dessous de la batterie, démarrée sur un vrai export, continue de tourner quand le soleil baisse tant que la batterie charge encore, même lentement. Elle ne fait jamais décharger la batterie au-delà de la tenue avant retrait, mais la batterie finit la journée plus bas que sa place ne le laisse penser. En simulation, un jour clair avec une batterie trop grande pour se remplir, une pompe de 2 kW lui coûte 3,8 kWh et une borne de recharge 5,5 kWh. Le coût est nul les jours où la batterie se remplit. De même, placer la batterie au-dessus d'une charge qui tourne déjà ne l'arrête pas : la nouvelle place compte à partir de son prochain démarrage.

### La boucle de décision

À chaque tour, l'arbitre :

1. **Lisse** le surplus sur une fenêtre glissante (_Lissage compteur_, 60 s par défaut). Un compteur domestique brut fluctue de centaines de watts ; accorder sur un frémissement, c'est retirer au suivant.
2. **Accorde** la charge en attente la plus prioritaire si le surplus lissé est resté au-dessus du _besoin effectif_ de la charge plus la _marge d'octroi_ (100 W par défaut) pendant la _tenue avant octroi_ (120 s par défaut). Le besoin effectif a trois niveaux : la consommation instantanée fraîche quand la charge tourne, sinon la puissance **apprise** mesurée sur les marches passées, sinon la puissance nominale déclarée.
3. **Retire** la charge accordée la moins prioritaire si le déficit a dépassé l'_import toléré_ de la charge pendant la _tenue avant retrait_ (600 s par défaut). L'asymétrie est voulue : arriver tard ne coûte rien, partir tôt coûte un démarrage de compresseur.
4. **Protège** chaque charge accordée par sa _marche mini_ et chaque charge au repos par son _arrêt mini_ : des planchers anti-cycles-courts qui priment sur l'arithmétique du surplus. Un nuage plus court que la tenue de retrait plus la marche mini n'atteint tout simplement jamais le matériel.

**Les charges qui suivent un budget** (spec 185) : une borne de recharge peut tirer n'importe quel courant entre 6 et 16 A. Sa recette déclare cette plage plutôt qu'une puissance : elle démarre au minimum, puis l'arbitre monte son budget quand un surplus supplémentaire a tenu une minute et le baisse aussitôt que le surplus chute, et la recette règle le courant de charge en conséquence. Son _import toléré_ ne sert qu'à démarrer et à tenir à son minimum au passage d'un nuage ; au-delà du minimum, elle ne prend que le vrai surplus, jamais le réseau. En cas de déficit, une telle charge est baissée avant que quoi que ce soit ne soit éteint, et une charge placée au-dessus d'elle peut prendre ce qu'elle tient au-delà de son minimum.

**Quand une charge prend la place d'une autre** (spec 270). Une grosse charge qui attend en haut de la liste ne retient pas une petite : la petite utilise le surplus en attendant. Dès que le surplus, avec ce que des charges plus basses libéreraient, a suffi à la grosse pendant la _tenue avant octroi_, l'arbitre passe le relais :

- Il n'arrête que le nécessaire, une seule fois : la charge la plus basse qui suffit à elle seule, sinon plusieurs en partant du bas de la liste. Une charge dans sa _marche mini_ n'est pas touchée.
- Il garde les watts libérés pour la charge qui attend. Tant qu'elle n'a pas démarré, aucune charge servie après elle ne démarre, et le tableau affiche _laisse la place_. Une charge servie avant elle peut toujours démarrer. L'ordre est celui de votre liste, sauf pour une automatisation qui demande avec moins d'urgence, comme la filtration de la piscine : elle est servie après les autres, même en haut de la liste, et attend donc aussi. Aucun budget n'augmente pendant ce temps, où que soit placée la charge.
- Il attend le _délai d'extinction_ des charges arrêtées plus la _tenue avant retrait_. Il n'attend plus ce délai dès que leur propre mesure de puissance montre qu'elles sont arrêtées.
- Si la charge qui attend n'a toujours pas démarré, ou ne demande plus rien, les watts reviennent aux autres, et rien n'est plus arrêté pour elle pendant 30 minutes.

Un chauffe-eau qui consomme encore 20 minutes après son arrêt retarde donc la grosse charge de ces 20 minutes, mais ne redémarre plus avant elle.

**Une telle charge a besoin de son _délai d'extinction_ quand elle n'a pas de mesure de puissance.** L'arbitre ne peut pas savoir qu'elle consomme encore : il la croit arrêtée, renonce après la tenue avant retrait, et la redémarre. La petite charge s'arrête et repart alors toutes les 40 minutes environ, et la grosse ne démarre jamais. Avec le délai renseigné, tout fonctionne. Avec une mesure de puissance, le délai reste utile : l'arbitre attend le temps qu'il faut, et pas seulement la tenue avant retrait.

La priorité est stricte et vôtre : la liste de la page Installation solaire, le haut d'abord pour les octrois, le bas d'abord pour les délestages. Deux classes de charge précisent ce qu'un octroi veut dire : une charge **reportable** (pompe de piscine, chauffe-eau) est allumée et éteinte franchement ; une charge **confort** (une PAC qui tourne déjà pour le foyer) n'est jamais éteinte par l'arbitre : un octroi ne fait que la _booster_, et un retrait la ramène à sa consigne normale.

### Chaque réglage, documenté

**Par charge** (fiche équipement › Pilotage énergie) :

| Réglage                  | Défaut | Ce qu'il fait                                                                                                                                                                                                                                                                          |
| ------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Charge pilotable         | off    | Enrôle l'équipement. L'activer ne change rien tant que l'arbitre lui-même est éteint.                                                                                                                                                                                                  |
| Puissance nominale (W)   | aucune | Le budget utilisé tant qu'il n'y a pas assez de marches pour apprendre la consommation réelle. Obligatoire.                                                                                                                                                                            |
| Import toléré (W)        | 0      | L'import réseau que cette charge peut encaisser avant que l'horloge du déficit démarre. Non nul pour les charges dont le cycle plonge (compresseurs de PAC) ou qui doivent finir ce qu'elles ont commencé (une pompe de piscine et sa lampe UV).                                       |
| Marche mini (min)        | 0      | Une fois accordée, la charge tourne au moins cette durée. Plancher anti-cycles-courts ; c'est aussi la molette qui garantit une marche utile minimale (une pompe qui doit filtrer 45 min pour valoir son démarrage).                                                                   |
| Arrêt mini (min)         | 0      | Une fois retirée, la charge se repose au moins cette durée avant le prochain octroi.                                                                                                                                                                                                   |
| Délai d'extinction (min) | global | Le temps que la charge met à réellement s'arrêter après un retrait, par exemple la tempo de 30 minutes d'un chauffe-eau thermodynamique. L'arbitre continue de budgéter cette puissance au lieu de l'allouer deux fois, et l'attend quand une autre charge prend la place de celle-ci. |

**Globaux** (Administration › Installation solaire › Arbitre de surplus › Seuils avancés) :

| Réglage                       | Défaut | Ce qu'il fait                                                                                                                                     |
| ----------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Marge d'octroi (W)            | 100    | Réserve de sécurité gardée avant d'accorder davantage. Plus haut = octrois plus tardifs, moins d'import.                                          |
| Tenue avant octroi (s)        | 120    | Durée pendant laquelle le surplus doit persister avant un octroi. Plus haut = les pics brefs de soleil sont ignorés.                              |
| Tenue avant retrait (s)       | 600    | Durée pendant laquelle le déficit doit persister avant un retrait. Plus haut = moins de cycles marche/arrêt.                                      |
| Lissage compteur (s)          | 60     | Fenêtre de moyennage sur la mesure du compteur. Plus haut = moins de bruit, réaction plus lente.                                                  |
| Suspension manuelle (s)       | 7200   | Durée pendant laquelle une action manuelle met l'arbitre en pause pour cette charge avant reprise automatique.                                    |
| Compteur muet après (s)       | 300    | Si le compteur n'envoie rien pendant cette durée, la donnée est jugée périmée et les octrois cessent. Garde-fou : pas de donnée, pas de promesse. |
| Confirmation interrupteur (s) | 60     | Durée pendant laquelle l'état réel d'une charge doit contredire la décision de l'arbitre avant qu'il s'efface. Le détecteur d'interrupteur mural. |

### Les pannes et leurs réponses

- **Compteur silencieux** → _compteur muet après_ stoppe tout octroi et retire ceux en cours : sans mesure, l'arbitre ne distingue plus un surplus d'un import. Avec une batterie domestique, une batterie muette a le même effet. Le journal nomme la mesure manquante, et les octrois reprennent avec elle.
- **Une main sur l'interrupteur mural** → _confirmation interrupteur_ détecte la divergence durable entre décision et réalité et suspend l'arbitrage pour cette charge ; le journal le dit. Une suspension répond à cet **événement**, pas à l'état qu'il laisse derrière lui : une charge laissée en marche hors arbitrage vaut une suspension, et le même état inchangé n'en arme jamais une seconde. Sinon le délai de reprise manuelle expirait sur une suspension identique une minute plus tard, indéfiniment, et la charge ne pouvait plus jamais être reprise — « reprendre le pilotage » compris, annulé 62 s après chaque appui. Une demande en attente sur cette charge n'y change rien : une recette qui demande pendant toute la journée solaire laisserait sinon une charge allumée par quelqu'un sans protection pour la journée, et l'arbitre la retirerait sous ses pieds au premier déficit. La protection est différée d'un délai, jamais supprimée. Une fois ce délai passé, la charge est journalisée comme tournant hors arbitrage, pour que la frise et le bilan du jour disent ce qu'elle fait vraiment au lieu de la dire au repos. Il en va de même pour toute charge rendue à l'arbitre alors qu'elle tourne encore, à l'expiration du délai ou sur « reprendre le pilotage » : la liste des charges et la frise la disent toutes deux en marche hors arbitrage, jusqu'à son arrêt.
- **La charge qui ment sur sa puissance** → la puissance apprise remplace la déclaration après quelques marches (la carte du profil affiche « Mesuré : N W sur K marches »).
- **La bande de flottement de 15 h**, un surplus qui oscille pile autour du besoin d'une charge, est amortie trois fois : le lissage aplatit le bruit, les tenues exigent de la persistance, marche mini et arrêt mini planchent la durée des cycles.

### Ce qu'il ne fait délibérément pas

Pas d'optimisation tarifaire, pas de prévision dans la boucle, pas de priorités apprises par machine. L'arbitre est un _arbitre_, pas un trader : il rend vrai l'ordre que le foyer a déclaré, face au surplus mesuré, et chacune de ses décisions se relit en une ligne de journal. La planification prédictive par-dessus (préchauffer avant un après-midi couvert, différer selon le tarif) est une feuille de route séparée et mesurée, avec le journal de décisions de cet arbitre comme référence de départ.
