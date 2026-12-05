# Annexes

Un boîtier Solite est un petit boîtier avec une radio
Zigbee qui automatise seul une annexe : un garage, un atelier, un studio au fond du jardin.
Rattaché à Sowel, il devient une **annexe** : Sowel connaît le boîtier et indique si le lien avec
lui fonctionne.

Le boîtier reste maître de son annexe. Ses appareils, pièces, équipements et recettes se créent et
se modifient sur le boîtier, et ses recettes continuent de tourner quand le lien tombe. Sowel n'y
change rien.

!!! note "Ce qui existe aujourd'hui"
Cette version rattache un boîtier, surveille le lien, montre dans Sowel les pièces, équipements
et appareils du boîtier avec leurs valeurs en direct, et pilote ses équipements depuis Sowel. La
liste de ce qui tourne sur le boîtier arrive dans une version suivante.

Seul un **admin** peut rattacher, modifier ou retirer une annexe.

![La page Annexes avec une annexe connectée](../screenshots/annexes-fr.png)

## Rattacher un boîtier

1. Sur le boîtier : **Réglages > Lien avec Sowel > Rattacher à Sowel**. Le boîtier affiche son
   adresse et un code à 6 chiffres, valable 5 minutes.
2. Dans Sowel : **Administration > Annexes > Ajouter une annexe**.
3. Saisissez l'**adresse** du boîtier (son adresse IP sur votre réseau, `192.168.1.42`, ou son
   nom, `solite-b5a42c`), le **code**, un **nom** pour l'annexe dans Sowel (`Garage`) et la **zone
   parente** sous laquelle iront ses pièces.
4. **Rattacher**. L'annexe affiche **Connexion en cours**, puis **Connectée** en quelques secondes.
   Sur le boîtier, la page du lien indique qu'il est rattaché à votre Sowel.

L'adresse est celle du boîtier : une adresse privée de votre réseau (`10.x`, `172.16.x` à
`172.31.x`, `192.168.x`) ou son nom `solite-xxxxxx`, suivi de `.local` ou `.lan` si votre réseau
en ajoute un. Sowel refuse toute autre adresse.

### Boîtiers trouvés sur le réseau

