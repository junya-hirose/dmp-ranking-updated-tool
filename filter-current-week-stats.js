import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getEventType } from './get-event-mapping.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

console.log('📊 今週のデータでランキング統計を再計算中...\n');

// 1. 今週の大会リストを読み込み
const currentWeekData = JSON.parse(
  readFileSync(join(__dirname, 'data', 'current-week-tournaments.json'), 'utf-8')
);

console.log(`📅 今週の範囲: ${new Date(currentWeekData.weekRange.start).toLocaleDateString('ja-JP')} 〜 ${new Date(currentWeekData.weekRange.end).toLocaleDateString('ja-JP')}`);

// 重複を削除（ShopID+EventID+Seqでユニーク化）
const uniqueTournaments = [];
const seen = new Set();

for (const t of currentWeekData.tournaments) {
  const key = `${t.shopId}-${t.eventId}-${t.seq}`;
  if (!seen.has(key)) {
    seen.add(key);
    uniqueTournaments.push(t);
  }
}

console.log(`🔍 ユニークな大会数: ${uniqueTournaments.length}件（重複除去前: ${currentWeekData.tournaments.length}件）\n`);

// 2. スクレイプ済み大会データを読み込み
const tournamentsData = JSON.parse(
  readFileSync(join(__dirname, 'data', 'tournaments.json'), 'utf-8')
);

console.log(`📦 スクレイプ済み大会総数: ${tournamentsData.tournaments.length}件`);

// 3. 今週の大会でデータがあるものを抽出
const currentWeekTournamentsWithData = [];

for (const weekTournament of uniqueTournaments) {
  // 一致する大会を探す
  const match = tournamentsData.tournaments.find(t =>
    t.shopId === weekTournament.shopId &&
    t.eventId === weekTournament.eventId &&
    t.seq === weekTournament.seq &&
    t.hasData === true
  );

  if (match) {
    // EventTypeを追加
    const eventType = getEventType(match.eventId, match.title || '');
    currentWeekTournamentsWithData.push({
      ...match,
      dateStr: weekTournament.dateStr,
      eventType: eventType,
      format: weekTournament.format || 'その他'
    });
  }
}

console.log(`✅ 今週の大会（データあり）: ${currentWeekTournamentsWithData.length}件\n`);

// 4. 統計を計算
const playerStats = {};

for (const tournament of currentWeekTournamentsWithData) {
  for (const participant of tournament.participants) {
    const userId = participant.userId;

    if (!playerStats[userId]) {
      playerStats[userId] = {
        userId: userId,
        name: participant.name || 'unknown',
        totalPoints: 0,
        tournamentCount: 0,
        tournaments: []
      };
    }

    playerStats[userId].totalPoints += participant.points;
    playerStats[userId].tournamentCount += 1;
    playerStats[userId].tournaments.push({
      tournamentUrl: tournament.url,
      points: participant.points,
      rank: participant.rank,
      date: tournament.dateStr
    });
  }
}

// 平均ポイントを計算
for (const userId in playerStats) {
  const player = playerStats[userId];
  player.averagePoints = player.tournamentCount > 0
    ? Math.round(player.totalPoints / player.tournamentCount * 100) / 100
    : 0;
}

// ランキングを生成
const rankings = {
  byTotalPoints: Object.values(playerStats).sort((a, b) => b.totalPoints - a.totalPoints),
  byParticipation: Object.values(playerStats).sort((a, b) => b.tournamentCount - a.tournamentCount),
  byAverage: Object.values(playerStats).sort((a, b) => b.averagePoints - a.averagePoints)
};

// 参加回数の分布を計算
const participationDistribution = {};
for (const userId in playerStats) {
  const count = playerStats[userId].tournamentCount;
  participationDistribution[count] = (participationDistribution[count] || 0) + 1;
}

