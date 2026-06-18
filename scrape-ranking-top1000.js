import axios from 'axios';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const RANKING_URL = 'https://www.dmp-ranking.com/ranking.asp';
const DELAY = 1100; // 1.1秒待機
const RANGE_STEP = 1000;

// コマンドライン引数から日付を取得（YYYY-MM-DD形式）
// 例: node scrape-ranking-top1000.js 2025-11-05
const dateArg = process.argv[2];
if (!dateArg || !/^\d{4}-\d{2}-\d{2}$/.test(dateArg)) {
  console.error('❌ 日付を指定してください（YYYY-MM-DD形式）');
  console.error('例: node scrape-ranking-top1000.js 2025-11-05');
  process.exit(1);
}

const maxPagesArg = process.argv.find(arg => arg.startsWith('--max-pages='));
const maxPages = maxPagesArg ? Number(maxPagesArg.split('=')[1]) : 20;
const debugHtml = process.argv.includes('--debug-html');
const OUTPUT_FILE = join(__dirname, 'data', `ranking-all-${dateArg}.json`);
const LEGACY_OUTPUT_FILE = join(__dirname, 'data', `ranking-top1000-${dateArg}.json`);
const DEBUG_DIR = join(__dirname, 'data', 'debug');

/**
 * ランキングページをスクレイピング（ページ指定）
 */
async function scrapeRankingPage(page = 1) {
  try {
    const rangeStart = (page - 1) * RANGE_STEP + 1;
    const url = page === 1 ? RANKING_URL : `${RANKING_URL}?Range=${rangeStart}`;

    const response = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const html = iconv.decode(Buffer.from(response.data), 'Shift_JIS');
    const $ = cheerio.load(html);

    if (debugHtml) {
      mkdirSync(DEBUG_DIR, { recursive: true });
      writeFileSync(join(DEBUG_DIR, `ranking-range-${rangeStart}-${dateArg}.html`), html, 'utf-8');
    }

    const players = [];
    const diagnostics = {
      links: [],
      forms: []
    };

    $('a[href], area[href]').each((i, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      if (href && /ranking|page|pageno|next|prev|次|前|表示|件/i.test(`${href} ${text}`)) {
        diagnostics.links.push({ text, href });
      }
    });

    $('form').each((i, form) => {
      const $form = $(form);
      const fields = [];
      $form.find('input, select, textarea, button').each((j, field) => {
        const $field = $(field);
        fields.push({
          tag: field.tagName?.toLowerCase(),
          type: $field.attr('type') || '',
          name: $field.attr('name') || '',
          value: $field.attr('value') || '',
          text: $field.text().replace(/\s+/g, ' ').trim()
        });
      });
      diagnostics.forms.push({
        method: $form.attr('method') || 'GET',
        action: $form.attr('action') || '',
        fields
      });
    });

    // ランキングテーブルを解析
    $('tr[onclick]').each((i, row) => {
      const onclick = $(row).attr('onclick');
      if (onclick && onclick.includes('UserID=')) {
        const userIdMatch = onclick.match(/UserID=(\d+)/);
        if (userIdMatch) {
          const userId = parseInt(userIdMatch[1]);
          const $row = $(row);

          // 直接の子要素のtdのみを取得（ネストされたテーブルのtdを除外）
          const cells = $row.children('td');

          if (cells.length >= 3) {
            // セル構造: [順位, 名前, ポイント, ...]
            const rankText = $(cells[0]).text().trim();
            const name = $(cells[1]).text().trim();
            const pointsText = $(cells[2]).text().trim();

            // 順位から数値を抽出
            const rank = parseInt(rankText.replace(/[^\d]/g, ''));

            // ポイントから数値を抽出（全ての非数字を削除）
            const points = parseInt(pointsText.replace(/[^\d]/g, '')) || 0;

            // データの妥当性チェック
            const isValidRank = rank && rank >= 1;
            const isValidName = name && name.length > 0 && name.length < 100;
            const isValidPoints = !isNaN(points) && points >= 0;

            if (isValidRank && isValidName && isValidPoints) {
              players.push({
                rank: rank,
                userId: userId,
                name: name,
                points: points
              });
            }
          }
        }
      }
    });

    return { players, diagnostics };

  } catch (error) {
    console.error(`❌ ページ${page}の取得に失敗:`, error.message);
    return { players: [], diagnostics: { links: [], forms: [] } };
  }
}

/**
 * メイン処理
 */
