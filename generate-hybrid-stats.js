import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { readdirSync } from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

console.log('📊 ハイブリッド統計を生成中...\n');

const statsDir = join(__dirname, 'data', 'stats');
const playerDetailsFile = join(__dirname, 'data', 'player-details.json');

// ディレクトリ作成
mkdirSync(statsDir, { recursive: true });

// コマンドライン引数から期間を取得（オプション）
const targetPeriod = process.argv[2]; // 例: 2025-2nd または all

// 期間から日付範囲を計算
function getPeriodDateRange(period) {
  const halfMatch = period.match(/^(\d{4})-(1st|2nd)$/);
  if (halfMatch) {
    const year = parseInt(halfMatch[1]);
    const half = halfMatch[2];

    if (half === '1st') {
      return {
        start: new Date(year, 3, 1),
        end: new Date(year, 8, 30),
        label: `${year}年上期`
      };
    } else {
      return {
        start: new Date(year, 9, 1),
        end: new Date(year + 1, 2, 31),
        label: `${year}年下期`
      };
    }
  }
  return null;
}

// 日付パース
function parseTournamentDate(dateStr) {
  if (!dateStr) return null;
  const match = dateStr.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!match) return null;
  return new Date(parseInt(match[1]), parseInt(match[2]) - 1, parseInt(match[3]));
}

