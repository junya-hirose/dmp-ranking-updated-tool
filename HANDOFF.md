# DMP Ranking Update Tools Handoff

This repository contains the update/scraping tools for the public DMP ranking dashboard.

## What Is Tracked

- Update scripts and npm metadata.
- Ranking snapshots such as `data/ranking-all-YYYY-MM-DD.json`.
- `data/rankings.json` and `data/latest.json`.
- Weekly source logs under `data/weekly-logs/`.
- Official period ranking references under `data/period-rankings/`.
- Lightweight indexes and caches used by the update process.

## What Is Not Tracked

The following files are generated and/or too large for a normal GitHub repository:

- `node_modules/`
- `logs/`
- `data/stats/`
- `data/public-split-output/`
- `data/public-pages-data/`
- `data/weekly-stats-by-week.json`
- `data/weekly-stats.json`
- `data/current-week-stats.json`

Run `npm install` after cloning. Generated data can be rebuilt from the tracked source logs and scripts.

## Fresh Setup

```powershell
cd dmp-ranking-update-tools
npm install
```

If the environment has a broken local proxy, clear it for update commands:

```powershell
$env:HTTP_PROXY=''
$env:HTTPS_PROXY=''
$env:ALL_PROXY=''
$env:GIT_HTTP_PROXY=''
$env:GIT_HTTPS_PROXY=''
```

## Weekly Full Update

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-scheduled-full-update.ps1 -Date 2026-06-17 -StartDate 2026-04-01 -Period 2026-1st
```

This updates ranking snapshots, weekly stats, period stats, player indexes, and public split data, then syncs the public-facing files to `..\dmp-ranking-public-main\data`.

## Ranking-Only Update

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run-scheduled-ranking-update.ps1 -Date 2026-06-17
```

## Local Public Preview

```powershell
cd ..\dmp-ranking-public-main
npx http-server -p 8080 -c-1
```

Open:

```text
http://localhost:8080
```

## Public Repository Push

After verifying the public dashboard:

```powershell
cd ..\dmp-ranking-public-main
git add data
git commit -m "Update rankings for YYYY-MM-DD"
git push origin main
```

## Notes

GitHub blocks individual files over 100 MB and warns over 50 MB. Keep large generated JSON out of this tools repository unless Git LFS is intentionally configured for a private data archive.
