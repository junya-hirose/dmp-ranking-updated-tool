import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { EVENT_TYPE_ORDER, FORMAT_ORDER, sumTournamentPoints } from './tournament-classifier.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function parseArgs(argv) {
  const options = {
    source: join(__dirname, '..', 'data', 'weekly-stats-by-week.json')
  };
  let period = null;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!period && !arg.startsWith('--')) {
      period = arg;
      continue;
    }
    if (arg === '--source') {
      options.source = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--base') {
      options.base = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--output') {
      options.output = argv[index + 1];
      index += 1;
    }
  }

  return { period, options };
}

function getPeriodDateRange(period) {
  const halfMatch = String(period || '').match(/^(\d{4})-(1st|2nd)$/);
  if (halfMatch) {
    const year = Number(halfMatch[1]);
    const half = halfMatch[2];
    if (half === '1st') {
      return {
        label: `${year}年上期`,
        start: new Date(`${year}-04-01T00:00:00+09:00`),
        end: new Date(`${year}-09-30T23:59:59+09:00`)
      };
    }

    return {
      label: `${year}年下期`,
      start: new Date(`${year}-10-01T00:00:00+09:00`),
      end: new Date(`${year + 1}-03-31T23:59:59+09:00`)
    };
  }

  const yearMatch = String(period || '').match(/^(\d{4})$/);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    return {
      label: `${year}年度`,
      start: new Date(`${year}-04-01T00:00:00+09:00`),
      end: new Date(`${year + 1}-03-31T23:59:59+09:00`)
    };
  }

  throw new Error(`期間の形式が不正です: ${period}`);
}

function formatDateKey(dateLike) {
  const date = dateLike instanceof Date ? dateLike : new Date(dateLike);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function percent(value, total) {
  if (!total) return 0;
  return Math.round((value / total) * 1000) / 10;
}

function toTournamentSummary(tournament) {
  return {
    date: tournament.eventDate || tournament.date || '',
    tournament: tournament.displayName || tournament.tournament || tournament.title || '',
    title: tournament.title || '',
    shopId: Number(tournament.shopId || 0),
    eventId: Number(tournament.eventId || 0),
    seq: Number(tournament.seq || 0),
    resultUrl: tournament.url || tournament.resultUrl || null,
    eventUrl: tournament.eventUrl || null,
    eventType: tournament.eventType || 'CS',
    format: tournament.format || 'オリジナル',
    resultParticipantCount: Number(tournament.resultParticipantCount || 0),
    participantCount: Number(tournament.participantCount || 0),
    listedPlayerCount: Number(tournament.listedPlayerCount || 0),
    participantCountSource: tournament.participantCountSource || null,
    distributedPoints: Number(tournament.pointTotal || tournament.distributedPoints || 0)
  };
}

function createPlayerEntry(participant) {
  return {
    playerId: Number(participant.userId || 0) || null,
    name: String(participant.name || '不明'),
    totalPoints: 0,
    rawPoints: 0,
    invalidPoints: 0,
    tournamentCount: 0,
    wins: 0,
    top8Count: 0,
    maxTournamentPoints: 0,
    isNewcomer: false,
    averagePoints: 0
  };
}

function aggregatePlayers(tournaments) {
  const players = new Map();

  for (const tournament of tournaments) {
    const distributedPoints = Number(tournament.pointTotal || tournament.distributedPoints || sumTournamentPoints(tournament.participants || []));
    for (const participant of tournament.participants || []) {
      const id = Number(participant.userId || 0);
      const key = id ? `id:${id}` : `name:${participant.name || ''}`;
      if (!players.has(key)) {
        players.set(key, createPlayerEntry(participant));
      }

      const player = players.get(key);
      const points = Number(participant.points || 0);
      player.rawPoints += points;
      player.totalPoints += points;
      player.tournamentCount += 1;
      if (String(participant.rank || '').trim() === '1位') player.wins += 1;
      const numericRank = Number(String(participant.rank || '').replace(/[^\d]/g, ''));
      if (numericRank && numericRank <= 8) player.top8Count += 1;
      if (points > player.maxTournamentPoints) player.maxTournamentPoints = points;

      if (!player.playerId && id) player.playerId = id;
      if (participant.name && player.name === '不明') player.name = participant.name;
      if (distributedPoints > player.maxTournamentPoints) {
        player.maxTournamentPoints = Math.max(player.maxTournamentPoints, points);
      }
    }
  }

  const list = [...players.values()].map((player) => ({
    ...player,
    averagePoints: player.tournamentCount > 0 ? Math.round(player.totalPoints / player.tournamentCount) : 0
  }));

  list.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.tournamentCount !== a.tournamentCount) return b.tournamentCount - a.tournamentCount;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return a.name.localeCompare(b.name, 'ja');
  });

  let previousPoints = null;
  let previousRank = 0;
  return list.map((player, index) => {
    const rank = player.totalPoints === previousPoints ? previousRank : index + 1;
    previousPoints = player.totalPoints;
    previousRank = rank;
    return {
      ...player,
      rank
    };
  });
}

