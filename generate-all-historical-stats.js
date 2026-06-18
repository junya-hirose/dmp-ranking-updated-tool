import { execSync } from 'child_process';

// 固定期間（過去）のリスト
const historicalPeriods = [
  '2025-1st',
  '2024-2nd',
  '2024-1st',
  '2023-2nd',
  '2023-1st',
  '2022-2nd',
  '2022-1st',
  '2021',
  '2020',
  '2019',
  '2018',
  '2017'
];

console.log('📊 過去期間の統計を一括生成中...\n');
console.log(`対象期間: ${historicalPeriods.length}期間\n`);

let successCount = 0;
let failCount = 0;

for (const period of historicalPeriods) {
  try {
    console.log(`⏳ ${period} を生成中...`);
    execSync(`node generate-period-stats.js ${period}`, {
      stdio: 'inherit',
      encoding: 'utf-8'
    });
    successCount++;
    console.log(`✅ ${period} 完了\n`);
  } catch (error) {
    console.error(`❌ ${period} 失敗\n`);
    failCount++;
  }
}

console.log('='.repeat(60));
console.log('✅ 過去期間統計の一括生成が完了しました！');
console.log('='.repeat(60));
console.log(`✅ 成功: ${successCount}期間`);
if (failCount > 0) {
  console.log(`❌ 失敗: ${failCount}期間`);
}
