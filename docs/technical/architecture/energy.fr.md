# Énergie { #energy }

Comment Sowel partage l'énergie entre ses sources, choisit quelle charge tourne au soleil, met un prix sur tout et compte chaque recharge de voiture.
{ .sowel-lead }

Ce que ces sujets donnent à l'écran est dans le [guide utilisateur](../../user/energy.md). Deux pages détaillent les algorithmes : [Arbitre de surplus](surplus-arbiter.md) et [Santé des panneaux](pv-health.md). Les buckets et les enregistreurs sont dans [Stockage](storage.md#influxdb).

| Partie                  | Code                                                     | Rôle                                                              |
| ----------------------- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| Batterie domestique     | `home-battery-integrator.ts`, `src/shared/home-flows.ts` | Transforme la puissance de la batterie en énergie et la partage   |
| Commande de la batterie | `battery-control.ts`, `battery-setpoint.ts`              | Donne sa puissance à la batterie, si son propriétaire le demande  |
| Arbitre du surplus      | `capacity-arbiter.ts`                                    | Donne le surplus solaire aux charges flexibles                    |
| Mesures quotidiennes    | `arbiter-metrics-rollup.ts`                              | Garde 400 jours de chiffres sur l'arbitre                         |
| Compteur de gain        | `arbiter-gain-meter.ts`                                  | Mesure ce que l'arbitre rapporte                                  |
| Prix                    | `pricing.ts`, `tariff-version-store.ts`                  | Met un prix sur l'énergie à la lecture, avec les prix de son jour |
| Fichier de prix         | `price-file/`                                            | Suit les prix publiés du contrat                                  |
| Recharges               | `ev-sessions/`                                           | Fait une session de chaque branchement d'une voiture              |

Les fichiers sont dans `src/energy/`, sauf quand un chemin dit autre chose.

## Avec une batterie domestique { #with-a-home-battery-spec-258 }

Spec 258. `HomeBatteryIntegrator` transforme la puissance de la batterie, positive quand elle charge, en `charged` et `discharged`, un point de chaque par minute. Entre deux mesures, la puissance est supposée linéaire, coupée à chaque minute et à chaque changement de signe.

### Quand croire la mesure { #battery-reading-trust }

- La dernière mesure est tenue tant qu'elle est assez fraîche. Au-delà, ou deux minutes après que l'appareil qui la donne est passé hors ligne, les minutes n'ont pas de point.
- Une puissance que les autres compteurs contredisent est refusée aussi. `HomeBatteryWatch` (`home-battery-watch.ts`) la vérifie à chaque message de la batterie et du compteur du réseau, que l'arbitre soit activé ou non. Le gestionnaire d'équipements pose le verdict sur la liaison, où chaque lecteur le trouve par `readHomeBattery`.
- Quand le compteur de production est muet ou bloqué, rien ne peut être prouvé. Une puissance de batterie figée est alors seulement `suspect`, et seul l'arbitre l'ignore.
- Une mesure de 0 W suit les mêmes règles. Une puissance au-dessus de 100 kW n'est pas une mesure (`isHomeBatteryReadingFresh`) : elle est ignorée avec un seul avertissement, et la dernière bonne mesure reste.
- Quand l'horloge saute de plus de 30 minutes, l'intégration repart de la mesure suivante.

### Quand Sowel commande la batterie { #battery-control }

Spec 273, éteint par défaut. Le propriétaire l'active dans **Administration > Installation solaire** ; ses réglages sont sous `energy.batteryControl.`, et `GET /api/v1/energy/battery-control` les donne avec l'état. Une instance fantôme ne le démarre jamais.

`SetpointPlanner` (`battery-setpoint.ts`) décide, `BatteryControl` (`battery-control.ts`) lit et envoie. La puissance demandée est ce que le soleil laisse au-delà de la consommation, plus 15 W d'import. Elle baisse tout de suite, et ne monte que jusqu'à la plus petite puissance que les 20 dernières secondes ont demandée. Une fois que la batterie charge avec le soleil, elle suit la dernière mesure dans les deux sens : un surplus manqué est perdu, alors qu'un peu trop de charge est rendu plus tard, aux pertes près. Un démarrage, une décharge et une charge complète gardent les 20 s. Un compteur peut envoyer sa mesure quelques secondes en retard : une charge attend donc aussi 5 s après que la batterie a suivi avant de compter un nouveau bilan.

