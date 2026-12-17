# Solite

Solite est un petit appareil avec une radio Zigbee qui automatise seul une dépendance : un
garage, un atelier, un studio au fond du jardin. Une fois rattaché à Sowel, il est connu de Sowel,
qui indique si le lien avec lui fonctionne.

Solite reste maître de ce qu'il gère. Ses appareils, pièces, équipements et recettes se créent et
se modifient sur Solite, et ses recettes continuent de tourner quand le lien tombe. Sowel n'y
change rien.

Seul un **admin** peut rattacher, modifier ou retirer un Solite.

![La page Lien avec Solite avec un Solite connecté](../screenshots/annexes-fr.png)

## Rattacher un Solite

1. Sur Solite : **Réglages > Lien avec Sowel > Rattacher à Sowel**. Solite affiche son adresse et
   un code d'appairage à 6 chiffres, valable 5 minutes.
2. Dans Sowel : **Administration > Solite > Rattacher un Solite**.
3. Saisissez l'**adresse** du Solite (son adresse IP sur votre réseau, `192.168.1.42`, ou son
   nom, `solite-b5a42c`), le **code d'appairage**, un **nom** pour lui dans Sowel (`Garage`) et la
   **zone parente** sous laquelle iront ses pièces.
4. **Rattacher**. Le Solite affiche **Connexion en cours**, puis **Connecté** en quelques
   secondes. Sur Solite, la carte **Lien avec Sowel** indique qu'il est rattaché à votre Sowel.

L'adresse est celle du Solite : une adresse privée de votre réseau (`10.x`, `172.16.x` à
`172.31.x`, `192.168.x`) ou son nom `solite-xxxxxx`, suivi de `.local` ou `.lan` si votre réseau
en ajoute un. Sowel refuse toute autre adresse.

### Solite trouvés sur le réseau