function buildPointDistribution(players) {
  const buckets = new Map();

  for (const player of players) {
    const points = Number(player.totalPoints || 0);
    const key = points >= 10000
      ? '10000+'
      : `${Math.floor(points / 1000) * 1000}-${Math.floor(points / 1000) * 1000 + 999}`;
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }

  const entries = [...buckets.entries()].sort((a, b) => {
    const aValue = a[0] === '10000+' ? 10000 : Number(a[0].split('-')[0]);
    const bValue = b[0] === '10000+' ? 10000 : Number(b[0].split('-')[0]);
    return bValue - aValue;
  });

  return Object.fromEntries(entries);
}

function buildHighlights(players) {
  const mostEntriesValue = Math.max(0, ...players.map((player) => Number(player.tournamentCount || 0)));
  const maxSinglePoints = Math.max(0, ...players.map((player) => Number(player.maxTournamentPoints || 0)));
  const mostWinsValue = Math.max(0, ...players.map((player) => Number(player.wins || 0)));
  const mostTop8Value = Math.max(0, ...players.map((player) => Number(player.top8Count || 0)));

  const averagePointKing = players
    .filter((player) => Number(player.tournamentCount || 0) >= 5)
    .sort((a, b) => {
      if (b.averagePoints !== a.averagePoints) return b.averagePoints - a.averagePoints;
      return b.totalPoints - a.totalPoints;
    })[0] || null;

  const efficiencyKing = players
    .filter((player) => Number(player.tournamentCount || 0) >= 10)
    .sort((a, b) => {
      if (b.averagePoints !== a.averagePoints) return b.averagePoints - a.averagePoints;
      return b.totalPoints - a.totalPoints;
    })[0] || null;

  return {
    mostEntries: {
      value: mostEntriesValue,
      leaders: players
        .filter((player) => Number(player.tournamentCount || 0) === mostEntriesValue && mostEntriesValue > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, tournamentCount: player.tournamentCount }))
    },
    maxSingleTournamentPoints: {
      points: maxSinglePoints,
      leaders: players
        .filter((player) => Number(player.maxTournamentPoints || 0) === maxSinglePoints && maxSinglePoints > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, maxTournamentPoints: player.maxTournamentPoints }))
    },
    mostWins: {
      value: mostWinsValue,
      leaders: players
        .filter((player) => Number(player.wins || 0) === mostWinsValue && mostWinsValue > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, wins: player.wins }))
    },
    mostTop8: {
      value: mostTop8Value,
      leaders: players
        .filter((player) => Number(player.top8Count || 0) === mostTop8Value && mostTop8Value > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, top8Count: player.top8Count }))
    },
    averagePointKing: {
      minimumEntries: 5,
      player: averagePointKing
        ? {
            playerId: averagePointKing.playerId,
            name: averagePointKing.name,
            averagePoints: averagePointKing.averagePoints,
            entries: averagePointKing.tournamentCount
          }
        : null
    },
    efficiencyKing: {
      minimumEntries: 10,
      player: efficiencyKing
        ? {
            playerId: efficiencyKing.playerId,
            name: efficiencyKing.name,
            averagePoints: efficiencyKing.averagePoints,
            entries: efficiencyKing.tournamentCount
          }
        : null
    }
  };
}

function buildSummary(players, tournaments) {
  const totalParticipants = tournaments.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0);
  const top100 = players.slice(0, 100);
  const averagePoints = top100.length > 0
    ? Math.round(top100.reduce((sum, player) => sum + Number(player.totalPoints || 0), 0) / top100.length)
    : 0;

  return {
    totalPlayers: players.length,
    totalTournaments: tournaments.length,
    totalParticipants,
    averagePoints,
    averageParticipation: players.length > 0 ? Math.round((totalParticipants / players.length) * 10) / 10 : 0,
    topPlayer: players[0]?.name || null,
    topPoints: Number(players[0]?.totalPoints || 0)
  };
}

