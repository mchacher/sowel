# Assistants vocaux (Matter)

Sowel peut faire office de **pont Matter** sur votre réseau local. Une fois appairé, un assistant
vocal qui parle Matter, comme Alexa, liste les équipements que vous avez choisis et les pilote :
« Alexa, allume la lampe de la chambre ». Tout reste sur votre réseau : pas de compte dans le
cloud, pas de boîtier passerelle, pas de Home Assistant.

!!! note "Désactivé par défaut"
Tant que vous ne l'activez pas, le pont n'écoute rien et n'annonce rien. Seul un **admin**
peut le configurer.

## Ce qui peut être exposé

| Type d'équipement | Ce que l'assistant peut faire                                 |
| ----------------- | ------------------------------------------------------------- |
| Lampe (On/Off)    | Allumer, éteindre                                             |
| Prise ou relais   | Allumer, éteindre                                             |
| Volet, store      | Ouvrir, fermer, arrêter, et régler une position s'il en a une |
| Portail           | Ouvrir et fermer (voir [le portail](#le-portail))             |

Les équipements d'un [Solite](annexes.md) rattaché, des mêmes types, peuvent l'être aussi. Les
lampes variables ou colorées, les thermostats, les radiateurs, les capteurs et les portes ne sont
pas exposés.

Chaque commande de l'assistant arrive à l'équipement comme un **ordre explicite**, le même que
celui de la tuile du tableau de bord : `ON`, `OFF`, `OPEN`, `CLOSE`, `STOP` ou une position. Sowel
n'envoie jamais de bascule pour le compte d'un assistant : « allume » dit deux fois laisse la lampe
allumée.

## Installer

Le pont s'annonce par DNS multicast, qui ne traverse pas le réseau Docker par défaut. Sous Linux,
lancez Sowel sur le **réseau de l'hôte** :

1. Dans votre `docker-compose.yml`, activez `network_mode: host` (le fichier fourni le contient,
   en commentaire). L'état d'appairage n'a pas besoin de volume à lui : il est dans le volume
   `data`. Avec le
   réseau de l'hôte, `ports:` ne s'applique plus et les autres conteneurs s'atteignent sur
   `localhost` ; les commentaires du fichier disent quoi changer pour InfluxDB.
2. Sur le pare-feu de l'hôte, autorisez **UDP 5540** (Matter) et **UDP 5353** (mDNS) depuis le
   **réseau local uniquement**. Jamais depuis Internet ni depuis un wifi invités.
3. IPv6 doit être actif sur l'hôte. L'adresse lien-local suffit, aucune IPv6 publique n'est
   nécessaire.
4. L'assistant vocal doit être sur le même réseau que Sowel.

Le port est `5540`, sauf si la variable d'environnement `SOWEL_MATTER_PORT` en dit autrement, et
l'état est dans un dossier `matter` du dossier de données de Sowel (`/app/data/matter` sous Docker), sauf si `SOWEL_MATTER_STORAGE` en dit autrement.

## Mettre en place

1. Ouvrez **Administration > Matter** et activez **Pont Matter**. La page affiche un QR code et un
   code d'appairage manuel.
2. Sur chaque équipement à exposer, ouvrez sa page, **Configuration > Assistants vocaux
   (Matter)**, activez, donnez éventuellement un **nom vocal**, puis enregistrez. Les équipements
   sont **masqués par défaut**.
3. Dans l'application Alexa : **Appareils > + > Ajouter un appareil > Matter**. Scannez le QR code
   ou saisissez le code manuel. Acceptez l'avertissement « appareil non certifié » : le pont n'est
   pas un produit certifié, ce n'est pas un défaut.
4. Alexa liste les équipements exposés. Demandez-les à la voix.

La page **Matter** montre ensuite avec qui le pont est appairé et la liste des équipements
exposés, avec leur nom vocal et s'ils répondent. Cette liste est en lecture seule : chaque nom mène
à la page de l'équipement, où se trouve le réglage. On peut exposer un équipement pendant que le
pont est éteint : la page dit qu'il apparaîtra une fois le pont activé.

## Noms vocaux

Le nom vocal est ce que l'assistant entend. Laissé vide, c'est le nom de l'équipement.

- Il fait au plus **32 octets**, une lettre accentuée comptant pour deux. Un nom plus long est
  refusé à l'enregistrement.
- Deux équipements exposés ne peuvent pas porter le même nom, quelles que soient les majuscules et
  les accents : l'assistant ne saurait pas lequel piloter. Le formulaire nomme l'autre équipement.
- Renommer un équipement dans Sowel met à jour son nom pour le pont sans créer de doublon chez
  l'assistant. Alexa garde souvent le nom appris à l'appairage : renommez-le dans l'application
  (**l'appareil > Paramètres > Modifier le nom**).

## Le portail

Un portail n'a qu'un bouton : une commande vocale ne saurait pas ce qu'il fait sans regarder le
portail. Sowel n'envoie donc l'impulsion que si elle correspond à l'**état connu** du portail :
« ouvre » sur un portail fermé, « ferme » sur un portail ouvert, et rien quand le portail est déjà
où vous l'avez demandé. Un portail dont l'état est inconnu refuse la commande. Après une
impulsion, qu'elle vienne d'une commande vocale ou d'ailleurs dans Sowel (une tuile, une recette),
le portail refuse toute autre commande vocale pendant 60 secondes : il est encore en route, et une
seconde impulsion l'inverserait.

!!! warning "Toute personne entendue peut l'ouvrir"
Un visiteur, ou la télévision, peut dire « ouvre le portail ». Matter n'a pas de code parlé.
Activez la **Confirmation avant action** sur le portail (sa **Configuration**) : l'ouverture à la
voix est alors refusée, la fermeture reste possible. La ligne vocale du portail vous avertit tant
qu'elle est désactivée.

## Réinitialiser l'appairage

**Réinitialiser l'appairage** sur la page Matter oublie tous les assistants appairés et tire un
nouveau code. Les assistants perdent le pont et ses équipements ; vos réglages d'exposition sont
conservés. À faire quand un appairage est bloqué, ou pour révoquer un contrôleur.

L'état Matter **ne fait pas partie des sauvegardes** : après une restauration sur un autre hôte,
appairez de nouveau.

## Quand Alexa ne trouve pas le pont

- Sowel est-il sur le réseau de l'hôte, et la page Matter affiche-t-elle **En attente d'appairage** ?
- UDP 5540 et 5353 sont-ils ouverts depuis le réseau local, et l'enceinte est-elle sur le même
  réseau ?
- IPv6 est-il actif sur l'hôte ?
- Un état **Erreur** sur la page donne la raison : un port déjà utilisé est la plus courante.
  Changez `SOWEL_MATTER_PORT` ou libérez le port.
- Un appairage qui n'aboutit jamais se débloque souvent avec **Réinitialiser l'appairage**, puis un
  nouvel appairage.

Un équipement hors ligne dans Sowel apparaît **ne répond pas** chez l'assistant, et revient tout
seul.
