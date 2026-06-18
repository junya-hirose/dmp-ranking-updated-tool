import fetch from 'node-fetch';
import * as cheerio from 'cheerio';
import fs from 'fs/promises';
import path from 'path';
import iconv from 'iconv-lite';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOL_DIR = path.dirname(__dirname);
const DMP_BASE_URL = 'https://www.dmp-ranking.com/';

const DEFAULT_DIFF_PLAYERS_FILE = path.join(TOOL_DIR, 'data', 'verification', 'point-diff-players.json');
const DEFAULT_CALCULATED_DIR = path.join(TOOL_DIR, 'data', 'verification', 'period-ranking-calculated');
const DEFAULT_PERIOD_RANKINGS_DIR = path.join(TOOL_DIR, 'data', 'period-rankings');
const DEFAULT_OUTPUT_JSON = path.join(TOOL_DIR, 'data', 'verification', 'diff-player-official-row-check.json');
const DEFAULT_OUTPUT_MD = path.join(TOOL_DIR, 'data', 'verification', 'diff-player-official-row-check.md');

function parseArgs(argv) {
  const options = {
    diffPlayersFile: DEFAULT_DIFF_PLAYERS_FILE,
    calculatedDir: DEFAULT_CALCULATED_DIR,
    periodRankingsDir: DEFAULT_PERIOD_RANKINGS_DIR,
    outputJson: DEFAULT_OUTPUT_JSON,
    outputMd: DEFAULT_OUTPUT_MD,
    delayMs: 800,
    limit: null,
    period: null,
    usePeriodParam: true,
    fromJson: null
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--diff-players-file') {
      options.diffPlayersFile = argv[++index];
    } else if (arg.startsWith('--diff-players-file=')) {
      options.diffPlayersFile = arg.split('=').slice(1).join('=');
    } else if (arg === '--calculated-dir') {
      options.calculatedDir = argv[++index];
    } else if (arg.startsWith('--calculated-dir=')) {
      options.calculatedDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--period-rankings-dir') {
      options.periodRankingsDir = argv[++index];
    } else if (arg.startsWith('--period-rankings-dir=')) {
      options.periodRankingsDir = arg.split('=').slice(1).join('=');
    } else if (arg === '--output-json') {
      options.outputJson = argv[++index];
    } else if (arg.startsWith('--output-json=')) {
      options.outputJson = arg.split('=').slice(1).join('=');
    } else if (arg === '--output-md') {
      options.outputMd = argv[++index];
    } else if (arg.startsWith('--output-md=')) {
      options.outputMd = arg.split('=').slice(1).join('=');
    } else if (arg === '--delay-ms') {
      options.delayMs = Number(argv[++index]);
    } else if (arg.startsWith('--delay-ms=')) {
      options.delayMs = Number(arg.split('=')[1]);
    } else if (arg === '--limit') {
      options.limit = Number(argv[++index]);
    } else if (arg.startsWith('--limit=')) {
      options.limit = Number(arg.split('=')[1]);
    } else if (arg === '--period') {
      options.period = argv[++index];
    } else if (arg.startsWith('--period=')) {
      options.period = arg.split('=').slice(1).join('=');
    } else if (arg === '--no-period-param') {
      options.usePeriodParam = false;
    } else if (arg === '--from-json') {
      options.fromJson = argv[++index];
    } else if (arg.startsWith('--from-json=')) {
      options.fromJson = arg.split('=').slice(1).join('=');
    }
  }

  return {
    ...options,
    diffPlayersFile: path.resolve(options.diffPlayersFile),
    calculatedDir: path.resolve(options.calculatedDir),
    periodRankingsDir: path.resolve(options.periodRankingsDir),
    outputJson: path.resolve(options.outputJson),
    outputMd: path.resolve(options.outputMd),
    fromJson: options.fromJson ? path.resolve(options.fromJson) : null,
    delayMs: Number.isFinite(options.delayMs) && options.delayMs >= 0 ? options.delayMs : 800,
    limit: Number.isFinite(options.limit) && options.limit > 0 ? options.limit : null
  };
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizePeriodPlayerList(diffData, targetPeriod) {
  const players = [];
  for (const periodEntry of diffData.periods || []) {
    if (targetPeriod && periodEntry.period !== targetPeriod) continue;
    for (const player of periodEntry.players || []) {
      players.push({
        period: periodEntry.period,
        playerId: Number(player.playerId || 0),
        name: player.name || '',
        diff: Number(player.diff || 0),
        officialRank: player.officialRank ?? null,
        officialPoints: player.officialPoints ?? null,
        calculatedRank: player.calculatedRank ?? null,
        calculatedPoints: player.calculatedPoints ?? null
      });
    }
  }
  return players.filter((player) => player.playerId);
}

