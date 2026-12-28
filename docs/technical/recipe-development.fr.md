# Guide de développement de recettes

Comment créer une nouvelle recette pour Sowel.
{ .sowel-lead }

## Architecture

Une recette est un modèle d'automatisation réutilisable. Les utilisateurs instancient les recettes avec des paramètres (slots) pour créer des instances d'automatisation en cours d'exécution.

Depuis les specs 053/054, **les recettes sont des packages externes dans leurs propres dépôts GitHub** (par ex. `mchacher/sowel-recipe-schedule-on-off`) ; rien de spécifique à une recette ne vit dans le repo Sowel. Un package de recette embarque un `manifest.json` (`type: "recipe"`) et un `dist/index.js` compilé exportant une factory `createRecipe()`. Le `RecipeLoader` l'importe au démarrage et enregistre la définition retournée.

```
Package de recette (repo GitHub, release sowel-recipe-<id>-<version>.tar.gz)
  -> PackageManager installe -> RecipeLoader importe dist/index.js
    -> createRecipe(): RecipeDefinition -> RecipeManager.registerExternal()
      -> GET /api/v1/recipes -> l'UI liste les recettes disponibles
        -> L'utilisateur crée une instance avec des params
          -> validate() -> createInstance() retourne { stop }
            -> La recette s'abonne aux événements de l'EventBus et réagit
```

La distribution suit les mêmes conventions que les plugins d'intégration (tarball de release, entrée de registre ou source personnelle) ; voir [plugin-development.md](plugin-development.fr.md). Pour votre propre instance, la boucle la plus rapide est une **source personnelle** (spec 136) : ajoutez votre dépôt sur la page Recettes (onglet Catalogue), installez via la confirmation TOFU, publiez une release par itération. Le repo Sowel fournit aussi un skill Claude Code, `sowel-recipe-dev`, qui déroule tout ce guide.

## Créer une recette

### 1. Créer le dépôt du package

Nommage : `sowel-recipe-<id>`. Structure :

```
sowel-recipe-<id>/
  manifest.json        # id, type: "recipe", name, version, icon, repo, i18n, sowelVersion
  package.json         # "type": "module", scripts build / test
  tsconfig.json        # module + moduleResolution: "NodeNext", outDir dist
  src/index.ts         # exporte createRecipe()
  src/index.test.ts    # vitest
```

Le champ `repo` du manifest doit être égal au dépôt GitHub qui sert le package, et l'`id` ne doit pas entrer en collision avec une entrée du registre (les deux sont vérifiés à l'installation depuis la spec 136).

### 2. Exporter la factory

Les packages de recettes n'importent jamais le cœur de Sowel : ils recopient les quelques types nécessaires (depuis `src/shared/types.ts` : `RecipeDefinition`, `RecipeSlotDef`, `RecipeInstanceHandle`) et exportent une factory :

```typescript
export function createRecipe(): RecipeDefinition {
  return {
    id: "my-recipe",
    name: "My Recipe", // anglais (fallback)
    description: "What it does",
    slots: [
      // ...voir la section Slots
    ],
    i18n: {
      // ...voir la section Traductions
    },
    validate(params, ctx) {
      // Throw avec un message clair si les params sont invalides
    },
    createInstance(params, ctx) {
      // S'abonner aux événements, armer les timers...
      return {
        stop() {
          // Annuler chaque timer, tout désabonner (doit être idempotent)
        },
      };
    },
  };
}
```

`RecipeManager` appelle `createInstance()` par instance en cours ; le `stop()` du handle retourné est invoqué à la désactivation, à la modification des params (stop -> validate -> createInstance), à la mise à jour de la recette, et à l'arrêt du moteur.

`stop(reason?)` reçoit la raison de l'arrêt. L'argument est facultatif : une recette qui l'ignore fonctionne comme avant, et les recettes existantes ne sont pas touchées.

