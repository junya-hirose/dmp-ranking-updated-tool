import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOL_DIR = path.dirname(__dirname);

const DEFAULT_ROW_CHECK_JSON = path.join(TOOL_DIR, 'data', 'verification', 'diff-player-official-row-check.json');
const DEFAULT_DIFF_PLAYERS_JSON = path.join(TOOL_DIR, 'data', 'verification', 'point-diff-players.json');
const DEFAULT_OUTPUT_JSON = path.join(TOOL_DIR, 'data', 'verification', 'official-row-point-summary.json');
const DEFAULT_OUTPUT_MD = path.join(TOOL_DIR, 'data', 'verification', 'official-row-point-summary.md');

function parseArgs(argv) {
  const options = {
    rowCheckJson: DEFAULT_ROW_CHECK_JSON,
    diffPlayersJson: DEFAULT_DIFF_PLAYERS_JSON,
    outputJson: DEFAULT_OUTPUT_JSON,
    outputMd: DEFAULT_OUTPUT_MD
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--row-check-json') {
      options.rowCheckJson = argv[++index];
    } else if (arg.startsWith('--row-check-json=')) {
      options.rowCheckJson = arg.split('=').slice(1).join('=');
    } else if (arg === '--diff-players-json') {
      options.diffPlayersJson = argv[++index];
    } else if (arg.startsWith('--diff-players-json=')) {
      options.diffPlayersJson = arg.split('=').slice(1).join('=');
    } else if (arg === '--output-json') {
      options.outputJson = argv[++index];
    } else if (arg.startsWith('--output-json=')) {
      options.outputJson = arg.split('=').slice(1).join('=');
    } else if (arg === '--output-md') {
      options.outputMd = argv[++index];
    } else if (arg.startsWith('--output-md=')) {
      options.outputMd = arg.split('=').slice(1).join('=');
    }
  }

  return {
    rowCheckJson: path.resolve(options.rowCheckJson),
    diffPlayersJson: path.resolve(options.diffPlayersJson),
    outputJson: path.resolve(options.outputJson),
    outputMd: path.resolve(options.outputMd)
  };
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('ja-JP');
}

function makeKey(period, playerId) {
  return `${period}|${Number(playerId || 0)}`;
}

function flattenDiffPlayers(diffData) {
  const byKey = new Map();
  for (const periodEntry of diffData.periods || []) {
    for (const player of periodEntry.players || []) {
      byKey.set(makeKey(periodEntry.period, player.playerId), {
        period: periodEntry.period,
        playerId: Number(player.playerId || 0),
        name: player.name || '',
        diff: Number(player.diff || 0),
        officialRank: player.officialRank ?? null,
        officialPoints: Number(player.officialPoints || 0),
        calculatedRank: player.calculatedRank ?? null,
        calculatedPoints: Number(player.calculatedPoints || 0)
      });
    }
  }
  return byKey;
}

