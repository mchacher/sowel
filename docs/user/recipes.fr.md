# Recettes

Une recette est un modèle d'automatisation réutilisable (« Lumière sur mouvement », « Chauffage présence », « Programmation pompe piscine ») : vous l'appliquez à une zone, vous donnez quelques valeurs, et elle tourne. L'article [Optimiser simplement le confort de votre maison](https://sowel.org/fr/articles/optimiser-simplement-le-confort-de-votre-maison/) explique pourquoi Sowel utilise des recettes plutôt que des règles.

---

## Ce qu'est une recette { #what-a-recipe-is }

Une recette a deux parties :

- Une **définition** : le modèle, écrit une fois par l'auteur de la recette et distribué comme un plugin. Elle déclare des **paramètres** typés (zone, équipements, durées, plages horaires...) et ce qu'elle fait une fois ces paramètres remplis.
- Une **instance** : votre application du modèle. Chaque instance tourne de son côté, avec ses propres réglages et son propre état.

Une même recette peut avoir **plusieurs instances**. La même « Lumière sur mouvement » peut tourner dans la cuisine, le couloir et l'escalier, chacune avec sa luminosité et ses délais.

!!! info "Comment tourne une instance"

    Une instance est un petit programme qui écoute les événements de Sowel, garde son état après un redémarrage et réagit aussitôt. Vous n'avez pas besoin de le savoir pour vous en servir.

---

## Le catalogue { #the-catalogue }

Sowel propose des recettes dans son catalogue officiel, et de nouvelles s'ajoutent régulièrement.

| Recette                            | Ce qu'elle fait                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Lumière sur mouvement**          | Allume les lumières pour une durée fixe quand un mouvement est détecté                                                                                                                                       |
| **Lumière dimmable sur mouvement** | Pareil, avec une luminosité qui suit l'heure (trois plages : jour, soir, nuit)                                                                                                                               |
| **Lumière sur interrupteur**       | Les lumières suivent les appuis sur un bouton : allumer, éteindre, avec une durée maximale en option                                                                                                         |
| **Lumière sur changement d'état**  | Allume des lumières quand un équipement surveillé passe à un état donné (le portail s'ouvre la nuit, par exemple)                                                                                            |
| **Chauffage présence**             | Passe les radiateurs fil pilote en confort sur un mouvement, puis en éco après un délai, avec une plage de nuit en option                                                                                    |
| **Programmation radiateurs**       | Programme hebdomadaire des radiateurs fil pilote : plages de semaine et de week-end, six modes (confort, confort -1, confort -2, éco, hors-gel, arrêt), réduits à confort et éco sur les radiateurs à relais |
| **Chauffage sur prise**            | Chauffe une pièce avec des prises connectées, d'après sa température : confort en cas de présence, éco après un délai, consigne de nuit en option, cocoon depuis la tuile ou un bouton, coupure à 28 °C      |
| **Thermostat présence**            | Même principe, pour les thermostats dont la consigne se règle ; la présence peut venir des pièces que vous cochez (« Zones de présence ») plutôt que de la zone du thermostat                                |
| **Arrosage Auto**                  | Programme l'arrosage par zone, saute les jours de pluie et réduit la durée selon la météo                                                                                                                    |
| **Freecooling**                    | Ferme tous les volets avant le lever du soleil, pour dormir fenêtres ouvertes sans être réveillé par le jour                                                                                                 |
| **Programmation pompe piscine**    | Fait tourner la pompe de la piscine chaque jour, pendant une durée liée à la température de l'eau                                                                                                            |
| **Surveillance d'état**            | Surveille une donnée et lève une alarme quand elle reste trop longtemps dans l'état surveillé                                                                                                                |
| **Minuterie**                      | Éteint un équipement un certain temps après son allumage, quelle qu'en soit l'origine ; un radiateur fil pilote repasse en éco                                                                               |

!!! example "Ce qu'une seule recette gère"

    **Lumière dimmable sur mouvement** réunit plusieurs détecteurs en un seul signal, change la luminosité selon l'heure, reste éteinte quand la pièce est assez claire, ne touche plus à la lumière quand vous la réglez vous-même, accepte un bouton pour tout éteindre, et reprend quand la passerelle revient après une coupure Zigbee.

La liste complète est dans **Administration > Recettes**, onglet **Catalogue**.

---

## La page Recettes { #the-recipes-page }

