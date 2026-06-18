import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { PERIOD_CONFIGS, getOfficialPeriodPointAdjustment, getPeriodConfig, getPeriodKeyFromTournament, isOfficialUnreflectedTournament, parseDateString } from './period-config.js';
import { classifyTournament } from './tournament-classifier.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TOOL_DIR = dirname(__dirname);

const DEFAULT_CHUNKS_DIR = join(TOOL_DIR, '..', 'dmp-ranking-public-main', 'data', 'player-chunks');
const DEFAULT_OFFICIAL_DIR = join(TOOL_DIR, 'data', 'period-rankings');
const DEFAULT_CACHE_FILE = join(TOOL_DIR, 'data', 'event-meta-cache.json');
const DEFAULT_OUTPUT_DIR = join(TOOL_DIR, 'data', 'verification', 'period-ranking-calculated');
const DEFAULT_DETAIL_LIMIT = 300;

function parseArgs(argv) {
  const options = {
    target: 'all-periods',
    chunksDir: DEFAULT_CHUNKS_DIR,
    officialDir: DEFAULT_OFFICIAL_DIR,
    cacheFile: DEFAULT_CACHE_FILE,
    outputDir: DEFAULT_OUTPUT_DIR,
    detailLimit: DEFAULT_DETAIL_LIMIT
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--') && options.target === 'all-periods') {
      options.target = arg;
    } else if (arg === '--chunks-dir') {
      options.chunksDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--chunks-dir=')) {
      options.chunksDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--official-dir') {
      options.officialDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--official-dir=')) {
      options.officialDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--cache-file') {
      options.cacheFile = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--cache-file=')) {
      options.cacheFile = arg.split('=').slice(1).join('=');
    } else if (arg === '--output-dir') {
      options.outputDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--output-dir=')) {
      options.outputDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--detail-limit') {
      options.detailLimit = Number(argv[index + 1]);
      index += 1;
    } else if (arg.startsWith('--detail-limit=')) {
      options.detailLimit = Number(arg.split('=')[1]);
    }
  }

  return {
    ...options,
    chunksDir: resolve(options.chunksDir),
    officialDir: resolve(options.officialDir),
    cacheFile: resolve(options.cacheFile),
    outputDir: resolve(options.outputDir),
    detailLimit: Number.isFinite(options.detailLimit) && options.detailLimit >= 0 ? options.detailLimit : DEFAULT_DETAIL_LIMIT
  };
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function listChunkFiles(chunksDir) {
  return readdirSync(chunksDir)
    .filter((file) => /^chunk-\d+\.json$/.test(file))
    .map((file) => ({
      file,
      numeric: Number(file.match(/^chunk-(\d+)\.json$/)?.[1] || 0)
    }))
    .sort((a, b) => a.numeric - b.numeric)
    .map((entry) => join(chunksDir, entry.file));
}

function normalizeOfficialPlayers(data) {
  return (data.players || data.rankings || [])
    .map((player) => ({
      playerId: Number(player.playerId || player.userId || 0),
      name: player.name || player.player || '',
      officialRank: Number(player.rank || 0),
      officialPoints: Number(player.points || 0)
    }))
    .filter((player) => player.playerId);
}

function getPeriodKeys(target) {
  if (target === 'all-periods') return PERIOD_CONFIGS.map((config) => config.periodKey);
  return target.split(',').map((period) => period.trim()).filter(Boolean);
}

function getTournamentKey(entry) {
  return `${Number(entry.shopId || 0)}-${Number(entry.eventId || 0)}-${Number(entry.seq || 0)}`;
}

function buildTournamentForClassification(entry, eventMetaCache) {
  const key = getTournamentKey(entry);
  const cached = eventMetaCache[key] || {};
  return {
    key,
    date: entry.date,
    tournament: entry.tournament,
    title: entry.title || '',
    shopId: Number(entry.shopId || 0),
    eventId: Number(entry.eventId || 0),
    seq: Number(entry.seq || 0),
    resultUrl: entry.resultUrl || null,
    eventUrl: entry.eventUrl || null,
    eventMeta: cached.eventMeta || null
  };
}

function createPlayer(playerId, name) {
  return {
    playerId,
    name,
    rawPoints: 0,
    calculatedPoints: 0,
    invalidPoints: 0,
    tournamentCount: 0,
    calculatedRank: 0,
    entries: []
  };
}