Quand Sowel entend les Solite de votre réseau, le formulaire les liste au-dessus du champ
d'adresse, sous **Sur le réseau**, avec leur nom, leur adresse et leur version. Choisissez-en un :
son adresse remplit le champ ; saisissez le code et le nom comme d'habitude. Un Solite déjà
rattaché ici indique **Déjà rattaché ici** ; un Solite qui se dit rattaché à un Sowel indique
**Rattaché à un Sowel** (détachez-le d'abord sur Solite). Ni l'un ni l'autre ne peut être choisi.
Un Solite reste dans la liste une minute après la dernière fois où il a été entendu.

N'importe quel appareil de votre réseau peut s'annoncer sous le nom d'un Solite. Si le même nom
apparaît deux fois, à deux adresses, vérifiez sur Solite laquelle est la sienne avant de saisir
son code.

Sowel n'entend les Solite que si son processus reçoit le multicast de votre réseau (mDNS). Le
`docker-compose.yml` livré avec Sowel le place sur le réseau bridge de Docker, où il n'arrive pas :
la liste reste vide et le formulaire n'affiche rien de plus qu'avant. Le réseau de l'hôte le
permet, avec des changements du fichier compose décrits dans le
[guide de déploiement](../technical/deployment.fr.md#trouver-solite-sur-le-reseau-spec-230).
Un Solite apparaît dans la liste dès que son propre logiciel s'annonce sur le réseau, ce qui
arrive avec une version ultérieure de Solite. Saisir l'adresse marche toujours.

En cas de problème, le formulaire le dit :

| Message                                                   | Que faire                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------- |
| Code d'appairage invalide                                 | Vérifiez le code, ou demandez-en un nouveau à Solite (5 minutes). |
| Solite n'a pas encore de compte                           | Créez d'abord le compte de Solite, sur Solite.                    |
| Ce Solite est déjà rattaché à un Sowel                    | Détachez-le d'abord sur Solite.                                   |
| Trop de tentatives, réessayez dans 1 minute               | Patientez une minute.                                             |
| Solite refuse cette adresse                               | Utilisez son adresse IP plutôt qu'un nom.                         |
| Solite a refusé le nom de la maison ou l'adresse de Sowel | Raccourcissez le nom de la maison (Réglages), puis réessayez.     |
| Solite est en mode sans échec et refuse le rattachement   | Mettez Solite à jour, ou redémarrez-le, puis rattachez-le.        |
| Pas de réponse de l'adresse                               | Vérifiez l'adresse, que Solite est allumé et sur votre réseau.    |
| Aucun Solite ne répond à l'adresse                        | Autre chose répond à cette adresse : vérifiez-la.                 |

Un mauvais code ne vous déconnecte jamais de Sowel.

## L'état du lien

| État               | Signification                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| Connecté           | Sowel et Solite se parlent.                                                                              |
| Connexion en cours | Sowel ouvre le lien.                                                                                     |
| Injoignable        | Solite ne répond pas : éteint, débranché, ou à une autre adresse. Sowel réessaie toutes les 10 secondes. |
| Détaché            | Solite a été détaché de son côté, ou réinitialisé. Sowel cesse d'essayer.                                |

Un Solite éteint passe **Injoignable** en moins d'une minute ; rallumé, il redevient **Connecté**
de lui-même. Solite accepte quatre connexions en direct à la fois, partagées avec ses propres
pages ouvertes : avec quatre pages de Solite ouvertes, Sowel attend qu'une se ferme.

**Connecté, Solite est en mode sans échec** : le lien est établi, mais Solite a arrêté ses
automatismes, après des échecs répétés. La carte ajoute « Ses automatismes sont arrêtés. Ouvrez
Solite pour en voir la raison. » Solite refuse alors les ordres, avec sa propre raison. Solite
n'entre en mode sans échec et n'en sort qu'en redémarrant : Sowel le relit donc à chaque
ouverture du lien. Un Solite dont le logiciel est plus ancien ne dit rien de son mode sans échec :
Sowel l'affiche **Connecté**, et seul un ordre le révèle.

Un Solite **Détaché** propose **Rattacher à nouveau** : demandez un nouveau code à Solite et
saisissez-le. Le Solite reste le même dans Sowel, avec son nom et sa zone parente.

## Solite dans Sowel

Une fois rattaché, Solite apparaît dans votre arborescence de zones. Il devient une zone sous la
zone parente choisie, avec le nom que vous lui avez donné, et ses pièces deviennent des sous-zones
de cette zone, avec leurs noms, icônes et ordre. Chaque équipement de Solite est un équipement de
Sowel dans sa pièce, avec le nom et le type donnés sur Solite, et chaque appareil de Solite est un
appareil de Sowel (intégration **Solite**).

![Une pièce d'un Solite dans Sowel](../screenshots/annex-zone-fr.png)

Le Solite fonctionne alors comme le reste de la maison :

- ses valeurs sont en direct : une lampe allumée sur Solite s'affiche allumée dans Sowel en
  moins d'une seconde ;
- la zone parente le compte : ses lumières, volets, présences et températures s'ajoutent aux
  vôtres ;
- ses équipements vont sur le tableau de bord, dans les réglages de vos recettes et dans vos
  modes, et gardent leur historique.

**Solite en est maître.** Une pièce, un équipement ou un appareil d'un Solite porte la marque
**Solite : Garage**, ses boutons de modification sont masqués, et **Ouvrir Solite** mène aux
pages de Solite, où il se modifie. Une pièce renommée, un équipement ajouté ou supprimé sur
Solite se voit dans Sowel en quelques secondes ; un appareil renommé sur Solite suit aussi en
quelques secondes (un Solite dont le logiciel n'annonce pas encore un renommage : le nom suit à la
reconnexion suivante). Sowel refuse toute modification de ces éléments, quel que soit le
demandeur : « Géré par le Solite « Garage » : se modifie sur Solite ».

**Assistants vocaux.** Les lampes, prises, volets, stores et portails d'un Solite peuvent être
exposés aux assistants vocaux depuis Sowel, comme vos propres équipements, même si leurs autres
champs sont en lecture seule ici. Le choix appartient à Sowel, et l'ordre arrive au Solite comme
le ferait un appui sur sa tuile. Voir [Assistants vocaux](voice-assistants.fr.md).

Les réglages Sowel d'un équipement d'un Solite (choix d'historique, confirmation avant un ordre,
profil énergie) restent pour l'instant à leurs valeurs par défaut.

Sowel garde un seul compteur principal et un seul compteur de production pour la maison. Un
compteur principal ou de production de Solite apparaît dans Sowel comme un simple compteur
d'énergie, et la carte du Solite le signale.

**Quand le lien tombe**, rien n'est supprimé. Après une minute sans Solite, ses appareils
passent hors ligne, et ses équipements avec eux. Quand Solite répond de nouveau, Sowel le relit :
les valeurs actuelles reviennent, et le direct reprend. Ce qui s'est passé pendant la coupure
manque à l'historique de Sowel.

Un Solite qui vient de redémarrer peut ne pas encore connaître une valeur, l'état d'un relais par
exemple, tant que l'appareil ne l'a pas signalée. Sowel abandonne alors la dernière valeur,
peut-être fausse : la valeur s'affiche vide, et la carte d'une lampe la montre éteinte.
L'historique n'en garde aucun point. La valeur revient au signalement suivant de l'appareil.

La page Intégrations montre une ligne **Solite** tant qu'un Solite est rattaché : elle compte les
appareils des Solite rattachés et mène à cette page (**Voir le lien avec Solite**). Elle n'a pas
de réglages.

## Piloter les équipements d'un Solite { #ordering-the-annex }

Un équipement d'un Solite se pilote depuis Sowel comme les autres : depuis sa carte ou sa page,
par un ordre de zone sur une zone au-dessus (**Tout allumer** sur la zone parente allume vos
lumières et celles du Solite), par une recette de Sowel ou par un mode. L'ordre part à Solite,
qui applique ses propres règles, et la nouvelle valeur revient de Solite en moins d'une seconde.

- Solite peut refuser un ordre : une valeur fausse, un ordre que l'équipement n'a pas, un
  appareil qui n'a pas répondu, ou Solite en mode sans échec. L'ordre échoue alors avec la
  raison donnée par Solite, que la carte affiche quelques secondes.
- **Quand le lien est coupé**, un ordre échoue tout de suite avec **Solite injoignable**, et la
  carte de l'équipement l'indique. Rien n'est gardé pour plus tard : une lampe qui s'allume
  plusieurs minutes après le geste est pire qu'un échec visible. La relance d'un ordre par Sowel
  quand un appareil revient en ligne ne s'applique pas aux ordres d'un Solite.
- Les ordres vers un Solite partent un par un, dans leur ordre d'arrivée. Un ordre qui attend
  son tour plus de 10 secondes échoue sans être envoyé.

## Ce qui tourne sur Solite { #what-runs-on-the-box }

Solite fait tourner ses propres recettes et a ses propres modes. Ils continuent quand le lien
avec Sowel est coupé, et ne se règlent que sur Solite. Sowel les montre, en lecture seule :

- **Sur une pièce d'un Solite**, le panneau **Comportements** a un groupe **Tourne sur Solite**,
  sous les recettes de Sowel : chaque recette de Solite réglée sur cette pièce, avec son nom et
  son état : **Activée**, **Désactivée**, ou **En erreur** avec la raison donnée par Solite.
  Pendant que le minuteur d'une recette tourne (une lumière sur présence qui s'éteint après un
  délai), la ligne affiche le compte à rebours, comme sur Solite. Une
  recette de Solite qui ne nomme aucune pièce apparaît sur la zone du Solite elle-même.
  **Régler sur Solite** ouvre Solite, où la recette se modifie ; il n'y a pas d'interrupteur dans
  Sowel.
- **Sur la carte du Solite**, dans **Administration > Solite**, **Actif sur Solite : Nuit** nomme
  les modes de Solite qui sont actifs. Rien ne s'affiche quand aucun ne l'est.

![Ce qui tourne sur Solite, sur une pièce d'un Solite](../screenshots/annex-runs-on-box-fr.png)

Une recette ajoutée, désactivée ou supprimée sur Solite, ou un mode activé là-bas, apparaît dans
Sowel en quelques secondes. Quand le lien est coupé, Sowel montre ce qu'il a lu en dernier. Sowel
apprend qu'une recette est en erreur quand Solite le signale : après un redémarrage de Sowel,
l'erreur réapparaît au prochain signalement de Solite.

Les modes de Solite ne sont pas dans la page **Modes** de Sowel, et les modes de Sowel ne
changent pas ceux de Solite : un mode « Nuit » de chaque côté, ce sont deux modes. Une recette de
Sowel peut toujours utiliser les équipements d'un Solite ; elle tourne sur Sowel, comme décrit
plus haut.

## Mises à jour { #updates }

Sowel montre ce qu'un Solite a à mettre à jour, comme il montre ses propres mises à jour. Il le lit
sur Solite à l'ouverture du lien puis toutes les heures, et tout de suite quand Solite annonce une
nouvelle version.

- **Sur la carte du Solite** : « Mise à jour disponible : 0.13.0 » pour son logiciel, « 2 recettes
  à mettre à jour » pour ses recettes, et **Mettre à jour sur Solite**, qui ouvre la page Version de
  Solite (ou sa page Plugins quand seules des recettes sont concernées).
- **Dans le menu** : un point sur **Solite** (et sur **Administration**).
- **Dans la barre du haut** : la pastille des mises à jour les compte, et sa liste montre chacune
  avec le badge **Solite** ou **Recette Solite** et un lien **Sur Solite**.

La mise à jour elle-même se fait sur Solite : Sowel n'y installe rien. Sowel ne sait que ce que
Solite sait : Solite cherche seul ses nouvelles versions et celles de ses recettes (sa vérification
automatique, dans Réglages > Version sur Solite). Seul un admin voit ces mises à jour.

## Modifier et retirer

**Modifier** renomme le Solite dans Sowel, le place sous une autre zone, ou lui donne une
nouvelle adresse (après un changement d'IP par exemple). Un nouveau nom renomme la zone du
Solite, une nouvelle zone parente la déplace. Une nouvelle adresse est essayée tout de suite.

**Retirer** sort le Solite de Sowel et demande à Solite d'oublier ce Sowel. Ses pièces,
équipements et appareils quittent Sowel avec lui ; les recettes et tuiles du tableau de bord qui
les utilisaient cessent de fonctionner. Un Solite qui ne répond pas est retiré quand même ; rien
ne change sur Solite lui-même.

Une zone sous laquelle se trouve un Solite ne peut pas être supprimée : déplacez d'abord le
Solite.

## Limites

- Jusqu'à 8 Solite.
- Sowel parle à Solite en HTTP simple, sur votre réseau local uniquement.
- Le jeton du Solite fait partie de la sauvegarde de Sowel, comme les identifiants d'une
  intégration. Une sauvegarde restaurée sur un autre Sowel emporte le lien ; ne faites pas tourner
  les deux à la fois.