**Administration > Recettes** (administrateurs seulement) montre chaque recette installée, par catégorie, avec les pièces où elle tourne :

- **6 actives** : six instances tournent, dans les pièces nommées sous la recette.
- **En pause** : elle a des instances, toutes éteintes.
- **Pas utilisée** : elle est installée, mais aucune pièce ne s'en sert encore.
- **Désactivée** : la recette elle-même a été éteinte, par une ancienne version de Sowel ou par l'API, et ne tourne donc nulle part. **Activer**, sur sa page, la remet en route.

![La page Recettes : les recettes installées par catégorie, avec les pièces où chacune tourne](../screenshots/recipes-en.png)

La recherche porte sur les noms, les descriptions et les mots-clés, sans tenir compte des accents. Ouvrir la page cherche les nouvelles versions, au plus une fois toutes les dix minutes, et **Rafraîchir** le fait tout de suite. Une recette qui a une version plus récente montre son numéro en rouge, et un bandeau au-dessus de la liste fait les mises à jour.

| Catégorie                      | Ce que vous y trouvez                                       |
| ------------------------------ | ----------------------------------------------------------- |
| **Éclairage**                  | Lumières sur interrupteur, sur mouvement ou sur un état     |
| **Chauffage et climatisation** | Chauffage selon la présence, thermostats, clim intelligente |
| **Arrosage et piscine**        | Arrosage du jardin, programmation de la pompe de piscine    |
| **Planification**              | Marche et arrêt à heure fixe ou selon le soleil             |
| **Sécurité et surveillance**   | Surveillance d'un état, protection d'un moteur              |
| **Énergie et affichage**       | Afficheurs qui suivent la présence, aides à l'énergie       |

Une recette sans catégorie, venue d'une source personnelle par exemple, est rangée dans **Autres**.

