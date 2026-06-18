import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

function getArg(name, fallback = '') {
  const prefix = `${name}=`;
  const value = process.argv.find(arg => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : fallback;
}

function parseJson(file) {
  return JSON.parse(readFileSync(file, 'utf-8'));
}

function normalizeId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function addId(targetMap, id, source) {
  const normalized = normalizeId(id);
  if (!normalized) return;
  const key = String(normalized);
  if (!targetMap.has(key)) {
    targetMap.set(key, { playerId: normalized, sources: new Set() });
  }
  targetMap.get(key).sources.add(source);
}

function findPreviousWeek(rankingsData, date) {
  return (rankingsData.weeks || [])
    .filter(week => week.date !== date)
    .sort((a, b) => new Date(b.date) - new Date(a.date))[0] || null;
}

function addChangedRankingPlayers(targetMap, date) {
  const rankingFile = join(rootDir, 'data', `ranking-all-${date}.json`);
  const legacyRankingFile = join(rootDir, 'data', `ranking-top1000-${date}.json`);
  const rankingsFile = join(rootDir, 'data', 'rankings.json');

  if (!existsSync(rankingFile) && !existsSync(legacyRankingFile)) {
    console.warn(`[WARN] ranking file not found for ${date}`);
    return { current: 0, changed: 0, previousDate: null };
  }
  if (!existsSync(rankingsFile)) {
    console.warn(`[WARN] rankings.json not found`);
    return { current: 0, changed: 0, previousDate: null };
  }

  const currentRanking = parseJson(existsSync(rankingFile) ? rankingFile : legacyRankingFile);
  const rankingsData = parseJson(rankingsFile);
  const previousWeek = findPreviousWeek(rankingsData, date);
  const previousById = new Map((previousWeek?.players || []).map(player => [String(player.playerId || player.userId), player]));

  let changed = 0;
  for (const player of currentRanking.rankings || []) {
    const id = normalizeId(player.userId || player.playerId);
    if (!id) continue;

    const previous = previousById.get(String(id));
    const pointChanged = !previous || Number(previous.points || 0) !== Number(player.points || 0);
    const rankChanged = !previous || Number(previous.rank || 0) !== Number(player.rank || 0);

    if (pointChanged || rankChanged) {
      addId(targetMap, id, 'ranking-changed');
      changed += 1;
    }
  }

  return {
    current: (currentRanking.rankings || []).length,
    changed,
    previousDate: previousWeek?.date || null
  };
}

function addWeeklyParticipants(targetMap, date) {
  const byWeekDir = join(rootDir, 'data', 'weekly-logs', 'by-week');
  if (!existsSync(byWeekDir)) {
    console.warn(`[WARN] weekly logs dir not found: ${byWeekDir}`);
    return { files: 0, participants: 0 };
  }

  let files = 0;
  let participants = 0;

  for (const fileName of readdirSync(byWeekDir)) {
    if (!fileName.endsWith('.json')) continue;

    const file = join(byWeekDir, fileName);
    const data = parseJson(file);
    if (data.endDate !== date) continue;

    files += 1;
    for (const tournament of data.tournaments || []) {
      for (const participant of tournament.participants || []) {
        const before = targetMap.size;
        addId(targetMap, participant.userId || participant.playerId, 'weekly-participant');
        if (targetMap.size > before) participants += 1;
      }
    }
  }

  return { files, participants };
}

function main() {
  const date = getArg('--date', process.argv[2] || '');
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    console.error('Usage: node scripts/build-player-update-targets.js --date=YYYY-MM-DD');
    process.exit(1);
  }

  const outputFile = getArg('--output', join(rootDir, 'data', `player-update-targets-${date}.json`));
  const targetMap = new Map();

  const rankingSummary = addChangedRankingPlayers(targetMap, date);
  const weeklySummary = addWeeklyParticipants(targetMap, date);

  const playerIds = Array.from(targetMap.values())
    .sort((a, b) => a.playerId - b.playerId)
    .map(entry => ({
      playerId: entry.playerId,
      sources: Array.from(entry.sources).sort()
    }));

  const output = {
    generatedAt: new Date().toISOString(),
    date,
    totalPlayers: playerIds.length,
    summaries: {
      ranking: rankingSummary,
      weekly: weeklySummary
    },
    playerIds
  };

  writeFileSync(outputFile, JSON.stringify(output, null, 2), 'utf-8');

  console.log(`✅ player update targets: ${outputFile}`);
  console.log(`📅 date: ${date}`);
  console.log(`🏆 ranking changed/new: ${rankingSummary.changed} / current=${rankingSummary.current} / previous=${rankingSummary.previousDate || '-'}`);
  console.log(`📊 weekly participants: ${weeklySummary.participants} / files=${weeklySummary.files}`);
  console.log(`👥 total unique targets: ${playerIds.length}`);
}

main();
