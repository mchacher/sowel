# Contribuer à Sowel

Ce guide explique comment mettre en place l'environnement de développement, suivre les conventions du projet et soumettre des changements.
{ .sowel-lead }

## Mise en place du dev

### Prérequis

- **Node.js 24**, la ligne qu'utilisent la CI, le build de release et l'image
  livrée. `.nvmrc` et `.node-version` la figent, donc nvm, fnm et asdf la
  prennent automatiquement au `cd`. Le `>=24.0.0` du `package.json` n'est pas
  une invitation à passer en 25 : les lignes impaires de Node ne deviennent
  jamais LTS, et c'est ce que suit la formule `node` de Homebrew. Sans
  gestionnaire de versions, `brew install node@24` puis placez
  `/opt/homebrew/opt/node@24/bin` en tête du PATH.
- **npm** (livré avec Node.js)
- **Docker + docker-compose** (pour InfluxDB)
- **Git**

### Backend

```bash
git clone <repo-url>
cd sowel
npm install
npm run dev          # Development with hot reload (ts-node + nodemon)
```

### Frontend

```bash
cd ui
npm install
npm run dev          # Vite dev server (hot module replacement)
```

### Docker (InfluxDB)

```bash
docker compose up -d     # Starts InfluxDB 2.x
```

InfluxDB est obligatoire : Sowel se connecte au démarrage et crée lui-même les buckets, les tâches de downsampling et les tâches d'agrégation énergétique. Aucune configuration manuelle n'est nécessaire.

### Build

```bash
# Backend: TypeScript compilation
npm run build

# Frontend: production build
cd ui && npm run build

# Start production
npm start
```

### Tests

```bash
npm test                          # Run all tests
npm test -- --grep "pattern"      # Run specific tests
```

Les tests utilisent Vitest avec des bases SQLite en mémoire et de faux timers. La [stratégie de tests](testing.md) dit quelles erreurs chaque niveau détecte.

## Workflow Git

### Stratégie de branches

- **Feature branches obligatoires** : tout développement non trivial (nouvelle fonctionnalité, refactoring, changements multi-fichiers) doit se faire sur une branche dédiée, pas directement sur `main`.
- Utilisez des noms de branche descriptifs : `feat/gate-abstraction`, `fix/rate-limit`, `refactor/influxdb-mandatory-core`.
- Les petits correctifs isolés (typo, changement de config sur une ligne) peuvent aller directement sur `main`.

### Pull Requests

- **Le merge d'une PR exige une approbation explicite de l'utilisateur** : ne mergez jamais une pull request sans validation explicite du mainteneur.
- Créez la PR, présentez-la, et attendez l'approbation avant de merger.
- Gardez les PRs ciblées : une fonctionnalité ou un correctif par PR.

### Messages de commit

Suivez le style conventional commits :

```
feat(devices): add auto-discovery for Netatmo HC
fix(energy): correct HP/HC timestamp offset
refactor(core): make InfluxDB mandatory
docs(api): update endpoint documentation
```

## Conventions de code

### TypeScript

- Le **strict mode** est activé sur tout le projet.
- Tous les types sont définis dans `src/shared/types.ts` et partagés entre les modules backend.
- Utilisez les unions discriminées TypeScript pour l'Event Bus typé (type `EngineEvent`).
- Exécutez toujours `npx tsc --noEmit` avant de committer pour détecter les erreurs de type.

### IDs et données

- UUID v4 pour tous les IDs d'entité : `crypto.randomUUID()`.
- Toutes les dates en format ISO 8601.
- Toutes les interfaces sont dans `src/shared/types.ts`.

### Base de données

- SQLite via l'API synchrone de `better-sqlite3`, un choix volontaire : elle est très rapide.
- Mode WAL : `PRAGMA journal_mode=WAL`.
- Migrations dans le répertoire `migrations/`, exécutées automatiquement au démarrage.
- Utilisez les transactions pour les opérations en lot.
- Les fichiers de migration suivent le pattern de nommage `NNN_description.sql` (par ex. `033_plugins.sql`).

### Event Bus

- `EventEmitter` typé avec union discriminée TypeScript (type `EngineEvent`).
- Tous les handlers doivent être **non bloquants** et **ne jamais lever d'exception**.
- Placez toute la logique d'un handler dans un try/catch qui journalise l'erreur.

