import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const CHUNK_SIZE = 1000; // 1チャンクあたりのプレイヤー数

console.log('📦 プレイヤーデータをチャンクに分割中...\n');
console.log(`⚙️  チャンクサイズ: ${CHUNK_SIZE.toLocaleString()}人/チャンク\n`);

// 全プレイヤーデータを読み込み
const playerDetailsFile = join(__dirname, 'data', 'player-details.json');
console.log('📖 全プレイヤーデータを読み込み中...');
const allPlayersData = JSON.parse(readFileSync(playerDetailsFile, 'utf-8'));
console.log(`✅ ${allPlayersData.totalPlayers.toLocaleString()}人のデータを読み込みました\n`);

// チャンクディレクトリを作成
const chunksDir = join(__dirname, 'data', 'player-chunks');
mkdirSync(chunksDir, { recursive: true });
console.log(`📁 チャンクディレクトリを作成: ${chunksDir}\n`);

// プレイヤーをplayerIdでソート
console.log('🔄 プレイヤーをplayerIDでソート中...');
const sortedPlayers = allPlayersData.players.sort((a, b) => a.playerId - b.playerId);
console.log('✅ ソート完了\n');

// チャンクに分割
console.log('📦 チャンクを生成中...\n');
let chunkIndex = 0;
let totalChunks = 0;
let totalSize = 0;

for (let i = 0; i < sortedPlayers.length; i += CHUNK_SIZE) {
  const chunk = sortedPlayers.slice(i, i + CHUNK_SIZE);

  const chunkData = {
    chunkIndex: chunkIndex,
    playerIdRange: {
      min: chunk[0].playerId,
      max: chunk[chunk.length - 1].playerId
    },
    playerCount: chunk.length,
    players: chunk
  };

  const chunkFile = join(chunksDir, `chunk-${chunkIndex}.json`);
  writeFileSync(chunkFile, JSON.stringify(chunkData, null, 2), 'utf-8');

  const fs = await import('fs');
  const stats = fs.statSync(chunkFile);
  totalSize += stats.size;

  const sizeMB = (stats.size / 1024 / 1024).toFixed(2);
  const progress = ((i + chunk.length) / sortedPlayers.length * 100).toFixed(1);

  console.log(`  chunk-${String(chunkIndex).padStart(3, '0')}.json: ${chunk.length.toString().padStart(4, ' ')}人, ${sizeMB.padStart(6, ' ')}MB, ID ${chunk[0].playerId}-${chunk[chunk.length - 1].playerId} [${progress}%]`);

  chunkIndex++;
  totalChunks++;
}

console.log('\n🔍 チャンクインデックスを生成中...');

// インデックスファイルを生成（どのチャンクにどのplayerIdがあるか）
const chunkIndexData = [];
for (let i = 0; i < totalChunks; i++) {
  const chunkFile = join(chunksDir, `chunk-${i}.json`);
  const chunkData = JSON.parse(readFileSync(chunkFile, 'utf-8'));
  chunkIndexData.push({
    chunkIndex: i,
    minPlayerId: chunkData.playerIdRange.min,
    maxPlayerId: chunkData.playerIdRange.max,
    playerCount: chunkData.playerCount
  });
}

const indexFile = join(chunksDir, 'chunk-index.json');
writeFileSync(indexFile, JSON.stringify({ chunks: chunkIndexData }, null, 2), 'utf-8');

const fs = await import('fs');
const indexStats = fs.statSync(indexFile);
const indexSizeKB = (indexStats.size / 1024).toFixed(2);

console.log(`✅ チャンクインデックスを生成: ${indexSizeKB}KB\n`);

console.log('='.repeat(60));
console.log('✅ チャンク分割が完了しました！');
console.log('='.repeat(60));
console.log(`📦 総チャンク数: ${totalChunks.toLocaleString()}個`);
console.log(`💾 総サイズ: ${(totalSize / 1024 / 1024).toFixed(2)}MB`);
console.log(`📊 平均チャンクサイズ: ${(totalSize / totalChunks / 1024 / 1024).toFixed(2)}MB`);
console.log(`📁 保存先: ${chunksDir}`);
console.log('');
console.log('💡 チャンクは特定プレイヤー検索時にオンデマンドで読み込まれます');