| `reason`   | Quand                                                                                                                                                                | Ce que la recette devrait faire                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `restart`  | modification des params qui garde les mêmes équipements et la même zone, mise à jour du paquet, redémarrage : la même instance repart aussitôt                       | Annuler timers et abonnements, mais laisser la charge telle quelle (pas d'extinction, pas de clignotement) |
| `disable`  | l'utilisateur ou un mode a désactivé l'instance, ou une modification des params a changé un équipement ou une zone (la nouvelle instance ne connaît pas les anciens) | Rendre la charge : éteindre ce que la recette a allumé, fermer ce qu'elle a ouvert                         |
| `delete`   | l'instance est supprimée                                                                                                                                             | Comme `disable` : plus rien ne pilotera la charge                                                          |
| `shutdown` | le moteur s'arrête ; les instances activées repartent au démarrage                                                                                                   | Annuler timers et abonnements ; laisser la charge, elle sera reprise au démarrage                          |

Quand `reason` est absent (appelant ancien), se comporter comme avant.

### 3. Écrire des tests

Créez `src/index.test.ts` dans le dépôt de la recette (vitest). Suivez le pattern de `sowel-recipe-schedule-on-off` :

- Un faux `ctx` (log, state, eventBus avec capture, accès aux équipements)
- Faux timers (`vi.useFakeTimers()`)
- Test de la validation, du traitement des événements, du comportement des timers, et du nettoyage complet par `stop()`

## Slots

Les slots définissent les paramètres que les utilisateurs configurent à la création d'une instance.

```typescript
interface RecipeSlotDef {
  id: string; // Unique within recipe (e.g. "lights", "timeout")
  name: string; // English label (fallback)
  description: string; // English description (fallback)
  type: "zone" | "equipment" | "number" | "duration" | "time" | "boolean";
  required: boolean;
  list?: boolean; // Allow multiple values (equipment lists)
  defaultValue?: unknown;
  unit?: string; // "°C", "W"…
  advanced?: boolean; // Folded under "Advanced settings"
  constraints?: {
    equipmentType?: EquipmentType | EquipmentType[]; // Filter equipment selector
    min?: number;
    max?: number;
    crossZone?: boolean; // Allow picking equipments from any zone
    includeDescendants?: boolean; // Widen candidates to descendant zones
  };
}
```

### Portée d'un slot equipment : `crossZone` et `includeDescendants`

Par défaut, le picker d'un slot `equipment` est filtré sur les équipements qui vivent dans la `zone` de la recette. Deux contraintes élargissent cet ensemble :

| Contrainte           | Effet                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `crossZone`          | Permet à l'utilisateur de choisir un équipement depuis **n'importe quelle** zone du système. Utile pour des triggers comme "le portail" qui appartient sémantiquement à une zone différente de l'action.      |
| `includeDescendants` | Élargit l'ensemble candidat à la zone de la recette **plus toutes les zones descendantes**. Utile quand les actionneurs (par ex. les lumières) vivent dans des sous-zones plutôt que directement dans `zone`. |

Les deux flags sont indépendants : `crossZone` ignore complètement la portée de zone, alors que `includeDescendants` conserve la portée enracinée à la zone mais inclut récursivement les enfants. Un picker avec les deux activés se comporte comme `crossZone` seul.

```typescript
slots: RecipeSlotDef[] = [
  { id: "zone", name: "Zone", description: "...", type: "zone", required: true },
  {
    id: "trigger",
    name: "Trigger equipment",
    description: "Equipment whose state change fires the recipe",
    type: "equipment",
    required: true,
    constraints: { crossZone: true }, // can be in another zone
  },
  {
    id: "lights",
    name: "Lights",
    description: "Lights to turn on",
    type: "equipment",
    required: true,
    list: true,
    constraints: {
      equipmentType: ["light_onoff", "light_dimmable"],
      includeDescendants: true, // lights may live in subzones of `zone`
    },
  },
];
```

**Patterns courants de slot :**

| Slot type   | Contrôle UI       | Format de valeur                      |
| ----------- | ----------------- | ------------------------------------- |
| `zone`      | Auto-rempli       | UUID de zone                          |
| `zone` list | Cases de zones    | UUID[] de zones                       |
| `equipment` | Liste/cases       | UUID d'équipement (ou UUID[] si list) |
| `duration`  | Numérique + min   | `"10m"`, `"30s"`, `"1h"`              |
| `number`    | Saisie numérique  | Valeur numérique                      |
| `time`      | Sélecteur d'heure | Chaîne `"HH:MM"` (24 h)               |
| `boolean`   | Bascule           | `true` / `false`                      |

**Slot liste de zones (spec 233).** Un slot `{ type: "zone", list: true }` permet de cocher des zones de la maison, présentées dans l'ordre de l'arbre. La valeur est un tableau d'identifiants de zones, éventuellement vide. Il ne désigne jamais la zone de l'instance : celle-ci reste le slot `zone` non-liste, que le cœur lit pour placer l'instance. Résolvez les identifiants au démarrage avec `ctx.zoneManager.getById` et lisez les données de chaque zone avec `ctx.zoneAggregator.getByZoneId` ; une zone supprimée entre-temps renvoie `null`.

**Unités et réglages avancés (spec 254).** Deux champs facultatifs aident le formulaire ; un Sowel plus ancien les ignore.

- `unit: "°C"` s'écrit dans le champ d'un nombre et se lit au lecteur d'écran. Ne la mettez plus dans le nom du slot. Une `duration` affiche déjà des minutes.
- `advanced: true` replie le slot sous « Réglages avancés ». Dès qu'un slot le porte, la recette décide pour tous. Sinon, ce sont les slots facultatifs hors de tout groupe qui sont repliés.

**Ce que le formulaire fait de lui-même.** Donnez une `defaultValue` dès qu'il en existe une raisonnable : « Rétablir » apparaît sous une valeur qui s'en écarte, et un groupe dont tous les slots ont un défaut est toujours affiché. Un groupe facultatif dont un slot n'en a pas, comme une deuxième plage horaire, attend derrière un « + ». Un équipement obligatoire qui n'a qu'un candidat est choisi à l'activation. `constraints.min` et `max` sont vérifiés avant l'envoi, avec un message dans la langue de l'utilisateur, mais `validate()` doit toujours les vérifier : l'API ne passe pas par le formulaire.

## Traductions (i18n)

Les traductions voyagent avec la recette, pas dans les fichiers de locale de la plateforme. Cela permet de hot-loader des recettes sans modifier `fr.json`/`en.json`.

### Comment ça marche

Chaque recette définit un record `i18n` qui mappe les codes de langue à des noms, descriptions et libellés de slot traduits :

```typescript
override readonly i18n: Record<string, RecipeLangPack> = {
  fr: {
    name: "Ma recette",
    description: "Ce qu'elle fait",
    slots: {
      lights: { name: "Lumieres", description: "Lumieres a controler" },
      timeout: { name: "Delai", description: "Delai avant extinction" },
    },
  },
  // Add more languages as needed
};
```

### Définitions de types

```typescript
interface RecipeLangPack {
  name: string;
  description: string;
  slots?: Record<string, RecipeSlotI18n>; // Keyed by slot id
}

interface RecipeSlotI18n {
  name: string;
  description: string;
}
```

### Résolution dans l'UI

Le frontend utilise des helpers depuis `ui/src/lib/recipe-i18n.ts` :

```typescript
recipeName(recipe, lang); // Recipe name with fallback
recipeDescription(recipe, lang); // Recipe description with fallback
recipeSlotName(recipe, slot, lang); // Slot name with fallback
recipeSlotDescription(recipe, slot, lang); // Slot description with fallback
```

Chaîne de fallback : `i18n[lang].name -> recipe.name` (anglais embarqué dans la classe).

### Ajouter une nouvelle langue

Ajoutez une nouvelle clé au record `i18n` dans la classe de votre recette. Aucun fichier de plateforme à modifier.

## Tuile de tableau de bord (spec 169)

Une recette peut proposer une **tuile sur le tableau de bord**, à côté des widgets d'équipement sur lesquels elle agit. C'est un opt-in : une définition sans `tile` n'apparaît jamais dans le sélecteur de widgets et ne peut pas être épinglée. La plupart des recettes n'ont rien à montrer d'un coup d'œil et ne doivent rien déclarer.

```typescript
export function createRecipe(): RecipeDefinition {
  return {
    id: "delivery-gate",
    // ...
    actions: [{ id: "set_mode", type: "cycle", stateKey: "mode", options: [...] }],
    tile: {
      icon: "Truck",              // clé du jeu d'icônes de tuile (ci-dessous)
      summaryKey: "summary",      // valeur par défaut, à omettre
      countdownKey: "timerExpiresAt", // valeur par défaut, à omettre
      actions: ["set_mode"],      // celles de vos actions qui deviennent des boutons
      confirm: true,              // cette tuile actionne du physique (spec 171)
      confirmParam: "confirmFromDashboard", // ...sauf si l'utilisateur en décide autrement
      confirmFrom: "gate",        // ...ou sauf si l'équipement lui-même a une réponse
    },
  };
}
```

### Ce que la tuile affiche

Tout vient de l'**état de l'instance** que votre recette écrit avec `ctx.state.set()`, et chaque élément est facultatif : une clé absente de votre état n'affiche rien, plutôt qu'un emplacement vide.

| Élément      | Source                                                       | Remarques                                                                                                                                                                                           |
| ------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Icône        | `tile.icon`                                                  | Jeu fermé : `ChefHat`, `Clock`, `DoorClosed`, `Droplets`, `Fan`, `Flame`, `Lightbulb`, `Snowflake`, `Sun`, `Thermometer`, `Timer`, `Truck`, `Waves`, `Zap`. Une clé inconnue retombe sur `ChefHat`. |
| Titre        | le libellé du widget, sinon le nom localisé de votre recette | L'utilisateur peut renommer une tuile ; son libellé l'emporte.                                                                                                                                      |
| Ligne d'état | `state[tile.summaryKey ?? "summary"]`                        | Une chaîne courte. Restez sous ~40 caractères : une tuile fait ~240 px de large.                                                                                                                    |
| Décompte     | `state[tile.countdownKey ?? "timerExpiresAt"]`               | Un instant **ISO-8601**. L'UI le décompte à la seconde et le masque une fois l'échéance passée.                                                                                                     |
| Boutons      | les ids de `tile.actions`, croisés avec vos `actions`        | Rendus avec la même pastille que sur la ligne de recette. Un id que vous ne déclarez pas dans `actions` est ignoré.                                                                                 |

Ce sont les trois mêmes clés d'état que la ligne de recette rend déjà sur la page de zone : une recette qui les publie obtient une présentation cohérente sur les deux surfaces.

```typescript
// Dans createInstance — ce qui rend la tuile vivante.
ctx.state.set("summary", `Ouvert pour le livreur — refermeture à ${hhmm}`);
ctx.state.set("timerExpiresAt", new Date(Date.now() + holdMs).toISOString());
ctx.state.set("mode", "short"); // la stateKey que lit votre action de type cycle
```

Publiez la valeur de repos de la `stateKey` d'une action `cycle` dès le début de `createInstance`, et pas seulement quand il se passe quelque chose : le bouton ne s'affiche pas tant que sa clé d'état est absente, donc une tuile dont la recette est au repos n'aurait aucun bouton du tout.

### Un clic sur la tuile déclenche son bouton (spec 171)

Quand une tuile n'affiche **qu'un seul** bouton, un clic n'importe où sur la carte le déclenche, même cycle, même valeur suivante que la pastille, qui reste en place pour qui préfère viser. Avec deux boutons la carte reste inerte : elle devrait deviner lequel vous vouliez. Idem pour une tuile sans aucun bouton, une instance désactivée, et un tableau de bord en mode édition.

`confirm: true` déclare que déclencher cette tuile **actionne quelque chose de physique** : un portail, une porte, une pompe. La carte demande alors avant d'agir, en nommant la position vers laquelle elle s'apprête à basculer : un panneau « glisser pour confirmer » sur un écran tactile, une boîte de dialogue à deux boutons à la souris (spec 196 ; jusque-là le clic sur ordinateur agissait directement). La pastille, elle, n'est jamais protégée : une cible de 10 px est déjà une visée.

`confirmParam` désigne l'un de vos **slots `boolean`** et confie ce choix à l'utilisateur : l'équivalent, pour une recette, de la case « confirmation avant action » que porte un équipement de type portail. Ce que répond l'instance l'emporte ; `confirm` n'est que la valeur par défaut pour une instance à qui on n'a jamais posé la question, si bien qu'ajouter le slot à une recette existante ne retire jamais la protection en silence aux instances déjà en service.

**`confirmFrom` est celui vers lequel se tourner en premier.** Il désigne l'un de vos **slots `equipment`** : celui que le bouton unique de la tuile actionne. Quand ce slot se résout, **c'est la « Confirmation avant action » (spec 146) de cet équipement qui décide, et `confirm` comme `confirmParam` ne sont pas consultés du tout.**

Ce n'est pas un détail de priorité, c'est tout l'intérêt : sans lui, un même portail physique se voit poser la question à trois endroits, et deux d'entre eux peuvent se contredire. Quelqu'un active la protection sur son équipement Portail et obtient quand même une tuile de recette qui agit sur une tape. Avec `confirmFrom`, la réponse est donnée **une fois, sur l'équipement**, et toutes les surfaces qui l'actionnent posent la même question.

Seule votre recette sait si une telle dérivation a un sens (une action qui touche plusieurs équipements, aucun directement, ou qui fait plus que l'ordre de l'équipement, ne peut rien dériver) : c'est pourquoi il s'agit d'une déclaration et non de quelque chose que le cœur devine. Si vous ne désignez aucun slot, ou si le slot ne se résout pas (l'utilisateur l'a laissé vide, l'équipement a été supprimé), `confirmParam` puis `confirm` décident comme avant. Un slot qui ne se résout pas n'est **jamais** lu comme « ne pas demander ».