function getWeekKey(date) {
  const day = date.getDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(date);
  monday.setDate(date.getDate() - diff);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

function shouldApplyCsWeeklyCap(periodKey, entry) {
  const periodConfig = getPeriodConfig(periodKey);
  const date = parseDateString(String(entry.date || '').replace(/-/g, '/'));
  if (!periodConfig || !date) return false;
  return periodConfig.start >= parseDateString('2024/04/01') && entry.eventType === 'CS';
}

function applyEffectivePoints(periodKey, player) {
  const weeklyCsEntries = new Map();
  let total = 0;

  for (const entry of player.entries) {
    entry.counted = true;
    entry.excludeReason = null;
    const date = parseDateString(String(entry.date || '').replace(/-/g, '/'));
    if (!shouldApplyCsWeeklyCap(periodKey, entry) || !date) {
      total += entry.points;
      continue;
    }

    entry.weekKey = getWeekKey(date);
    entry.counted = false;
    entry.excludeReason = 'cs-weekly-top2-cap';
    if (!weeklyCsEntries.has(entry.weekKey)) weeklyCsEntries.set(entry.weekKey, []);
    weeklyCsEntries.get(entry.weekKey).push(entry);
  }

  for (const weekEntries of weeklyCsEntries.values()) {
    weekEntries
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        return String(b.date).localeCompare(String(a.date));
      })
      .forEach((entry, index) => {
        if (index < 2) {
          entry.counted = true;
          entry.excludeReason = null;
          total += entry.points;
        }
      });
  }

  const adjustment = getOfficialPeriodPointAdjustment(periodKey, player.playerId);
  const adjustmentPoints = Number(adjustment.points || 0);
  player.officialPeriodAdjustmentPoints = adjustmentPoints;
  player.officialPeriodAdjustmentReason = adjustment.reason || null;
  player.calculatedPoints = total + adjustmentPoints;
  player.invalidPoints = Math.max(player.rawPoints - total, 0);
}

function assignCompetitionRanks(players) {
  let previousPoints = null;
  let previousRank = 0;
  players.forEach((player, index) => {
    if (player.calculatedPoints === previousPoints) {
      player.calculatedRank = previousRank;
    } else {
      player.calculatedRank = index + 1;
      previousRank = player.calculatedRank;
      previousPoints = player.calculatedPoints;
    }
  });
}

function buildCalculatedPeriod(periodKey, options, eventMetaCache) {
  const playersMap = new Map();
  const chunkFiles = listChunkFiles(options.chunksDir);

  for (const chunkFile of chunkFiles) {
    const chunkData = readJson(chunkFile);
    for (const player of chunkData.players || []) {
      const playerId = Number(player.playerId || 0);
      if (!playerId) continue;

      for (const tournamentEntry of player.tournaments || []) {
        if (getPeriodKeyFromTournament(tournamentEntry) !== periodKey) continue;
        if (isOfficialUnreflectedTournament(tournamentEntry, periodKey, playerId)) continue;

        const tournament = buildTournamentForClassification(tournamentEntry, eventMetaCache);
        const { eventType, format } = classifyTournament(tournament);
        if (!playersMap.has(playerId)) playersMap.set(playerId, createPlayer(playerId, player.name || ''));
        const calculatedPlayer = playersMap.get(playerId);
        const points = Number(tournamentEntry.points || 0);
        calculatedPlayer.rawPoints += points;
        calculatedPlayer.tournamentCount += 1;
        calculatedPlayer.entries.push({
          tournamentKey: tournament.key,
          date: tournamentEntry.date,
          tournament: tournamentEntry.tournament || tournamentEntry.title || '',
          shopId: tournament.shopId,
          eventId: tournament.eventId,
          seq: tournament.seq,
          eventType,
          format,
          rank: String(tournamentEntry.rank || ''),
          points,
          resultUrl: tournament.resultUrl,
          eventUrl: tournament.eventUrl,
          eventMeta: tournament.eventMeta
            ? {
                name: tournament.eventMeta.name || null,
                format: tournament.eventMeta.format || null,
                isRemote: Boolean(tournament.eventMeta.isRemote)
              }
            : null
        });
      }
    }
  }

  const players = [...playersMap.values()];
  players.forEach((player) => applyEffectivePoints(periodKey, player));
  players.sort((a, b) => {
    if (b.calculatedPoints !== a.calculatedPoints) return b.calculatedPoints - a.calculatedPoints;
    if (b.rawPoints !== a.rawPoints) return b.rawPoints - a.rawPoints;
    if (b.tournamentCount !== a.tournamentCount) return b.tournamentCount - a.tournamentCount;
    return a.name.localeCompare(b.name, 'ja');
  });
  assignCompetitionRanks(players);
  return players;
}

