import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getPeriodConfig } from './period-config.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const periodArg = process.argv[2];
if (!periodArg) {
  console.error('❌ 期間を指定してください');
  console.error('例: node scripts/build-stats-from-period-rankings.js 2025-2nd');
  process.exit(1);
}

const inputFile = join(__dirname, '..', 'data', 'period-rankings', `${periodArg}.json`);
const outputFile = join(__dirname, '..', 'data', 'stats', `${periodArg}.json`);
const tournamentsDir = join(__dirname, '..', 'data', 'tournaments');
const tournamentsIndexFile = join(tournamentsDir, 'index.json');

function getPeriodDateRange(period) {
  const halfMatch = period.match(/^(\d{4})-(1st|2nd)$/);
  if (halfMatch) {
    const year = parseInt(halfMatch[1], 10);
    const half = halfMatch[2];
    if (half === '1st') {
      return {
        start: new Date(year, 3, 1),
        end: new Date(year, 8, 30),
        label: `${year}年上期`
      };
    }
    return {
      start: new Date(year, 9, 1),
      end: new Date(year + 1, 2, 31),
      label: `${year}年下期`
    };
  }

  const yearMatch = period.match(/^(\d{4})$/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1], 10);
    return {
      start: new Date(year, 3, 1),
      end: new Date(year + 1, 2, 31),
      label: `${year}年度`
    };
  }

  return {
    start: null,
    end: null,
    label: period
  };
}

function buildDistribution(players) {
  const distribution = {};
  players.forEach(p => {
    const pts = p.points || 0;
    const bracket = Math.floor(pts / 100) * 100;
    distribution[bracket] = (distribution[bracket] || 0) + 1;
  });
  return distribution;
}

function normalizeTournamentName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim();
}

function getTournamentPeriodKey(meta, tournamentData) {
  const tournamentName = normalizeTournamentName(
    tournamentData?.tournament || meta?.tournament || ''
  );
  const finalsMatch = tournamentName.match(
    /\u5168\u56fd\u5927\u4f1a\s*(\d{4}).*\u65e5\u672c\u4e00\u6c7a\u5b9a\u6226/
  );
  if (finalsMatch) return finalsMatch[1];
  return tournamentData?.periodKey || meta?.periodKey || 'unknown';
}

function getPlayerKey(player) {
  const id = player?.playerId ?? player?.id ?? player?.['Player ID'];
  if (id != null) return `id:${id}`;
  return `name:${player?.player || player?.name || ''}`;
}

function loadTournamentStatsForPeriod(periodKey) {
  if (!existsSync(tournamentsIndexFile)) {
    return {
      tournamentCount: 0,
      participantCount: 0,
      playerStats: new Map()
    };
  }

  const index = JSON.parse(readFileSync(tournamentsIndexFile, 'utf-8')).tournaments || [];
  const playerStats = new Map();
  let tournamentCount = 0;
  let participantCount = 0;

  for (const meta of index) {
    const tournamentFile = join(tournamentsDir, meta.file);
    if (!existsSync(tournamentFile)) continue;

    const tournamentData = JSON.parse(readFileSync(tournamentFile, 'utf-8'));
    const resolvedPeriodKey = getTournamentPeriodKey(meta, tournamentData);
    if (resolvedPeriodKey !== periodKey) continue;

    tournamentCount += 1;
    participantCount += tournamentData.participantCount || 0;

    for (const participant of tournamentData.participants || []) {
      const key = getPlayerKey(participant);
      if (!playerStats.has(key)) {
        playerStats.set(key, {
          tournamentCount: 0,
          totalPoints: 0
        });
      }
      const stats = playerStats.get(key);
      stats.tournamentCount += 1;
      stats.totalPoints += participant.points || 0;
    }
  }

  return {
    tournamentCount,
    participantCount,
    playerStats
  };
}

function main() {
  const source = JSON.parse(readFileSync(inputFile, 'utf-8'));
  const tournamentStats = loadTournamentStatsForPeriod(periodArg);
  const players = (source.players || []).map(p => {
    const playerAggregate = tournamentStats.playerStats.get(getPlayerKey(p));
    return {
    rank: p.rank,
    playerId: p.playerId,
    name: p.player,
    totalPoints: p.points,
    tournamentCount: playerAggregate?.tournamentCount || 0
  };
  });

  players.sort((a, b) => a.rank - b.rank);

  const range = getPeriodConfig(periodArg) || getPeriodDateRange(periodArg);
  const top100 = players.slice(0, 100);
  const top1000 = players.slice(0, 1000);
  const avgPoints = top100.length > 0
    ? Math.round(top100.reduce((sum, p) => sum + (p.totalPoints || 0), 0) / top100.length)
    : 0;

  const statsData = {
    period: periodArg,
    periodLabel: range.label,
    dateRange: {
      start: range.start ? range.start.toISOString() : null,
      end: range.end ? range.end.toISOString() : null
    },
    generatedAt: new Date().toISOString(),
    summary: {
      totalPlayers: players.length,
      totalTournaments: tournamentStats.tournamentCount,
      totalParticipants: tournamentStats.participantCount,
      averagePoints: avgPoints,
      topPlayer: players[0]?.name || null,
      topPoints: players[0]?.totalPoints || 0
    },
    rankings: {
      top100: top100.map((p) => ({
        rank: p.rank,
        playerId: p.playerId,
        name: p.name,
        totalPoints: p.totalPoints,
        tournamentCount: p.tournamentCount
      })),
      top1000: top1000.map(p => ({
        rank: p.rank,
        playerId: p.playerId,
        name: p.name,
        points: p.totalPoints,
        tournamentCount: p.tournamentCount
      }))
    },
    distribution: buildDistribution(players)
  };

  writeFileSync(outputFile, JSON.stringify(statsData, null, 2), 'utf-8');
  console.log(`✅ stats生成: ${outputFile}`);
  console.log(`👥 プレイヤー数: ${players.length}`);
}

main();