```typescript
// Un slot que l'utilisateur peut décocher, et une tuile qui le lit.
slots: [
  {
    id: "confirmFromDashboard",
    name: "Confirmation avant d'agir depuis le tableau de bord",
    description: "Sur téléphone, demande un glissement avant que la tuile n'ouvre le portail.",
    type: "boolean",
    required: false,
    defaultValue: true,
  },
],
tile: { icon: "Truck", actions: ["set_mode"], confirm: true, confirmParam: "confirmFromDashboard" },
```

```typescript
// Mieux, quand le bouton de la tuile actionne un équipement que votre recette
// prend déjà en slot : l'utilisateur répond une fois, sur le portail, pour
// toutes les surfaces.
slots: [{ id: "gate", name: "Portail", type: "equipment", required: true, /* ... */ }],
tile: { icon: "Truck", actions: ["set_mode"], confirm: true, confirmFrom: "gate" },
```

Déclarez `confirm` sur une tuile qui ouvre quelque chose, laissez les trois de côté pour une tuile qui choisit un mode de confort. Un cœur antérieur à 1.66 ignore ces champs, comme il ignore toute partie d'un `tile` qu'il ne connaît pas.

### Règles à connaître

- La tuile suit l'instance en direct via l'événement `recipe.instance.state.changed` : rien à déclarer, aucun polling.
- Une **instance désactivée** s'affiche grisée, sans ses boutons. Elle n'est pas masquée : celui qui a désactivé une recette doit voir pourquoi la tuile s'est tue.
- Retirer `tile` dans une version ultérieure **ne supprime pas** le widget de l'utilisateur : il s'affiche comme indisponible. Le retrait est donc un changement visible, qui mérite une note de version.
- La tuile montre un état ; elle ne configure rien. Les paramètres restent sur la page de zone.

