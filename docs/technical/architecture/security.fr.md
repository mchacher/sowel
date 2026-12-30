# Accès et sécurité { #authentication-authorization }

Qui a droit à quoi, comment une session commence et finit, et ce qui protège le serveur.
{ .sowel-lead }

## Comptes et sessions { #accounts-and-sessions }

| Sujet                 | Fonctionnement                                                                                                                                                                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Rôles**             | `admin`, puis `standard`. La [référence API](../api-reference.md#roles-et-autorisation) dit quelles routes sont ouvertes à chacun.                                                                                                                                                                                                |
| **Mots de passe**     | bcrypt, coût 12                                                                                                                                                                                                                                                                                                                   |
| **Sessions**          | JWT signé en HS256. Un jeton d'accès dure 15 minutes, un jeton de renouvellement 30 jours.                                                                                                                                                                                                                                        |
| **Jetons d'API**      | Préfixe `swl_`, 32 octets aléatoires, seul le hash SHA-256 est stocké. Les anciens préfixes `wch_` et `cbl_` marchent encore.                                                                                                                                                                                                     |
| **Jetons restreints** | Préfixe `swa_`. Une portée réduit le jeton à une liste de routes, `SCOPE_ALLOWLISTS`, avant même de regarder le rôle : `assistant` lit les équipements et envoie des intentions (spec 241), `display` lit ce qu'un écran mural affiche et n'a pas de WebSocket (spec 274). Une portée que le serveur ne connaît pas n'ouvre rien. |
| **Premier démarrage** | `POST /api/v1/auth/setup` crée le premier administrateur                                                                                                                                                                                                                                                                          |

**Toute route `/api/v1/*` demande une authentification**, par un hook `onRequest` global de Fastify (spec 105). Les routes publiques sont les `PUBLIC_ROUTES` de `src/auth/auth-middleware.ts` (`/health`, `/auth/status`, `/auth/setup`, `/auth/login`, `/auth/refresh`, `/auth/mfa/verify`), les retours OAuth des plugins et les routes du visiteur des [accès partagés](#shared-access-spec-181). Une nouvelle route est protégée tant qu'elle ne les rejoint pas.

### Fin des sessions { #session-revocation }

`verifyAccessToken` relit le compte à chaque requête HTTP (issue #1305). Un compte désactivé ou supprimé est refusé, et le rôle qui s'applique est celui qui est stocké, quoi que dise le jeton.

- **Un changement de mot de passe** supprime les jetons de renouvellement du compte et augmente `users.token_version`, que chaque jeton d'accès porte dans son champ `tv`. Les jetons d'accès plus anciens sont alors refusés, et l'appelant reçoit une nouvelle paire.
- **Un changement de rôle, une désactivation ou une remise à zéro du second facteur par un administrateur** supprime les jetons de renouvellement de l'utilisateur.
- **Un WebSocket est vérifié à sa connexion.** Chacun de ces gestes ferme donc aussi les sockets ouverts de l'utilisateur, avec le code 1008 (issue #1307), qu'ils aient été ouverts avec un JWT ou un jeton d'API. Le client se reconnecte et trouve le compte tel qu'il est, ou 4001 si son jeton est refusé.

## Double authentification { #two-factor-authentication-spec-151 }

Spec 151. Chaque utilisateur peut activer un code TOTP (RFC 6238, `otplib`) dans **Mon compte > Sécurité**. `MfaService` (`src/auth/mfa-service.ts`) s'occupe de l'inscription, des codes, de 10 codes de secours à usage unique (stockés en hash SHA-256, et renouvelables) et des appareils de confiance.

```mermaid
flowchart TB
  accTitle: Connexion avec un second facteur
  accDescr: Une connexion avec le bon mot de passe donne les jetons de session quand le compte n'a pas de second facteur ou que l'appareil est de confiance. Sinon elle donne un mfaToken, que seule la route auth/mfa/verify accepte, avec un code TOTP ou de secours, avant de donner les jetons de session.
  login["POST /auth/login<br/>nom et mot de passe"]
  ask{"Second facteur ?"}
  pending["mfaToken<br/>pour une seule route"]
  verify["POST /auth/mfa/verify<br/>code TOTP ou de secours"]
  tokens["Jetons d'accès<br/>et de renouvellement"]:::key
  login --> ask
  ask -- "non, ou appareil de confiance" --> tokens
  ask -- oui --> pending --> verify --> tokens
```

- **Le jeton intermédiaire n'ouvre rien.** Un `JwtPayload` a un `purpose`, `access` ou `mfa_pending`, et `AuthService.verifyAccessToken()` refuse le second sur toute route protégée.
- **Un appareil de confiance** saute la seconde étape à ses connexions suivantes, avec un jeton opaque dont le serveur garde le hash. Il dure le temps choisi par l'utilisateur, `UserPreferences.mfaTrustedDeviceDays` (1 à 90 jours, 30 par défaut). Un changement de mot de passe les supprime tous.
- **Les essais sont limités** par utilisateur, en plus de la limite par adresse IP. 10 codes faux en 15 minutes, TOTP et codes de secours ensemble, répondent `429` avec `Retry-After` jusqu'à la fin des 15 minutes, même pour un bon code. Un succès, ou un redémarrage, remet le compte à zéro. L'étape du mot de passe n'est volontairement pas bloquée : n'importe qui pourrait alors bloquer l'accès du propriétaire.
- **Un téléphone perdu** ne se récupère ni par e-mail ni par SMS. Un administrateur peut désactiver le second facteur d'un autre (`DELETE /users/:id/mfa`). Un administrateur qui n'a plus accès à son compte lance `scripts/auth/reset-mfa.mjs <nom>` par `docker exec`.
- **Tables** : `user_mfa_totp`, `user_mfa_backup_codes` et `mfa_trusted_devices` (migration `022_mfa_totp.sql`).

La conception complète est dans la [spec 151](https://github.com/mchacher/sowel/tree/main/specs/151-mfa-totp).

## WebSocket { #websocket-authentication-spec-105 }

`/ws` demande une authentification (spec 105). Un navigateur ne peut pas ajouter d'en-tête à un WebSocket : il passe donc le jeton comme sous-protocole, `Sec-WebSocket-Protocol: bearer.<jeton>`. Les autres programmes peuvent utiliser `Authorization: Bearer <jeton>`.

| Code de fermeture | Sens                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `4001`            | Pas de jeton, ou un jeton refusé                                                                                      |
| `4003`            | L'en-tête `Origin` n'est pas dans les origines acceptées, ou la portée d'un jeton restreint n'a pas de flux en direct |
| `1008`            | Les sessions de l'utilisateur viennent d'être fermées                                                                 |

## En-têtes { #security-headers-spec-105 }

`@fastify/helmet` pose une Content-Security-Policy qui n'accepte que les scripts de la même origine, les styles en ligne (pour Tailwind) et les connexions WebSocket. Il envoie aussi `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, et HSTS quand la requête est venue en HTTPS.

## Origines acceptées { #cors-defaults }

`CORS_ORIGINS` vaut `http://localhost:3000,http://localhost:5173` par défaut. `*` est accepté et écrit un avertissement au démarrage, deux quand `API_HOST` n'est pas une adresse de bouclage.

## Accès partagés { #shared-access-spec-181 }

Spec 181. `src/shared-access/` permet à quelqu'un sans compte d'ouvrir un équipement `gate` pendant un temps, avec un code ou un lien. C'est désactivé par défaut (`sharedAccess.enabled`), et chacune de ses routes répond alors comme une route inconnue.

- **Un seul gestionnaire tient les règles.** `SharedAccessManager` sert les routes du propriétaire (`/api/v1/shared-access/*`), les routes anonymes de la page du visiteur (`/api/v1/shared-access/public/*`, aussi à `/access/api/*`) et le `deps.sharedAccess` donné aux plugins. Aucun d'eux ne touche directement `SharedAccessStore` (SQLite, migrations `035` et `036`).
- **Un appui est décidé, puis envoyé.** La décision regarde si l'accès est révoqué ou suspendu, ses dates et ses heures, si le portail est dans la liste et armé, et les plafonds. L'appui attend ensuite dans la file de son portail (`gate-queue.ts` : doubles appuis, 15 s par ordre, 5 en attente au plus) et passe par `EquipmentManager.executeOrder`, avec la source `{ kind: "shared_access" }`. Inversion, résolution de la valeur, suivi de livraison et fil d'activité en découlent.
- **La page du visiteur** est servie à partir de chaînes de texte par `guest-page.ts`, à `/access/`, à part de l'interface : CSP stricte, `no-store`, aucun cookie. Les échecs comptent dans un budget global qui arrête les tentatives au hasard (`guessing.ts`). Limiter les essais d'un visiteur est le travail du reverse proxy.
- **Secrets.** Les codes sont gardés en clair, parce que le propriétaire les dicte au téléphone. Les jetons de lien sont dérivés de `sharedAccess.linkSecret`, un par maison, que l'API des réglages ne renvoie jamais. Les jetons de téléphone sont aléatoires. Seuls les hash des jetons de lien et de téléphone sont stockés.

Voir aussi le [guide utilisateur](../../user/shared-access.md), l'[API](../api-reference.md#shared-access-spec-181) et la [spec 181](https://github.com/mchacher/sowel/tree/main/specs/181-shared-access).
