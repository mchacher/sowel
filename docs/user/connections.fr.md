# Connexions

Tout ce avec quoi Sowel communique se trouve dans **Administration > Connexions** (admin uniquement). La page a deux parties :

- Une **intégration** apporte les appareils d'une marque ou d'une technologie : Zigbee, Shelly, Netatmo, votre climatisation. C'est ce que vous ajoutez, réglez et retirez.
- Un **service** est un programme dont certaines intégrations ont besoin, un broker MQTT par exemple. Sowel l'installe avec la première intégration qui le demande, et le fait tourner. Voir [Services](services.md).

![La page Connexions](../screenshots/connections-fr.png)

Chaque ligne donne son état : **Connecté** ou **En marche** quand tout va bien, sinon ce qui ne va pas. Ce qui demande votre attention passe en premier, avec le bouton qui règle le problème : **Reconnecter**, **Réessayer**, **Reprendre**.

Le bouton **⋯** au bout de la ligne ouvre les autres actions :

- pour une intégration : l'actualiser, la redémarrer, la mettre en pause ;
- pour un service : ouvrir son interface, voir son journal, le redémarrer, l'arrêter. Avant d'arrêter un service utilisé, Sowel dit quelles intégrations seront coupées.

Le reste de la ligne ouvre la page de l'intégration ou du service.

---

## Ajouter une intégration

1. Dans **Administration > Connexions**, choisissez **Ajouter**.
2. Tapez une marque ou un type d'appareil, puis choisissez l'intégration. La liste dit ce qu'il faut avoir, un compte chez le fabricant ou une clé USB par exemple.
3. Remplissez ce qui est demandé, puis choisissez **Ajouter**. Les autres réglages ont une bonne valeur par défaut et sont repliés.

Vous pouvez quitter la page pendant l'installation, Sowel continue. Si elle s'arrête sur un problème, la page en donne la raison. **Réessayer** reprend à partir de là, et ce qui est déjà fait est gardé.

Les intégrations personnelles ou communautaires demandent d'abord une confirmation : voir [Plugins](plugins.md#trust-levels).

### Quand elle a besoin d'un service

Le formulaire a alors une partie **Services nécessaires**. Pour chacun :

