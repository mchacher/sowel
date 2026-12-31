# Scripts Energy

Scripts de maintenance pour l'infrastructure energy (InfluxDB + Netatmo).

Tous les scripts se lancent depuis la racine du projet :

```bash
npx tsx scripts/energy/<script>.ts [args]
```

**Avec une batterie domestique** (équipement `home_battery`, spec 258), les scripts qui réécrivent
la consommation refusent de tourner : `backfill-range`, `backfill-production`, `backfill-from-legrand`,
`backfill-shelly-archive`, `recompute-household-energy`, `aggregate-today`. Ils ne
connaissent que le compteur réseau et le compteur solaire, et remplaceraient des chiffres justes.
Une batterie supprimée ne laisse pas de trace en base : ne pas les lancer sur une période où la maison
en avait une.

## Architecture InfluxDB

```
sowel (raw)              — rétention 7 jours — points 30-min du poller Netatmo
  ↓ task: sowel-energy-sum-hourly (every: 1h, lookback: -7h)
sowel-energy-hourly      — rétention 2 ans   — somme par heure
  ↓ task: sowel-energy-sum-daily (every: 1h, 2 derniers jours locaux complets)
sowel-energy-daily       — rétention 10 ans  — somme par jour
```

Les tasks utilisent `timeSrc: "_start"` pour éviter le décalage +1h sur les timestamps.

## Backfill & Reconstruction

### `backfill-range.ts`

Backfill depuis l'API Netatmo pour une plage de dates.
Écrit dans les buckets `energy-hourly` et `energy-daily` (pas le raw — rétention 7j).

```bash
npx tsx scripts/energy/backfill-range.ts 2025-06-01 2025-09-13
```

- Requête Netatmo `getMeasure` par jour (scale=30min)
- Rate limit : pause 3s tous les 10 jours
- Idempotent : supprime les données existantes avant réécriture

### `aggregate-today.ts`

Re-agrège les données raw (bucket `sowel`) vers hourly + daily pour un jour donné.
Utile quand la task InfluxDB n'a pas encore rattrapé ou après une corruption.

```bash
npx tsx scripts/energy/aggregate-today.ts [YYYY-MM-DD]  # défaut: aujourd'hui
```

Le bucket `energy-daily` se reconstruit seul : au démarrage, Sowel recalcule depuis l'horaire les mois
dont un jour manque ou n'est pas posé à minuit, heure locale (#1750).

## Diagnostic

### `scan-gaps.ts`

Parcourt le bucket `energy-daily` pour l'année 2025 et liste les jours manquants.
Vérifie aussi la cohérence hourly vs daily sur un échantillon.

```bash
npx tsx scripts/energy/scan-gaps.ts
```

### `compare.ts`

Compare heure par heure les données raw (via `aggregateWindow`) vs hourly bucket.
Vérifie que les deux sources produisent les mêmes valeurs.

```bash
npx tsx scripts/energy/compare.ts
```

### `raw-inspect.ts`

Affiche les points raw bruts pour un jour et les définitions Flux des tasks InfluxDB.

```bash
npx tsx scripts/energy/raw-inspect.ts
```

### `arbiter-metrics.ts`

Affiche les métriques journalières de l'arbitre (spec 158) sur une plage de dates :
démarrages, court-cycles, temps accordé par charge, l'énergie exportée pendant
qu'une charge la réclamait (le vrai raté de l'arbitre) et celle exportée pendant
qu'une charge décalable était à l'arrêt (l'occasion d'ordonnancement).

Lit SQLite en lecture seule, donc utilisable sur un backup restauré sans instance
qui tourne.

```bash
npx tsx scripts/energy/arbiter-metrics.ts                          # 30 derniers jours
npx tsx scripts/energy/arbiter-metrics.ts --from 2026-08-01 --to 2026-08-31
npx tsx scripts/energy/arbiter-metrics.ts --db ./data/restore/sowel.db
```

La colonne `short` est la métrique clé : un démarrage révoqué avant
`minOnS + releaseHoldS` est une charge qui a démarré sur un surplus qui n'a pas
tenu. Plus c'est bas, mieux c'est.

## Migration HP/HC

### `classify-hphc.ts`

Classifie les données energy historiques en `energy_hp` / `energy_hc` selon le schedule tarif configuré dans les settings.

**Prérequis** : configurer le tarif dans Settings > Énergie **avant** d'exécuter. Faire une **sauvegarde InfluxDB** au préalable.

```bash
npx tsx scripts/energy/classify-hphc.ts
```

- Lit les points `energy` des 3 buckets (raw, hourly, daily)
- Classifie chaque point selon le schedule courant (prorata si transition mid-window)
- Écrit `energy_hp` et `energy_hc` avec les mêmes tags + timestamp
- Idempotent : peut être relancé sans risque