function summarizeChecks(rowCheckData, diffPlayersByKey) {
  const byPlayer = new Map();

  for (const check of rowCheckData.checks || []) {
    const key = makeKey(check.period, check.playerId);
    if (!byPlayer.has(key)) {
      const diffPlayer = diffPlayersByKey.get(key);
      byPlayer.set(key, {
        period: check.period,
        playerId: Number(check.playerId || 0),
        name: check.playerName || diffPlayer?.name || '',
        officialPoints: diffPlayer?.officialPoints ?? Number(check.officialPoints || 0),
        calculatedPoints: diffPlayer?.calculatedPoints ?? 0,
        officialRank: diffPlayer?.officialRank ?? null,
        calculatedRank: diffPlayer?.calculatedRank ?? null,
        originalDiff: diffPlayer?.diff ?? Number(check.playerDiff || 0),
        expectedSum: 0,
        officialYellowSum: 0,
        allMatchedOfficialSum: 0,
        entryCount: 0,
        expectedCountedCount: 0,
        officialCountedCount: 0,
        mismatchCount: 0,
        pointChangingMismatchCount: 0,
        mismatchEntries: []
      });
    }

    const summary = byPlayer.get(key);
    const points = Number(check.points || check.officialPoints || 0);
    summary.entryCount += 1;
    summary.allMatchedOfficialSum += Number(check.officialPoints || points || 0);

    if (check.expectedCounted) {
      summary.expectedSum += points;
      summary.expectedCountedCount += 1;
    }

    if (check.officialCounted) {
      summary.officialYellowSum += Number(check.officialPoints || points || 0);
      summary.officialCountedCount += 1;
    }

    if (check.mismatch) {
      summary.mismatchCount += 1;
      const signedPointImpact = (check.officialCounted ? 1 : 0) * Number(check.officialPoints || points || 0)
        - (check.expectedCounted ? 1 : 0) * points;
      if (signedPointImpact !== 0) summary.pointChangingMismatchCount += 1;
      summary.mismatchEntries.push({
        tournamentKey: check.tournamentKey,
        date: check.date,
        tournament: check.tournament,
        eventType: check.eventType,
        format: check.format,
        points,
        officialPoints: Number(check.officialPoints || points || 0),
        expectedCounted: Boolean(check.expectedCounted),
        officialCounted: Boolean(check.officialCounted),
        officialDisplay: check.officialDisplay,
        signedPointImpact
      });
    }
  }

  return [...byPlayer.values()].map((summary) => {
    const expectedMinusOfficial = summary.expectedSum - summary.officialPoints;
    const yellowMinusOfficial = summary.officialYellowSum - summary.officialPoints;
    const yellowMinusExpected = summary.officialYellowSum - summary.expectedSum;
    return {
      ...summary,
      expectedMinusOfficial,
      yellowMinusOfficial,
      yellowMinusExpected,
      officialYellowMatchesOfficial: yellowMinusOfficial === 0,
      expectedMatchesOfficial: expectedMinusOfficial === 0,
      yellowExplainsOriginalDiff: yellowMinusExpected === -summary.originalDiff
    };
  }).sort((a, b) => a.period.localeCompare(b.period) || Math.abs(b.expectedMinusOfficial) - Math.abs(a.expectedMinusOfficial));
}

function summarizeByPeriod(players) {
  const byPeriod = new Map();
  for (const player of players) {
    if (!byPeriod.has(player.period)) {
      byPeriod.set(player.period, {
        period: player.period,
        players: 0,
        expectedDiffSum: 0,
        expectedAbsDiffSum: 0,
        yellowDiffSum: 0,
        yellowAbsDiffSum: 0,
        yellowMatchesOfficial: 0,
        expectedMatchesOfficial: 0,
        mismatchCount: 0,
        pointChangingMismatchCount: 0
      });
    }

    const period = byPeriod.get(player.period);
    period.players += 1;
    period.expectedDiffSum += player.expectedMinusOfficial;
    period.expectedAbsDiffSum += Math.abs(player.expectedMinusOfficial);
    period.yellowDiffSum += player.yellowMinusOfficial;
    period.yellowAbsDiffSum += Math.abs(player.yellowMinusOfficial);
    if (player.officialYellowMatchesOfficial) period.yellowMatchesOfficial += 1;
    if (player.expectedMatchesOfficial) period.expectedMatchesOfficial += 1;
    period.mismatchCount += player.mismatchCount;
    period.pointChangingMismatchCount += player.pointChangingMismatchCount;
  }
  return [...byPeriod.values()];
}

