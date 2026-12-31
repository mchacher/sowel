# Interface { #frontend-architecture }

Comment l'interface web reçoit ses données, charge ses pages, et d'où vient son apparence.
{ .sowel-lead }

C'est une application React dans `ui/`, un projet Vite à part, qui s'installe sur un téléphone (PWA).

## État { #state-management }

Un store **Zustand** par domaine (appareils, équipements, zones, modes, recettes) tient les données. Le WebSocket les met à jour à mesure que les événements arrivent. Quand il se reconnecte, les stores se rattrapent, avec ce qui a changé ou avec tout.

## Styles { #styling }

- Des classes utilitaires Tailwind, sans fichier CSS à part.
- Une conception pour le téléphone d'abord, avec des seuils à 640 et 1024 px.
- Un mode sombre, par la stratégie `class` de Tailwind, pour un tableau de bord lu la nuit.

## Langues { #internationalization }

L'anglais et le français, dans `ui/src/i18n/locales/en.json` et `fr.json`. Une recette porte ses propres traductions, dans son champ `i18n` ([comment faire](../recipe-development.md#traductions-i18n)).

## Découpage du code { #code-splitting-1187 }

Issue #1187. Le premier chargement contient les pages publiques, la mise en page, l'Accueil et la Maison. Toute autre page est un morceau à part (`lazyPage` dans `ui/src/lib/lazy-page.ts`), téléchargé à la première visite.

- **Pendant qu'un morceau charge**, une visite directe montre une roue de chargement dans la mise en page. Un clic dans l'application garde la page précédente à l'écran, parce que React Router navigue dans une transition.
- **Un onglet ouvert avant une mise à jour** peut demander un morceau que le serveur n'a plus. `lazyPage` recharge alors la page, une fois par 10 s au plus, et ensuite l'écran d'erreur de la page prend le relais. Quand le serveur ne répond pas du tout, il ne recharge pas : il réessaie au retour du réseau, ou toutes les 5 s.
- **Une page en échec** laisse la barre du haut et le menu utilisables, puisque chaque page a son propre écran d'erreur, remis à zéro à la navigation.
- `hls.js` se charge à l'ouverture du direct d'une caméra. Les icônes de plugins viennent de la liste fermée de `ui/src/lib/plugin-icons.ts`. Une règle de lint refuse l'import global de `lucide-react` et l'import statique de `hls.js`.
- **Hors ligne**, une PWA installée ouvre toutes les pages : le service worker garde chaque morceau, dans la limite de 2 Mio par fichier de Workbox.
- **La CI vérifie la taille du premier chargement** (`npm run check:bundle` dans `ui/`) : 1 300 000 octets au plus pour le morceau d'entrée, 1 400 000 avec ceux chargés avec lui.

## Ouverture de l'application { #startup }

Spec 276. Ce qui se passe entre le lancement et un accueil utilisable, dans l'ordre :

1. `public/splash.js` décide avant le premier affichage si l'animation d'ouverture se montre. Il lit la copie, sur cet appareil, du choix du compte (`sowel_startup_animation`), écrite par `useAuth`.
2. Un navigateur qui a une session la reprend en un appel, `POST /auth/refresh`. `GET /auth/status` n'est lu que sans session, ou quand cet appel échoue.
3. La mise en page et la page lisent leurs listes. Des lectures identiques envoyées ensemble partagent une seule requête (`fetchJSON`).
4. Ce que la page ne montre pas les attend (`ui/src/lib/first-load.ts`) : les appareils, les compteurs de mises à jour, et la lecture complète faite à l'ouverture du WebSocket.

Rien n'est demandé à un autre serveur : la police du logo est dans `ui/index.html`, et celle de l'interface est gardée par le service worker.

## Design system { #design-system }

Les règles complètes sont dans [`design-system/`](https://github.com/mchacher/sowel/tree/main/design-system) du dépôt.

| Propriété                | Valeur                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Police du texte**      | Inter, avec `tabular-nums` pour les nombres                                                                                                     |
| **Police à chasse fixe** | JetBrains Mono, seulement pour les logs, le JSON, les identifiants, les versions et le code                                                     |
| **Couleur principale**   | `#1A4F6E` (bleu océan), survol `#144159`, clair `#EEF5F8`. `bg-primary-fill` porte du texte, `bg-primary` (l'encre) jamais                      |
| **Rôles des couleurs**   | L'ambre `#F2C035` veut dire allumé ou en marche, rien d'autre. Les autres sont dans `design-system/tokens.md`, section 1.2                      |
| **Espacement**           | Multiples de 4 px                                                                                                                               |
| **Arrondi**              | 6 px pour les contrôles (`rounded-sm`), 10 px pour les cartes (`rounded-md`), 16 px pour les fenêtres et panneaux (`rounded-lg`), ou complet    |
| **Cartes**               | Classe `card` : sans bordure, une ombre douce en clair, un ton plus clair en sombre. Un groupe dans une carte est en creux (`bg-background`)    |
| **Tailles de texte**     | `text-micro` 11, `caption` 12, `small` 13, `body` 14, `lead` 16, `title` 20, `display` 28, `value` 40 px. Le lint refuse les autres             |
| **Contrôles**            | Les champs et boutons secondaires gardent `border border-border` et un anneau de focus. `shadow-lg` est pour les fenêtres, panneaux et popovers |
| **Icônes**               | Lucide React, trait de 1,5 px                                                                                                                   |