### Intégrations

- Chaque source de device implémente l'interface `IntegrationPlugin`.
- Les plugins s'enregistrent dans `IntegrationRegistry` qui gère le cycle de vie (start/stop/reconnect).
- Les intégrations basées sur MQTT utilisent `mqtt.js` avec `connectAsync` pour async/await.
- Les intégrations cloud utilisent du polling avec des intervalles configurables.
- Un handler de message ou d'événement ne doit jamais lever d'exception : placez sa logique dans un try/catch qui journalise l'erreur.
- Les réglages sont stockés en SQLite dans la table `settings` sous `integration.<id>.<key>`, et configurables depuis l'UI.

### Authentification

- bcrypt (cost 12) pour les mots de passe, `jsonwebtoken` (HS256) pour les JWT.
- Tokens d'API : préfixe `swl_`, hash SHA-256 stocké, généré via `crypto.randomBytes(32)`.
- Middleware d'auth : essaie d'abord le décodage JWT, puis le lookup de token d'API.
- Rôles : `admin` > `standard` > `viewer` (permissions hiérarchiques).

### Moteur d'expressions

- Parser d'expressions sûr (pas `eval`) : envisager `expr-eval` ou un parser maison.
- Références : `binding.<alias>`, `equipment.<id>.<key>`, `zone.<zoneId>.<key>`.
- Opérateurs : `OR`, `AND`, `NOT`, `AVG`, `MIN`, `MAX`, `SUM`, `IF`, `THRESHOLD`.

### Frontend

- Stores **Zustand** mis à jour par les événements WebSocket.
- Reconnexion automatique du WebSocket avec récupération d'état (incrémental ou complet).
- **Classes utilitaires Tailwind CSS uniquement**, pas de fichiers CSS personnalisés.
- Design responsive **mobile-first** (breakpoints : 640 px, 1024 px).
- **Dark mode** via la stratégie `class` de Tailwind.
- **Icônes** : Lucide React, stroke 1.5px.

#### Traductions (i18n)

Tout texte visible est une clé de `ui/src/i18n/locales/fr.json` **et** de `en.json` (les deux fichiers ont exactement les mêmes clés). Les tests de `ui/src/i18n/` font respecter les règles suivantes :