async function loadHyojiNendoByPeriod(periodRankingsDir) {
  const files = await fs.readdir(periodRankingsDir);
  const map = new Map();
  for (const file of files.filter((name) => name.endsWith('.json'))) {
    const data = await readJson(path.join(periodRankingsDir, file));
    if (data.period && data.hyojiNendo) map.set(data.period, String(data.hyojiNendo));
  }
  return map;
}

async function loadExpectedEntries(calculatedDir, targetPeriod) {
  const files = await fs.readdir(calculatedDir);
  const byPlayerPeriod = new Map();
  const byPlayerPeriodTournament = new Map();

  for (const file of files.filter((name) => name.endsWith('.json'))) {
    const period = file.replace(/\.json$/, '');
    if (targetPeriod && period !== targetPeriod) continue;
    const data = await readJson(path.join(calculatedDir, file));
    for (const detail of data.details || []) {
      const playerId = Number(detail.playerId || 0);
      if (!playerId) continue;
      const playerKey = `${period}|${playerId}`;
      byPlayerPeriod.set(playerKey, detail);
      for (const entry of detail.entries || []) {
        if (!entry.tournamentKey) continue;
        const key = `${period}|${playerId}|${entry.tournamentKey}`;
        byPlayerPeriodTournament.set(key, {
          period,
          playerId,
          playerName: detail.name || '',
          playerDiff: Number(detail.diff || 0),
          officialPoints: detail.officialPoints,
          calculatedPoints: detail.calculatedPoints,
          ...entry
        });
      }
    }
  }

  return { byPlayerPeriod, byPlayerPeriodTournament };
}

function extractResultRef($row) {
  const onclick = $row.attr('onclick') || $row.attr('onClick') || '';
  const match = onclick.match(/result\.asp\?ShopID=(\d+)&EventID=(\d+)&Seq=(\d+)/i);
  if (!match) return {};

  const shopId = Number(match[1]);
  const eventId = Number(match[2]);
  const seq = Number(match[3]);
  return {
    shopId,
    eventId,
    seq,
    tournamentKey: `${shopId}-${eventId}-${seq}`,
    resultUrl: new URL(`result.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`, DMP_BASE_URL).href,
    eventUrl: new URL(`event.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`, DMP_BASE_URL).href
  };
}

function attrsOf($node) {
  const raw = $node?.[0]?.attribs || {};
  return {
    class: raw.class || '',
    style: raw.style || '',
    bgcolor: raw.bgcolor || raw.bgColor || '',
    background: raw.background || ''
  };
}

function displayAttrs($, $row) {
  const rowAttrs = attrsOf($row);
  const cells = [];
  $row.find('td').each((index, cell) => {
    const $cell = $(cell);
    const attrs = attrsOf($cell);
    const attrText = Object.values(attrs).join('');
    if (attrText) cells.push({ index, ...attrs });
  });
  const signature = [
    rowAttrs.class,
    rowAttrs.style,
    rowAttrs.bgcolor,
    rowAttrs.background,
    ...cells.flatMap((cell) => [cell.class, cell.style, cell.bgcolor, cell.background])
  ].join(' ').trim();

  return {
    row: rowAttrs,
    cells,
    signature,
    inferred: inferOfficialDisplay(signature)
  };
}

