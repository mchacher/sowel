# Analyse

La page **Analyse** dessine l'historique de vos équipements : une mesure, ou plusieurs sur le même graphique. Un graphique peut être enregistré, et se retrouve ensuite dans le menu.

## Composer un graphique

1. Ouvrez **Analyse**, puis **Nouveau graphique**.
2. Choisissez une zone, un équipement, puis une métrique. Chaque métrique choisie s'ajoute au graphique.
3. Choisissez **Jour**, **Sem**, **Mois** ou **Année**, et déplacez-vous dans le temps avec les flèches.

Un administrateur peut enregistrer le graphique. Un graphique enregistré garde ses séries, leurs couleurs et sa période, et s'ouvre toujours sur aujourd'hui.

Cliquez sur la pastille d'une série, ou sur son nom sous le graphique, pour changer sa couleur.

## Pluie et énergie : des barres { #bars }

La pluie et l'énergie sont des quantités : elles sont dessinées en barres. La période décide de ce que couvre une barre :

| Période | Une barre par |
| ------- | ------------- |
| Jour    | heure         |
| Semaine | jour          |
| Mois    | jour          |
| Année   | mois          |

Une heure ou un jour sans donnée garde sa place : le graphique se lit comme un calendrier. Le total de la période est écrit au-dessus, par exemple `32 mm` ou `14,3 kWh`.

## Plusieurs séries sur un graphique { #mixing }

- **Des mesures ensemble**, comme une température et une humidité. Avec deux unités, chacune a son échelle, une de chaque côté.
- **Des mesures et la pluie ou l'énergie** : la courbe passe au-dessus des barres, et les barres ont leur propre échelle à droite. Pointez le graphique pour lire les deux. Quand la barre couvre plus que le point de la courbe, un jour de pluie sous une heure de température par exemple, la valeur de la barre dit de quel jour il s'agit.
- **Des mesures et des états**, comme une température et le radiateur en marche ou à l'arrêt. Les états ont leur propre échelle à droite.

Des états et la pluie ou l'énergie ne peuvent pas partager un graphique : les métriques qui ne vont pas ensemble sont grisées. Videz le graphe pour en commencer un autre.

## Options d'affichage

- **Enveloppe min/max** : une bande claire autour d'une courbe montre les valeurs la plus basse et la plus haute derrière chaque moyenne. Elle est proposée quand les points sont des moyennes, à partir d'un jour de données.
- **Axe Y ajusté** : l'échelle des courbes suit leurs valeurs au lieu de partir de zéro. Utile pour une température qui bouge de quelques degrés. Les barres partent toujours de zéro.