function loadOfficialRankingPlayers(range) {
  const rankingsFile = join(__dirname, '..', 'data', 'rankings.json');
  if (!existsSync(rankingsFile)) return null;

  const rankings = loadJson(rankingsFile);
  const startKey = formatDateKey(range.start);
  const endKey = formatDateKey(range.end);
  const latestWeek = (rankings.weeks || [])
    .filter((week) => week.date >= startKey && week.date <= endKey)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];

  if (!latestWeek || !Array.isArray(latestWeek.players)) return null;

  const players = latestWeek.players.map((player) => ({
    rank: Number(player.rank || 0),
    playerId: Number(player.playerId || player.userId || 0),
    name: player.name || '',
    totalPoints: Number(player.points || 0),
    points: Number(player.points || 0),
    tournamentCount: Number(player.tournamentCount || 0)
  }));

  return {
    date: latestWeek.date,
    players,
    topPlayer: latestWeek.topPlayer || players[0]?.name || null,
    topPoints: Number(latestWeek.topPoints || players[0]?.totalPoints || 0),
    playerCount: Number(latestWeek.playerCount || players.length)
  };
}

function buildBreakdown(tournaments, field, order) {
  const total = tournaments.length;
  return order.map((key) => {
    const count = tournaments.filter((tournament) => String(tournament[field] || '') === key).length;
    return {
      key,
      label: key,
      count,
      percentage: percent(count, total)
    };
  });
}

function buildTournamentAnalysis(tournaments, players) {
  const biggestTournament = tournaments
    .slice()
    .sort((a, b) => Number(b.participantCount || 0) - Number(a.participantCount || 0))[0];
  const totalPoints = players.reduce((sum, player) => sum + Number(player.totalPoints || 0), 0);
  const top100Points = players.slice(0, 100).reduce((sum, player) => sum + Number(player.totalPoints || 0), 0);

  return {
    biggestTournament: biggestTournament
      ? {
          tournament: biggestTournament.displayName || biggestTournament.tournament || biggestTournament.title || '',
          participantCount: Number(biggestTournament.participantCount || 0),
          date: biggestTournament.eventDate || biggestTournament.date || '',
          eventType: biggestTournament.eventType || 'CS',
          format: biggestTournament.format || 'オリジナル'
        }
      : null,
    top100Concentration: {
      percentage: percent(top100Points, totalPoints),
      top100Points
    },
    newcomerRate: {
      percentage: 0,
      newcomers: 0
    },
    eventTypeBreakdown: buildBreakdown(tournaments, 'eventType', EVENT_TYPE_ORDER),
    formatBreakdown: buildBreakdown(tournaments, 'format', FORMAT_ORDER)
  };
}

function buildFilterList(tournaments, field, order) {
  const allParticipants = tournaments.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0);
  const items = [{
    key: 'all',
    label: 'すべて',
    count: tournaments.length,
    participants: allParticipants
  }];

  for (const key of order) {
    const matched = tournaments.filter((tournament) => String(tournament[field] || '') === key);
    if (matched.length === 0) continue;
    items.push({
      key,
      label: key,
      count: matched.length,
      participants: matched.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0)
    });
  }

  return items;
}

function buildSegment(tournaments) {
  const players = aggregatePlayers(tournaments);
  return {
    summary: buildSummary(players, tournaments),
    rankings: {
      top10: players.slice(0, 10),
      top100: players.slice(0, 100),
      top1000: players.slice(0, 1000)
    },
    pointDistribution: buildPointDistribution(players),
    highlights: buildHighlights(players),
    tournamentAnalysis: buildTournamentAnalysis(tournaments, players),
    tournaments: tournaments
      .slice()
      .sort((a, b) => String(b.eventDate || b.date || '').localeCompare(String(a.eventDate || a.date || '')))
      .map(toTournamentSummary)
  };
}

function selectTournaments(tournaments, eventTypeKey, formatKey) {
  return tournaments.filter((tournament) => {
    if (eventTypeKey !== 'all' && tournament.eventType !== eventTypeKey) return false;
    if (formatKey !== 'all' && tournament.format !== formatKey) return false;
    return true;
  });
}