function buildVerificationForPeriod(periodKey, options, eventMetaCache) {
  const officialFile = join(options.officialDir, `${periodKey}.json`);
  if (!existsSync(officialFile)) {
    return {
      period: periodKey,
      status: 'missing-official',
      officialFile
    };
  }

  const officialData = readJson(officialFile);
  const officialPlayers = normalizeOfficialPlayers(officialData);
  const officialById = new Map(officialPlayers.map((player) => [player.playerId, player]));
  const calculatedPlayers = buildCalculatedPeriod(periodKey, options, eventMetaCache);

  const players = calculatedPlayers.map((player) => {
    const official = officialById.get(player.playerId);
    return {
      playerId: player.playerId,
      name: player.name || official?.name || '',
      officialRank: official?.officialRank ?? null,
      officialPoints: official?.officialPoints ?? null,
      calculatedRank: player.calculatedRank,
      calculatedPoints: player.calculatedPoints,
      officialPeriodAdjustmentPoints: player.officialPeriodAdjustmentPoints || 0,
      officialPeriodAdjustmentReason: player.officialPeriodAdjustmentReason || null,
      rawPoints: player.rawPoints,
      invalidPoints: player.invalidPoints,
      diff: official ? player.calculatedPoints - official.officialPoints : null,
      tournamentCount: player.tournamentCount
    };
  });

  const pointDiffPlayers = players
    .filter((player) => player.officialPoints !== null && player.diff !== 0)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  const rankDiffPlayers = players.filter((player) => player.officialRank !== null && player.officialRank !== player.calculatedRank);
  const missingOfficialPlayers = players.filter((player) => player.officialRank === null && player.calculatedPoints > 0);
  const calculatedById = new Set(players.map((player) => player.playerId));
  const missingCalculatedPlayers = officialPlayers.filter((player) => !calculatedById.has(player.playerId));

  const detailPlayers = new Set(pointDiffPlayers.slice(0, options.detailLimit).map((player) => player.playerId));
  const details = calculatedPlayers
    .filter((player) => detailPlayers.has(player.playerId))
    .map((player) => {
      const official = officialById.get(player.playerId);
      return {
        playerId: player.playerId,
        name: player.name || official?.name || '',
        officialRank: official?.officialRank ?? null,
        officialPoints: official?.officialPoints ?? null,
        calculatedRank: player.calculatedRank,
        calculatedPoints: player.calculatedPoints,
        officialPeriodAdjustmentPoints: player.officialPeriodAdjustmentPoints || 0,
        officialPeriodAdjustmentReason: player.officialPeriodAdjustmentReason || null,
        rawPoints: player.rawPoints,
        invalidPoints: player.invalidPoints,
        diff: official ? player.calculatedPoints - official.officialPoints : null,
        entries: player.entries
          .slice()
          .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      };
    });

  return {
    period: periodKey,
    status: pointDiffPlayers.length || rankDiffPlayers.length || missingOfficialPlayers.length || missingCalculatedPlayers.length ? 'diff' : 'ok',
    official: {
      file: officialFile,
      players: officialPlayers.length,
      firstRank: officialPlayers[0]?.officialRank ?? null,
      lastRank: officialPlayers[officialPlayers.length - 1]?.officialRank ?? null,
      provisional: Boolean(officialData.provisional)
    },
    calculated: {
      players: calculatedPlayers.length
    },
    summary: {
      comparedPlayers: players.filter((player) => player.officialRank !== null).length,
      pointDiffCount: pointDiffPlayers.length,
      rankDiffCount: rankDiffPlayers.length,
      missingOfficialCount: missingOfficialPlayers.length,
      missingCalculatedCount: missingCalculatedPlayers.length,
      detailCount: details.length
    },
    players,
    pointDiffPlayers,
    rankDiffPlayers: rankDiffPlayers.slice(0, 300),
    missingOfficialPlayers: missingOfficialPlayers.slice(0, 300),
    missingCalculatedPlayers: missingCalculatedPlayers.slice(0, 300),
    details
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const periodKeys = getPeriodKeys(options.target);
  const eventMetaCache = existsSync(options.cacheFile) ? readJson(options.cacheFile) : {};
  mkdirSync(options.outputDir, { recursive: true });

  const summaries = [];
  for (const periodKey of periodKeys) {
    console.log(`[VERIFY] ${periodKey}`);
    const result = buildVerificationForPeriod(periodKey, options, eventMetaCache);
    const outputFile = join(options.outputDir, `${periodKey}.json`);
    writeFileSync(outputFile, JSON.stringify(result, null, 2), 'utf8');
    summaries.push({
      period: periodKey,
      status: result.status,
      officialPlayers: result.official?.players ?? 0,
      calculatedPlayers: result.calculated?.players ?? 0,
      ...result.summary,
      outputFile
    });
  }

  const summaryOutput = {
    generatedAt: new Date().toISOString(),
    periodCount: summaries.length,
    summaries
  };
  const summaryFile = join(options.outputDir, 'summary.json');
  writeFileSync(summaryFile, JSON.stringify(summaryOutput, null, 2), 'utf8');

  console.log(`Saved summary: ${summaryFile}`);
  summaries.forEach((summary) => {
    console.log(`${summary.period}: pointDiff=${summary.pointDiffCount ?? '-'} rankDiff=${summary.rankDiffCount ?? '-'} details=${summary.detailCount ?? '-'}`);
  });
}

main();