async function main() {
  console.log('🏆 ランキング全順位をスクレイピング開始');
  console.log('='.repeat(60));

  console.log(`\n📄 ランキングページを取得中...`);

  const players = [];
  const seenPagePlayerKeys = new Set();

  for (let page = 1; page <= maxPages; page += 1) {
    const rangeStart = (page - 1) * RANGE_STEP + 1;
    const { players: pagePlayers, diagnostics } = await scrapeRankingPage(page);

    if (pagePlayers.length === 0) {
      console.log(`  [STOP] Range=${rangeStart}: データなし`);
      break;
    }

    let added = 0;
    for (const player of pagePlayers) {
      const key = `${player.userId}:${player.rank}:${player.points}`;
      if (!seenPagePlayerKeys.has(key)) {
        seenPagePlayerKeys.add(key);
        players.push(player);
        added += 1;
      }
    }

    const first = pagePlayers[0];
    const last = pagePlayers[pagePlayers.length - 1];
    console.log(`  [RANGE ${rangeStart}-${rangeStart + RANGE_STEP - 1}] ${pagePlayers.length}人 / 追加 ${added}人 / ${first?.rank ?? '-'}位 〜 ${last?.rank ?? '-'}位`);

    if (page === 1 && debugHtml) {
      const debugSummaryFile = join(DEBUG_DIR, `ranking-diagnostics-${dateArg}.json`);
      writeFileSync(debugSummaryFile, JSON.stringify(diagnostics, null, 2), 'utf-8');
      console.log(`  [DEBUG] HTML: ${join(DEBUG_DIR, `ranking-range-${rangeStart}-${dateArg}.html`)}`);
      console.log(`  [DEBUG] links/forms: ${debugSummaryFile}`);
    }

    if (added === 0) {
      console.log(`  [STOP] Range=${rangeStart}: 追加データなし`);
      break;
    }
  }

  if (players.length === 0) {
    console.log('  ⚠️ データが取得できませんでした');
    process.exit(1);
  }

  console.log(`  ✅ ${players.length}人のデータを取得`);

  // 取得したプレイヤーを表示（最初と最後）
  if (players.length > 0) {
    const first = players[0];
    const last = players[players.length - 1];
    console.log(`     ${first.rank}位: ${first.name} (${first.points}pts)`);
    if (players.length > 1) {
      console.log(`     ${last.rank}位: ${last.name} (${last.points}pts)`);
    }
  }

  const allPlayers = players;

  // 取得できた順位を全件保持する（同順位を含む）
  const rankedPlayers = allPlayers
    .filter(p => p.rank > 0)
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.name.localeCompare(b.name); // 同順位は名前順
    });

  // UserIDの重複を削除（同じUserIDが複数ある場合は最初のもののみ）
  // ただし、同じ順位の異なるプレイヤーは保持する
  const uniquePlayers = [];
  const seenIds = new Set();

  for (const player of rankedPlayers) {
    if (!seenIds.has(player.userId)) {
      seenIds.add(player.userId);
      uniquePlayers.push(player);
    }
  }

  // 結果を保存
  const output = {
    scrapedAt: new Date().toISOString(),
    weekLabel: dateArg,
    scope: 'all-ranks',
    totalPlayers: uniquePlayers.length,
    rankings: uniquePlayers
  };

  writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2), 'utf-8');
  writeFileSync(LEGACY_OUTPUT_FILE, JSON.stringify(output, null, 2), 'utf-8');
  console.log(`Legacy compatible file: ${LEGACY_OUTPUT_FILE}`);

  console.log('\n' + '='.repeat(60));
  console.log('✅ スクレイピング完了！');
  console.log(`💾 保存先: ${OUTPUT_FILE}`);
  console.log(`📊 取得人数: ${uniquePlayers.length}人`);
  console.log(`📊 1000位超: ${uniquePlayers.filter(player => player.rank > 1000).length}人`);

  if (uniquePlayers.length > 0) {
    const first = uniquePlayers[0];
    const last = uniquePlayers[uniquePlayers.length - 1];
    console.log(`📊 範囲: ${first.rank}位 〜 ${last.rank}位`);
    console.log(`\n🥇 1位: ${first.name} (${first.points}pts)`);
    if (last.rank <= 1000) {
      console.log('⚠️ 1000位超の順位が取得できていません。ranking.asp側が上位1000件相当のみ返している可能性があります。');
    }
  }
}

main().catch(error => {
  console.error('❌ エラーが発生しました:', error);
  process.exit(1);
});