L'onglet **Catalogue** liste les recettes que vous n'avez pas installées. **Installer et choisir une pièce** en installe une et ouvre le panneau décrit plus bas. Les [niveaux de confiance et les sources personnelles](plugins.md#trust-levels) marchent comme pour les plugins.

### Une recette dans toute la maison { #one-recipe-across-the-house }

Choisissez une recette pour ouvrir sa page. Elle liste ses instances, chacune avec sa pièce, ce qu'elle pilote et son interrupteur. Vous pouvez aussi :

- mettre la recette à jour quand il existe une version plus récente ;
- la **désactiver partout** : chaque pièce garde ses réglages, et vous la réactivez pièce par pièce ;
- la **désinstaller** : les pièces perdent l'automatisation, et leurs réglages reviennent si vous la réinstallez.

![La page d'une recette : les pièces où elle tourne, chacune avec son interrupteur](../screenshots/recipe-page-en.png)

---

## Appliquer une recette { #applying-a-recipe }

Il y a deux chemins :

- depuis la recette : ouvrez-la dans **Administration > Recettes** et choisissez **Activer dans une pièce**. Seules les pièces qui ont les équipements demandés sont proposées. Quand un seul équipement convient, il est déjà choisi. Une fois la recette activée, Sowel ouvre la pièce, où elle porte la mention **Ajoutée à l'instant**.
- depuis la pièce : ouvrez-la dans **Maison** et choisissez le **+** de sa liste **Recettes**.

### Étape 1 : choisir une recette { #step-1-pick-a-pattern }

Depuis une pièce, la liste montre les recettes installées que cette pièce peut prendre, chacune avec son nom et ce qu'elle fait.

### Étape 2 : remplir les paramètres { #step-2-fill-the-slots }

Les paramètres sont typés et vérifiés. Selon la recette, on peut vous demander :

| Type de paramètre | Exemple                                                               |
| ----------------- | --------------------------------------------------------------------- |
| `zone`            | La pièce ou l'espace où la recette s'applique                         |
| `equipment`       | Un ou plusieurs équipements, du type demandé                          |
| `duration`        | Le temps où la lumière reste allumée après un mouvement (`2m`, `15m`) |
| `time`            | Une heure (coucher du soleil, 22:00)                                  |
| `number`          | Une luminosité, une température, un seuil                             |
| `boolean`         | Une option oui ou non                                                 |

Sowel ne propose que les appareils et les équipements **compatibles** avec le paramètre. Un thermostat ne peut pas aller dans un paramètre « lumières ».

!!! tip "La plupart des paramètres sont déjà vérifiés"

    Si un paramètre semble vide ou faux, le bouton **Enregistrer** reste inactif et la recette dit ce qui manque.

### Étape 3 : enregistrer { #step-3-save-and-let-it-run }

L'instance démarre dès que vous enregistrez. Vous l'allumez ou l'éteignez quand vous voulez dans la liste des recettes, avec l'interrupteur à droite de sa ligne (administrateurs seulement).

Dans la liste, chaque ligne a deux rangs : le nom de la recette, puis ce que pilote l'instance, suivi, après une virgule, de l'état que la recette donne elle-même (les heures de filtration d'une pompe de piscine, « Erreur A01 après 1 min » pour une surveillance). Ce qu'elle pilote est l'équipement choisi dans son premier paramètre d'équipement, ou les deux premiers et un nombre (`Spot A, Spot B +2`) quand il y en a plusieurs. Un compte à rebours, un badge de dérogation ou un bouton de mode se place aussi sur ce second rang. L'icône de gauche est celle de la recette ; un point rouge dessus signale une instance en alarme, et sa ligne devient rouge.

Quand une zone fait tourner plusieurs instances d'une même recette (deux surveillances sur le poêle, trois sur l'onduleur), elles sont regroupées : le nom de la recette une seule fois, puis une ligne par instance, chacune avec son interrupteur.

Cliquez sur une ligne (ou sur celle d'un groupe) pour ouvrir le **journal** de l'instance : ce qu'elle a fait et pourquoi, du plus récent au plus ancien, découpé comme le panneau Activité en moments de la journée (« Hier soir », « 26 octobre matin »), avec la date jusqu'où il remonte. Les erreurs sont en rouge. Tout utilisateur peut le lire ; sur un téléphone, il s'ouvre dans un volet qui porte le nom de l'instance. Un administrateur y trouve un bouton **Réglages**, qui ouvre les réglages de l'instance dans leur propre fenêtre : une boîte de dialogue sur un ordinateur, une page entière sur un téléphone. La page de la recette les ouvre aussi, avec la roue dentée à côté de chaque pièce. Sur un ordinateur, une liste à gauche mène à une section quand il y en a plus de deux, le bas de la fenêtre dit combien de réglages vous avez changés, et dupliquer et supprimer sont à sa gauche, sauf depuis la page de la recette.

Le même formulaire active une recette et change ses réglages, un réglage par ligne :

- **Une liste d'équipements ou de zones** tient sur une ligne, comme « 10 sur 10 ». Choisissez-la pour les cocher un par un ou avec **Tout cocher**.
- **Rétablir**, sous une valeur, remet celle de la recette.
- Les **réglages avancés** sont repliés à la fin. Ils s'ouvrent d'office quand vous en avez changé un.
- **Un ajout**, comme une deuxième plage horaire, attend derrière son **+**. **Retirer** l'enlève.
- **Une valeur manquante ou un nombre hors limites** est refusé, avec la raison sous son champ.

![Une zone, avec le panneau Comportements (modes et recettes) à côté du fil d'activité](../screenshots/activity-zone-view-fr.png)

Le panneau **Comportements** de la zone allume et éteint les recettes sans passer par l'administration. Le panneau **Activité**, à droite, montre chaque déclenchement au moment où il se produit.

---

## Les recettes et les [modes](modes.md) { #how-recipes-interact-with-modes }

Un mode peut allumer ou éteindre des recettes. Quand vous passez la maison en **Nuit**, « Lumière dimmable sur mouvement » peut continuer avec la luminosité de nuit, « Arrosage Auto » se mettre en pause et « Freecooling » se réveiller.

L'impact d'un mode sur une zone peut faire trois choses à une instance :

- `recipe_toggle` : l'activer ou la désactiver ;
- `recipe_params` : changer ses réglages (la luminosité visée, par exemple) ;
- rien : la laisser telle quelle.

La même instance peut ainsi se comporter autrement le jour, le soir et la nuit, sans que vous en entreteniez trois.

---

## Pour les développeurs { #for-developers }

Pour écrire votre propre recette :

- [Développement de recettes](../technical/recipe-development.md) : écrire une recette, déclarer ses paramètres, utiliser les fonctions fournies
- [Recettes : référence technique](../technical/data-model/recipes.md) (en anglais) : les types complets (`RecipeDefinition`, `RecipeInstance`, `RecipeHelpers`) et le fonctionnement
- [Développement de plugins](../technical/plugin-development.md) : comment les plugins sont empaquetés et distribués
