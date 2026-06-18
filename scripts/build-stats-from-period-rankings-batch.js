import { readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const periodDir = join(__dirname, '..', 'data', 'period-rankings');
const files = readdirSync(periodDir).filter(f => f.endsWith('.json')).sort();

if (files.length === 0) {
  console.error('❌ period-rankings にJSONが見つかりません');
  process.exit(1);
}

console.log(`📂 対象ファイル数: ${files.length}`);

for (let i = 0; i < files.length; i++) {
  const period = files[i].replace(/\.json$/i, '');
  console.log(`\n[${i + 1}/${files.length}] ${period}`);
  const result = spawnSync('node', [join(__dirname, 'build-stats-from-period-rankings.js'), period], {
    stdio: 'inherit'
  });
  if (result.status !== 0) {
    console.error(`❌ 失敗: ${period}`);
    process.exit(result.status || 1);
  }
}

console.log('\n✅ 一括生成が完了しました');