- **Aucun mot écrit en dur.** Les états marche/arrêt lisent `controls.on` / `controls.off` (« Marche » / « Arrêt »), jamais un `"ON"` littéral ; les deux-points après un libellé passent par `t("common.colon")`, jamais par `": "`. Les valeurs envoyées aux appareils (`"ON"`, `true`) ne sont pas du texte affiché et ne changent pas.
- **Pluriels** : clés de pluriel i18next `cle_one` et `cle_other`, appelées par `t("cle", { count })`. Ne jamais coller un nombre à un mot pluriel fixe (`{n} {t("devices")}`) ni écrire `(s)`. Une clé appelée avec `count` sans ses deux formes fait échouer `plurals.test.ts`, sauf si son texte ne peut pas varier avec le nombre (une unité abrégée, « 3 j ») : elle va alors dans la liste `INVARIANT` de ce test.
- **Catégories** : chaque `DataCategory` a un libellé `category.<nom>` dans les deux langues. `locale-completeness.test.ts` énumère l'union en entier : une catégorie ajoutée dans `ui/src/types.ts` sans libellé ne compile pas.
- **Typographie française** (`fr-typography.test.ts`) : espace fine insécable (U+202F) avant `: ; ! ?` et à l'intérieur des « », le caractère `…` plutôt que `...`, l'apostrophe droite `'` seule. Une valeur française égale à sa valeur anglaise fait échouer le test, sauf si elle figure dans `SAME_AS_EN` (noms propres, sigles, mots communs aux deux langues, termes d'administration gardés exprès comme broker ou topic).

#### Nombres et unités

Tout nombre affiché passe par `ui/src/lib/format.ts`, jamais par `toFixed`, un `toLocaleString()` sans argument ou un `Intl.NumberFormat` fait main. Le module suit la langue de l'interface : en français, virgule décimale, espace fine insécable (U+202F) entre les milliers et avant l'unité (« 1 288 lx », « 14,3 kWh », « 39 % »), signe moins U+2212 et jamais « −0 » ; en anglais, le point, la virgule entre les milliers et « 39% ». `null`, `undefined` et `NaN` s'affichent « – » (tiret demi-cadratin). Aucun texte affiché ne porte de point médian (U+00B7) ni de tiret cadratin (U+2014) : un séparateur est une virgule, deux-points ou un second élément, et le tiret demi-cadratin espacé ne sert qu'entre des nombres décimaux. La règle ESLint `sowel-text/no-dot-dash` (`ui/eslint/display-text.js`) et `display-text.test.ts` sur les locales l'imposent. Une règle ESLint (`no-restricted-syntax` dans `ui/eslint.config.js`, vérifiée par `format-lint.test.ts`) bloque `toFixed`, `new Intl.NumberFormat` et `toLocaleString()` hors du module, ainsi qu'un `toLocaleDateString`/`toLocaleTimeString`/`toLocaleString` appelé sans locale, avec `undefined` ou `[]`, qui suivent la langue du navigateur et non celle de Sowel : passer `currentLocale()` du module. Une valeur qui n'est pas affichée (une coordonnée SVG) s'arrondit avec `Math.round`.

| Grandeur                                        | Fonction             | Précision                                                                                                         | Exemple                                             |
| ----------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Température, consigne                           | `formatTemperature`  | 1 décimale fixe ; `compact` dans les tuiles, lignes et bandeaux, `full` dans les pages, axes et infobulles        | « 20,0° », « 20,5 °C »                              |
| Puissance                                       | `formatPower`        | W entiers sous 1 000 W, puis kW à 1 décimale ; `step: 5` sur la page En direct ; `unit: "W"` pour rester en watts | « 407 W », « 1,1 kW »                               |
| Énergie (valeur en kWh)                         | `formatEnergy`       | 3 chiffres significatifs, au plus 2 décimales ; `unit: "auto"` pour des Wh sous 1 kWh                             | « 7,09 kWh », « 14,3 kWh », « 984 kWh »             |
| Pourcentage (0–100)                             | `formatPercent`      | 0 décimale                                                                                                        | « 46 % »                                            |
| Euros                                           | `formatCurrency`     | 2 décimales fixes ; `decimals` pour un prix au kWh                                                                | « 2,72 € »                                          |
| V, mbar, hPa, km/h, m/s, dB, lx, ppm, µg/m³, km | `formatWithUnit`     | 0 décimale                                                                                                        | « 1 022 mbar »                                      |
| A, mm, mm/h                                     | `formatWithUnit`     | 1 décimale, zéro final retiré                                                                                     | « 0 A », « 0,4 mm »                                 |
| Unité absente de la table                       | `formatWithUnit`     | 1 décimale, zéro final retiré, unité gardée telle quelle                                                          | « 3,2 xyz »                                         |
| Durée (secondes), unité `s`                     | `formatDuration`     | deux unités au plus, sans les secondes au-delà de 10 min ; `clock` pour les comptes à rebours                     | « 2 min 12 s », « 35 min », « 1 h 05 », « 3 j 4 h » |
| Taille en octets                                | `formatBytes`        | 1 décimale ; o, ko, Mo, Go en français                                                                            | « 5,9 Mo »                                          |
| Ancienneté                                      | `formatRelativeTime` | dans la langue de l'interface ; la date au-delà d'un jour                                                         | « il y a 12 min »                                   |
| Plage                                           | `formatRange`        | tiret demi-cadratin                                                                                               | « 07:22 – 17:17 »                                   |

Les zéros inutiles sont retirés partout sauf sur les températures (« 4 kWh », pas « 4,0 kWh »). Chaque fonction prend `locale` (par défaut `dateLocale(i18n.language)`), et les variantes `*Parts` rendent la valeur et l'unité séparément pour les mises en page qui les stylent différemment. Une phrase traduite qui contient une grandeur la reçoit déjà formatée, unité comprise (`{{power}}`, pas `{{kw}} kW`).

#### Rôles de couleur

Utilisez les rôles de couleur de `ui/src/index.css`, jamais une teinte brute (`text-amber-500`, `text-red-500`) ni `text-accent` : chaque rôle veut dire une chose, et la table complète est dans `design-system/tokens.md` §1.2.

- **Ambre** (`bg-active`, `text-active-ink`, `bg-active-bg`, `text-on-active` sur un aplat ambre) : allumé ou en marche maintenant. Jamais pour une alerte, l'énergie, un plugin ou le décor.
- **Orange** (`bg-warning`, `text-warning-ink`) : demande de l'attention, sans être une panne. **Rouge** (`text-error`, `text-heat` pour la chauffe) : panne, hors ligne, action destructive. **Vert** (`text-success`) : fonctionne comme prévu.
- **Neutre** : ouvert comme fermé (le mot et l'icône le disent), compteurs et valeurs d'énergie, plugins. **Primaire** : sélection, liens, champ modifié, mouvement.
- Le texte sur un aplat d'état est `text-on-status`, pas `text-white`. Les fonds teintés d'état s'arrêtent à `/10`. Les interrupteurs passent par `components/ui/Switch.tsx`.
- **Le fond primaire et l'encre primaire sont deux rôles.** Un bouton, un segment sélectionné, une case cochée ou un interrupteur qui porte du texte ou une icône est `bg-primary-fill text-white hover:bg-primary-fill-hover` ; `bg-primary` (l'encre, bleu clair en sombre) ne sert qu'à un point, une barre ou un trait. Les illustrations du dashboard sont en `text-illu` au repos et prennent les tokens `--illu-*`, jamais un hex ni un filtre.

`ui/src/lib/color-roles.test.ts` calcule chaque paire de rôles depuis `design-system/tokens.css`, en clair et en sombre (4,5:1 pour le texte, 3:1 pour le graphique), et échoue sur un nom de classe retiré, parce que Tailwind 4 ignore une classe inconnue sans erreur.

## Règles de logging

Logs JSON structurés via pino (par défaut Fastify) avec multistream : ring buffer (UI), pino-pretty (dev), JSON stdout + fichiers pino-roll (prod).

### Niveaux de log

| Niveau    | Usage                                                                                      | Visible en prod   | Exemples                                                                                     |
| --------- | ------------------------------------------------------------------------------------------ | ----------------- | -------------------------------------------------------------------------------------------- |
| **fatal** | Le processus est sur le point de planter, sans récupération possible                       | Oui               | Exception non capturée, corruption de base                                                   |
| **error** | Opération échouée, le moteur continue. Demande attention                                   | Oui               | Poll d'intégration échoué, erreur de dispatch d'ordre, erreur d'exécution de recette         |
| **warn**  | Situation inattendue, gérée proprement                                                     | Oui               | MQTT en reconnexion, device offline, retry de refresh de token, nettoyage de device obsolète |
| **info**  | Événements métier significatifs, un par opération                                          | Oui               | Démarrage/arrêt moteur, device découvert/supprimé, CRUD d'équipement, mode activé            |
| **debug** | Détail opérationnel pour le dépannage                                                      | Non (dev/UI seul) | Évaluation de binding, étapes d'agrégation, migration appliquée, config chargée              |
| **trace** | Données très fréquentes du chemin le plus sollicité, pour un débogage approfondi seulement | Non (dev/UI seul) | Chaque émission d'event bus, chaque message MQTT, chaque mise à jour de point de donnée      |

### Règles d'attribution de niveau

- **info = tableau de bord admin** : un opérateur qui lit les logs info doit comprendre _ce qui s'est passé_ sans se noyer. Un log par opération métier, pas par item traité.
- **debug = session développeur** : assez détaillé pour suivre un problème précis. Un humain peut lire ces logs sur un module pendant une session de debug.
- **trace = mode replay** : permet de reproduire les transitions d'état exactes. Volume élevé, jamais activé en production.
- **error inclut toujours `{ err }`** : passez l'objet Error en contexte structuré, par ex. `logger.error({ err }, "Poll failed")`.
- **warn = auto-réparation** : le système s'est rétabli seul, mais des warnings répétés signalent une dégradation.
- **N'utilisez jamais `console.log/error/warn`** : utilisez toujours le logger pino structuré. Les appels console contournent le ring buffer, la rotation des fichiers et le masquage des données sensibles.

### Que mettre où (par domaine)

| Domaine          | info                                               | debug                                            | trace                           |
| ---------------- | -------------------------------------------------- | ------------------------------------------------ | ------------------------------- |
| **MQTT**         | Connecté, déconnecté, en reconnexion               | Souscrit à un topic, résultat de publication     | Chaque message reçu             |
| **Devices**      | Découvert, supprimé, statut changé                 | Donnée auto-créée, catégorie inférée             | Chaque mise à jour de donnée    |
| **Equipments**   | CRUD, ordre dispatché                              | Évaluation de binding, résultat de computed data | Chaque réévaluation de binding  |
| **Zones**        | CRUD, résumé d'agrégation                          | Champs d'agrégation calculés individuellement    | Chaque déclencheur d'agrégation |
| **Modes**        | Activé, désactivé, CRUD                            | Chaque action d'impact exécutée                  | aucun                           |
| **Recipes**      | Instance créée/supprimée, activée/désactivée       | Étapes d'exécution, évaluation de trigger        | aucun                           |
| **Integrations** | Démarré, stoppé, connecté, poll terminé            | Détails de cycle de poll, résultats d'appel API  | Réponses API brutes             |
| **Auth**         | Login utilisateur, token créé, mot de passe changé | Validation JWT, décisions du middleware          | aucun                           |
| **API**          | Serveur en écoute, route enregistrée               | Détails de traitement de requête                 | Chaque requête/réponse          |
| **WebSocket**    | Client connecté/déconnecté                         | Souscription topic, message envoyé               | Chaque frame                    |
| **Event Bus**    | aucun                                              | aucun                                            | Chaque événement émis           |
| **Database**     | DB ouverte, migration appliquée                    | Exécution de requête, changements de schéma      | aucun                           |

### Conventions du logger

- **Nom de propriété** : utilisez `this.logger` dans les classes, `logger` dans les fonctions standalone. Jamais `this.log`, `log`, ou `console`.
- **Child loggers** : chaque module crée un child logger avec `{ module: "module-name" }` pour le filtrage.
- **Contexte structuré** : passez les données comme premier argument objet, le message comme second : `logger.info({ deviceId, status }, "Device status changed")`.
- **Données sensibles** : masquées automatiquement par la config pino (mots de passe, tokens, secrets, clés d'API). Ne loggez jamais d'identifiants vous-même.
- **Pas d'interpolation de chaîne dans les messages** : utilisez `logger.info({ count }, "Devices discovered")` plutôt que ``logger.info(`Discovered ${count} devices`)``.

## Référence du design system

Quand vous ajoutez ou modifiez des composants UI, suivez ces design tokens :

| Propriété                 | Valeur                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Police body**           | Inter                                                                                                                                    |
| **Police mono**           | JetBrains Mono : logs, JSON, identifiants, versions, code                                                                                |
| **Nombres**               | Inter avec `tabular-nums` (chiffres à chasse fixe), pas mono                                                                             |
| **Libellés**              | Casse de phrase ; majuscules seulement en tête de tableau                                                                                |
| **Couleur primaire**      | `#1A4F6E` (ocean blue), hover : `#144159`, light : `#EEF5F8`                                                                             |
| **Rôles de couleur**      | Ambre `#F2C035` = allumé ou en marche seulement ; les autres : `design-system/tokens.md` §1.2                                            |
| **Espacement de base**    | 4px                                                                                                                                      |
| **Border radius**         | 6px contrôles (`rounded-sm`), 10px cartes (`rounded-md`), 16px modales et feuilles (`rounded-lg`), full                                  |
| **Cartes**                | classe `card` : pas de bordure, ombre douce en clair, ton plus clair en sombre ; un groupe dans une carte est un puits (`bg-background`) |
| **Taille de police body** | 14px (tableau de bord dense)                                                                                                             |
| **Valeurs de données**    | 28px (lisibles d'un coup d'œil)                                                                                                          |
| **Icônes**                | Lucide React, stroke 1.5px                                                                                                               |

## Fichier de prix de l'électricité

`tariffs/electricity-prices.json` contient les prix de l'électricité publiés par les fournisseurs, par type de contrat, puissance souscrite et période (spec 203). Les instances dont le contrat suit le fichier le lisent sur `main` une fois par jour : les prix fusionnés là sont ceux que les foyers utilisent.

- **Format.** `format` (la version que les instances vérifient), `generatedAt`, et `suppliers` : chacun avec un `id`, un `name`, sa `source` et son `sourceUrl`, et `prices`, une ligne par prix : `contractType` (`hphc` ou `base`), `kva`, `startDate` (`YYYY-MM-DD`), `hp` et `hc` en €/kWh TTC (une ligne `base` porte son prix unique dans les deux), `fixedFeeYear` en €/an TTC. Les lignes sont triées et uniques par type de contrat, puissance et date de début. `src/energy/price-file/price-file.ts` est la seule définition d'un fichier valide.
- **EDF Tarif Bleu** est reconstruit à partir des deux fichiers open data de la CRE par `npx tsx scripts/tariffs/update-edf-tarif-bleu.ts`. Le script n'écrit rien quand les lignes n'ont pas changé, et échoue sans écrire quand un fichier de la CRE n'est pas conforme ou qu'une ligne publiée disparaîtrait ; `--allow-removal` accepte une suppression une fois la source vérifiée.
- **Chaque nuit**, le workflow `Tariffs` lance ce script et, quand le fichier a changé, ouvre une pull request qui liste les lignes ajoutées et celles dont les chiffres ont bougé. Rien n'est fusionné automatiquement : vérifiez les lignes par rapport à la publication de la CRE, puis fusionnez. Une ligne modifiée pour une période déjà publiée mérite un second regard : les instances qui l'ont déjà prise gardent les anciens chiffres.
- **Le contrôle** `npx tsx scripts/tariffs/check.ts` tourne en CI sur chaque pull request. Le fichier est dans `.prettierignore` : gardez sa mise en page, une ligne par prix.
- **Ajouter un fournisseur** est une pull request qui ajoute un bloc à `suppliers` (et, si ses prix sont publiés sous forme de données, un script à côté de celui d'EDF). Un fournisseur du fichier n'est proposé sur la page Contrat qu'une fois son identifiant ajouté aux fournisseurs du contrat.
- Le workflow a besoin du secret `TARIFFS_PR_TOKEN` (un jeton à portée fine pour ce seul dépôt, contenu et pull requests en écriture) : une pull request ouverte avec le jeton par défaut du workflow ne lancerait pas les contrôles obligatoires, et ce dépôt n'autorise pas ce jeton à ouvrir des pull requests. Sans le secret, une nuit où le fichier a changé échoue avec un message qui le dit, et rien n'est ouvert. Le jeton n'est donné qu'à la dernière étape, après l'exécution des dépendances et du script.
- Le workflow est propriétaire de la branche `chore/tariffs-update` et la réécrit quand la source change de nouveau : corrigez le script ou la source, pas la branche. Une pull request laissée ouverte, ou fermée volontairement, n'est pas rouverte tant que les lignes sont les mêmes.

## Catalogue des services gérés

`services/registry.json` liste les services que Sowel installe en un clic (spec 238). Une fiche décrit un programme publié ailleurs : son image, figée par son empreinte, les questions posées, les ports, les volumes et les fichiers à générer. Elle ne contient pas de code. Les instances lisent ce fichier depuis `main` : ce qui y est mergé est proposé aussitôt à tous les foyers, sans release de Sowel.

- **Trois valeurs changent ensemble** pour une nouvelle version : `upstreamVersion` (celle du programme), `digest` (l'index de l'image, jamais une seule architecture) et `version` (celle de la fiche, qui déclenche la proposition de mise à jour).
- **Chaque lundi**, le workflow `Services` interroge les registres d'images et ouvre une pull request par service qui a une version plus récente, avec ces trois valeurs modifiées. Rien n'est mergé automatiquement : lire les notes de version, essayer la mise à jour depuis la version précédente, puis merger. Sauf faille de sécurité, laisser passer une ou deux semaines.
- Une pull request fermée sans être mergée n'est pas rouverte pour la même version.
- **À la main** : `npx tsx scripts/services/update.ts` liste les services qui ont une version plus récente, et `npx tsx scripts/services/update.ts <id>` modifie la fiche. `npx tsx scripts/services/check.ts` vérifie le fichier, et tourne en CI quand il change.
- Une image dont les tags portent plus que la version (`2.1.4-alpine`) a besoin de son suffixe dans `TAG_SUFFIX`, dans `update.ts`. Le script échoue s'il ne trouve pas la version actuelle, plutôt que d'annoncer que tout est à jour.
- Le workflow utilise le même secret que le fichier de prix, `TARIFFS_PR_TOKEN`.

## Variables d'environnement

Chaque réglage est optionnel et a une valeur par défaut : Sowel tourne donc sans configuration. Surchargez via `.env` au besoin :

| Variable          | Défaut                  | Notes                                                   |
| ----------------- | ----------------------- | ------------------------------------------------------- |
| `SQLITE_PATH`     | `./data/sowel.db`       | Chemin de la base SQLite                                |
| `API_PORT`        | `3000`                  | Port du serveur HTTP                                    |
| `API_HOST`        | `0.0.0.0`               | Adresse de bind                                         |
| `JWT_SECRET`      | auto-généré             | Persisté dans `data/.jwt-secret` au premier lancement   |
| `JWT_ACCESS_TTL`  | `900`                   | TTL de l'access token en secondes (15 min)              |
| `JWT_REFRESH_TTL` | `2592000`               | TTL du refresh token en secondes (30 jours)             |
| `LOG_LEVEL`       | `info`                  | Niveau de log pino                                      |
| `CORS_ORIGINS`    | `*`                     | Origines autorisées séparées par des virgules           |
| `INFLUX_URL`      | `http://localhost:8086` | URL InfluxDB 2.x                                        |
| `INFLUX_TOKEN`    | auto-généré             | Persisté dans `data/.influx-token` au premier lancement |
| `INFLUX_ORG`      | `sowel`                 | Organisation InfluxDB                                   |
| `INFLUX_BUCKET`   | `sowel`                 | Bucket principal InfluxDB                               |

Les réglages d'intégration (MQTT, identifiants cloud, intervalles de polling) sont configurés depuis l'UI (Administration > Connexions), pas depuis `.env`.

## Repo privé compagnon d'exploitation

Le dépôt public `sowel` ne contient rien de spécifique à une installation donnée : pas d'hôtes, pas d'IP, pas de cibles SSH, pas d'identifiants. Gardez cette règle dans vos contributions.

Si vous exploitez votre propre déploiement Sowel et voulez y brancher l'outillage développeur (swap dev/prod, instance shadow, screenshots de docs, contexte pour agents IA), créez votre propre dépôt compagnon **privé**, nommé par convention `sowel-ops`, et clonez-le à côté de votre checkout `sowel` :

```
workspace/
├── sowel/          # dépôt public (le nom du clone importe peu)
└── sowel-ops/      # votre dépôt privé : hôtes, cibles SSH, contexte agent
```

Deux fichiers au plus suffisent :

| Fichier         | Rôle                                                                                                                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ops.env`       | Vos hôtes et cibles SSH. Partez de [`scripts/ops.env.example`](https://github.com/mchacher/sowel/blob/main/scripts/ops.env.example). Sourcé automatiquement par `scripts/run-swap.sh` et `scripts/shadow-deploy.sh`. |
| `CLAUDE.ops.md` | Optionnel. Contexte privé pour les agents IA (topologie de production, accès aux logs, règles de sécurité). Importé par `CLAUDE.md` via `@../sowel-ops/CLAUDE.ops.md`.                                               |

Sans `sowel-ops`, les scripts d'exploitation refusent les opérations distantes avec une erreur claire et l'import de `CLAUDE.md` est ignoré. Le développement local n'a besoin de rien de tout cela.

Les détails de votre installation sont alors versionnés et sauvegardés sur GitHub (en privé), et le dépôt public reste réutilisable par tous.

## Structure du projet

Pour un schéma complet de la structure du projet et des détails d'architecture, voir [Vue d'ensemble de l'architecture](architecture.md).

## Roadmap de développement

V0.1 Devices -> V0.2 Zones -> V0.3 Equipments+Bindings -> V0.4 UI Home -> V0.5 Sensors -> V0.6 Zone Aggregation -> V0.7 Shutters -> V0.8 Recipes -> V0.9 Modes+Calendar -> V0.10 Integration Plugins (Z2M, Panasonic CC, MCZ Maestro, Netatmo HC) -> V0.11 Logging -> V0.12 Computed Data -> V0.13 History (InfluxDB) -> V1.0+ AI Assistant

## Checklist avant soumission

- [ ] `npx tsc --noEmit` passe (backend)
- [ ] `cd ui && npx tsc --noEmit` passe (frontend, si modifié)
- [ ] `npm test` passe
- [ ] Aucun appel `console.log` : utilisez le logger pino
- [ ] Logging structuré avec les bons niveaux (voir règles ci-dessus)
- [ ] Migrations ajoutées si changement de schéma
- [ ] Branche feature avec un nom descriptif
- [ ] La description de PR explique le "pourquoi"
