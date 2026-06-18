import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const TOOL_DIR = dirname(__dirname);

const DEFAULT_OFFICIAL_DIR = join(TOOL_DIR, 'data', 'period-rankings');
const DEFAULT_STATS_DIR = join(TOOL_DIR, 'data', 'stats');
const DEFAULT_OUTPUT = join(TOOL_DIR, 'data', 'verification', 'period-ranking-diffs.json');
const SAMPLE_LIMIT = 50;

function parseArgs(argv) {
  const options = {
    periods: null,
    officialDir: DEFAULT_OFFICIAL_DIR,
    statsDir: DEFAULT_STATS_DIR,
    output: DEFAULT_OUTPUT
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--periods') {
      options.periods = argv[index + 1].split(',').map((period) => period.trim()).filter(Boolean);
      index += 1;
    } else if (arg.startsWith('--periods=')) {
      options.periods = arg.split('=').slice(1).join('=').split(',').map((period) => period.trim()).filter(Boolean);
    } else if (arg === '--official-dir') {
      options.officialDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--official-dir=')) {
      options.officialDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--stats-dir') {
      options.statsDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--stats-dir=')) {
      options.statsDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--output') {
      options.output = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--output=')) {
      options.output = arg.split('=').slice(1).join('=');
    }
  }

  return options;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function listPeriods(officialDir) {
  if (!existsSync(officialDir)) return [];
  return readdirSync(officialDir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => basename(file, '.json'))
    .sort();
}

function normalizeOfficialPlayers(data) {
  const players = data.players || data.rankings || [];
  return players
    .map((player) => ({
      playerId: Number(player.playerId ?? player.userId),
      name: player.name || player.player || '',
      rank: Number(player.rank),
      points: Number(player.points)
    }))
    .filter((player) => player.playerId && Number.isFinite(player.rank) && Number.isFinite(player.points));
}

function normalizeLocalPlayers(data) {
  const players = data.rankings?.top1000 || data.rankings?.top100 || [];
  return players
    .map((player) => ({
      playerId: Number(player.playerId ?? player.userId),
      name: player.name || player.player || '',
      rank: Number(player.rank),
      totalPoints: Number(player.totalPoints ?? player.points),
      rawPoints: Number(player.rawPoints ?? player.totalPoints ?? player.points),
      invalidPoints: Number(player.invalidPoints ?? 0)
    }))
    .filter((player) => player.playerId && Number.isFinite(player.rank) && Number.isFinite(player.totalPoints));
}

function pushSample(target, value) {
  if (target.length < SAMPLE_LIMIT) target.push(value);
}

