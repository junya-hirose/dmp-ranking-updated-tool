import { readFileSync, writeFileSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { classifyTournament, sumTournamentPoints } from './tournament-classifier.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PERIOD_RESULTS_FILE = process.argv[2] || join(__dirname, '..', 'data', 'weekly-logs', 'period-results-2026-04-01.json');
const RANKINGS_FILE = join(__dirname, '..', 'data', 'rankings.json');
const OUTPUT_FILE = join(__dirname, '..', 'data', 'weekly-stats-by-week.json');
const CURRENT_WEEK_FILE = join(__dirname, '..', 'data', 'current-week-stats.json');
const WEEKLY_STATS_FILE = join(__dirname, '..', 'data', 'weekly-stats.json');

function parseJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function loadPeriodResults(inputPath) {
  const stats = statSync(inputPath);
  if (!stats.isDirectory()) {
    return parseJson(inputPath);
  }

  const files = readdirSync(inputPath)
    .filter((file) => file.endsWith('.json'))
    .map((file) => join(inputPath, file))
    .sort((a, b) => a.localeCompare(b));

  const mergedTournamentMap = new Map();
  let startDate = null;
  let endDate = null;
  let scrapedAt = null;
  let totalIndexedTournaments = 0;
  let tournamentsWithData = 0;
  let tournamentsWithoutData = 0;

  for (const file of files) {
    const data = parseJson(file);
    if (data.startDate && (!startDate || data.startDate < startDate)) startDate = data.startDate;
    if (data.endDate && (!endDate || data.endDate > endDate)) endDate = data.endDate;
    if (data.scrapedAt && (!scrapedAt || data.scrapedAt > scrapedAt)) scrapedAt = data.scrapedAt;
    totalIndexedTournaments += Number(data.totalIndexedTournaments || 0);
    tournamentsWithData += Number(data.tournamentsWithData || 0);
    tournamentsWithoutData += Number(data.tournamentsWithoutData || 0);

    for (const tournament of data.tournaments || []) {
      if (!tournament?.key) continue;
      mergedTournamentMap.set(tournament.key, tournament);
    }
  }

  return {
    scrapedAt,
    source: inputPath,
    startDate,
    endDate,
    totalIndexedTournaments,
    tournamentsWithData,
    tournamentsWithoutData,
    totalPeriodTournaments: mergedTournamentMap.size,
    tournaments: [...mergedTournamentMap.values()].sort((a, b) => {
      if (a.eventDate === b.eventDate) return String(a.key).localeCompare(String(b.key));
      return String(a.eventDate).localeCompare(String(b.eventDate));
    })
  };
}

function toDate(dateStr) {
  return new Date(`${dateStr}T00:00:00+09:00`);
}

function createRange(startDateStr, endDateStr) {
  return {
    start: `${startDateStr}T00:00:00+09:00`,
    end: `${endDateStr}T23:59:59+09:00`
  };
}

function rankPlayers(players, field) {
  const ranked = [];
  let currentRank = 0;
  let previousValue = null;

  players.forEach((player, index) => {
    const value = player[field];
    if (previousValue === null || value !== previousValue) {
      currentRank = index + 1;
      previousValue = value;
    }
    ranked.push({
      ...player,
      displayRank: currentRank
    });
  });

  return ranked;
}

function buildWeekStats(week, previousWeek, tournaments) {
  const playerMap = new Map();
  const tournamentsByType = {};
  const tournamentsByFormat = {};

  tournaments.forEach((tournament) => {
    const { eventType, format } = classifyTournament(tournament);
    const pointTotal = sumTournamentPoints(tournament.participants || []);

    tournamentsByType[eventType] = tournamentsByType[eventType] || { count: 0, participants: 0 };
    tournamentsByType[eventType].count += 1;
    tournamentsByType[eventType].participants += Number(tournament.participantCount || 0);

    tournamentsByFormat[format] = tournamentsByFormat[format] || { count: 0, participants: 0 };
    tournamentsByFormat[format].count += 1;
    tournamentsByFormat[format].participants += Number(tournament.participantCount || 0);

    (tournament.participants || []).forEach((participant) => {
      const userId = Number(participant.userId);
      if (!userId) return;

      if (!playerMap.has(userId)) {
        playerMap.set(userId, {
          userId,
          name: participant.name,
          totalPoints: 0,
          tournamentCount: 0,
          winCount: 0,
          top8Count: 0,
          tournaments: []
        });
      }

      const player = playerMap.get(userId);
      player.totalPoints += Number(participant.points || 0);
      player.tournamentCount += 1;
      if (String(participant.rank).trim() === '1位') player.winCount += 1;
      const numericRank = Number(String(participant.rank).replace(/[^\d]/g, ''));
      if (numericRank && numericRank <= 8) player.top8Count += 1;

      player.tournaments.push({
        shopId: tournament.shopId,
        eventId: tournament.eventId,
        seq: tournament.seq,
        tournamentUrl: tournament.url,
        displayName: tournament.displayName || null,
        title: tournament.title,
        eventDate: tournament.eventDate,
        eventType,
        format,
        rank: participant.rank,
        points: Number(participant.points || 0)
      });
    });

    tournament.eventType = eventType;
    tournament.format = format;
    tournament.pointTotal = pointTotal;
  });

  const players = Array.from(playerMap.values()).map((player) => ({
    ...player,
    averagePoints: player.tournamentCount > 0 ? Math.round(player.totalPoints / player.tournamentCount) : 0
  }));

  const byTotalPoints = rankPlayers(
    players.slice().sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.tournamentCount !== a.tournamentCount) return b.tournamentCount - a.tournamentCount;
      return a.name.localeCompare(b.name, 'ja');
    }),
    'totalPoints'
  );

  const byAveragePoints = rankPlayers(
    players
      .filter((player) => player.tournamentCount > 0)
      .slice()
      .sort((a, b) => {
        if (b.averagePoints !== a.averagePoints) return b.averagePoints - a.averagePoints;
        if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
        return a.name.localeCompare(b.name, 'ja');
      }),
    'averagePoints'
  );

  const byParticipation = rankPlayers(
    players.slice().sort((a, b) => {
      if (b.tournamentCount !== a.tournamentCount) return b.tournamentCount - a.tournamentCount;
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      return a.name.localeCompare(b.name, 'ja');
    }),
    'tournamentCount'
  );

  const totalParticipants = tournaments.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0);
  const totalPointsDistributed = tournaments.reduce((sum, tournament) => sum + Number(tournament.pointTotal || 0), 0);
  const zeroPointEntries = tournaments.reduce((sum, tournament) => {
    return sum + (tournament.participants || []).filter((participant) => Number(participant.points || 0) === 0).length;
  }, 0);

  return {
    generatedAt: new Date().toISOString(),
    weekLabel: week.date,
    previousWeekLabel: previousWeek ? previousWeek.date : null,
    summary: {
      totalPlayers: players.length,
      totalTournaments: tournaments.length,
      totalParticipants,
      totalEntries: totalParticipants,
      totalPointsDistributed,
      zeroPointEntries,
      averageParticipation: players.length > 0 ? totalParticipants / players.length : 0,
      maxParticipation: players.length > 0 ? Math.max(...players.map((player) => player.tournamentCount)) : 0,
      weekRange: createRange(previousWeek ? nextDateString(previousWeek.date) : week.date, week.date),
      tournamentsByType,
      tournamentsByFormat
    },
    rankings: {
      byTotalPoints,
      byAveragePoints,
      byParticipation
    },
    tournaments: tournaments.slice().sort((a, b) => {
      if (a.eventDate === b.eventDate) return String(a.key).localeCompare(String(b.key));
      return String(a.eventDate).localeCompare(String(b.eventDate));
    })
  };
}

