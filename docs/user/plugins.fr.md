# Plugins

Un **plugin** est le paquet dans lequel arrive une intégration ou une recette. Un Sowel neuf n'en a aucun : vous ajoutez les intégrations dont vous avez besoin depuis **Administration > Connexions**, et les recettes depuis **Administration > Recettes**. Voir [Connexions](connections.md) et [Recettes](recipes.md).

Cette page explique d'où vient ce code.

---

## Niveaux de confiance { #trust-levels }

Chaque entrée du store appartient à l'un des trois niveaux de confiance, pour que vous sachiez toujours quel code vous vous apprêtez à exécuter :

| Niveau            | Badge              | Qui le publie                    | Ce que Sowel vérifie                                                                                  |
| ----------------- | ------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Officiel**      | aucun              | Le mainteneur de Sowel           | Empreinte d'intégrité épinglée dans le catalogue officiel, code maintenu avec Sowel                   |
| **Communautaire** | **Community** gris | Un développeur tiers             | Empreinte d'intégrité épinglée dans le catalogue officiel ; le code lui-même n'est pas revu par Sowel |
| **Personnel**     | **Perso** bleu     | Vous (vos propres dépôts GitHub) | Empreinte que vous approuvez vous-même à l'installation, puis épinglée (voir plus bas)                |

Installer un plugin communautaire demande une confirmation unique. Installer ou mettre à jour un plugin personnel demande toujours une confirmation, en montrant exactement ce que vous allez exécuter.

---

## Sources personnelles

Les sources personnelles permettent d'installer **vos propres plugins et recettes** sans les publier au catalogue officiel. Usages typiques : une recette écrite pour votre propre maison, ou l'essai d'un plugin que vous développez avant de le partager.

### Prérequis

Une source personnelle est un **dépôt GitHub public** qui a au moins une release avec un asset `sowel-*.tar.gz` : le packaging standard des plugins Sowel. Si vous écrivez votre première recette, le [guide de développement de recettes](../technical/recipe-development.fr.md) explique comment produire exactement cela.

### Ajouter une source

1. Dans **Administration > Connexions**, choisissez **Ajouter** et descendez jusqu'à **Sources personnelles**, tout en bas.
2. Saisissez le dépôt au format `owner/repo` (par exemple `jdoe/sowel-recipe-ma-recette`) et cliquez sur **Ajouter**.
3. La source apparaît dans la liste avec la version de sa dernière release. Si le dépôt n'a pas encore de release, elle est conservée avec la mention « pas encore de release » et devient installable dès que vous en publiez une. GitHub répond la même chose pour un nom mal saisi ou un dépôt privé : vérifiez aussi le nom. « Pas de paquet dans la dernière release » veut dire qu'il manque le fichier `sowel-*.tar.gz` à la release. « Vérification impossible, réessayez plus tard » ne dit rien de votre dépôt : GitHub n'a pas répondu, ou a refusé parce que votre maison lui a envoyé trop de demandes (60 par heure sans compte, tous appareils confondus). Sowel redemande de lui-même après 10 minutes, dès qu'une page a besoin de la version.

L'intégration apparaît alors dans la liste avec le badge bleu **Perso**. Une recette, dont le nom de dépôt commence par `sowel-recipe-`, apparaît plutôt dans le catalogue de la page **Recettes**. Cette page a la même partie **Sources personnelles**.

### Installer : la confirmation par empreinte

Quand vous cliquez sur **Installer** pour un plugin personnel, Sowel télécharge la release, calcule son **empreinte SHA256**, et l'affiche dans une boîte de confirmation avec le dépôt et la version.

- Confirmer installe exactement le contenu correspondant à cette empreinte et l'**épingle**. Si le fichier change un jour derrière la même version, Sowel le refuse.
- Chaque **mise à jour** ultérieure réaffiche la même boîte avec la nouvelle version et la nouvelle empreinte, parce que le contenu a changé depuis votre dernière validation. Rien ne se met à jour dans votre dos.
- La boîte s'affiche **là où vous lancez la mise à jour** : la page de l'intégration, ou le panneau de mises à jour de la barre du haut. Le badge **Perso** y figure aussi, pour que l'étape supplémentaire ne soit pas une surprise.

!!! warning "Vous faites confiance au propriétaire du dépôt"

    Personne ne relit le code d'un plugin personnel. Il s'exécute avec les mêmes privilèges que Sowel lui-même. N'ajoutez que des dépôts que vous possédez ou en qui vous avez pleinement confiance : l'empreinte garantit que _ce que_ vous installez ne change jamais silencieusement, pas que le code est sûr.

### Retirer une source

Retirer une source ne désinstalle **pas** les plugins déjà installés depuis celle-ci : ils continuent de fonctionner. Cela bloque seulement les installations et mises à jour futures depuis ce dépôt. Ré-ajouter la source plus tard rétablit les mises à jour.

### Renommer un dépôt

Renommer, c'est désinstaller puis réinstaller, jamais mettre à jour.

GitHub redirige l'ancien nom, et c'est cette redirection qui rend le piège silencieux : le paquet installé sous l'ancien identifiant continue de trouver des releases, donc il continue d'annoncer une mise à jour. Cette mise à jour ne pourra jamais s'installer — la liste des sources porte désormais le nouveau nom, et Sowel refuse de mettre à jour un paquet dont il ne détient plus la source. Il le dit sur la ligne du paquet.

Donc : ajoutez la source renommée, installez-la, puis désinstallez l'ancien paquet. Les instances de recette ne suivent pas — recréez-les, et réépinglez la nouvelle instance si une tuile de l'Accueil pointait sur l'ancienne.

---

## Pour les auteurs de plugins et de recettes

Envie d'en construire un ? Les guides techniques couvrent tout le parcours, du squelette à la publication :

- [Développement de recettes](../technical/recipe-development.fr.md) : modèles d'automatisation
- [Développement de plugins](../technical/plugin-development.fr.md) : intégrations d'appareils, packaging et releases

Quand votre plugin mérite d'être partagé au-delà de chez vous, le niveau communautaire est l'étape suivante : une entrée au catalogue officiel, pour que n'importe quel utilisateur Sowel puisse l'installer depuis le store.