function buildSegments(tournaments, filters) {
  const segments = {};
  const eventTypeKeys = filters.eventTypes.map((item) => item.key);
  const formatKeys = filters.formats.map((item) => item.key);

  for (const eventTypeKey of eventTypeKeys) {
    for (const formatKey of formatKeys) {
      if (eventTypeKey === 'all' && formatKey === 'all') continue;
      const matched = selectTournaments(tournaments, eventTypeKey, formatKey);
      if (matched.length === 0) continue;
      segments[`${eventTypeKey}__${formatKey}`] = buildSegment(matched);
    }
  }

  return segments;
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function resolveDefaultBaseFile(period) {
  const localStatsFile = join(__dirname, '..', 'data', 'stats', `${period}.json`);
  if (existsSync(localStatsFile)) return localStatsFile;

  const publicStatsFile = join(__dirname, '..', '..', 'dmp-ranking-public-main', 'data', 'stats', `${period}.json`);
  if (existsSync(publicStatsFile)) return publicStatsFile;
  return null;
}

function main() {
  const { period, options } = parseArgs(process.argv.slice(2));
  if (!period) {
    console.error('使用例: node scripts/build-period-stats-from-weekly-stats.js 2026-1st');
    process.exit(1);
  }

  const range = getPeriodDateRange(period);
  const sourceFile = resolve(options.source);
  const outputFile = resolve(options.output || join(__dirname, '..', 'data', 'stats', `${period}.json`));
  const baseFile = options.base ? resolve(options.base) : resolveDefaultBaseFile(period);

  const weeklyCollection = loadJson(sourceFile);
  const tournaments = (weeklyCollection.weeks || [])
    .filter((week) => {
      const weekDate = new Date(`${week.weekLabel}T00:00:00+09:00`);
      return weekDate >= range.start && weekDate <= range.end;
    })
    .flatMap((week) => week.tournaments || [])
    .filter((tournament) => {
      const date = new Date(`${tournament.eventDate || tournament.date}T00:00:00+09:00`);
      return date >= range.start && date <= range.end;
    });

  if (tournaments.length === 0) {
    throw new Error(`${period} に該当する大会が weekly-stats-by-week.json に見つかりませんでした`);
  }

  const computedPlayers = aggregatePlayers(tournaments);
  const computedSummary = buildSummary(computedPlayers, tournaments);
  const computedHighlights = buildHighlights(computedPlayers);
  const computedPointDistribution = buildPointDistribution(computedPlayers);
  const tournamentAnalysis = buildTournamentAnalysis(tournaments, computedPlayers);
  const officialRanking = loadOfficialRankingPlayers(range);
  const rankingPlayers = officialRanking?.players?.length ? officialRanking.players : computedPlayers;
  const rankingSummary = buildSummary(rankingPlayers, tournaments);
  const filters = {
    eventTypes: buildFilterList(tournaments, 'eventType', EVENT_TYPE_ORDER),
    formats: buildFilterList(tournaments, 'format', FORMAT_ORDER)
  };
  const segments = buildSegments(tournaments, filters);
  const latestTournamentDate = tournaments
    .map((tournament) => tournament.eventDate || tournament.date)
    .sort((a, b) => String(b).localeCompare(String(a)))[0];
  const tentative = formatDateKey(range.end) > latestTournamentDate;
  const baseData = baseFile && existsSync(baseFile) ? loadJson(baseFile) : null;

  const outputData = {
    ...(baseData || {}),
    period,
    periodLabel: tentative ? `${range.label}（暫定）` : range.label,
    tentative,
    source: sourceFile,
    dateRange: {
      start: range.start.toISOString(),
      end: range.end.toISOString()
    },
    generatedAt: new Date().toISOString(),
    summary: {
      totalPlayers: computedSummary.totalPlayers,
      totalTournaments: computedSummary.totalTournaments,
      totalParticipants: computedSummary.totalParticipants,
      averagePoints: rankingSummary.averagePoints,
      averageParticipation: computedSummary.averageParticipation,
      topPlayer: officialRanking?.topPlayer || rankingSummary.topPlayer,
      topPoints: Number(officialRanking?.topPoints || rankingSummary.topPoints)
    },
    rankings: {
      source: officialRanking ? `rankings.json:${officialRanking.date}` : 'weekly-stats',
      top100: rankingPlayers.slice(0, 100),
      top1000: rankingPlayers.slice(0, 1000).map((player) => ({
        rank: player.rank,
        playerId: player.playerId,
        name: player.name,
        points: Number(player.points || player.totalPoints || 0),
        tournamentCount: player.tournamentCount
      }))
    },
    pointDistribution: computedPointDistribution,
    highlights: computedHighlights,
    tournamentAnalysis,
    filters,
    segments
  };

  mkdirSync(dirname(outputFile), { recursive: true });
  writeFileSync(outputFile, JSON.stringify(outputData, null, 2), 'utf8');

  console.log(`✅ 統計情報を生成しました: ${outputFile}`);
  console.log(`📊 期間: ${period}`);
  console.log(`🏟️ 大会数: ${computedSummary.totalTournaments}`);
  console.log(`👥 参加プレイヤー数: ${computedSummary.totalPlayers}`);
}

main();