## Sur la page de zone (spec 198)

Le panneau Comportements de la page de zone affiche chaque instance sur deux lignes et lit trois éléments que votre recette fournit :

| Quoi           | Source                      | Règle                                                                                                                                                                                   |
| -------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Icône          | `icon` dans `manifest.json` | Un nom Lucide de la liste utilisée par le registre officiel (`Eye`, `Fan`, `Thermometer`…, `ui/src/lib/recipe-icons.ts`). Tout autre nom donne `ChefHat`.                               |
| Deuxième ligne | `state.summary`             | Affiché après l'équipement et une virgule : « Poele, Erreur A01 après 1 min ». Restez court, dans la langue de l'utilisateur, et sans point médian (U+00B7) ni tiret cadratin (U+2014). |
| Alarme         | `state.alarm === true`      | Un point rouge sur l'icône et la ligne en rouge, tant que l'instance est active. Dites-le aussi dans le résumé (« Erreur A02 en alarme ») : l'interface n'ajoute aucun mot.             |

Plusieurs instances d'une même recette dans une zone sont regroupées sous le nom de la recette, une ligne chacune : c'est le résumé qui les distingue. Commencez-le par ce qui rend cette instance différente (la valeur surveillée, la cible).

## Le mode sur les cartes d'équipement (spec 201)

Une action cycle peut nommer l'équipement auquel son mode s'applique. La carte Dashboard de chacun de ces équipements affiche alors le mode courant dans une pastille sous son titre, sur ordinateur comme sur téléphone, pour tous les types de widget d'équipement :

```typescript
actions: [
  {
    id: "set_mode",
    type: "cycle",
    stateKey: "currentMode",
    options: [...],
    targets: ["thermostat"], // ids de vos slots `equipment` auxquels le mode s'applique
  },
],
```

`targets` est une déclaration, jamais une déduction : un slot `equipment` ne dit pas si votre recette pilote cet équipement ou se contente de le lire, et une pastille sur les boutons qui changent le mode serait fausse. Ne nommez que les slots que vous **pilotez** ; un slot liste met la pastille sur chacun de ses équipements.