- **La première fois qu'il tourne**, une batterie déclarée avant que son plugin prenne des ordres reçoit l'ordre et sa mesure, et les plafonds que la batterie donne ce jour-là deviennent les maximums du propriétaire : relevés plus tard dans l'application de la marque, ils ne changent rien ici.
- **Chaque watt est compté une fois.** La batterie suit un ordre après 2 à 9 s, et les compteurs parlent à des moments différents. Un bilan ne compte donc que si le réseau a été lu après que la batterie tient ce qui lui a été demandé. Entre-temps, seul un excès est corrigé, quand même l'ordre entier serait de trop.
- **Le silence est sans danger.** Un ordre vaut 60 s pour le plugin, et il est renvoyé toutes les 20 s. Dans le doute (compteur muet depuis 60 s, puissance contredite, autre commande), Sowel demande une fois le repos et ne dit plus rien.
- **Un compteur lent est un compteur muet.** Après un silence, un compteur est cru de nouveau à sa deuxième mesure, moins de 60 s après la première. Celui qui parle toutes les 65 s arrêterait sinon et relancerait la batterie sans fin.
- **Un niveau perdu** arrête la décharge quand la batterie a donné 100 Wh depuis le dernier : son minimum ne pourrait plus être tenu. Le soleil peut encore la charger.
- **Ses cellules parlent quand son niveau ment** (spec 275). `CellGuard` (`battery-cells.ts`) suit la mesure la plus basse de catégorie `battery_cell_voltage`. À `minCellVoltage` ou dessous sur chaque mesure pendant 60 s de décharge, le maximum qu'elle peut donner devient la moitié de ce qu'elle donne, puis encore la moitié, et 0 sous 150 W. Une cellule baisse à chaque démarrage et remonte au repos : un creux ne compte donc pas, et seuls 10 points de niveau gagnés lèvent la limite, qui tient tant que les cellules ne peuvent pas être lues. Le niveau minimum s'applique à côté.
- **Une batterie qui se recharge seule** est signalée, pas contrée : quand on lui demande le repos, plus de 50 W qui entrent pendant 60 s donnent la raison `self-charge`, qui n'est pas un défaut. De même si on lui demandait de donner et que ses cellules avaient déjà été vues basses : elle est vide, et reste au repos jusqu'à gagner 10 points. Sans cellules basses, Sowel y voit un autre pilote.
- **Une charge complète recale le niveau** (spec 275). `FullCharge` (`battery-full-charge.ts`) compte `fullChargeDays` depuis le dernier 100 %, puis charge sur le réseau dans la plus longue période creuse de la journée, ou de 02:00 à 06:00 sans heures creuses. La puissance est la plus basse entre la puissance max de recharge et ce qui garde le réseau sous 80 % de la puissance souscrite, 1 000 W au plus quand celle-ci n'est pas connue. Elle finit quand la batterie dit 100 % depuis 2 minutes. Une période qui s'achève avant continue à la suivante, et la batterie sert la maison entre les deux ; après trois, la charge est abandonnée jusqu'à la prochaine date. Une batterie qui ne prend rien pendant 15 minutes est laissée pour cette période. Ses dates sont dans le réglage `energy.batteryControl.fullCharge`, que seul Sowel écrit. L'arbitre n'y voit aucun surplus : son bilan est ce que la batterie prend moins ce que le réseau donne.
- **Ce qui est demandé, pas ce qui est lu.** Quand la mesure de la batterie est à moins de 10 % de l'ordre, ou plus forte (un appareil sur sa prise de secours), c'est l'ordre qui compte dans le bilan : la mesure laisserait toujours la même erreur sur le réseau. Une mesure plus faible est celle d'une batterie pleine, vide ou limitée, et elle compte.
- **Une autre commande** se voit à la consigne que la batterie renvoie. Sowel reprend la batterie une fois, puis la laisse pendant 5 minutes à chaque essai.
- **Une horloge reculée** de plus d'une seconde le fait repartir de zéro : tous les instants qu'il garde seraient dans le futur.
- Après 10 minutes d'ennui, l'alarme `battery-control` est levée. Elle se termine après une minute sans ennui, ou dix après la dernière trace d'une autre commande.

