import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { PERIOD_CONFIGS, getPeriodConfig, getPeriodKeyFromTournament, isOfficialUnreflectedTournament, parseDateString } from './period-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DEFAULT_CHUNKS_DIR = join(__dirname, '..', '..', 'dmp-ranking-public-main', 'data', 'player-chunks');
const DEFAULT_OUTPUT_FILE = join(__dirname, '..', 'data', 'player-period-rank-index.json');
const DEFAULT_CLASSIFICATION_INDEX_FILE = join(__dirname, '..', '..', 'dmp-ranking-public-main', 'data', 'player-tournament-classification-index.json');

function parseArgs(argv) {
  const options = {
    chunksDir: DEFAULT_CHUNKS_DIR,
    outputFile: DEFAULT_OUTPUT_FILE,
    classificationIndexFile: DEFAULT_CLASSIFICATION_INDEX_FILE
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--chunks-dir') {
      options.chunksDir = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--output') {
      options.outputFile = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--classification-index') {
      options.classificationIndexFile = argv[index + 1];
      index += 1;
    }
  }

  return {
    chunksDir: resolve(options.chunksDir),
    outputFile: resolve(options.outputFile),
    classificationIndexFile: resolve(options.classificationIndexFile)
  };
}

function parseJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function toDateText(dateStr) {
  return String(dateStr || '').replace(/\//g, '-');
}

function parseTournamentDate(dateStr) {
  const match = String(dateStr || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function getWeekKey(date) {
  const day = date.getDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(date);
  monday.setDate(date.getDate() - diff);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

function getTournamentKey(tournament) {
  return `${Number(tournament?.shopId || tournament?.ShopID || 0)}-${Number(tournament?.eventId || tournament?.EventID || 0)}-${Number(tournament?.seq || tournament?.Seq || 0)}`;
}

function loadClassificationIndex(path) {
  if (!existsSync(path)) return {};
  const data = parseJson(path);
  return data.index || data || {};
}

function getChunkFiles(chunksDir) {
  const indexFile = join(chunksDir, 'chunk-index.json');
  if (existsSync(indexFile)) {
    const index = parseJson(indexFile);
    return (index.chunks || [])
      .map((chunk) => Number(chunk.chunkIndex))
      .filter((chunkIndex) => Number.isFinite(chunkIndex))
      .sort((a, b) => a - b)
      .map((chunkIndex) => join(chunksDir, `chunk-${chunkIndex}.json`));
  }

  return readdirSync(chunksDir)
    .filter((name) => /^chunk-\d+\.json$/.test(name))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    .map((name) => join(chunksDir, name));
}

function createAggregate(player) {
  return {
    playerId: Number(player?.playerId || 0),
    name: String(player?.name || ''),
    totalPoints: 0,
    tournamentCount: 0,
    entries: []
  };
}

function shouldApplyCsWeeklyCap(entry, periodKey) {
  if (entry.eventType !== 'CS') return false;
  const periodConfig = getPeriodConfig(periodKey);
  if (!periodConfig) return false;
  return periodConfig.start >= parseDateString('2024/04/01');
}

function calculateEffectivePoints(entries, periodKey) {
  let total = 0;
  const weeklyEntries = new Map();

  for (const entry of entries) {
    const date = parseTournamentDate(entry.date);
    if (!date || !shouldApplyCsWeeklyCap(entry, periodKey)) {
      total += entry.points;
      continue;
    }

    const weekKey = getWeekKey(date);
    if (!weeklyEntries.has(weekKey)) weeklyEntries.set(weekKey, []);
    weeklyEntries.get(weekKey).push(entry);
  }

  for (const weekEntries of weeklyEntries.values()) {
    weekEntries
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        return String(b.date || '').localeCompare(String(a.date || ''));
      })
      .slice(0, 2)
      .forEach((entry) => {
        total += Number(entry.points || 0);
      });
  }

  return total;
}

function rankAggregates(playerMap, periodKey) {
  const rankedPlayers = [...playerMap.values()]
    .map((player) => ({
      ...player,
      totalPoints: calculateEffectivePoints(player.entries, periodKey)
    }))
    .filter((player) => player.playerId && player.totalPoints > 0)
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.tournamentCount !== a.tournamentCount) return b.tournamentCount - a.tournamentCount;
      return a.playerId - b.playerId;
    });

  let previousPoints = null;
  let previousRank = 0;
  return rankedPlayers.map((player, index) => {
    const rank = player.totalPoints === previousPoints ? previousRank : index + 1;
    previousPoints = player.totalPoints;
    previousRank = rank;
    return {
      ...player,
      rank
    };
  });
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const chunkFiles = getChunkFiles(options.chunksDir);
  const classificationIndex = loadClassificationIndex(options.classificationIndexFile);
  const periodMap = new Map();

  for (const config of PERIOD_CONFIGS) {
    periodMap.set(config.periodKey, {
      periodKey: config.periodKey,
      period: config.label,
      date: toDateText(config.end),
      players: new Map()
    });
  }

  console.log(`[INFO] player chunks: ${chunkFiles.length.toLocaleString()}`);

  chunkFiles.forEach((chunkFile, index) => {
    console.log(`[CHUNK ${index + 1}/${chunkFiles.length}] ${chunkFile}`);
    const chunk = parseJson(chunkFile);

    for (const player of chunk.players || []) {
      for (const tournament of player.tournaments || []) {
        const periodKey = getPeriodKeyFromTournament(tournament);
        const period = periodMap.get(periodKey);
        if (!period) continue;
        if (isOfficialUnreflectedTournament(tournament, periodKey, Number(player.playerId || 0))) continue;

        const points = Number(tournament.points || 0);
        let aggregate = period.players.get(Number(player.playerId || 0));
        if (!aggregate) {
          aggregate = createAggregate(player);
          period.players.set(aggregate.playerId, aggregate);
        }
        aggregate.tournamentCount += 1;
        const tournamentKey = getTournamentKey(tournament);
        const classification = classificationIndex[tournamentKey] || [];
        aggregate.entries.push({
          tournamentKey,
          date: tournament.date,
          eventType: classification[0] || null,
          points
        });
      }
    }
  });

  const players = {};
  const periods = [];

  for (const period of periodMap.values()) {
    const rankedPlayers = rankAggregates(period.players, period.periodKey);
    periods.push({
      periodKey: period.periodKey,
      period: period.period,
      date: period.date,
      playerCount: rankedPlayers.length
    });

    for (const player of rankedPlayers) {
      if (!players[player.playerId]) players[player.playerId] = [];
      players[player.playerId].push([
        period.period,
        period.date,
        player.rank,
        player.totalPoints
      ]);
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    source: 'player-chunks',
    scope: 'completed periods only, players with totalPoints > 0',
    periodCount: periods.length,
    periods,
    players
  };

  mkdirSync(dirname(options.outputFile), { recursive: true });
  writeFileSync(options.outputFile, JSON.stringify(output), 'utf8');
  console.log(`✅ player period rank index: ${options.outputFile}`);
  console.log(`📅 periods: ${periods.length.toLocaleString()}`);
  console.log(`👤 players: ${Object.keys(players).length.toLocaleString()}`);
}

main();