La carte affiche une pastille quand l'instance est active, qu'un slot cible contient l'équipement et que `state[stateKey]` est l'une des `options` de l'action. Le libellé est celui de l'option, traduit comme la pastille de mode de la page de zone. Publiez la valeur de repos dès le début de `createInstance` (comme pour la tuile), sinon la pastille n'apparaît qu'au premier changement. Un clic sur la pastille envoie votre action cycle avec l'option suivante (`{ mode: <valeur> }`), comme la page de zone : sur la carte d'ordinateur, et dans le panneau du téléphone, puisque la carte du téléphone est elle-même un bouton. Tous les rôles peuvent déclencher vos actions (#1211) : servez-vous de `onAction` pour choisir parmi ce que l'admin a configuré, jamais pour reconfigurer l'instance. Un équipement dont le toucher agit tout de suite (un `switch`) n'ouvre pas de panneau ; le mode s'y change depuis votre tuile ou la page de zone.

Un cœur antérieur à la spec 201 ignore le champ, et une recette qui ne le déclare pas n'affiche aucune pastille.

### Options qui demandent un réglage (#1210)

Une option qui n'a de sens qu'une fois un slot rempli le dit avec `requiresParam` :

```typescript
options: [
  { value: "eco", label: "Eco" },
  { value: "cocoon", label: "Cocoon", requiresParam: "cocoonTemp" },
],
```

Chaque contrôle de mode (la tuile, la page de zone, la ligne de recette, les cartes d'équipement) la saute alors tant que ce paramètre est absent, `null`, une chaîne vide ou une liste vide ; `0` et `false` comptent comme réglés. Le cœur ne filtre sur rien d'autre : il ne connaît aucun slot de votre recette par son nom, donc une option sans `requiresParam` est toujours proposée. Ignorez quand même ce mode dans `onAction` quand son réglage manque, puisque l'API peut l'envoyer, et avant tout ce que l'action changerait d'autre. Un cœur antérieur à #1210 ignore le champ et cache encore, par son nom, une option `cocoon` sans `cocoonTemp` ou `night` sans `nightTemp`.

## Publier une donnée sur un équipement (spec 214) { #publishing-data-on-an-equipment-spec-214 }

Une recette peut donner à un équipement une valeur qu'aucun appareil ne fournit, par exemple l'état de marche d'un lave-linge lu sur une prise mesurée. La valeur apparaît comme un binding de l'équipement : sa carte, son panneau, son historique, les sélecteurs de binding et les autres recettes (`state-watch`) la lisent comme les autres. On la déclare, puis on la publie :

```typescript
slots: [{ id: "equipment", name: "Machine", type: "equipment", required: true, description: "" }],
publishes: [
  {
    slot: "equipment", // un de vos slots `equipment`
    alias: "state",
    type: "enum", // "number" | "boolean" | "enum" | "text"
    category: "appliance_state",
    enumValues: ["off", "ready", "running", "finished"],
  },
],
createInstance(params, ctx) {
  const eq = params.equipment as string;
  ctx.helpers.equipmentData.publish(eq, "state", ctx.state.get("cycle") ?? null);
  // … puis, à chaque changement :
  ctx.helpers.equipmentData.publish(eq, "state", "running");
  return { stop() {} };
},
```

- **Le binding.** Tant que l'instance tourne, l'équipement porte `virtual:recipe:<instanceId>:<alias>`, avec votre type, votre catégorie et vos valeurs, et le nom de la recette là où un écran nomme la source d'un binding. Il vaut `null` jusqu'à la première publication, et disparaît quand l'instance s'arrête (désactivée, supprimée, modifiée, paquet mis à jour). Il est toujours historisé.
- **Publier au démarrage.** Le cœur ne garde rien d'un redémarrage à l'autre : republiez depuis votre `ctx.state` au début de `createInstance`, sinon la valeur reste `null` jusqu'au prochain changement.
- **Les règles.** Le cœur refuse une déclaration sur un slot qui n'est pas un slot `equipment`, un `enum` sans `enumValues` ou un doublon (la recette ne se charge pas). Il refuse une instance dont l'équipement a déjà cet alias venant d'un appareil, ou d'une autre instance active (`400` qui nomme le conflit). `publish` renvoie `{ ok: false, reason }`, sans jamais lever d'exception, pour un alias non déclaré, un équipement hors du slot, une valeur qui ne correspond pas au type, ou un alias qu'un binding d'appareil a pris depuis. `null` est toujours accepté. Chaque refus est journalisé une fois par instance.
- **Un appareil a la priorité.** Un binding d'appareil ajouté plus tard sous le même alias remplace le vôtre. Un alias que le cœur calcule lui-même (le `state` d'un portail, le `cover_state` d'une couverture de piscine) ne peut pas être publié.
- **Arrêt.** Quand l'instance s'arrête, la valeur qu'elle laisse repasse à `null` pour les consommateurs en direct. Une closure d'un démarrage précédent (un timer oublié par `stop()`) ne publie plus rien.
- **Cœurs plus anciens.** `ctx.helpers.equipmentData` n'existe pas avant la spec 214 : exigez-le avec le `sowelVersion` du paquet, ou vérifiez sa présence.

## RecipeContext

L'objet `ctx` injecté dans `validate()` et `createInstance()` fournit :

| Propriété                                  | Type               | Usage                                                                                                                                  |
| ------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `eventBus`                                 | `EventBus`         | S'abonner aux événements typés                                                                                                         |
| `equipmentManager`                         | `EquipmentManager` | Interroger l'état d'un équipement                                                                                                      |
| `zoneManager`                              | `ZoneManager`      | Interroger les définitions de zones                                                                                                    |
| `zoneAggregator`                           | `ZoneAggregator`   | Interroger les données agrégées de zone                                                                                                |
| `state`                                    | `RecipeStateStore` | Persister un état clé-valeur (survit au redémarrage, auto-notifie l'UI sur mutations)                                                  |
| `log(msg, level?)`                         | fonction           | Écrire dans le journal d'exécution de la recette                                                                                       |
| `dispatchOrder(equipmentId, alias, value)` | fonction           | Envoyer un ordre attribué à cette instance (résout en `{ success, error? }`, rejette quand l'ordre ne peut pas partir : à intercepter) |

Envoyez les ordres avec `ctx.dispatchOrder`, pas `ctx.equipmentManager.executeOrder` : seul le premier dit à Sowel quelle recette a envoyé l'ordre, ce qui permet au journal d'activité de la nommer (issue #1122).

Allumé ou éteint est la catégorie `on_off_state` sur tous les équipements, lampes comprises, et l'ordre qui le commande est `toggle_power` (spec 264). Avant Sowel 1.109.0, un relais avait `light_state` et `light_toggle`, une pompe de piscine `pool_pump_toggle`. Une recette dont le manifeste ne demande pas `"sowelVersion": ">=1.109.0"` lit encore ces noms dans `equipmentManager`, donc une ancienne recette continue de fonctionner : dès que vous demandez la 1.109.0, lisez les noms actuels. Sur un thermostat ou un lecteur multimédia lié avec une prise de mesure, l'ordre de la prise n'a pas de catégorie : `toggle_power` est celui de l'équipement.

Sowel 1.110.0 renomme d'autres catégories (spec 271) : la [table des noms actuels et anciens](plugin-development.fr.md) est dans le guide des plugins. La même règle s'applique : une recette dont le manifeste demande moins que `>=1.110.0` lit encore les noms de son époque, selon la version qu'elle demande. Les noms qui servent à envoyer un ordre, les alias, ne changent jamais. Les [contrats](data-model/contracts.md) donnent les alias et les catégories de chaque type d'équipement.

### Extrêmes du jour d'un thermomètre (spec 211)

Tout thermomètre porte le minimum et le maximum du jour en données calculées, `<alias>_min_today` et `<alias>_max_today` (°C), lues comme n'importe quelle valeur de l'équipement. Elles repartent à minuit heure locale et sont absentes jusqu'au premier échantillon du jour.

- **Quels bindings.** Toute mesure de catégorie `temperature` (l'air d'une pièce, spec 245) ou `temperature_outdoor`, sur tout équipement et sous tout alias. Une consigne, un ballon ou une puce ont une autre catégorie et n'en ont pas.
- **`lastUpdated`** est l'instant du dernier échantillon intégré à l'enveloppe, même s'il ne l'a pas élargie : un minimum atteint à 06:30 reste frais à 18:00 tant que la sonde émet.
- **Événements.** Les deux entrées sont émises en `equipment.data.changed` quand l'enveloppe bouge (un échantillon à l'intérieur ne fait que rafraîchir `lastUpdated`). Une recette qui réagit à chaque changement d'un capteur doit filtrer sur l'alias qu'elle surveille.

## Helpers partagés

Les packages de recettes accèdent aux utilitaires partagés via `ctx.helpers` (interface `RecipeHelpers` dans `src/shared/types.ts`) :

| Helper                                                                         | Rôle                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------- |
| `parseDuration(value)`, `formatDuration(ms)`                                   | Durées au format `"10m"` / `"30s"`                      |
| `isAnyLightOn()`, `turnOnLights()`, `turnOffLights()`, `setLightsBrightness()` | Lampes, par id d'équipement : voir ci-dessous           |
| `getSunlight()`                                                                | Programmation solaire (spec 126), voir ci-dessous       |
| `getTariff()`                                                                  | Programmation tarifaire (spec 138), voir ci-dessous     |
| `energy.claimCapacity()` / `energy.getCapacityState()`                         | Demandes de surplus solaire (spec 140), voir ci-dessous |
| `equipmentData.publish()`                                                      | Donnée sur un équipement (spec 214), voir plus haut     |
| `history?.query()`                                                             | Lire l'historique de Sowel (spec 211), voir ci-dessous  |

Les helpers de lampes traitent une lampe liée à plusieurs modules comme une seule lampe (spec 266) : elle est allumée dès qu'un de ses modules l'est, et chaque module est piloté. `setLightsBrightness()` prend une valeur sur l'échelle du premier variateur de la lampe, et les autres reçoivent la même proportion de la leur. À l'extinction, le premier module passe en dernier : une recette qui écoute le `state` de la lampe trouve les autres déjà éteints. Une recette qui envoie ses propres ordres n'atteint que l'alias qu'elle nomme.

Ces helpers rendent la main tout de suite, avant de connaître le résultat des ordres : le tableau que renvoient `turnOnLights()` et `turnOffLights()` ne nomme que les lampes sans ordre marche/arrêt. Quand un ordre est refusé ou ne peut pas partir, Sowel l'écrit dans le journal de l'instance au niveau `error`, une ligne par module, par exemple `Living room (Ceiling relay, state_2) could not be turned on: Device timeout`. Les autres modules sont quand même pilotés, et votre recette n'a rien à journaliser pour cela.

`getSunlight(): { sunrise, sunset, isDaylight }` retourne les heures de soleil courantes (`"HH:MM"`, offsets spec 023 appliqués). À coupler avec l'événement `sunlight.changed` pour se resynchroniser d'un jour à l'autre ; les champs sont `null` tant que les heures ne sont pas calculées ou sans coordonnées maison.

### `getTariff()` : heures creuses, lecture seule

`getTariff(): { configured, offPeakToday, isOffPeakNow }` retourne le planning HP/HC configuré dans **Administration → Contrat**, pour qu'une recette de délestage (chauffe-eau, pompe de piscine, recharge VE) n'ait pas à redemander des heures que l'instance connaît déjà.

```typescript
const tariff = ctx.helpers.getTariff();
if (tariff.configured && tariff.offPeakToday.length > 0) {
  // [{ start: "22:00", end: "06:00", tariff: "hc" }, ...] — un créneau dont
  // `end` n'est pas après `start` passe minuit.
  const { start, end } = tariff.offPeakToday[0];
} else {
  // Rien de configuré — repli sur les créneaux propres à la recette.
}
```

Trois propriétés sur lesquelles s'appuyer :

- **Lecture seule par construction.** Chaque appel construit un objet neuf copié depuis le cache du `TariffClassifier`. Une recette ne peut ni atteindre ni muter le planning sur lequel tourne la facturation d'énergie, et il n'existe aucun setter.
- **Les prix ne sont pas exposés.** Savoir _quand_ l'énergie est bon marché suffit pour placer une charge ; le prix est une donnée commerciale, et un package de recette est du code tiers qui peut republier ce qu'on lui confie. `offPeakToday` porte le planning et rien d'autre.
- **Toujours une réponse pour le cas non configuré.** `configured` vaut `false` sur une instance neuve ou dont le propriétaire n'a jamais rempli la page tarif. Prévoir le repli sur les créneaux propres à la recette plutôt que de refuser de fonctionner.

`offPeakToday` reflète le jour de semaine local courant, et la saison du jour quand l'utilisateur a saisi un planning d'été et un d'hiver (spec 204) : un planning qui ne couvre que les jours ouvrés donne une liste vide le dimanche. Relire la valeur plutôt que la mettre en cache au démarrage.

### `energy` : demandes de capacité sur le surplus (spec 140)

Une recette ne lit jamais le compteur réseau pour décider de consommer : un
arbitre unique dans le core est le seul lecteur du compteur, tient les comptes
de réservation et répartit le surplus dans l'ordre de priorité **choisi par
l'utilisateur**. Une recette exprime un besoin et réagit aux rappels :

```typescript
const claim = ctx.helpers.energy?.claimCapacity({
  equipmentId: pumpId,
  watts: 600, // sert uniquement à décider du démarrage
  // Ne pas passer `toleratedImportW` : depuis le core 1.50 (#550), la tolérance
  // d'import est une propriété de l'équipement (« Import toléré (W) » de son
  // profil énergie), réglée une fois par l'utilisateur et lue par l'arbitre.
  // Ne la passer ici que pour surcharger le profil pour une demande précise.
  slack: "none", // "some"/"high" descendent dans la liste de l'utilisateur, jamais l'inverse
  note: "filtration sur surplus",
  onGranted: () => pumpOn(),
  onRevoked: (reason) => pumpOff(), // une recette de confort abandonne son bonus de surplus au lieu de couper
});
// plus tard : claim.release() quand le besoin disparaît
```

`claimCapacity` retourne un handle (`status()`, `deniedReason`, `release()`, `reportNeed()`).
Les refus sont typés : `not-profiled`, `equipment-already-claimed`,
`arbiter-disabled`, `override-active`. `energy.getCapacityState()` est un
instantané en lecture seule (`enabled`, `availableSurplusW`, `grants`).
`availableSurplusW` est le vrai solde réseau signé en watts (positif = export /
surplus, négatif = import / déficit), pas un total de réservations : il baisse
quand votre propre charge accordée consomme. Dans une maison avec batterie
domestique, c'est la puissance de la batterie moins celle du réseau : ce qui
charge la batterie compte comme du surplus. Une recette qui allume une charge sur
ce seul chiffre ignore la place que l'utilisateur a donnée à la batterie, et peut
prendre le soleil qui lui revenait. Demandez plutôt de la capacité : l'arbitre,
lui, applique cet ordre.

Règles pour les auteurs (spec 140, tenues par convention et auditées par le core) :

1. **Déclarer si votre charge a besoin de courant** (spec 166). Tant que votre
   demande est accordée, appeler `claim.reportNeed(true | false)` à chaque
   évaluation, et aussi depuis `onGranted`. C'est vous qui savez ce que votre
   charge est censée faire ; l'arbitre ne devrait pas avoir à le deviner à partir
   de l'électricité, et pour une charge sans mesure de puissance propre c'est la
   seule façon pour la surface d'arbitrage de la montrer au repos plutôt que
   « accordée » en permanence. La déclaration n'est consultée que pour un accord
   qu'aucune mesure n'a jamais décrit : une mesure fraîche gagne toujours, car elle
   dit ce que l'appareil FAIT quand vous dites ce que vous VOULEZ. Elle vaut pour
   un seul accord : une révocation l'efface, et il faut la redéclarer après le
   `onGranted` suivant.
2. **Une demande est un bonus, jamais un plan.** Garder un repli autonome
   (créneaux tarifaires, horaires, seuils) : c'est votre comportement sur les
   cores plus anciens (`ctx.helpers.energy === undefined`), quand l'arbitre est
   désactivé, après `meter-stale`, et dans les nombreuses maisons **sans
   production solaire**, où le mode tarifaire seul est un mode complet, jamais
   dégradé.
3. **Agir immédiatement sur les rappels.** La réservation est libérée à la
   révocation ; une révocation non suivie est détectée (`revoke-not-honored`) et
   l'équipement est temporairement compté comme fond de consommation.
4. **Ne jamais lire le compteur réseau** pour décider de consommer quand une
   demande est possible : une logique de compteur privée réintroduit
   l'oscillation que l'arbitre supprime.
5. **`release()` quand le besoin disparaît** : les watts reviennent à la charge
   suivante de la liste.
6. **Charges à quota impératif** : quand votre échéance vous oblige à tourner
   sans accord, tournez, mais gardez la demande ouverte pendant ce temps. Un
   accord qui arrive sur une charge déjà en marche rend les comptes de l'arbitre
   exacts, et le journal montre une entrée `unclaimed-run` au lieu d'un trou
   inexpliqué dans le surplus.
7. **Les charges modulables suivent leur budget** (spec 185). Une charge qui
   peut tirer n'importe quelle puissance dans une plage (une borne : 6 à 16 A)
   déclare cette plage plutôt qu'une puissance, applique chaque budget
   rapidement (dans `modulationSettleS`) et ne tire jamais au-delà :

   ```typescript
   const claim = ctx.helpers.energy?.claimCapacity({
     equipmentId: chargerId,
     watts: 1380, // lu par les cores plus anciens, qui ignorent `modulation`
     modulation: { minW: 1380, maxW: 3680, stepW: 230 },
     onGranted: () => start(),
     onRevoked: () => stop(),
     onBudget: (w) => setCurrent(Math.floor(w / 230)), // premier appel juste après onGranted
   });
   claim?.budgetW?.(); // le budget courant tant que la demande est accordée, sinon null
   ```

   La demande démarre et s'arrête à `minW` ; le budget monte lentement
   (l'objectif doit tenir, le changement précédent doit être absorbé) et baisse
   vite. Une plage avec `minW` ≤ 0, `maxW` < `minW` ou `stepW` ≤ 0 est refusée
   `invalid-modulation`. Une baisse que la charge ne suit pas est journalisée
   `budget-not-honored`.

### `history` : lire l'historique (spec 211)

`ctx.helpers.history.query({ equipmentId, alias, from, to?, aggregation })` lit les agrégats horaires ou journaliers que Sowel garde déjà dans InfluxDB, en lecture seule. Préférez-le à un échantillonnage maison : ce sont les chiffres que montrent les graphiques.

```typescript
if (ctx.helpers.history) {
  const { points, ok } = await ctx.helpers.history.query({
    equipmentId: meterId,
    alias: "energy",
    from: "-25h", // ISO-8601 ou relatif : -30m, -24h, -7d
    aggregation: "1h", // "1h" ou "1d" uniquement
  });
  // points : [{ time: "2026-11-17T14:00:00.000Z", value: 320 }, ...]
}
```

- **Optionnel.** Absent sur un cœur plus ancien et quand InfluxDB n'est pas branché : testez d'abord `ctx.helpers.history`.
- **Périodes complètes seulement, horodatées à leur début** (ISO-8601 UTC), quelle que soit la catégorie : le point `14:00` est l'heure 14:00–15:00. L'heure ou le jour en cours n'est jamais renvoyé, donc `-24h` à 15:42 donne 23 heures (16:00 la veille à 14:00 aujourd'hui) ; demandez `-25h` pour en avoir 24.
- **Jours.** `1d` coupe la pluie à minuit heure locale, l'énergie et les mesures continues (température…) à minuit UTC. Pour l'énergie par jour local, lisez `1h` et gardez les heures voulues. Pour les extrêmes du jour, lisez `<alias>_min_today` / `_max_today` : l'historique `1d` ne contient que des jours complets.
- **Creux.** Une période sans échantillon n'a pas de point ; rien n'est complété par des zéros. Les mesures continues portent aussi `min` et `max`.
- **Bornes.** La fenêtre est ramenée aux 7 derniers jours. `alias` doit être un binding de données ou une donnée calculée de l'équipement ; un binding booléen ou énuméré, un alias inconnu ou une fenêtre invalide répondent `{ points: [], ok: true }` sans requête.
- **`ok: false`** signifie qu'InfluxDB n'est pas configuré, injoignable ou en échec, ou que la limite de débit est atteinte, pas qu'il n'y a rien à lire. Un résultat partiel n'est jamais renvoyé.
- **Limite de débit.** Au plus 10 appels atteignant InfluxDB par minute glissante et par instance ; au-delà, l'appel répond `{ points: [], ok: false }` (il n'est jamais rejeté). Un appel par série et par heure close reste très loin de la limite. Sur `ok: false`, gardez ce que vous avez déjà lu et reprenez au tick suivant.

## Événements de l'Event Bus

Événements clés auxquels les recettes s'abonnent typiquement :

| Event                    | Payload                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `zone.data.changed`      | `{ zoneId, aggregatedData: { motion, luminosity, ... } }`                                                        |
| `equipment.data.changed` | `{ equipmentId, alias, value, category }`                                                                        |
| `sunlight.changed`       | (sans payload) : heures de soleil recalculées (nouveau jour / transition) ; lire via `ctx.helpers.getSunlight()` |

## Cycle de vie

1. **Chargement** : `RecipeLoader.loadAll()` importe chaque package installé et activé et enregistre la définition de `createRecipe()` via `RecipeManager.registerExternal()`. Comme pour les plugins, le loader copie `dist/` dans un nouveau `.hot/<timestamp>/` à chaque chargement (les deux derniers sont gardés) et importe `index.js` depuis cette copie : un `dist/` de plusieurs fichiers est rechargé en entier (issue #1073). Les fichiers hors de `dist/` ne sont pas copiés : un fichier qu'une recette lit à l'exécution doit être livré dans `dist/` et atteint relativement à `import.meta.url`
2. **Instanciation** : l'utilisateur crée via l'API → `validate()` → persisté en SQLite → `createInstance()`
3. **Restauration** : au redémarrage moteur, les instances activées sont chargées depuis la DB et `createInstance()` est appelé
4. **Mise à jour des params** : `stop("restart")` (`stop("disable")` si un équipement ou une zone change) → mise à jour des params en DB → `validate()` → `createInstance()` avec les nouveaux params
5. **Mise à jour de la recette** : nouvelle version du package installée → définition ré-enregistrée depuis une nouvelle copie de `dist/`, tous fichiers compris → les instances en cours sont redémarrées pour exécuter la nouvelle version (issue #349). Inutile de redémarrer Sowel, et inutile de bundler la recette en un seul fichier pour cela
6. **Suppression** : `stop("delete")` → retiré de la DB (cascade sur state + logs)

## Recettes existantes

Le catalogue vivant est `plugins/registry.json` dans le repo Sowel (chaque entrée `"type": "recipe"`, un dépôt GitHub par recette). Bons exemples à copier :

| Dépôt                          | Illustre                                                              |
| ------------------------------ | --------------------------------------------------------------------- |
| `sowel-recipe-schedule-on-off` | Timers, bornes solaires (`getSunlight`), slots select, i18n, tests    |
| `sowel-recipe-state-watch`     | Surveillance générique d'une clé de donnée avec alarme                |
| `sowel-recipe-appliance-cycle` | Publie une valeur sur un équipement (spec 214), lève sa propre alarme |
| `sowel-recipe-motion-light`    | Pattern classique capteur vers actionneur avec délai                  |

## Checklist

- [ ] Dépôt externe `sowel-recipe-<id>` avec `manifest.json` (`type: "recipe"`, `repo` égal au dépôt GitHub) et `dist/index.js` exportant `createRecipe()`
- [ ] La définition porte id, name, description, slots, i18n (FR + EN)
- [ ] `validate()` vérifie tous les params, lève une erreur si invalide
- [ ] `createInstance()` s'abonne aux événements, stocke les unsubs ; déclencheurs protégés contre les re-déclenchements (`equipment.data.changed` peut re-émettre une valeur inchangée : mémoriser la dernière valeur vue et ne réagir qu'aux vraies transitions)
- [ ] `stop()` annule tous les timers et désabonne (idempotent)
- [ ] Tests écrits et passants dans le dépôt de la recette (`npm test`), `npm run build` propre
- [ ] Tarball `sowel-recipe-<id>-<version>.tar.gz` attaché à la release GitHub `v<version>`, version du manifest égale au tag
- [ ] Installée et testée sur une instance réelle via une source personnelle (spec 136) ou une entrée de registre