Quand Sowel entend les boîtiers Solite de votre réseau, le formulaire les liste au-dessus du champ
d'adresse, sous **Sur le réseau**, avec leur nom, leur adresse et leur version. Choisissez-en un :
son adresse remplit le champ ; saisissez le code et le nom comme d'habitude. Un boîtier déjà
rattaché ici indique **Déjà une annexe** ; un boîtier qui se dit rattaché à un Sowel indique
**Rattaché à un Sowel** (détachez-le d'abord sur le boîtier). Ni l'un ni l'autre ne peut être
choisi. Un boîtier reste dans la liste une minute après la dernière fois où il a été entendu.

N'importe quel appareil de votre réseau peut s'annoncer sous le nom d'un boîtier. Si le même nom
apparaît deux fois, à deux adresses, vérifiez sur le boîtier laquelle est la sienne avant de
saisir son code.

Sowel n'entend les boîtiers que si son processus reçoit le multicast de votre réseau (mDNS). Le
`docker-compose.yml` livré avec Sowel le place sur le réseau bridge de Docker, où il n'arrive pas :
la liste reste vide et le formulaire n'affiche rien de plus qu'avant. Le réseau de l'hôte le
permet, avec des changements du fichier compose décrits dans le
[guide de déploiement](../technical/deployment.fr.md#trouver-les-boitiers-solite-sur-le-reseau-spec-230).
Un boîtier apparaît dans la liste dès que son propre logiciel s'annonce sur le réseau, ce qui
arrive avec une version ultérieure de Solite. Saisir l'adresse marche toujours.

En cas de problème, le formulaire le dit :

| Message                                                       | Que faire                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------- |
| Code de rattachement invalide                                 | Vérifiez le code, ou demandez-en un nouveau au boîtier (5 minutes). |
| Le boîtier n'a pas encore de compte                           | Créez d'abord le compte du boîtier, sur le boîtier.                 |
| Le boîtier est déjà rattaché à un Sowel                       | Détachez-le d'abord sur le boîtier.                                 |
| Trop de tentatives, réessayez dans 1 minute                   | Patientez une minute.                                               |
| Le boîtier refuse cette adresse                               | Utilisez son adresse IP plutôt qu'un nom.                           |
| Le boîtier a refusé le nom de la maison ou l'adresse de Sowel | Raccourcissez le nom de la maison (Réglages), puis réessayez.       |
| Le boîtier est en mode sans échec et refuse le rattachement   | Mettez le boîtier à jour, ou redémarrez-le, puis rattachez-le.      |
| Pas de réponse de l'adresse                                   | Vérifiez l'adresse, que le boîtier est allumé et sur votre réseau.  |
| Aucun boîtier Solite ne répond à l'adresse                    | Autre chose répond à cette adresse : vérifiez-la.                   |

Un mauvais code ne vous déconnecte jamais de Sowel.

## L'état du lien

| État               | Signification                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| Connectée          | Sowel et le boîtier se parlent.                                                                              |
| Connexion en cours | Sowel ouvre le lien.                                                                                         |
| Injoignable        | Le boîtier ne répond pas : éteint, débranché, ou à une autre adresse. Sowel réessaie toutes les 10 secondes. |
| Détachée           | Le boîtier a été détaché de son côté, ou réinitialisé. Sowel cesse d'essayer.                                |

Un boîtier éteint passe **Injoignable** en moins d'une minute ; rallumé, il redevient **Connectée**
de lui-même. Le boîtier accepte quatre connexions en direct à la fois, partagées avec ses propres
pages ouvertes : avec quatre pages du boîtier ouvertes, Sowel attend qu'une se ferme.

**Connectée, le boîtier est en mode sans échec** : le lien est établi, mais le boîtier a arrêté
ses automatismes, après des échecs répétés. La carte ajoute « Ses automatismes sont arrêtés.
Ouvrez le boîtier pour en voir la raison. » Le boîtier refuse alors les ordres, avec sa propre
raison. Un boîtier n'entre en mode sans échec et n'en sort qu'en redémarrant : Sowel le relit donc
à chaque ouverture du lien. Un boîtier dont le logiciel est plus ancien ne dit rien de son mode
sans échec : Sowel l'affiche **Connectée**, et seul un ordre le révèle.

Une annexe **Détachée** propose **Rattacher à nouveau** : demandez un nouveau code au boîtier et
saisissez-le. L'annexe reste la même, avec son nom et sa zone parente.

## L'annexe dans Sowel

Une fois rattaché, le boîtier apparaît dans votre arborescence de zones. L'annexe devient une zone
sous la zone parente choisie, avec le nom que vous lui avez donné, et les pièces du boîtier
deviennent ses sous-zones, avec leurs noms, icônes et ordre. Chaque équipement du boîtier est un
équipement de Sowel dans sa pièce, avec le nom et le type du boîtier, et chaque appareil du boîtier
est un appareil de Sowel (intégration **Solite**).

![Une pièce de l'annexe dans Sowel](../screenshots/annex-zone-fr.png)

L'annexe fonctionne alors comme le reste de la maison :

- ses valeurs sont en direct : une lampe allumée sur le boîtier s'affiche allumée dans Sowel en
  moins d'une seconde ;
- la zone parente la compte : ses lumières, volets, présences et températures s'ajoutent aux
  vôtres ;
- ses équipements vont sur le tableau de bord, dans les réglages de vos recettes et dans vos
  modes, et gardent leur historique.

**Le boîtier en est maître.** Une pièce, un équipement ou un appareil de l'annexe porte la marque
**Annexe : Garage**, ses boutons de modification sont masqués, et **Ouvrir le boîtier** mène aux
pages du boîtier, où il se modifie. Une pièce renommée, un équipement ajouté ou supprimé sur le
boîtier se voit dans Sowel en quelques secondes ; un appareil renommé sur le boîtier suit aussi
en quelques secondes (un boîtier dont le logiciel n'annonce pas encore un renommage : le nom suit à la reconnexion suivante). Sowel refuse toute modification de ces éléments, quel que
soit le demandeur : « Géré par l'annexe « Garage » : se modifie sur le boîtier ».

Les réglages Sowel d'un équipement de l'annexe (choix d'historique, confirmation avant un ordre,
profil énergie) restent pour l'instant à leurs valeurs par défaut.

Sowel garde un seul compteur principal et un seul compteur de production pour la maison. Un
compteur principal ou de production du boîtier apparaît dans Sowel comme un simple compteur
d'énergie, et la carte de l'annexe le signale.

**Quand le lien tombe**, rien n'est supprimé. Après une minute sans le boîtier, ses appareils
passent hors ligne, et ses équipements avec eux. Quand le boîtier répond de nouveau, Sowel le
relit : les valeurs actuelles reviennent, et le direct reprend. Ce qui s'est passé pendant la coupure
manque à l'historique de Sowel.

Un boîtier qui vient de redémarrer peut ne pas encore connaître une valeur, l'état d'un relais par
exemple, tant que l'appareil ne l'a pas signalée. Sowel abandonne alors la dernière valeur, peut-être
fausse : la valeur s'affiche vide, et la carte d'une lampe la montre éteinte. L'historique n'en
garde aucun point. La valeur revient au signalement suivant de l'appareil.

La page Intégrations montre une ligne **Solite** tant qu'une annexe est rattachée : elle compte
les appareils des annexes et mène à cette page. Elle n'a pas de réglages.

## Piloter l'annexe { #ordering-the-annex }

Un équipement de l'annexe se pilote depuis Sowel comme les autres : depuis sa carte ou sa page,
par un ordre de zone sur une zone au-dessus (**Tout allumer** sur la zone parente allume vos
lumières et celles de l'annexe), par une recette de Sowel ou par un mode. L'ordre part au boîtier,
qui applique ses propres règles, et la nouvelle valeur revient du boîtier en moins d'une seconde.

- Le boîtier peut refuser un ordre : une valeur fausse, un ordre que l'équipement n'a pas, un
  appareil qui n'a pas répondu, ou le boîtier en mode sans échec. L'ordre échoue alors avec la
  raison donnée par le boîtier, que la carte affiche quelques secondes.
- **Quand le lien est coupé**, un ordre échoue tout de suite avec **Annexe injoignable**, et la
  carte de l'équipement l'indique. Rien n'est gardé pour plus tard : une lampe qui s'allume
  plusieurs minutes après le geste est pire qu'un échec visible. La relance d'un ordre par Sowel
  quand un appareil revient en ligne ne s'applique pas aux ordres d'une annexe.
- Les ordres vers une annexe partent un par un, dans leur ordre d'arrivée. Un ordre qui attend
  son tour plus de 10 secondes échoue sans être envoyé.

## Ce qui tourne sur le boîtier { #what-runs-on-the-box }

Le boîtier fait tourner ses propres recettes et a ses propres modes. Ils continuent quand le lien
avec Sowel est coupé, et ne se règlent que sur le boîtier. Sowel les montre, en lecture seule :

- **Sur une pièce de l'annexe**, le panneau **Comportements** a un groupe **Tourne sur le
  boîtier**, sous les recettes de Sowel : chaque recette du boîtier réglée sur cette pièce, avec
  son nom et son état : **Activée**, **Désactivée**, ou **En erreur** avec la raison donnée par le
  boîtier. Une recette du boîtier qui ne nomme aucune pièce apparaît sur la zone de l'annexe
  elle-même. **Régler sur le boîtier** ouvre le boîtier, où la recette se modifie ; il n'y a pas
  d'interrupteur dans Sowel.
- **Sur la carte de l'annexe**, dans **Administration > Annexes**, **Actif sur le boîtier : Nuit**
  nomme les modes du boîtier qui sont actifs. Rien ne s'affiche quand aucun ne l'est.

![Ce qui tourne sur le boîtier, sur une pièce de l'annexe](../screenshots/annex-runs-on-box-fr.png)

Une recette ajoutée, désactivée ou supprimée sur le boîtier, ou un mode activé là-bas, apparaît
dans Sowel en quelques secondes. Quand le lien est coupé, Sowel montre ce qu'il a lu en dernier.
Sowel apprend qu'une recette est en erreur quand le boîtier le signale : après un redémarrage de
Sowel, l'erreur réapparaît au prochain signalement du boîtier.

Les modes du boîtier ne sont pas dans la page **Modes** de Sowel, et les modes de Sowel ne
changent pas ceux du boîtier : un mode « Nuit » de chaque côté, ce sont deux modes. Une recette de
Sowel peut toujours utiliser les équipements de l'annexe ; elle tourne sur Sowel, comme décrit
plus haut.

## Modifier et retirer

**Modifier** renomme l'annexe, la place sous une autre zone, ou lui donne une nouvelle adresse
(après un changement d'IP par exemple). Un nouveau nom renomme la zone de l'annexe, une nouvelle
zone parente la déplace. Une nouvelle adresse est essayée tout de suite.

**Retirer** sort l'annexe de Sowel et demande au boîtier d'oublier ce Sowel. Ses pièces,
équipements et appareils quittent Sowel avec elle ; les recettes et tuiles du tableau de bord qui
les utilisaient cessent de fonctionner. Un boîtier qui ne répond pas est retiré quand même ; rien
ne change sur le boîtier lui-même.

Une zone sous laquelle se trouve une annexe ne peut pas être supprimée : déplacez d'abord l'annexe.

## Limites

- Jusqu'à 8 annexes.
- Sowel parle au boîtier en HTTP simple, sur votre réseau local uniquement.
- Le jeton de l'annexe fait partie de la sauvegarde de Sowel, comme les identifiants d'une
  intégration. Une sauvegarde restaurée sur un autre Sowel emporte le lien ; ne faites pas tourner
  les deux à la fois.
