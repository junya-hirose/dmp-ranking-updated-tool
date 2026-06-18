import axios from 'axios';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const SCHEDULE_URL = 'https://www.dmp-ranking.com/schedule.asp?Mode=Result';

/**
 * 最新週の範囲を取得（最新の更新日=水曜日を終点として、その前の水曜日から）
 * 例: 今日が2025/10/31の場合、最新の水曜日は2025/10/29
 *     → 期間は 2025/10/22（水）〜 2025/10/29（水）
 */
function getCurrentWeekRange() {
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0=日曜, 3=水曜

  // 最新の水曜日（今日が水曜日より後なら今週の水曜日、前なら先週の水曜日）
  let daysFromWednesday;
  if (dayOfWeek >= 3) {
    // 水曜日以降 → 今週の水曜日
    daysFromWednesday = dayOfWeek - 3;
  } else {
    // 日曜〜火曜 → 先週の水曜日
    daysFromWednesday = dayOfWeek + 4;
  }

  const latestWednesday = new Date(now);
  latestWednesday.setDate(now.getDate() - daysFromWednesday);
  latestWednesday.setHours(23, 59, 59, 999); // 水曜日の終わり

  // その前の水曜日（7日前）
  const previousWednesday = new Date(latestWednesday);
  previousWednesday.setDate(latestWednesday.getDate() - 7);
  previousWednesday.setHours(0, 0, 0, 0); // 水曜日の始まり

  return { start: previousWednesday, end: latestWednesday };
}

/**
 * スケジュールページから大会情報と日付を取得
 */
async function fetchTournamentsWithDates() {
  console.log('📋 大会スケジュール（日付付き）を取得中...\n');

  try {
    const response = await axios.get(SCHEDULE_URL, {
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const html = iconv.decode(Buffer.from(response.data), 'Shift_JIS');
    const $ = cheerio.load(html);

    // HTMLを保存（デバッグ用）
    writeFileSync('debug-schedule-with-dates.html', html, 'utf-8');

    const tournaments = [];

    // テーブルの行を走査
    // スケジュールページは日付と大会情報が含まれているはず
    $('[onclick]').each((i, el) => {
      const onclick = $(el).attr('onclick');
      if (onclick && onclick.includes('result.asp')) {
        // result.asp?ShopID=XXX&EventID=XXX&Seq=X の形式から抽出
        const match = onclick.match(/result\.asp\?ShopID=(\d+)&EventID=(\d+)&Seq=(\d+)/);
        if (match) {
          const shopId = parseInt(match[1]);
          const eventId = parseInt(match[2]);
          const seq = parseInt(match[3]);

          // この要素の親行から日付情報とフォーマットを探す
          const row = $(el).closest('tr');
          const cells = row.find('td');
          let dateStr = null;
          let format = null;

          // セルを走査して日付情報とフォーマットを探す
          cells.each((idx, cell) => {
            const text = $(cell).text().trim();

            // 日付（YYYY/MM/DD または YY/MM/DD または MM/DD 形式）
            const dateMatch = text.match(/(\d{2,4}\/)?(\d{1,2})\/(\d{1,2})/);
            if (dateMatch && !dateStr) {
              dateStr = text;
            }

            // フォーマット
            if (!format) {
              if (text.includes('アドバンス')) format = 'アドバンス';
              else if (text.includes('オリジナル')) format = 'オリジナル';
              else if (text.includes('2ブロック')) format = '2ブロック';
              else if (text.includes('シールド戦')) format = 'シールド戦';
              else if (text.includes('混合')) format = '混合';
              else if (text.includes('デュエパーティー') || text.includes('デュエ　　パーティー')) format = 'デュエパーティー';
              else if (text.includes('ドラフト')) format = 'ドラフト';
              else if (text.includes('殿堂ゼロ')) format = '殿堂ゼロ';
            }
          });

          tournaments.push({
            shopId,
            eventId,
            seq,
            url: `https://www.dmp-ranking.com/result.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`,
            dateStr: dateStr || '不明',
            format: format || 'その他'
          });
        }
      }
    });

    console.log(`✅ ${tournaments.length}件の大会URLと日付を取得しました\n`);

    // サンプル表示
    console.log('📅 サンプル（最初の10件）:');
    tournaments.slice(0, 10).forEach((t, i) => {
      console.log(`${i + 1}. ${t.dateStr} - ShopID=${t.shopId} EventID=${t.eventId} Seq=${t.seq}`);
    });

    return tournaments;

  } catch (error) {
    console.error('❌ スケジュール一覧の取得に失敗:', error.message);
    return [];
  }
}

/**
 * 日付文字列をパース
 */
function parseDate(dateStr) {
  if (!dateStr || dateStr === '不明') return null;

  // YY/MM/DD 形式（25/10/31 のような形式）
  const yyMatch = dateStr.match(/^(\d{2})\/(\d{1,2})\/(\d{1,2})$/);
  if (yyMatch) {
    const year = 2000 + parseInt(yyMatch[1]); // 25 -> 2025
    const month = parseInt(yyMatch[2]) - 1; // 月は0始まり
    const day = parseInt(yyMatch[3]);
    return new Date(year, month, day);
  }

  // YYYY/MM/DD 形式
  const fullMatch = dateStr.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (fullMatch) {
    const year = parseInt(fullMatch[1]);
    const month = parseInt(fullMatch[2]) - 1; // 月は0始まり
    const day = parseInt(fullMatch[3]);
    return new Date(year, month, day);
  }

  // MM/DD 形式（今年と仮定）
  const shortMatch = dateStr.match(/(\d{1,2})\/(\d{1,2})/);
  if (shortMatch) {
    const now = new Date();
    const month = parseInt(shortMatch[1]) - 1;
    const day = parseInt(shortMatch[2]);
    return new Date(now.getFullYear(), month, day);
  }

  return null;
}

/**
 * 今週の大会のみをフィルタリング
 */
function filterCurrentWeek(tournaments) {
  const { start, end } = getCurrentWeekRange();

  console.log(`\n📆 今週の範囲: ${start.toLocaleDateString('ja-JP')} 〜 ${end.toLocaleDateString('ja-JP')}\n`);

  const currentWeek = tournaments.filter(t => {
    const date = parseDate(t.dateStr);
    if (!date) return false;
    return date >= start && date <= end;
  });

  console.log(`✅ 今週の大会: ${currentWeek.length}件\n`);

  return currentWeek;
}

// メイン処理
(async () => {
  console.log('🚀 今週の大会を取得開始');
  console.log('='.repeat(50));

  const allTournaments = await fetchTournamentsWithDates();

  if (allTournaments.length === 0) {
    console.error('❌ 大会の取得に失敗しました');
    process.exit(1);
  }

  const currentWeekTournaments = filterCurrentWeek(allTournaments);

  console.log('📊 今週の大会サンプル（最初の20件）:');
  currentWeekTournaments.slice(0, 20).forEach((t, i) => {
    console.log(`${i + 1}. ${t.dateStr} - ShopID=${t.shopId} EventID=${t.eventId}`);
  });

  // 結果を保存
  const output = {
    weekRange: getCurrentWeekRange(),
    totalTournaments: allTournaments.length,
    currentWeekTournaments: currentWeekTournaments.length,
    tournaments: currentWeekTournaments
  };

  const outputFile = join(__dirname, 'data', 'current-week-tournaments.json');
  writeFileSync(outputFile, JSON.stringify(output, null, 2), 'utf-8');

  console.log(`\n💾 保存完了: ${outputFile}`);
})();
