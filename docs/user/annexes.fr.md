# Annexes

Un boîtier Solite est un petit boîtier avec une radio
Zigbee qui automatise seul une annexe : un garage, un atelier, un studio au fond du jardin.
Rattaché à Sowel, il devient une **annexe** : Sowel connaît le boîtier et indique si le lien avec
lui fonctionne.

Le boîtier reste maître de son annexe. Ses appareils, pièces, équipements et recettes se créent et
se modifient sur le boîtier, et ses recettes continuent de tourner quand le lien tombe. Sowel n'y
change rien.

!!! note "Ce qui existe aujourd'hui"
Cette version rattache un boîtier et surveille le lien. L'affichage des pièces et équipements
du boîtier dans Sowel, leur pilotage et la liste de ce qui tourne sur le boîtier arrivent dans
les versions suivantes.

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

En cas de problème, le formulaire le dit :

| Message                                     | Que faire                                                           |
| ------------------------------------------- | ------------------------------------------------------------------- |
| Code de rattachement invalide               | Vérifiez le code, ou demandez-en un nouveau au boîtier (5 minutes). |
| Le boîtier n'a pas encore de compte         | Créez d'abord le compte du boîtier, sur le boîtier.                 |
| Le boîtier est déjà rattaché à un Sowel     | Détachez-le d'abord sur le boîtier.                                 |
| Trop de tentatives, réessayez dans 1 minute | Patientez une minute.                                               |
| Le boîtier refuse cette adresse             | Utilisez son adresse IP plutôt qu'un nom.                           |
| Pas de réponse de l'adresse                 | Vérifiez l'adresse, que le boîtier est allumé et sur votre réseau.  |
| Aucun boîtier Solite ne répond à l'adresse  | Autre chose répond à cette adresse : vérifiez-la.                   |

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

Une annexe **Détachée** propose **Rattacher à nouveau** : demandez un nouveau code au boîtier et
saisissez-le. L'annexe reste la même, avec son nom et sa zone parente.

## Modifier et retirer

**Modifier** renomme l'annexe, la place sous une autre zone, ou lui donne une nouvelle adresse
(après un changement d'IP par exemple). Une nouvelle adresse est essayée aussitôt.

**Retirer** sort l'annexe de Sowel et demande au boîtier d'oublier ce Sowel. Un boîtier qui ne
répond pas est retiré quand même ; rien ne change sur le boîtier lui-même.

Une zone sous laquelle se trouve une annexe ne peut pas être supprimée : déplacez d'abord l'annexe.

## Limites

- Jusqu'à 8 annexes.
- Sowel parle au boîtier en HTTP simple, sur votre réseau local uniquement.
- Le jeton de l'annexe fait partie de la sauvegarde de Sowel, comme les identifiants d'une
  intégration. Une sauvegarde restaurée sur un autre Sowel emporte le lien ; ne faites pas tourner
  les deux à la fois.