function renderMarkdown(result) {
  const lines = [];
  lines.push('# Official row point summary');
  lines.push('');
  lines.push(`Generated: ${result.generatedAt}`);
  lines.push('');
  lines.push('公式個人ページの黄色行を「公式がpt集計対象にした行」とみなし、自前集計と公式期間ランキングptを突き合わせた検証メモです。');
  lines.push('');
  lines.push('## Summary by period');
  lines.push('');
  lines.push('| Period | Players | 自前差分合計 | 自前差分abs | 黄色行差分合計 | 黄色行差分abs | 黄色行=公式 | mismatch | pt影響mismatch |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const period of result.byPeriod) {
    lines.push(`| ${period.period} | ${period.players} | ${formatNumber(period.expectedDiffSum)} | ${formatNumber(period.expectedAbsDiffSum)} | ${formatNumber(period.yellowDiffSum)} | ${formatNumber(period.yellowAbsDiffSum)} | ${period.yellowMatchesOfficial}/${period.players} | ${period.mismatchCount} | ${period.pointChangingMismatchCount} |`);
  }

  lines.push('');
  lines.push('## Players');
  lines.push('');
  lines.push('| Period | Player | Official pt | 自前pt | 黄色行pt | 自前-公式 | 黄色-公式 | mismatch | Note |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---|');
  for (const player of result.players) {
    const note = player.officialYellowMatchesOfficial
      ? '黄色行合計は公式ptと一致'
      : '黄色行合計も公式ptと不一致';
    lines.push(`| ${player.period} | ${player.name} (${player.playerId}) | ${formatNumber(player.officialPoints)} | ${formatNumber(player.expectedSum)} | ${formatNumber(player.officialYellowSum)} | ${formatNumber(player.expectedMinusOfficial)} | ${formatNumber(player.yellowMinusOfficial)} | ${player.mismatchCount} | ${note} |`);
  }

  lines.push('');
  lines.push('## Point-changing mismatches');
  lines.push('');
  for (const player of result.players.filter((entry) => entry.pointChangingMismatchCount > 0)) {
    lines.push(`### ${player.period} ${player.name} (${player.playerId})`);
    lines.push('');
    lines.push(`Official=${formatNumber(player.officialPoints)} / 自前=${formatNumber(player.expectedSum)} / 黄色行=${formatNumber(player.officialYellowSum)}`);
    lines.push('');
    lines.push('| Date | Tournament | Key | Type | Format | pt | 自前 | 公式色 | 影響 |');
    lines.push('|---|---|---|---|---|---:|---|---|---:|');
    for (const entry of player.mismatchEntries.filter((item) => item.signedPointImpact !== 0)) {
      lines.push(`| ${entry.date || ''} | ${entry.tournament || ''} | ${entry.tournamentKey || ''} | ${entry.eventType || ''} | ${entry.format || ''} | ${formatNumber(entry.points)} | ${entry.expectedCounted ? 'count' : 'skip'} | ${entry.officialCounted ? 'yellow' : entry.officialDisplay || 'white'} | ${formatNumber(entry.signedPointImpact)} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const [rowCheckData, diffPlayersData] = await Promise.all([
    readJson(options.rowCheckJson),
    readJson(options.diffPlayersJson)
  ]);

  const diffPlayersByKey = flattenDiffPlayers(diffPlayersData);
  const players = summarizeChecks(rowCheckData, diffPlayersByKey);
  const result = {
    generatedAt: new Date().toISOString(),
    source: {
      rowCheckJson: options.rowCheckJson,
      diffPlayersJson: options.diffPlayersJson
    },
    summary: {
      players: players.length,
      officialYellowMatchesOfficial: players.filter((player) => player.officialYellowMatchesOfficial).length,
      expectedMatchesOfficial: players.filter((player) => player.expectedMatchesOfficial).length,
      pointChangingMismatchPlayers: players.filter((player) => player.pointChangingMismatchCount > 0).length
    },
    byPeriod: summarizeByPeriod(players),
    players
  };

  await fs.mkdir(path.dirname(options.outputJson), { recursive: true });
  await fs.writeFile(options.outputJson, JSON.stringify(result, null, 2), 'utf8');
  await fs.writeFile(options.outputMd, renderMarkdown(result), 'utf8');

  console.log(`Official row point summary: ${players.length} players`);
  for (const period of result.byPeriod) {
    console.log(`${period.period}: expectedDiff=${period.expectedDiffSum} yellowDiff=${period.yellowDiffSum} yellowMatches=${period.yellowMatchesOfficial}/${period.players}`);
  }
  console.log(`JSON: ${options.outputJson}`);
  console.log(`MD: ${options.outputMd}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