function nextDateString(dateStr) {
  const date = toDate(dateStr);
  date.setDate(date.getDate() + 1);
  return date.toISOString().slice(0, 10);
}

function buildComparison(currentWeekStats, previousWeekStats) {
  if (!previousWeekStats) return null;

  const current = currentWeekStats.summary;
  const previous = previousWeekStats.summary;

  return {
    weekLabel: previousWeekStats.weekLabel,
    deltaPlayers: current.totalPlayers - previous.totalPlayers,
    deltaTournaments: current.totalTournaments - previous.totalTournaments,
    deltaParticipants: current.totalParticipants - previous.totalParticipants,
    deltaPointsDistributed: current.totalPointsDistributed - previous.totalPointsDistributed
  };
}

function main() {
  const periodResults = loadPeriodResults(PERIOD_RESULTS_FILE);
  const rankings = parseJson(RANKINGS_FILE);

  const resultTournaments = (periodResults.tournaments || []).filter((tournament) => tournament.eventDate);
  const resultStartDate = periodResults.startDate || '2026-04-01';

  const rankingWeeks = (rankings.weeks || [])
    .filter((week) => week.date >= resultStartDate)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  const weeklyStats = [];

  for (let i = 0; i < rankingWeeks.length; i += 1) {
    const week = rankingWeeks[i];
    const previousWeek = i > 0 ? rankingWeeks[i - 1] : null;
    const weekTournaments = resultTournaments.filter((tournament) => {
      if (!tournament.hasData) return false;
      if (previousWeek) return tournament.eventDate > previousWeek.date && tournament.eventDate <= week.date;
      return tournament.eventDate >= resultStartDate && tournament.eventDate <= week.date;
    });

    weeklyStats.push(buildWeekStats(week, previousWeek, weekTournaments));
  }

  for (let i = 0; i < weeklyStats.length; i += 1) {
    weeklyStats[i].comparison = buildComparison(weeklyStats[i], i > 0 ? weeklyStats[i - 1] : null);
  }

  const output = {
    generatedAt: new Date().toISOString(),
    sourcePeriodResults: PERIOD_RESULTS_FILE,
    startDate: resultStartDate,
    totalWeeks: weeklyStats.length,
    weeks: weeklyStats.slice().reverse()
  };

  writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2), 'utf8');

  if (output.weeks.length > 0) {
    writeFileSync(CURRENT_WEEK_FILE, JSON.stringify(output.weeks[0], null, 2), 'utf8');
    writeFileSync(WEEKLY_STATS_FILE, JSON.stringify(output.weeks[0], null, 2), 'utf8');
  }

  console.log(`✅ 週次統計を生成しました: ${OUTPUT_FILE}`);
  console.log(`📊 週数: ${output.totalWeeks}`);
  if (output.weeks[0]) {
    console.log(`📅 最新週: ${output.weeks[0].weekLabel}`);
    console.log(`🏆 最新週の大会数: ${output.weeks[0].summary.totalTournaments}`);
  }
}

main();
