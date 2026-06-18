import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const dateArg = process.argv[2];
if (!dateArg || !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) {
  console.error('Usage: node update-rankings.js YYYY-MM-DD');
  process.exit(1);
}

function getPeriod(dateStr) {
  const date = new Date(dateStr);
  const month = date.getMonth() + 1;
  const year = date.getFullYear();

  if (month >= 10) return `${year}年下期`;
  if (month >= 4) return `${year}年上期`;
  return `${year - 1}年下期`;
}

const rankingAllFile = join(__dirname, 'data', `ranking-all-${dateArg}.json`);
const rankingTop1000File = join(__dirname, 'data', `ranking-top1000-${dateArg}.json`);
const rankingInputFile = existsSync(rankingAllFile) ? rankingAllFile : rankingTop1000File;
const rankingsFile = join(__dirname, 'data', 'rankings.json');
const latestFile = join(__dirname, 'data', 'latest.json');

console.log('Updating rankings data...');

const rankingData = JSON.parse(readFileSync(rankingInputFile, 'utf-8'));
const rankingsData = JSON.parse(readFileSync(rankingsFile, 'utf-8'));
const timestamp = new Date(`${dateArg}T16:00:00+09:00`).toISOString();

const newWeekData = {
  date: dateArg,
  timestamp,
  period: getPeriod(dateArg),
  playerCount: rankingData.totalPlayers,
  topPlayer: rankingData.rankings[0].name,
  topPoints: rankingData.rankings[0].points,
  players: rankingData.rankings.map((player) => ({
    rank: player.rank,
    playerId: player.userId,
    name: player.name,
    points: player.points
  }))
};

rankingsData.weeks = (rankingsData.weeks || []).filter((week) => week.date !== dateArg);
rankingsData.weeks.push(newWeekData);
rankingsData.weeks.sort((a, b) => new Date(b.date) - new Date(a.date));
rankingsData.totalWeeks = rankingsData.weeks.length;
rankingsData.lastUpdated = new Date().toISOString();

writeFileSync(rankingsFile, JSON.stringify(rankingsData, null, 2), 'utf-8');
writeFileSync(
  latestFile,
  JSON.stringify(
    {
      week: rankingsData.weeks[0],
      totalWeeks: rankingsData.weeks.length
    },
    null,
    2
  ),
  'utf-8'
);

console.log(`Updated date: ${newWeekData.date}`);
console.log(`Input: ${rankingInputFile}`);
console.log(`Top player: ${newWeekData.topPlayer} (${newWeekData.topPoints} pts)`);
console.log(`Player count: ${newWeekData.playerCount}`);
console.log(`Saved: ${rankingsFile}`);
console.log(`Saved: ${latestFile}`);

console.log('\nTop 10:');
rankingData.rankings.slice(0, 10).forEach((player) => {
  console.log(`  ${player.rank}: ${player.name} (${player.points} pts)`);
});
