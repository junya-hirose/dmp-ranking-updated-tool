import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

console.log('📋 プレイヤー名簿を生成中...\n');

// 全プレイヤーデータを読み込み
const playerDetailsFile = join(__dirname, 'data', 'player-details.json');
console.log('📖 全プレイヤーデータを読み込み中...');
const allPlayersData = JSON.parse(readFileSync(playerDetailsFile, 'utf-8'));
console.log(`✅ ${allPlayersData.totalPlayers.toLocaleString()}人のデータを読み込みました\n`);

// 名簿データを作成（名前とIDのみ）
console.log('📝 名簿データを作成中...');
const playerList = {
  totalPlayers: allPlayersData.totalPlayers,
  lastUpdated: new Date().toISOString(),
  players: allPlayersData.players.map(p => ({
    playerId: p.playerId,
    name: p.name
  }))
};

// 保存
const outputFile = join(__dirname, 'data', 'player-list.json');
writeFileSync(outputFile, JSON.stringify(playerList, null, 2), 'utf-8');

// ファイルサイズを表示
const fs = await import('fs');
const stats = fs.statSync(outputFile);
const sizeMB = (stats.size / 1024 / 1024).toFixed(2);

console.log('\n' + '='.repeat(60));
console.log('✅ プレイヤー名簿を生成しました！');
console.log('='.repeat(60));
console.log(`👥 プレイヤー数: ${playerList.players.length.toLocaleString()}人`);
console.log(`💾 ファイルサイズ: ${sizeMB}MB`);
console.log(`📁 保存先: ${outputFile}`);
console.log('');
console.log('💡 この名簿ファイルはオートコンプリート用に使用されます');