function verifyPeriod(period, options) {
  const officialFile = join(options.officialDir, `${period}.json`);
  const statsFile = join(options.statsDir, `${period}.json`);

  if (!existsSync(officialFile)) {
    return { period, status: 'missing-official', officialFile, statsFile };
  }
  if (!existsSync(statsFile)) {
    return { period, status: 'missing-stats', officialFile, statsFile };
  }

  const officialData = readJson(officialFile);
  const statsData = readJson(statsFile);
  const officialPlayers = normalizeOfficialPlayers(officialData);
  const localPlayers = normalizeLocalPlayers(statsData);
  const officialByPlayerId = new Map(officialPlayers.map((player) => [player.playerId, player]));
  const localByPlayerId = new Map(localPlayers.map((player) => [player.playerId, player]));

  const pointMismatches = [];
  const rankMismatches = [];
  const missingOfficialForLocal = [];
  let comparedPlayers = 0;
  let exactPointMatches = 0;
  let exactRankMatches = 0;
  let pointMismatchCount = 0;
  let rankMismatchCount = 0;
  let missingOfficialForLocalCount = 0;

  for (const localPlayer of localPlayers) {
    const officialPlayer = officialByPlayerId.get(localPlayer.playerId);
    if (!officialPlayer) {
      missingOfficialForLocalCount += 1;
      pushSample(missingOfficialForLocal, {
        playerId: localPlayer.playerId,
        name: localPlayer.name,
        localRank: localPlayer.rank,
        localPoints: localPlayer.totalPoints
      });
      continue;
    }

    comparedPlayers += 1;
    if (localPlayer.totalPoints === officialPlayer.points) {
      exactPointMatches += 1;
    } else {
      pointMismatchCount += 1;
      pushSample(pointMismatches, {
        playerId: localPlayer.playerId,
        name: localPlayer.name || officialPlayer.name,
        officialRank: officialPlayer.rank,
        localRank: localPlayer.rank,
        officialPoints: officialPlayer.points,
        localTotalPoints: localPlayer.totalPoints,
        localRawPoints: localPlayer.rawPoints,
        localInvalidPoints: localPlayer.invalidPoints,
        diff: localPlayer.totalPoints - officialPlayer.points
      });
    }

    if (localPlayer.rank === officialPlayer.rank) {
      exactRankMatches += 1;
    } else {
      rankMismatchCount += 1;
      pushSample(rankMismatches, {
        playerId: localPlayer.playerId,
        name: localPlayer.name || officialPlayer.name,
        officialRank: officialPlayer.rank,
        localRank: localPlayer.rank,
        officialPoints: officialPlayer.points,
        localTotalPoints: localPlayer.totalPoints
      });
    }
  }

  const missingLocalTop1000 = officialPlayers
    .filter((player) => player.rank <= 1000 && !localByPlayerId.has(player.playerId));
  const missingLocalInComparedScope = missingLocalTop1000
    .slice(0, SAMPLE_LIMIT)
    .map((player) => ({
      playerId: player.playerId,
      name: player.name,
      officialRank: player.rank,
      officialPoints: player.points
    }));

  return {
    period,
    status:
      pointMismatchCount === 0 &&
      rankMismatchCount === 0 &&
      missingOfficialForLocalCount === 0 &&
      missingLocalTop1000.length === 0
        ? 'ok'
        : 'diff',
    official: {
      file: officialFile,
      players: officialPlayers.length,
      firstRank: officialPlayers[0]?.rank ?? null,
      lastRank: officialPlayers[officialPlayers.length - 1]?.rank ?? null,
      provisional: Boolean(officialData.provisional)
    },
    local: {
      file: statsFile,
      playersInRankingSegment: localPlayers.length,
      sourceRankingKey: statsData.rankings?.top1000 ? 'rankings.top1000' : 'rankings.top100'
    },
    comparedPlayers,
    exactPointMatches,
    exactRankMatches,
    pointMismatchCount,
    rankMismatchCount,
    missingOfficialForLocalCount,
    missingLocalTop1000Count: missingLocalTop1000.length,
    samples: {
      pointMismatches,
      rankMismatches,
      missingOfficialForLocal,
      missingLocalTop1000: missingLocalInComparedScope
    }
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const periods = options.periods?.length ? options.periods : listPeriods(options.officialDir);

  if (periods.length === 0) {
    throw new Error(`No official period ranking files found: ${options.officialDir}`);
  }

  const results = periods.map((period) => verifyPeriod(period, options));
  const summary = {
    generatedAt: new Date().toISOString(),
    officialDir: options.officialDir,
    statsDir: options.statsDir,
    periodCount: results.length,
    okCount: results.filter((result) => result.status === 'ok').length,
    diffCount: results.filter((result) => result.status === 'diff').length,
    missingCount: results.filter((result) => result.status.startsWith('missing-')).length
  };

  mkdirSync(dirname(options.output), { recursive: true });
  writeFileSync(options.output, JSON.stringify({ summary, results }, null, 2), 'utf8');

  console.log(`Verify official period rankings: ${results.length} periods`);
  console.log(`OK=${summary.okCount} DIFF=${summary.diffCount} MISSING=${summary.missingCount}`);
  console.log(`Saved: ${options.output}`);
}

main();