// 進行中期間の統計を動的計算
async function calculateCurrentPeriodStats(period) {
  console.log(`⏳ ${period} の統計を動的計算中...`);

  const periodRange = getPeriodDateRange(period);
  if (!periodRange) {
    console.error('期間の形式が正しくありません');
    return null;
  }

  console.log(`   期間: ${periodRange.label}`);
  console.log(`   範囲: ${periodRange.start.toLocaleDateString('ja-JP')} - ${periodRange.end.toLocaleDateString('ja-JP')}\n`);

  // 全プレイヤーデータを読み込み
  console.log('📖 全プレイヤーデータを読み込み中...');
  const allPlayersData = JSON.parse(readFileSync(playerDetailsFile, 'utf-8'));
  console.log(`   ${allPlayersData.totalPlayers.toLocaleString()}人のデータを読み込みました\n`);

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

      const tournamentKey = `${tournament.date}-${tournament.tournament}`;
      tournamentSet.add(tournamentKey);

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
  playersArray.forEach((player, index) => {
    player.rank = index + 1;
  });

  const avgPoints = playersArray.length > 0
    ? playersArray.reduce((sum, p) => sum + p.totalPoints, 0) / playersArray.length
    : 0;

  // ポイント分布
  const distribution = {};
  playersArray.forEach(p => {
    const bracket = Math.floor(p.totalPoints / 100) * 100;
    distribution[bracket] = (distribution[bracket] || 0) + 1;
  });

  console.log(`✅ ${period} の統計計算完了\n`);

  return {
    period: period,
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
}

// 固定期間の統計を読み込んでマージ
async function generateHybridStats(targetPeriod) {
  // 固定期間のリスト
  const fixedPeriods = [
    '2025-2nd', '2025-1st', '2024-2nd', '2024-1st', '2023-2nd', '2023-1st',
    '2022-2nd', '2022-1st', '2021', '2020', '2019', '2018', '2017'
  ];
  const currentPeriod = '2026-1st';

  const playerMap = new Map();
  let totalTournaments = 0;
  let totalParticipants = 0;
  const includedPeriods = [];

  // 固定期間の統計を読み込む
  console.log('📥 固定期間の統計を読み込み中...\n');
  for (const period of fixedPeriods) {
    const filePath = join(statsDir, `${period}.json`);
    if (!existsSync(filePath)) {
      console.warn(`⚠️  ${period}.json が見つかりません。スキップします。`);
      continue;
    }

    const data = JSON.parse(readFileSync(filePath, 'utf-8'));
    console.log(`   ${period}: ${data.summary.totalPlayers.toLocaleString()}人, ${data.summary.totalTournaments.toLocaleString()}大会`);

    includedPeriods.push({
      period: data.period,
      label: data.periodLabel,
      players: data.summary.totalPlayers,
      tournaments: data.summary.totalTournaments
    });

    totalTournaments += data.summary.totalTournaments;
    totalParticipants += data.summary.totalParticipants;

    data.rankings.top1000.forEach(player => {
      if (playerMap.has(player.playerId)) {
        const existing = playerMap.get(player.playerId);
        existing.totalPoints += player.points;
        existing.tournamentCount += player.tournamentCount || 0;
      } else {
        playerMap.set(player.playerId, {
          playerId: player.playerId,
          name: player.name,
          totalPoints: player.points,
          tournamentCount: player.tournamentCount || 0
        });
      }
    });
  }

  console.log(`\n✅ ${includedPeriods.length}個の固定期間統計を読み込みました\n`);

  // 進行中期間を計算してマージ
  if (targetPeriod === 'all' || targetPeriod === currentPeriod) {
    const currentStats = await calculateCurrentPeriodStats(currentPeriod);

    if (currentStats) {
      includedPeriods.unshift({
        period: currentStats.period,
        label: currentStats.periodLabel,
        players: currentStats.summary.totalPlayers,
        tournaments: currentStats.summary.totalTournaments
      });

      totalTournaments += currentStats.summary.totalTournaments;
      totalParticipants += currentStats.summary.totalParticipants;

      currentStats.rankings.top1000.forEach(player => {
        if (playerMap.has(player.playerId)) {
          const existing = playerMap.get(player.playerId);
          existing.totalPoints += player.points;
          existing.tournamentCount += player.tournamentCount || 0;
        } else {
          playerMap.set(player.playerId, {
            playerId: player.playerId,
            name: player.name,
            totalPoints: player.points,
            tournamentCount: player.tournamentCount || 0
          });
        }
      });

      // 現在期間の統計も保存
      if (targetPeriod === currentPeriod) {
        const outputFile = join(statsDir, `${currentPeriod}.json`);
        writeFileSync(outputFile, JSON.stringify(currentStats, null, 2), 'utf-8');

        const fs = await import('fs');
        const stats = fs.statSync(outputFile);
        const sizeKB = (stats.size / 1024).toFixed(2);

        console.log('='.repeat(60));
        console.log(`✅ ${currentPeriod} 統計を保存しました！`);
        console.log('='.repeat(60));
        console.log(`💾 ファイルサイズ: ${sizeKB}KB`);
        console.log(`📁 保存先: ${outputFile}\n`);

        return; // 現在期間のみの場合はここで終了
      }
    }
  }

  // 全期間ランキングを生成
  console.log('🔄 全期間ランキングを生成中...');
  const allPlayers = Array.from(playerMap.values());
  allPlayers.sort((a, b) => b.totalPoints - a.totalPoints);
  allPlayers.forEach((player, index) => {
    player.rank = index + 1;
  });

  console.log(`✅ ${allPlayers.length.toLocaleString()}人のランキングを生成\n`);

  // ポイント分布
  const distribution = {};
  allPlayers.forEach(p => {
    const bracket = Math.floor(p.totalPoints / 100) * 100;
    distribution[bracket] = (distribution[bracket] || 0) + 1;
  });

  // 全期間統計データを作成
  const allPeriodsStats = {
    period: 'all',
    periodLabel: '全期間',
    generatedAt: new Date().toISOString(),
    includedPeriods: includedPeriods,
    summary: {
      totalPlayers: allPlayers.length,
      totalTournaments: totalTournaments,
      totalParticipants: totalParticipants,
      averagePoints: Math.round(allPlayers.reduce((sum, p) => sum + p.totalPoints, 0) / allPlayers.length),
      topPlayer: allPlayers[0]?.name || null,
      topPoints: allPlayers[0]?.totalPoints || 0
    },
    rankings: {
      top100: allPlayers.slice(0, 100),
      top1000: allPlayers.slice(0, 1000).map(p => ({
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
  const outputFile = join(statsDir, 'all.json');
  writeFileSync(outputFile, JSON.stringify(allPeriodsStats, null, 2), 'utf-8');

  const fs = await import('fs');
  const stats = fs.statSync(outputFile);
  const sizeKB = (stats.size / 1024).toFixed(2);

  console.log('='.repeat(60));
  console.log('✅ 全期間統計を生成しました！');
  console.log('='.repeat(60));
  console.log(`📅 対象期間: ${includedPeriods.length}期間`);
  console.log(`📊 統計サマリー:`);
  console.log(`   プレイヤー数: ${allPlayers.length.toLocaleString()}人`);
  console.log(`   大会数: ${totalTournaments.toLocaleString()}件`);
  console.log(`   参加延べ人数: ${totalParticipants.toLocaleString()}人`);
  console.log(`   平均ポイント: ${allPeriodsStats.summary.averagePoints.toLocaleString()}pt`);
  console.log(`   1位: ${allPlayers[0]?.name || 'N/A'} (${allPlayers[0]?.totalPoints.toLocaleString() || 0}pt)`);
  console.log(``);
  console.log(`💾 ファイルサイズ: ${sizeKB}KB`);
  console.log(`📁 保存先: ${outputFile}`);
}

// 実行
const period = targetPeriod || 'all';
console.log(`🎯 ターゲット: ${period}\n`);
generateHybridStats(period).catch(console.error);