`BatteryRecorder` (`battery-recorder.ts`) écrit chaque relevé de la batterie, avec la puissance demandée, en un seul point gardé un an dans [son propre bucket](storage.md#battery), que Sowel la gère ou non. Il sert à comprendre la batterie : rien ne le lit pour décider.

### Partager une minute { #sharing-a-minute }

`SelfConsumptionWriter` lit le réseau, la production et la batterie, et `splitHomeFlows` (`src/shared/home-flows.ts`) partage la minute. Aucun autre code ne partage de l'énergie mesurée entre les sources : les recharges et la page En direct appellent la même fonction.

```mermaid
flowchart LR
  accTitle: Qui est servi en premier dans une minute
  accDescr: La maison prend d'abord le soleil, puis la batterie, puis le réseau. La batterie prend le soleil qui reste, puis le réseau. Ce qui reste du soleil est exporté.
  sun["Soleil"]:::key
  battery["Batterie"]
  grid["Réseau"]:::outside
  house["Maison"]
  charge["Charge de la batterie"]
  export["Export"]:::quiet
  sun -- "1er" --> house
  battery -- "2e" --> house
  grid -- "3e" --> house
  sun -- "le reste, 1er" --> charge
  grid -- "2e" --> charge
  sun -- "le solde" --> export
```

| Équipement         | Alias                     | Sens avec une batterie                                                    |
| ------------------ | ------------------------- | ------------------------------------------------------------------------- |
| Compteur du réseau | `energy`, `energy_hp/hc`  | Ce que la maison a consommé, sans la charge ni la décharge de la batterie |
| Compteur du réseau | `grid_hp`, `grid_hc`      | Ce qui a été acheté, par tarif                                            |
| Compteur du réseau | `battery_to_house_hp/hc`  | Ce que la batterie a donné à la maison, par tarif                         |
| Compteur du réseau | `battery_from_grid_hp/hc` | Ce qui a été acheté pour charger la batterie, par tarif                   |
| Production         | `autoconso`, `injection`  | Le soleil utilisé directement par la maison, et l'export                  |
| Batterie           | `charged`, `discharged`   | Énergie entrée et sortie                                                  |

- Les parts sont sur le compteur du réseau : supprimer la batterie ne change donc aucun chiffre passé.
- Les six séries du réseau, de la batterie vers la maison et du réseau vers la batterie sont toujours stockées ensemble, zéros compris, et lues seulement au complet. Dans un logement sans batterie, un index qu'un compteur appelle `grid_hp` est stocké comme un autre et ne touche jamais à la facture.
- À chaque minute, ce que la maison a consommé, moins le soleil utilisé et ce que la batterie a donné, plus ce qui a été acheté pour la batterie, vaut `grid_hp + grid_hc`.
- Les parts sont réparties par tarif comme l'achat. Un jour ou un mois lu en un seul point donne donc le prix exact de l'économie de la batterie, et ce que ni le réseau ni la batterie n'explique est le soleil.

### Minutes et retards { #battery-timing }

- Une minute se ferme 60 s après sa fin, pour que le delta de la batterie compte dans sa propre minute. Sans batterie, elle se ferme au premier message de la minute suivante.
- Un delta du réseau qui couvre plusieurs minutes, celui d'un compteur cloud lu toutes les 5 minutes par exemple, prend le soleil et la batterie des minutes qu'il a sautées, jusqu'à 30 minutes en arrière.
- Une fenêtre de 30 minutes prend les minutes de batterie de cette fenêtre, gardées 48 heures en mémoire. Un redémarrage les perd : les fenêtres d'avant sont alors comptées sans la batterie.
- Les scripts de réparation de `scripts/energy/` qui réécrivent les séries de la maison refusent de tourner dans un logement avec batterie.

### Lire les chiffres { #reading-the-figures }

Les parts stockées reçoivent leur prix telles quelles : rien n'est partagé une seconde fois.

- `gridSide` (`src/shared/grid-side.ts`) donne ce qu'un point a acheté : `grid_hp` et `grid_hc` quand il les a, sinon la consommation moins le soleil. Un jour ou un mois peut contenir des minutes d'avant la déclaration de la batterie. Leur achat est ce que le bilan d'énergie laisse au-dessus de l'achat mesuré, réparti par tarif en proportion de la consommation.
- `pricePoints` (`pricing.ts`) garde `cost_hp` et `cost_hc` comme prix de ce que la maison a consommé. Il ajoute le prix de l'achat (`cost_grid_*`), de ce que la batterie a donné (`cost_battery_to_house`) et de sa charge par le réseau (`cost_battery_from_grid`).
- `splitBatteryPoint` (`bilan.ts`) coupe un point en trois : **payé** est le prix de l'achat, **la batterie** a économisé ce qu'elle a donné moins sa charge par le réseau, et **le soleil** est le reste de ce que la maison a consommé.

??? example "Deux heures, en euros"

    **Le jour, à 0,25 €/kWh.** La maison consomme 3 kWh : 1 du soleil, 1,5 de la batterie, 0,5 acheté. Cela vaut 0,75 € : 0,125 € est payé, la batterie économise 0,375 €, et le soleil le reste, 0,25 €.

    **La nuit d'avant, à 0,16 €/kWh.** La maison a consommé 0,3 kWh et la batterie a pris 2 kWh au réseau. 0,048 € est consommé et 0,368 € est payé : la batterie a donc économisé −0,32 € et le soleil rien.

    L'économie de la batterie se lit donc sur un jour ou plus.

## Arbitre du surplus { #energy-capacity-arbiter-spec-140 }

Spec 140. `CapacityArbiter` est le seul lecteur du compteur du réseau pour l'arbitrage, et partage le surplus solaire entre les charges déclarées flexibles. Il est désactivé par défaut (`energy.arbiter.enabled = false`), et ne change alors rien.

**Il n'envoie aucun ordre.** Une recette demande de la puissance par `ctx.helpers.energy.claimCapacity()` et agit quand il la rappelle ([comment faire](../recipe-development.md#energy-demandes-de-capacite-sur-le-surplus-spec-140)). Les accords vivent en mémoire et se refont après un redémarrage.

### Compter le surplus { #arbiter-surplus }

- **Ce qui est disponible** est `exportW + Σ effectiveWatts(grants)`, sur la mesure signée du compteur. Un export qui s'effondre à cause des accords de l'arbitre n'est jamais un déficit. Un achat en est un.
- **Les watts effectifs d'une charge** sont sa puissance en direct quand sa propre liaison de puissance est fraîche. Sinon, c'est une valeur apprise : la médiane élaguée de ses marches passées, sans les échantillons sous le seuil. À défaut, le profil déclaré.
- **Avec une batterie domestique** (spec 258), le compteur seul cache le surplus comme le déficit. Chaque décision lit alors `balance = battery − grid` à la place de l'export (`arbiter-balance.ts`). L'identifiant de la batterie est dans la liste de priorité pour son seul rang : une charge au-dessus compte tout le solde, une charge au-dessous seulement ce que la batterie laisse, et une décharge est un déficit pour les deux. Une batterie muette dégrade l'arbitre comme un compteur muet.

### Qui est servi { #arbiter-priority }

- **Le propriétaire classe les charges** dans une seule liste, lue du haut pour accorder et du bas pour retirer. Une demande peut baisser son propre rang (`slack`), jamais le monter.
- **Passage de relais** (spec 270). Une demande à court de surplus peut faire arrêter des charges classées au-dessous d'elle, une fois que ce qu'elles libéreraient a couvert le manque pendant `engageHoldS`. Le moins possible est arrêté, une seule fois. Les watts libérés lui sont ensuite réservés : jusqu'à ce qu'elle démarre, ou jusqu'à la fin du `releaseDelayS` des charges arrêtées plus `releaseHoldS`, aucune demande servie après elle n'est accordée et aucun budget n'est relevé. Un relais qui finit sans démarrage bloque le suivant pour cette charge pendant 30 minutes. Il n'y en a qu'un à la fois, en mémoire seulement, et une demande classée au-dessus de celle qui est servie le reprend à son compte.
- **Demandes avec une plage** (spec 185). Une demande peut déclarer `minW`, `maxW` et `stepW`. Elle démarre et s'arrête à `minW`. Une fois accordée, une seconde passe lui donne un budget qui suit le surplus :
  - le budget monte quand la cible est restée 1,5 pas au-dessus pendant `modulationRaiseHoldS`, compté après la stabilisation du changement précédent (`modulationSettleS`) ;
  - il descend à l'évaluation suivante dès un demi-pas au-dessous. Une seconde baisse avant la stabilisation de la première demande que l'export ait perdu un pas de plus, puisque la mesure lissée du compteur montre encore la première ;
  - en déficit, ces budgets baissent, la plus faible priorité d'abord, avant qu'une charge soit arrêtée ;
  - une demande en attente compte ce que les accords au-dessous d'elle tiennent au-delà de leur minimum.

### Une personne a le dernier mot { #arbiter-manual }

Un ordre donné à la main, ou une charge allumée au mur, suspend l'arbitrage pour cet équipement pendant un temps réglé. L'interface propose « Reprendre le pilotage ».

- **Une suspension répond à un événement** (#958). Une charge laissée en marche hors arbitrage en gagne une, et le même état inchangé n'en gagne jamais une autre. Sinon la suspension se renouvellerait sans fin et l'arbitre ne pourrait jamais reprendre la charge.
- **Une demande en attente ne retire pas cette protection**, elle la retarde seulement d'une suspension. Sinon, avec une recette qui demande toute la journée, une charge allumée par quelqu'un pourrait être arrêtée.
- Une fois passée cette seule suspension, la charge est notée `unclaimed-run`, pour que la frise et les mesures du jour ne la lisent pas comme inactive.

Chaque décision est notée, dans une liste de taille bornée (`GET /api/v1/energy/arbiter`), et montrée sous **Énergie > En direct** : barre de répartition, frise du jour, journal. L'algorithme et chaque réglage sont dans [Arbitre de surplus](surplus-arbiter.md), la conception d'origine dans la [spec 140](https://github.com/mchacher/sowel/tree/main/specs/140-energy-capacity-arbiter).

## Mesures quotidiennes de l'arbitre { #daily-metrics-spec-158 }

Spec 158. Le journal et la série du surplus sont purgés après 7 jours. Une tâche horaire (`arbiter-metrics-rollup.ts`) calcule **aujourd'hui et hier** dans `arbiter_daily_load_metrics` et `arbiter_daily_home_metrics`, gardés 400 jours. La ligne du jour est partielle, et le premier passage après minuit la complète. Recalculer hier à chaque fois rend un redémarrage vers minuit sans effet.

- **Elle ne touche jamais à l'arbitre.** Elle lit les deux séries stockées, les profils d'énergie des équipements et quelques réglages.
- **Elle utilise la définition d'un état de la frise**, `sustainedAfter()` : un chiffre ne contredit donc jamais le ruban à l'écran.
- **Le chiffre à surveiller est le cycle court** : un accord retiré avant `minOnS + releaseHoldS`, donc une charge démarrée sur un surplus qui n'a pas duré.
- **L'export manqué se dit en deux chiffres.** `waitingExportWh` est ce qui a été exporté pendant qu'une charge le demandait : le manque propre de l'arbitre. `idleClaimableExportWh` est ce qui a été exporté pendant qu'une charge **différable** qu'il aurait couverte ne tournait pas et que personne ne demandait : un planificateur pourrait s'en servir. Les charges de confort sont hors du second, puisqu'une pompe à chaleur à l'arrêt veut dire que la maison est confortable. Sur l'installation de référence, ils valent 3 % et 46 % ; en un seul chiffre, ils donnaient 75 % « manqués » et faisaient passer un arbitre sain pour cassé. Les deux sont des estimations (échantillons toutes les 5 minutes, profils lus au moment du calcul), signalées dans le champ `estimates` de l'API.
- **Avec une batterie domestique** (spec 258), chaque échantillon stocke aussi la puissance de la batterie (`arbiter_surplus_log.battery_w`, NULL sans batterie). Ce qui chargeait la batterie n'est pas compté comme manqué par une charge classée au-dessous d'elle, et `exportWh` contient ce qui a été stocké comme ce qui a été exporté.
- **La lecture s'arrête à 20 000 décisions par jour**, et une coupure est notée dans les logs. Un passage écrit tout en une transaction, donc une validation par heure et peu d'usure sur un disque flash.

Elles se lisent par `GET /api/v1/energy/arbiter/metrics`, ou par `scripts/energy/arbiter-metrics.ts`, qui ouvre le fichier SQLite et marche sur une sauvegarde restaurée.

## Compteur de gain de l'arbitre { #arbiter-gain-meter-spec-200 }

Spec 200. `ArbiterGainMeter` mesure ce que l'arbitre rapporte, pour la page des coûts de l'énergie. Toutes les 60 s, il lit l'état public de l'arbitre, comme le fait l'interface, et n'y écrit jamais.

1. Quand l'arbitre est activé et son compteur frais, il prend les charges dans l'état `granted` et la somme `D` de leurs watts effectifs. Une charge sans compteur propre compte pour ses watts appris ou déclarés tant qu'elle est accordée, ce qui surestime celle qui s'arrête d'elle-même.
2. L'achat est `I = max(0, −availableSurplusW)`. La puissance solaire utilisée par ces charges est `max(0, D − I)`, partagée en proportion de leurs watts. Elles sont **servies en dernier par le soleil**, comme les recharges : le chiffre ne compte donc jamais du soleil que la maison elle-même a utilisé. Avec une batterie domestique, `availableSurplusW` est le solde : une décharge compte dans `I` comme un achat, et aucune énergie de batterie n'est comptée comme du soleil.
3. L'énergie est cette puissance sur le temps écoulé, 120 s au plus, pour qu'un processus bloqué n'invente jamais d'énergie. Elle est stockée en Wh, heures pleines et creuses, selon l'horaire de cette minute (`TariffClassifier`).
4. Elle reçoit son prix à la lecture, avec les prix de son jour (spec 202). Ce qui était stocké en euros avant la migration 044 reste dans `avoided_eur` et s'ajoute tel quel.

Les chiffres se cumulent en mémoire par jour local et par charge, et vont dans `arbiter_daily_gain` toutes les 15 minutes et à l'arrêt. Une lecture ajoute ce qui n'est pas encore écrit, et un plantage perd 15 minutes au plus. Le premier jour mesuré est le réglage `energy.arbiterGain.since` ; avant lui, une période indique « pas encore mesuré ».

`GET /api/v1/energy/bilan` construit le reste de la page avec les mêmes chargeurs que `/energy/history` et `/energy/by-usage` (`loadEnergyPoints` et `loadUsagePartition` dans `energy-history.ts`) : sa facture est donc le total de la page Consommation. Un point de l'historique met un prix sur tout ce qu'il a consommé, soleil compris, et les totaux sur la seule part du réseau. Sans batterie, un point se coupe exactement entre ce qui a été payé (son coût fois la part du réseau) et ce que le soleil a évité (son coût fois la part utilisée directement). Avec une batterie, l'achat et la batterie sont mesurés et le soleil est le reste : voir [Lire les chiffres](#reading-the-figures). Le calcul est dans `bilan.ts`, sans aucune entrée ni sortie.

## Prix par version de tarif { #pricing-by-tariff-version-spec-202 }

Spec 202. Chaque euro que montre Sowel est calculé à la lecture, à partir de prix datés (table `tariff_versions`, `TariffVersionStore`), et jamais stocké. Une version vaut à partir de sa date de début, un jour local, jusqu'à la suivante. La première n'a pas de date de début et reste ouverte vers le passé : tout point ancien a donc un prix. `pricing.ts` est le seul endroit qui dit quel prix s'applique à quelle énergie.

| Chiffre                                     | Prix appliqué                                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Points (`/energy/history`, `/energy/bilan`) | La version en vigueur à la date locale du début du point                                                                                               |
| Totaux                                      | Les Wh du réseau sont additionnés par version, chaque version reçoit son prix une fois, et les résultats s'ajoutent                                    |
| Vue année                                   | Un mois traversé par un changement de prix est calculé sur ses points journaliers. Un changement le 1er n'en traverse aucun et ne coûte aucune lecture |
| Par usage                                   | Chaque série point par point, au prix moyen du compteur principal sur la même période                                                                  |
| Gain de l'arbitre et recharges              | Stockés en Wh, heures pleines et creuses, avec le prix du jour de la ligne ou du premier jour de la recharge                                           |

**Les heures pleines et creuses se décident à l'écriture de l'énergie** (`TariffClassifier`), parce que les mois et les années se lisent sur des points journaliers, qui n'ont pas d'heure. L'horaire peut avoir une version d'été (spec 204). `schedulesOn(config, date)` donne celle de l'été un jour local compris entre `summer.from` et `summer.to`, bornes comprises, et `schedules` sinon. Une fenêtre prend l'horaire du jour où elle commence. Le classificateur, le `getTariff()` des recettes et le contrat par défaut passent tous par là. Un changement d'horaire ne réécrit pas le passé.

Deux approximations sont acceptées. Les points journaliers sont des jours UTC : dans les vues mois et année, la première heure ou les deux premières de la nuit d'un changement gardent donc le prix précédent. Une recharge à cheval sur un changement prend en entier la version de son début.

Au démarrage, quand la table est vide et que l'ancien réglage `energy.tariff` contient un prix, la première version en est créée (`origin: "migration"`). Les `prices` de ce réglage ne sont plus lus ensuite. Le contrat actuel (fournisseur, type, puissance souscrite) est le réglage `energy.contract`. Il ne met de prix sur rien : le fichier de prix s'en sert pour choisir ses lignes. `origin` est un texte libre que le calcul des prix ne lit jamais.

## Fichier de prix de l'électricité { #electricity-price-file-spec-203 }

Spec 203. `tariffs/electricity-prices.json`, dans le dépôt, contient les prix publiés par les fournisseurs, par type de contrat, puissance souscrite et période. Il commence par EDF Tarif Bleu, refait chaque nuit à partir des données ouvertes de la CRE par le workflow `Tariffs`, sous forme d'une pull request qu'un mainteneur fusionne ([Contribuer](../contributing.md#fichier-de-prix-de-lelectricite)). `parsePriceFile` (`price-file/price-file.ts`) est la seule définition d'un fichier valide, pour la CI comme pour chaque instance.

`PriceFileSync` (`price-file/price-file-sync.ts`) fait la lecture. Une minute après le démarrage, puis une fois par jour, et sur « Vérifier maintenant », il télécharge le fichier depuis `main`, avec une limite de 10 s, quand le contrat le suit : un fournisseur du fichier, `autoUpdate` activé, une puissance réglée. Il regarde ensuite les lignes du contrat dont aucune version n'utilise la date de début.

**Une ligne s'ajoute d'elle-même** quand tout ceci est vrai :

- elle a été publiée depuis la dernière lecture du fichier pour ce contrat (`energy.priceFile.seen` garde la date de début la plus récente vue) ;
- elle commence après toutes les versions existantes, sur une instance qui a déjà une version datée ;
- elle change le prix des heures pleines de moins de 30 % par rapport au prix d'avant. Deux nouvelles périodes dans une même lecture sont comparées l'une après l'autre.

La version reçoit `origin: "file:<fournisseur>"` et est annoncée par un événement `system.alarm.resolved` : une ligne dans le fil d'activité et une notification, sans alarme qui reste.

**Toute autre ligne attend** que le propriétaire l'ajoute ou la mette de côté : les prix que le fichier contenait déjà à la première lecture pour le contrat, une ligne publiée tard qui commence avant une version saisie entre-temps, un écart de 30 % ou plus. Une seule notification part quand des prix commencent à attendre (`price-file.pending`), et `energy.priceFile.pendingNotified` évite qu'un redémarrage la renvoie.

Une lecture ne change ni ne supprime jamais une version. Une lecture en échec (pas de réseau, fichier invalide, `format` plus récent) ne change rien : elle est notée dans les logs, montrée dans l'état et recommencée le lendemain.

| Réglage                      | Contient                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `energy.priceFile.status`    | Les dates de la dernière lecture, et son erreur                                                                                                                                      |
| `energy.priceFile.dismissed` | Les prix mis de côté, sous la forme `<fournisseur>\|<type>\|<kva>\|<date de début>`. Une version venue du fichier que le propriétaire supprime les rejoint, sous sa propre puissance |

En mode shadow, les minuteries ne tournent pas, comme toute autre lecture sortante. « Vérifier maintenant » lit quand même le fichier, pour essayer le rattrapage sur une copie d'une vraie base.

## Recharges de véhicules électriques { #ev-charge-sessions-spec-191 }

Spec 191, étendue par les specs 192 à 194. `EvSessionTracker` fait de chaque branchement sur un `ev_charger` une session stockée, du moment où le `vehicle` de la borne quitte `disconnected` jusqu'à ce qu'il y revienne.

Une **borne mesurée** (spec 193) est un `ev_charger` sans point `vehicle`, lié à un compteur d'énergie. Sa session suit sa `power` : elle s'ouvre à la première mesure de 500 W ou plus, et se ferme après 30 minutes sous 500 W, datée de la dernière mesure active. Ce que les voitures annoncent pendant ces 30 minutes est retenu, puis compté par rapport à cette fin, ou dans la session si elle continue.

Le suivi n'écoute que les événements `equipment.data.changed` en direct. Une session marche donc sans InfluxDB, et survit aux 7 jours du bucket brut.

### Ce que coûte une session { #ev-session-cost }

La session est découpée en fenêtres de 5 minutes.

1. **Ce que prend la voiture** est la `power` de la borne, tenue entre les mesures 15 minutes au plus après son dernier message, ou ses deltas `energy` quand elle n'a pas de puissance.
2. **La part du réseau** est le delta signé en direct du compteur principal, la même entrée que `SelfConsumptionWriter`. Un delta mesure le temps écoulé depuis le précédent et arrive environ une minute plus tard : `HouseGridLedger` (`house-grid.ts`) l'étale donc sur ce temps, minute par minute.
3. **Une fenêtre fermée attend** un delta qui couvre sa fin, 3 minutes au plus. La voiture compte alors pour `min(ce qu'elle prend, achat pendant sa part de la fenêtre)` : elle est servie en dernier par le soleil.
4. **Les sessions qui partagent une fenêtre** se partagent son achat en proportion de ce qu'elles prennent (`poolImport`). Une voiture qui ne peut pas prendre sa part la laisse aux autres.
5. **Quand le compteur n'a pas couvert la fenêtre**, ou que le logement n'a pas de compteur principal, tout compte comme venant du réseau. Sowel n'invente jamais de soleil.

La part du réseau est répartie en heures pleines et creuses par le `TariffClassifier` à ce moment-là, stockée en Wh, et reçoit son prix à la lecture (spec 202). L'énergie de la session est ce que dit le compteur de la borne ; les fenêtres ne donnent que les parts, mises à l'échelle à la lecture. Une session dont le compteur a bougé sans aucune fenêtre mesurée compte toute au réseau sur sa durée.

**Avec une batterie domestique** (spec 258), `BatteryLedger` (`battery-ledger.ts`) passe chaque minute par `splitHomeFlows`. La voiture prend ce que le réseau a donné à la **maison** (l'achat qui charge la batterie est laissé de côté), puis ce que la batterie lui a donné, puis le soleil.

- Les minutes de la batterie viennent de `HomeBatteryIntegrator`, et une fenêtre les attend 60 s après sa fin.
- Quand la batterie n'a annoncé qu'une partie d'une minute (`coveredS`), elle compte pour ce que la voiture a pris et que ni le réseau ni la production n'expliquent.
- Une fenêtre sans batterie à aucun moment suit les cinq étapes ci-dessus.

### Quelle voiture c'était { #ev-session-car }

Chaque message d'un véhicule (`plugged`, `charging_state`, `battery_level`, `at_home`) va dans un seul relevé par véhicule, à l'heure où la voiture l'a fait (`reported_at`). `at_home` vient de sa propre lecture et n'a pas cette heure. Un message compte s'il a été fait pendant la session, et aussi :

- **jusqu'à 15 minutes avant le début**, pour `plugged`, `charging` ou un niveau de batterie (#1105) : la voiture date son message du vrai début, et la session peut s'ouvrir plus tard. Cette marge est fixée par voiture à l'ouverture. Toute session qui tenait cette voiture juste avant la raccourcit : toujours la précédente de cette borne, et celle d'une autre borne quand elle a reçu la voiture à la main ou l'a vue charger. Le dernier niveau avant le début est le niveau de départ ;
- **jusqu'à 15 minutes après la fin**, pour un niveau de batterie, qui ne peut que relever le plus haut.

Une voiture vue d'abord sur une autre borne dans cette marge peut être celle qui vient d'être branchée ici, puisqu'une borne mesurée s'ouvre à ses premiers 500 W, des minutes après le branchement. Son message compte alors pour les deux sessions, et les deux restent à attribuer.

Quand une session s'ouvre ou est restaurée, l'état actuel de chaque voiture est lu de la même façon. Une voiture dont le dernier lieu connu est ailleurs doit être vue à la maison pendant la session pour correspondre : une voiture qui charge ailleurs ne prend donc jamais une session de la maison.

Deux heures après la fin, la session va au seul véhicule vu en charge, ou dont la batterie a monté de 2 points ou plus, et qui n'a pas été vu ailleurs. S'il y en a plusieurs ou aucun, elle reste « à attribuer ». Le message de débranchement d'une voiture ne joue pas contre elle, parce que la voiture le date avant le message de la borne. Un choix fait par une personne (`PUT /api/v1/ev-sessions/:id/attribution`, tout rôle) est définitif ; une session donnée à la main pendant qu'elle est ouverte suit encore la batterie de sa voiture jusqu'à la fin.

### Avec deux bornes { #ev-two-chargers }

Une voiture charge à un seul endroit à la fois (spec 193). Avant de décider, Sowel écarte les voitures que réclame une session en même temps sur une autre borne, à la main ou par ses propres indices. « Le seul véhicule » n'est jamais une réclamation. Deux sessions qui réclament la même voiture l'écartent toutes les deux.

Plusieurs voitures qui correspondent encore se départagent dans cet ordre :

1. **Par la puissance** (spec 194, `power-match`). Une voiture dont la `charge_power` contredit sans cesse les mesures de la borne à moins de 2 minutes de son message charge ailleurs. La seule voiture dont la puissance concorde reçoit la session, quand toutes les autres ont des échantillons qui ne concordent pas. Les mesures sont gardées 3 heures pour comparer les messages tardifs, et aucun échantillon n'est pris tant que la borne est sous 500 W.
2. **Par l'énergie** (`energy-match`). La seule voiture dont la hausse de batterie, multipliée par son énergie apprise par point, correspond à l'énergie de la session, quand toutes les autres en sont nettement loin. L'énergie par point ne s'apprend que sur les sessions attribuées à la main, par correspondance unique, par la puissance ou comme seul véhicule.
3. **Par l'habitude** (`usual-vehicle`). Le véhicule habituel de la borne (`equipments.usual_vehicle_id`) départage. Il ne prend jamais une session à laquelle aucune voiture ne correspond.

Deux sessions qui réclament la même voiture avec la même force restent toutes deux à attribuer. Un choix à la main ou une réclamation sûre prend la voiture à une supposition. Une correspondance unique qui ne tient que parce qu'une supposition a envoyé l'autre voiture ailleurs s'appelle `usual-vehicle` aussi. `currentForVehicle` (spec 192) suit la même règle.

### Coût aux 100 km { #ev-cost-per-100-km }

C'est le prix d'un kWh à la maison multiplié par la consommation mesurée : l'énergie à la prise par point de batterie, apprise sur les recharges à la maison, multipliée par la batterie utilisée par km sur les trajets où la voiture n'a pas chargé. Charger ailleurs ne la fausse donc jamais.

### Enregistrer et redémarrer { #ev-session-restart }

Chaque changement est enregistré en entier. Toutes les 30 s, Sowel ferme les fenêtres échues, compte celles dont les mesures du réseau sont arrivées, et décide des sessions dont les deux heures sont passées.

- Un arrêt compte les fenêtres encore en attente, toutes au réseau là où le compteur ne les a pas couvertes, et perd la fenêtre en cours des sessions ouvertes. Un plantage perd aussi celles qui attendent, quelques minutes au plus.
- Une session restaurée reprend la dernière mesure de sa borne, dans sa limite.
- Une session fermée est suivie jusqu'à la fin de ses deux heures, y compris celle attribuée à la main, pour son dernier niveau de batterie.

La conception complète est dans la [spec 191](https://github.com/mchacher/sowel/tree/main/specs/191-ev-charge-sessions), modifiée par les specs 192 et 193 et les issues #1105 et #1107.
