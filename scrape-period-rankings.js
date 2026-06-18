import axios from 'axios';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const RANKING_URL = 'https://www.dmp-ranking.com/ranking.asp';
const RANGE_STEP = 1000;
const DEFAULT_MAX_PAGES = 30;
const DELAY_MS = 1100;

const PERIODS = {
  '2017': { hyojiNendo: '2017', label: '2017年度' },
  '2018': { hyojiNendo: '2018', label: '2018年度' },
  '2019': { hyojiNendo: '2019', label: '2019年度' },
  '2020': { hyojiNendo: '2020', label: '2020年度' },
  '2021': { hyojiNendo: '2021', label: '2021年度' },
  '2022-1st': { hyojiNendo: '2022', label: '2022年上期' },
  '2022-2nd': { hyojiNendo: '202202', label: '2022年下期' },
  '2023-1st': { hyojiNendo: '2023', label: '2023年上期' },
  '2023-2nd': { hyojiNendo: '20232', label: '2023年下期' },
  '2024-1st': { hyojiNendo: '2024', label: '2024年上期' },
  '2024-2nd': { hyojiNendo: '20242', label: '2024年下期' },
  '2025-1st': { hyojiNendo: '2025', label: '2025年上期' },
  '2025-2nd': { hyojiNendo: '20252', label: '2025年下期' },
  '2026-1st': { hyojiNendo: '2026', label: '2026年上期', provisional: true }
};

function parseArgs(argv) {
  const options = {
    period: argv[0],
    hyojiNendo: null,
    label: null,
    pref: '0',
    outputDir: join(__dirname, 'data', 'period-rankings'),
    maxPages: DEFAULT_MAX_PAGES,
    debugHtml: false
  };

  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--hyoji-nendo') {
      options.hyojiNendo = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--hyoji-nendo=')) {
      options.hyojiNendo = arg.split('=')[1];
    } else if (arg === '--label') {
      options.label = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--label=')) {
      options.label = arg.split('=').slice(1).join('=');
    } else if (arg === '--pref') {
      options.pref = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--pref=')) {
      options.pref = arg.split('=')[1];
    } else if (arg === '--output-dir') {
      options.outputDir = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--output-dir=')) {
      options.outputDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--max-pages') {
      options.maxPages = Number(argv[index + 1]);
      index += 1;
    } else if (arg.startsWith('--max-pages=')) {
      options.maxPages = Number(arg.split('=')[1]);
    } else if (arg === '--debug-html') {
      options.debugHtml = true;
    }
  }

  if (!options.period) {
    throw new Error('期間を指定してください。例: node scrape-period-rankings.js 2025-2nd');
  }

  const periodConfig = PERIODS[options.period] || null;
  options.hyojiNendo = options.hyojiNendo || periodConfig?.hyojiNendo || options.period;
  options.label = options.label || periodConfig?.label || options.period;
  options.provisional = Boolean(periodConfig?.provisional);
  options.maxPages = Number.isFinite(options.maxPages) && options.maxPages > 0 ? options.maxPages : DEFAULT_MAX_PAGES;
  return options;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildUrl({ hyojiNendo, pref }, rangeStart) {
  const params = new URLSearchParams({
    HyojiNendo: hyojiNendo,
    Pref: pref,
    Range: String(rangeStart)
  });
  return `${RANKING_URL}?${params.toString()}`;
}

function parsePlayers(html) {
  const $ = cheerio.load(html);
  const players = [];

  $('tr[onclick]').each((i, row) => {
    const onclick = $(row).attr('onclick') || '';
    const userIdMatch = onclick.match(/UserID=(\d+)/);
    if (!userIdMatch) return;

    const cells = $(row).children('td');
    if (cells.length < 3) return;

    const rankText = $(cells[0]).text().trim();
    const name = $(cells[1]).text().replace(/\s+/g, ' ').trim();
    const pointsText = $(cells[2]).text().trim();
    const rank = Number(rankText.replace(/[^\d]/g, ''));
    const points = Number(pointsText.replace(/[^\d]/g, '')) || 0;
    const playerId = Number(userIdMatch[1]);

    if (!rank || !playerId || !name) return;

    players.push({
      rank,
      playerId,
      userId: playerId,
      player: name,
      name,
      points
    });
  });

  return players;
}