// 大会種類別の統計
const tournamentsByType = {};
for (const tournament of currentWeekTournamentsWithData) {
  const type = tournament.eventType;
  if (!tournamentsByType[type]) {
    tournamentsByType[type] = [];
  }
  tournamentsByType[type].push(tournament);
}

// フォーマット別の統計
const tournamentsByFormat = {};
for (const tournament of currentWeekTournamentsWithData) {
  const format = tournament.format;
  if (!tournamentsByFormat[format]) {
    tournamentsByFormat[format] = [];
  }
  tournamentsByFormat[format].push(tournament);
}

// サマリー
const allParticipationCounts = Object.values(playerStats).map(p => p.tournamentCount);
const summary = {
  totalPlayers: Object.keys(playerStats).length,
  totalTournaments: currentWeekTournamentsWithData.length,
  totalParticipants: currentWeekTournamentsWithData.reduce((sum, t) => sum + t.participantCount, 0),
  totalEntries: currentWeekTournamentsWithData.reduce((sum, t) => sum + t.participantCount, 0),
  averageParticipation: allParticipationCounts.length > 0
    ? allParticipationCounts.reduce((a, b) => a + b, 0) / allParticipationCounts.length
    : 0,
  maxParticipation: allParticipationCounts.length > 0 ? Math.max(...allParticipationCounts) : 0,
  weekRange: currentWeekData.weekRange,
  tournamentsByType: Object.fromEntries(
    Object.entries(tournamentsByType).map(([type, tournaments]) => [
      type,
      { count: tournaments.length, participants: tournaments.reduce((sum, t) => sum + t.participantCount, 0) }
    ])
  ),
  tournamentsByFormat: Object.fromEntries(
    Object.entries(tournamentsByFormat).map(([format, tournaments]) => [
      format,
      { count: tournaments.length, participants: tournaments.reduce((sum, t) => sum + t.participantCount, 0) }
    ])
  )
};

console.log('='.repeat(60));
console.log('📈 今週の統計サマリー');
console.log('='.repeat(60));
console.log(`プレイヤー総数: ${summary.totalPlayers.toLocaleString()}人`);
console.log(`大会総数: ${summary.totalTournaments}件`);
console.log(`参加延べ人数: ${summary.totalParticipants.toLocaleString()}人`);
console.log('');

console.log('🏆 トップ10（総ポイント）:');
rankings.byTotalPoints.slice(0, 10).forEach((player, i) => {
  console.log(`${i + 1}位: ${player.name} (UserID: ${player.userId}) - ${player.totalPoints}pts (${player.tournamentCount}回参加)`);
});
console.log('');

console.log('🎯 トップ10（参加回数）:');
rankings.byParticipation.slice(0, 10).forEach((player, i) => {
  console.log(`${i + 1}位: ${player.name} (UserID: ${player.userId}) - ${player.tournamentCount}回参加 (${player.totalPoints}pts)`);
});
console.log('');

console.log('📊 トップ10（平均ポイント / 3回以上参加）:');
const frequentPlayers = rankings.byAverage.filter(p => p.tournamentCount >= 3);
frequentPlayers.slice(0, 10).forEach((player, i) => {
  console.log(`${i + 1}位: ${player.name} (UserID: ${player.userId}) - ${player.averagePoints}pts (${player.tournamentCount}回参加)`);
});

// 結果を保存
const output = {
  summary,
  rankings,
  participationDistribution,
  tournaments: currentWeekTournamentsWithData.map(t => ({
    shopId: t.shopId,
    eventId: t.eventId,
    seq: t.seq,
    url: t.url,
    eventType: t.eventType,
    format: t.format,
    participantCount: t.participantCount,
    dateStr: t.dateStr
  })),
  generatedAt: new Date().toISOString()
};

const outputFile = join(__dirname, 'data', 'current-week-stats.json');
writeFileSync(outputFile, JSON.stringify(output, null, 2), 'utf-8');

console.log(`\n💾 統計データを保存: ${outputFile}`);