- **L'installer sur cette machine** : Sowel l'installe et y relie l'intégration. Il lui faut l'accès à [Docker](services.md#avant-de-commencer).
- **J'en ai déjà un ailleurs** : saisissez son adresse. Sowel l'essaie avant d'enregistrer quoi que ce soit.
- Si le service est déjà là, rien n'est demandé.

Le Zigbee, par exemple, a besoin de Zigbee2MQTT, qui a lui-même besoin d'un broker. Les deux sont dans le même formulaire : choisissez votre clé, puis **Ajouter**.

![Ajouter le Zigbee et ses services](../screenshots/connections-add-fr.png)

!!! tip "Le canal Zigbee se choisit une fois"

    Il est dans les **Réglages avancés**, 11 par défaut. Changez-le avant d'appairer : ensuite, certains appareils peuvent être à réappairer.

### Quand il faut se connecter chez le fabricant

Certaines intégrations vous envoient sur le site du fabricant pour autoriser l'accès. Vous revenez ensuite sur la page de l'intégration. Quand l'autorisation expire, la page le dit et **Reconnecter** la renouvelle. Pour relier un autre compte, choisissez **Reconnecter le compte** en bas de la page.

---

## Ensuite, les appareils

Sur la page de l'intégration, choisissez **Ajouter un appareil**. Ce que demande le panneau dépend de l'intégration :

- **Zigbee** : Sowel cherche les nouveaux appareils tant que le panneau est ouvert, quatre minutes à la fois. Mettez l'appareil en mode appairage. Si vous avez plusieurs clés Zigbee, choisissez d'abord le réseau. Si l'intégration est antérieure à la version 2.13, il faut ouvrir Zigbee2MQTT et y autoriser les nouveaux appareils : le panneau le dit.
- **Appareils qui se connectent eux-mêmes au broker** (Tasmota, Shelly) : le panneau donne l'adresse, le port, l'identifiant et le mot de passe à recopier sur l'appareil. Si l'adresse de cette machine change, **Changer l'adresse** la corrige au même endroit.
- **Comptes** : ajoutez-le d'abord dans l'application du fabricant, puis choisissez **Relire la liste**.

Quand il arrive, donnez-lui un nom et une pièce. Sowel propose ce à quoi il peut servir et crée l'[équipement](equipments.md). Avec **Plus tard**, il reste dans [Appareils](devices.md) et le panneau le proposera à nouveau.

Quelques intégrations n'ont pas ce bouton : leurs appareils se trouvent tout seuls, ou se saisissent dans les réglages.

---

## La page d'une intégration

Choisissez une intégration pour ouvrir sa page.

- **Réglages**, avec **Modifier**. Les réglages d'un service que cette intégration est seule à utiliser y sont aussi, comme la clé et le canal Zigbee. Laissez un mot de passe vide pour garder celui en place.
- **Services utilisés**, avec **Changer** pour passer par un autre. Une intégration qui en accepte plusieurs, comme deux réseaux Zigbee, peut **en utiliser aussi un autre**, ou ne plus utiliser l'un d'eux. Ses appareils restent alors dans Sowel, hors ligne, et fonctionnent de nouveau dès que vous le réutilisez.
- **Mettre en pause** garde l'intégration et ses réglages, et Sowel ne lit plus ses appareils. **Reprendre** la relance.
- **Mettre à jour**, quand une version est disponible, ici ou depuis la liste. Les réglages, les appareils et l'historique sont gardés. **Voir les nouveautés** dit ce que la version apporte. Si la mise à jour échoue, la version d'avant reste en place et la page dit pourquoi. S'il y en a plusieurs, services compris, le bandeau au-dessus de la liste fait toutes les mises à jour.

Ouvrir la page Connexions cherche les nouvelles versions, au plus une fois toutes les dix minutes. La ligne sous le titre dit quand la recherche a été faite, et **Rafraîchir** la refait tout de suite. Ce qui peut être mis à jour s'affiche en rouge, dans un bandeau au-dessus de la liste et sur sa ligne.

### Changer de service

Vous utilisiez un broker sur un NAS et voulez passer à celui que Sowel fait tourner :

1. Ouvrez une des intégrations qui l'utilisent. À côté du broker, choisissez **Changer**.
2. Choisissez le nouveau. La case **Changer aussi pour …** déplace les autres intégrations en même temps.
3. Choisissez **Changer**. Si quelque chose échoue en route, Sowel dit ce qui a été déplacé et ce qui ne l'a pas été.

Zigbee2MQTT change avec l'intégration Zigbee, car les deux doivent passer par le même broker.

!!! note "Les appareils doivent suivre"

    Les appareils Tasmota ou Shelly envoient encore à l'ancienne adresse. Sowel ne peut pas la changer à leur place : il donne les nouvelles valeurs à recopier sur chaque appareil.

---

## Quand quelque chose ne va pas

L'intégration passe en haut de la liste avec la raison, et sa page a le bouton qui règle le problème quand il en existe un.

| Ce que dit la liste       | Que faire                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Attend …**              | Le service par lequel elle passe s'est arrêté. Le message en haut de la liste permet de le relancer.  |
| **Il manque …**           | Un service nécessaire n'est pas là. Ouvrez l'intégration, puis **Terminer l'installation**.           |
| **Zigbee2MQTT …**         | Son propre service s'est arrêté, ou sa clé n'est plus branchée. Sa page permet de le relancer.        |
| **À terminer**            | Il manque encore des réglages.                                                                        |
| **Compte à relier**       | Ouvrez l'intégration, puis **Se connecter**.                                                          |
| **Compte à reconnecter**  | Ouvrez l'intégration, puis **Se connecter**.                                                          |
| **Pas de connexion**      | La page donne la raison transmise par l'intégration. Vérifiez les réglages, puis **Réessayer**.       |
| **Sans nouvelles depuis** | Aucun de ses appareils n'a répondu depuis plus de deux jours. Vérifiez qu'ils sont allumés et reliés. |

---

## Retirer une intégration

**Retirer**, en bas de sa page. Ses appareils restent dans Sowel, sans nouvelles, et reprennent si vous ajoutez de nouveau la même intégration.

Si des services ne servent plus à rien, Sowel propose de les retirer aussi. Leurs données sont gardées : une réinstallation proposera de les reprendre, et vos appareils Zigbee ne seront pas à réappairer.