async function fetchRange(options, rangeStart) {
  const url = buildUrl(options, rangeStart);
  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });
  const html = iconv.decode(Buffer.from(response.data), 'Shift_JIS');

  if (options.debugHtml) {
    const debugDir = join(__dirname, 'data', 'debug');
    mkdirSync(debugDir, { recursive: true });
    writeFileSync(join(debugDir, `period-ranking-${options.period}-${rangeStart}.html`), html, 'utf8');
  }

  return {
    url,
    players: parsePlayers(html)
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  mkdirSync(options.outputDir, { recursive: true });

  console.log(`🏆 公式期間ランキング取得: ${options.period} (${options.label})`);
  console.log(`HyojiNendo=${options.hyojiNendo} Pref=${options.pref}`);

  const players = [];
  const seen = new Set();
  const ranges = [];

  for (let page = 1; page <= options.maxPages; page += 1) {
    const rangeStart = (page - 1) * RANGE_STEP + 1;
    const { url, players: rangePlayers } = await fetchRange(options, rangeStart);

    if (rangePlayers.length === 0) {
      console.log(`  [STOP] RANGE ${rangeStart}: データなし`);
      break;
    }

    let added = 0;
    for (const player of rangePlayers) {
      const key = `${player.playerId}:${player.rank}:${player.points}`;
      if (seen.has(key)) continue;
      seen.add(key);
      players.push(player);
      added += 1;
    }

    ranges.push({
      rangeStart,
      url,
      count: rangePlayers.length,
      added,
      firstRank: rangePlayers[0]?.rank || null,
      lastRank: rangePlayers[rangePlayers.length - 1]?.rank || null
    });

    console.log(`  [RANGE ${rangeStart}-${rangeStart + RANGE_STEP - 1}] ${rangePlayers.length}人 / 追加 ${added}人 / ${rangePlayers[0]?.rank ?? '-'}位 〜 ${rangePlayers[rangePlayers.length - 1]?.rank ?? '-'}位`);

    if (added === 0) {
      console.log(`  [STOP] RANGE ${rangeStart}: 追加データなし`);
      break;
    }

    await sleep(DELAY_MS);
  }

  const uniquePlayers = [];
  const seenIds = new Set();
  players
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.name.localeCompare(b.name, 'ja');
    })
    .forEach((player) => {
      if (seenIds.has(player.playerId)) return;
      seenIds.add(player.playerId);
      uniquePlayers.push(player);
    });

  const output = {
    scrapedAt: new Date().toISOString(),
    period: options.period,
    periodLabel: options.label,
    hyojiNendo: options.hyojiNendo,
    pref: options.pref,
    provisional: options.provisional,
    source: 'dmp-ranking.com/ranking.asp',
    sourceUrl: buildUrl(options, 1),
    scope: 'official-period-ranking',
    totalPlayers: uniquePlayers.length,
    rankRange: uniquePlayers.length
      ? {
          first: uniquePlayers[0].rank,
          last: uniquePlayers[uniquePlayers.length - 1].rank
        }
      : null,
    ranges,
    players: uniquePlayers,
    rankings: uniquePlayers
  };

  const outputFile = join(options.outputDir, `${options.period}.json`);
  writeFileSync(outputFile, JSON.stringify(output, null, 2), 'utf8');

  console.log(`✅ 保存: ${outputFile}`);
  console.log(`📊 取得人数: ${uniquePlayers.length.toLocaleString()}人`);
  if (uniquePlayers[0]) {
    console.log(`🥇 1位: ${uniquePlayers[0].name} (${uniquePlayers[0].points.toLocaleString()}pt)`);
  }
}

main().catch((error) => {
  console.error('❌ 公式期間ランキング取得に失敗:', error.message);
  process.exit(1);
});
