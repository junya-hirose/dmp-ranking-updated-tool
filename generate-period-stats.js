import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// コマンドライン引数から期間を取得
// 例: 2025-2nd, 2025-1st, 2024-2nd
const periodArg = process.argv[2];
if (!periodArg) {
  console.error('❌ 期間を指定してください');
  console.error('例: node generate-period-stats.js 2025-2nd');
  console.error('    node generate-period-stats.js 2025-1st');
  process.exit(1);
}

// 期間から日付範囲を計算
function getPeriodDateRange(period) {
  // 新しい期間形式: YYYY-1st または YYYY-2nd
  const halfMatch = period.match(/^(\d{4})-(1st|2nd)$/);
  if (halfMatch) {
    const year = parseInt(halfMatch[1]);
    const half = halfMatch[2];

    if (half === '1st') {
      return {
        start: new Date(year, 3, 1),  // 4月1日
        end: new Date(year, 8, 30),   // 9月30日
        label: `${year}年上期`
      };
    } else {
      return {
        start: new Date(year, 9, 1),   // 10月1日
        end: new Date(year + 1, 2, 31), // 翌年3月31日
        label: `${year}年下期`
      };
    }
  }

  // 古い年度形式: YYYY (例: 2021)
  const yearMatch = period.match(/^(\d{4})$/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1]);
    return {
      start: new Date(year, 3, 1),  // 4月1日
      end: new Date(year + 1, 2, 31), // 翌年3月31日
      label: `${year}年度`
    };
  }

  console.error('❌ 期間の形式が正しくありません: YYYY-1st, YYYY-2nd, または YYYY');
  console.error('例: 2025-2nd, 2025-1st, 2021');
  process.exit(1);
}

// 日付パース
function parseTournamentDate(dateStr) {
  if (!dateStr) return null;
  const match = dateStr.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!match) return null;
  return new Date(parseInt(match[1]), parseInt(match[2]) - 1, parseInt(match[3]));
}

console.log(`📊 ${periodArg} の統計データを生成中...\n`);

const periodRange = getPeriodDateRange(periodArg);
console.log(`📅 期間: ${periodRange.label}`);
console.log(`   開始: ${periodRange.start.toLocaleDateString('ja-JP')}`);
console.log(`   終了: ${periodRange.end.toLocaleDateString('ja-JP')}\n`);

// 全プレイヤーデータを読み込み
const playerDetailsFile = join(__dirname, 'data', 'player-details.json');
console.log('📖 全プレイヤーデータを読み込み中...');
const allPlayersData = JSON.parse(readFileSync(playerDetailsFile, 'utf-8'));
console.log(`   総プレイヤー数: ${allPlayersData.totalPlayers}人\n`);

// 期間内の統計を計算
const playerStats = new Map();
const tournamentSet = new Set();
let totalParticipants = 0;

console.log('🔍 期間内の大会データを集計中...');

allPlayersData.players.forEach((player, index) => {
  if (index % 10000 === 0) {
    process.stdout.write(`\r   進捗: ${index}/${allPlayersData.totalPlayers} (${((index / allPlayersData.totalPlayers) * 100).toFixed(1)}%)`);
  }

  player.tournaments.forEach(tournament => {
    const tDate = parseTournamentDate(tournament.date);
    if (!tDate || tDate < periodRange.start || tDate > periodRange.end) {
      return;
    }

    // 大会をカウント
    const tournamentKey = `${tournament.date}-${tournament.tournament}`;
    tournamentSet.add(tournamentKey);

    // プレイヤー統計
    if (!playerStats.has(player.playerId)) {
      playerStats.set(player.playerId, {
        playerId: player.playerId,
        name: player.name,
        totalPoints: 0,
        tournamentCount: 0
      });
    }

    const stats = playerStats.get(player.playerId);
    stats.totalPoints += tournament.points || 0;
    stats.tournamentCount += 1;
    totalParticipants += 1;
  });
});

console.log('\r' + ' '.repeat(80) + '\r');

// ランキングを生成
const playersArray = Array.from(playerStats.values());
playersArray.sort((a, b) => b.totalPoints - a.totalPoints);

// 順位を付与
playersArray.forEach((player, index) => {
  player.rank = index + 1;
});

// 平均ポイントを計算
const avgPoints = playersArray.length > 0
  ? playersArray.reduce((sum, p) => sum + p.totalPoints, 0) / playersArray.length
  : 0;

// ポイント分布を計算
const distribution = {};
playersArray.forEach(p => {
  const bracket = Math.floor(p.totalPoints / 100) * 100;
  distribution[bracket] = (distribution[bracket] || 0) + 1;
});

// 統計データを作成
const statsData = {
  period: periodArg,
  periodLabel: periodRange.label,
  dateRange: {
    start: periodRange.start.toISOString(),
    end: periodRange.end.toISOString()
  },
  generatedAt: new Date().toISOString(),
  summary: {
    totalPlayers: playersArray.length,
    totalTournaments: tournamentSet.size,
    totalParticipants: totalParticipants,
    averagePoints: Math.round(avgPoints),
    topPlayer: playersArray[0]?.name || null,
    topPoints: playersArray[0]?.totalPoints || 0
  },
  rankings: {
    top100: playersArray.slice(0, 100),
    top1000: playersArray.slice(0, 1000).map(p => ({
      rank: p.rank,
      playerId: p.playerId,
      name: p.name,
      points: p.totalPoints,
      tournamentCount: p.tournamentCount
    }))
  },
  distribution: distribution
};

// 保存
const statsDir = join(__dirname, 'data', 'stats');
mkdirSync(statsDir, { recursive: true });

const outputFile = join(statsDir, `${periodArg}.json`);
writeFileSync(outputFile, JSON.stringify(statsData, null, 2), 'utf-8');

// ファイルサイズを表示
const fs = await import('fs');
const stats = fs.statSync(outputFile);
const sizeKB = (stats.size / 1024).toFixed(2);

console.log('='.repeat(60));
console.log('✅ 期間統計データを生成しました！');
console.log('='.repeat(60));
console.log(`📅 期間: ${periodRange.label}`);
console.log(`📊 統計サマリー:`);
console.log(`   プレイヤー数: ${playersArray.length.toLocaleString()}人`);
console.log(`   大会数: ${tournamentSet.size.toLocaleString()}件`);
console.log(`   参加延べ人数: ${totalParticipants.toLocaleString()}人`);
console.log(`   平均ポイント: ${Math.round(avgPoints).toLocaleString()}pt`);
console.log(`   1位: ${playersArray[0]?.name || 'N/A'} (${playersArray[0]?.totalPoints.toLocaleString() || 0}pt)`);
console.log(``);
console.log(`💾 ファイルサイズ: ${sizeKB}KB`);
console.log(`📁 保存先: ${outputFile}`);