function inferOfficialDisplay(signature) {
  const value = String(signature || '').toLowerCase().replace(/\s+/g, '');
  const hasYellow = /yellow|ffff00|ffff66|ffff99|ffffcc|ffffe0|fff0|fff2cc|fff8dc|fffacd|ffe0|ffeb|ffec|ffef|rgb\(255,(255|250|248|245|240|235|230),/.test(value);
  const hasWhite = /white|ffffff|#fff(?:[;,'")}]|$)|rgb\(255,255,255\)/.test(value);
  if (hasYellow) return { display: 'yellow', officialCounted: true, confidence: 'medium' };
  if (hasWhite || !value || /cursor:pointer/.test(value)) {
    return { display: 'white-or-default', officialCounted: false, confidence: value ? 'medium' : 'low' };
  }
  return { display: 'unknown', officialCounted: null, confidence: 'low' };
}

function parsePoints(text) {
  const normalized = String(text || '').replace(/[,\s]/g, '');
  const match = normalized.match(/-?\d+/);
  return match ? Number(match[0]) : 0;
}

function buildUserResultUrl(playerId, hyojiNendo, usePeriodParam) {
  const url = new URL('userresult.asp', DMP_BASE_URL);
  url.searchParams.set('UserID', String(playerId));
  if (usePeriodParam && hyojiNendo) url.searchParams.set('HyojiNendo', String(hyojiNendo));
  return url.href;
}

async function fetchOfficialRows(player, hyojiNendo, options) {
  const url = buildUserResultUrl(player.playerId, hyojiNendo, options.usePeriodParam);
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const buffer = await response.arrayBuffer();
  const html = iconv.decode(Buffer.from(buffer), 'Shift_JIS');
  const $ = cheerio.load(html);
  const rows = [];
  const resultTable = $('#result');
  const rowSelection = resultTable.length ? resultTable.find('tr') : $('tr');

  rowSelection.each((index, row) => {
    const $row = $(row);
    const cols = $row.find('td');
    if (cols.length < 5) return;

    const date = $(cols[0]).text().trim();
    const tournament = $(cols[1]).text().trim();
    if (!/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(date) || !tournament) return;

    rows.push({
      rowIndex: index,
      date,
      tournament,
      rank: $(cols[2]).text().trim(),
      title: $(cols[3]).text().trim(),
      pointsText: $(cols[4]).text().trim(),
      points: parsePoints($(cols[4]).text()),
      ...extractResultRef($row),
      display: displayAttrs($, $row)
    });
  });

  return { url, rowCount: rows.length, rows };
}

function compareRows(players, expectedEntries, officialResults) {
  const checks = [];
  const signatureCounts = new Map();

  for (const result of officialResults) {
    for (const row of result.rows) {
      const signature = row.display.signature || '(default)';
      signatureCounts.set(signature, (signatureCounts.get(signature) || 0) + 1);
    }
  }

  for (const player of players) {
    const result = officialResults.find((item) => item.period === player.period && item.playerId === player.playerId);
    const expectedForPlayer = [...expectedEntries.byPlayerPeriodTournament.values()]
      .filter((entry) => entry.period === player.period && entry.playerId === player.playerId);
    const officialByTournament = new Map((result?.rows || []).filter((row) => row.tournamentKey).map((row) => [row.tournamentKey, row]));

    for (const expected of expectedForPlayer) {
      const official = officialByTournament.get(expected.tournamentKey);
      const officialCounted = official?.display?.inferred?.officialCounted ?? null;
      const expectedCounted = Boolean(expected.counted);
      const mismatch = officialCounted !== null && officialCounted !== expectedCounted;
      checks.push({
        period: player.period,
        playerId: player.playerId,
        playerName: player.name || expected.playerName,
        playerDiff: player.diff,
        tournamentKey: expected.tournamentKey,
        date: expected.date,
        tournament: expected.tournament,
        eventType: expected.eventType,
        format: expected.format,
        points: expected.points,
        expectedCounted,
        expectedExcludeReason: expected.excludeReason || null,
        weekKey: expected.weekKey || null,
        officialFound: Boolean(official),
        officialCounted,
        officialDisplay: official?.display?.inferred?.display || null,
        officialDisplayConfidence: official?.display?.inferred?.confidence || null,
        officialPoints: official?.points ?? null,
        officialRank: official?.rank ?? null,
        officialSignature: official?.display?.signature || '',
        mismatch
      });
    }
  }

  return {
    checks,
    signatureCounts: [...signatureCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([signature, count]) => ({ signature, count }))
  };
}

function summarize(players, officialResults, checks, signatures) {
  const pagesFailed = officialResults.filter((result) => result.error).length;
  const pagesFetched = officialResults.length - pagesFailed;
  const matchedChecks = checks.filter((check) => check.officialFound);
  const comparableChecks = matchedChecks.filter((check) => check.officialCounted !== null);
  const mismatches = comparableChecks.filter((check) => check.mismatch);
  const byPeriod = new Map();
  for (const check of checks) {
    if (!byPeriod.has(check.period)) {
      byPeriod.set(check.period, {
        period: check.period,
        players: new Set(),
        expectedEntries: 0,
        matchedEntries: 0,
        comparableEntries: 0,
        mismatches: 0,
        officialCounted: 0,
        officialExcluded: 0
      });
    }
    const item = byPeriod.get(check.period);
    item.players.add(check.playerId);
    item.expectedEntries += 1;
    if (check.officialFound) item.matchedEntries += 1;
    if (check.officialCounted !== null) item.comparableEntries += 1;
    if (check.mismatch) item.mismatches += 1;
    if (check.officialCounted === true) item.officialCounted += 1;
    if (check.officialCounted === false) item.officialExcluded += 1;
  }

  return {
    checkedPlayers: players.length,
    pagesFetched,
    pagesFailed,
    officialRows: officialResults.reduce((sum, result) => sum + (result.rowCount || 0), 0),
    expectedEntries: checks.length,
    matchedEntries: matchedChecks.length,
    comparableEntries: comparableChecks.length,
    missingOfficialRows: checks.filter((check) => !check.officialFound).length,
    mismatches: mismatches.length,
    officialCountedEntries: comparableChecks.filter((check) => check.officialCounted === true).length,
    officialExcludedEntries: comparableChecks.filter((check) => check.officialCounted === false).length,
    byPeriod: [...byPeriod.values()].map((item) => ({
      ...item,
      players: item.players.size
    })),
    topDisplaySignatures: signatures.slice(0, 20)
  };
}

function markdownReport(report) {
  const lines = [];
  lines.push('# 公式個人ページ 行色チェック');
  lines.push('');
  lines.push(`生成日時: ${report.generatedAt}`);
  lines.push('');
  lines.push('## サマリー');
  lines.push('');
  lines.push(`- 差分プレイヤー: ${report.summary.checkedPlayers}人`);
  lines.push(`- 取得成功ページ: ${report.summary.pagesFetched}`);
  lines.push(`- 取得失敗ページ: ${report.summary.pagesFailed}`);
  lines.push(`- 公式ページ行数: ${report.summary.officialRows}`);
  lines.push(`- こちらの検証対象行: ${report.summary.expectedEntries}`);
  lines.push(`- 公式行と照合できた行: ${report.summary.matchedEntries}`);
  lines.push(`- 黄色/白として比較できた行: ${report.summary.comparableEntries}`);
  lines.push(`- 判定不一致: ${report.summary.mismatches}`);
  lines.push('');
  lines.push('## 期間別');
  lines.push('');
  lines.push('| 期間 | 人数 | 対象行 | 照合行 | 比較行 | 不一致 | 公式黄色 | 公式白/標準 |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const item of report.summary.byPeriod) {
    lines.push(`| ${item.period} | ${item.players} | ${item.expectedEntries} | ${item.matchedEntries} | ${item.comparableEntries} | ${item.mismatches} | ${item.officialCounted} | ${item.officialExcluded} |`);
  }
  lines.push('');

  const mismatches = report.checks.filter((check) => check.mismatch);
  lines.push('## 不一致行');
  lines.push('');
  if (!mismatches.length) {
    lines.push('不一致行はありません。');
  } else {
    lines.push('| 期間 | プレイヤー | 差分 | 日付 | 大会 | pt | こちら | 公式 | 理由 |');
    lines.push('|---|---|---:|---|---|---:|---|---|---|');
    for (const check of mismatches.slice(0, 200)) {
      const expected = check.expectedCounted ? '集計' : '除外';
      const official = check.officialCounted ? '黄色/集計' : '白/除外';
      lines.push(`| ${check.period} | ${check.playerName} (${check.playerId}) | ${check.playerDiff} | ${check.date} | ${check.tournament} | ${check.points} | ${expected} | ${official} | ${check.expectedExcludeReason || ''} |`);
    }
  }
  lines.push('');

  const missing = report.checks.filter((check) => !check.officialFound);
  lines.push('## 公式ページで見つからなかった行');
  lines.push('');
  if (!missing.length) {
    lines.push('該当なし。');
  } else {
    lines.push('| 期間 | プレイヤー | 日付 | 大会 | key | pt |');
    lines.push('|---|---|---|---|---|---:|');
    for (const check of missing.slice(0, 100)) {
      lines.push(`| ${check.period} | ${check.playerName} (${check.playerId}) | ${check.date} | ${check.tournament} | ${check.tournamentKey} | ${check.points} |`);
    }
  }
  lines.push('');

  lines.push('## 表示シグネチャ上位');
  lines.push('');
  lines.push('| 件数 | signature |');
  lines.push('|---:|---|');
  for (const item of report.summary.topDisplaySignatures.slice(0, 10)) {
    lines.push(`| ${item.count} | \`${String(item.signature || '(default)').replace(/\|/g, '\\|')}\` |`);
  }
  lines.push('');
  lines.push('注: 黄色/白の推定はHTMLのclass/style/bgcolorから判定しています。CSSファイル側だけで色指定されている場合は、`diff-player-official-row-check.json` の `officialSignature` を見て判定条件を調整してください。');
  lines.push('');
  return lines.join('\n');
}

function refreshOfficialDisplayInference(officialResults) {
  return officialResults.map((result) => ({
    ...result,
    rows: (result.rows || []).map((row) => {
      const signature = row.display?.signature || '';
      return {
        ...row,
        display: {
          ...(row.display || {}),
          signature,
          inferred: inferOfficialDisplay(signature)
        }
      };
    })
  }));
}

async function writeReport(report, options) {
  await fs.mkdir(path.dirname(options.outputJson), { recursive: true });
  await fs.writeFile(options.outputJson, JSON.stringify(report, null, 2), 'utf8');
  await fs.writeFile(options.outputMd, markdownReport(report), 'utf8');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const diffData = await readJson(options.diffPlayersFile);
  const allPlayers = normalizePeriodPlayerList(diffData, options.period);
  const players = options.limit ? allPlayers.slice(0, options.limit) : allPlayers;
  const expectedEntries = await loadExpectedEntries(options.calculatedDir, options.period);

  if (options.fromJson) {
    const previous = await readJson(options.fromJson);
    const officialResults = refreshOfficialDisplayInference(previous.officialResults || []);
    const comparison = compareRows(players, expectedEntries, officialResults);
    const summary = summarize(players, officialResults, comparison.checks, comparison.signatureCounts);
    const report = {
      ...previous,
      generatedAt: new Date().toISOString(),
      source: {
        ...(previous.source || {}),
        diffPlayersFile: options.diffPlayersFile,
        calculatedDir: options.calculatedDir,
        periodRankingsDir: options.periodRankingsDir,
        refreshedFromJson: options.fromJson
      },
      summary,
      officialResults,
      checks: comparison.checks
    };
    await writeReport(report, options);
    console.log('Rebuilt official row check report from existing JSON.');
    console.log(`Checked players: ${summary.checkedPlayers}`);
    console.log(`Matched entries: ${summary.matchedEntries}/${summary.expectedEntries}`);
    console.log(`Comparable entries: ${summary.comparableEntries}`);
    console.log(`Mismatches: ${summary.mismatches}`);
    console.log(`JSON: ${options.outputJson}`);
    console.log(`MD: ${options.outputMd}`);
    return;
  }

  const hyojiNendoByPeriod = await loadHyojiNendoByPeriod(options.periodRankingsDir);
  const officialResults = [];

  console.log(`Official userresult row check: ${players.length} players`);
  for (let index = 0; index < players.length; index += 1) {
    const player = players[index];
    const hyojiNendo = hyojiNendoByPeriod.get(player.period);
    process.stdout.write(`[${index + 1}/${players.length}] ${player.period} ${player.playerId} ${player.name} ... `);
    try {
      const result = await fetchOfficialRows(player, hyojiNendo, options);
      officialResults.push({
        period: player.period,
        playerId: player.playerId,
        playerName: player.name,
        hyojiNendo,
        ...result
      });
      console.log(`${result.rowCount} rows`);
    } catch (error) {
      officialResults.push({
        period: player.period,
        playerId: player.playerId,
        playerName: player.name,
        hyojiNendo,
        rowCount: 0,
        rows: [],
        error: error.message
      });
      console.log(`ERROR ${error.message}`);
    }
    if (index < players.length - 1 && options.delayMs > 0) await sleep(options.delayMs);
  }

  const comparison = compareRows(players, expectedEntries, officialResults);
  const summary = summarize(players, officialResults, comparison.checks, comparison.signatureCounts);
  const report = {
    generatedAt: new Date().toISOString(),
    source: {
      diffPlayersFile: options.diffPlayersFile,
      calculatedDir: options.calculatedDir,
      periodRankingsDir: options.periodRankingsDir,
      usePeriodParam: options.usePeriodParam
    },
    summary,
    officialResults,
    checks: comparison.checks
  };

  await writeReport(report, options);

  console.log('============================================================');
  console.log(`Checked players: ${summary.checkedPlayers}`);
  console.log(`Matched entries: ${summary.matchedEntries}/${summary.expectedEntries}`);
  console.log(`Comparable entries: ${summary.comparableEntries}`);
  console.log(`Mismatches: ${summary.mismatches}`);
  console.log(`JSON: ${options.outputJson}`);
  console.log(`MD: ${options.outputMd}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
