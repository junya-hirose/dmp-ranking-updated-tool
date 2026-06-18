import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ROOT_DIR = resolve(__dirname, '..', '..');
const TOOL_DIR = resolve(__dirname, '..');
const DEFAULT_PUBLIC_DATA_DIR = join(ROOT_DIR, 'dmp-ranking-public-main', 'data');
const DEFAULT_SOURCE_STATS_DIR = join(TOOL_DIR, 'data', 'stats');
const DEFAULT_WEEKLY_SOURCE = join(DEFAULT_PUBLIC_DATA_DIR, 'weekly-stats-by-week.json');

function parseArgs(argv) {
  const options = {
    publicDataDir: DEFAULT_PUBLIC_DATA_DIR,
    sourceStatsDir: DEFAULT_SOURCE_STATS_DIR,
    weeklySource: DEFAULT_WEEKLY_SOURCE
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--public-data-dir') {
      options.publicDataDir = resolve(argv[index + 1]);
      index += 1;
    } else if (arg === '--source-stats-dir') {
      options.sourceStatsDir = resolve(argv[index + 1]);
      index += 1;
    } else if (arg === '--weekly-source') {
      options.weeklySource = resolve(argv[index + 1]);
      index += 1;
    }
  }

  return options;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function writeJson(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data), 'utf8');
}

function cleanDir(path) {
  mkdirSync(path, { recursive: true });
}

function safeFileName(key) {
  return encodeURIComponent(key).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function stripStatsBase(statsData) {
  const {
    segments,
    tournaments,
    ...base
  } = statsData;

  return {
    ...base,
    split: true,
    segmentBasePath: `data/stats-split/${statsData.period}/segments`,
    hasAllTournamentList: statsData.period !== 'all'
  };
}

function buildSegmentManifestEntry(key, segment) {
  return {
    key,
    file: `${safeFileName(key)}.json`,
    totalPlayers: Number(segment?.summary?.totalPlayers || 0),
    totalTournaments: Number(segment?.summary?.totalTournaments || 0),
    tournamentCount: Array.isArray(segment?.tournaments) ? segment.tournaments.length : 0
  };
}

function splitStatsFile(sourceFile, outputRoot) {
  const statsData = readJson(sourceFile);
  const period = statsData.period || basename(sourceFile, '.json');
  const periodDir = join(outputRoot, period);
  const segmentDir = join(periodDir, 'segments');
  cleanDir(periodDir);
  mkdirSync(segmentDir, { recursive: true });

  const base = stripStatsBase({ ...statsData, period });
  const manifest = {
    period,
    periodLabel: statsData.periodLabel,
    generatedAt: statsData.generatedAt,
    segments: {}
  };

  const allSegment = {
    summary: statsData.summary,
    rankings: {
      top10: (statsData.rankings?.top100 || []).slice(0, 10),
      top100: statsData.rankings?.top100 || [],
      top1000: statsData.rankings?.top1000 || []
    },
    pointDistribution: statsData.pointDistribution || {},
    highlights: statsData.highlights || null,
    tournamentAnalysis: statsData.tournamentAnalysis || null,
    tournaments: period === 'all' ? [] : (statsData.tournaments || [])
  };

  const segments = {
    all__all: allSegment,
    ...(statsData.segments || {})
  };

  Object.entries(segments).forEach(([key, segment]) => {
    const entry = buildSegmentManifestEntry(key, segment);
    manifest.segments[key] = entry;
    writeJson(join(segmentDir, entry.file), segment);
  });

  writeJson(join(periodDir, 'base.json'), base);
  writeJson(join(periodDir, 'manifest.json'), manifest);

  return {
    period,
    segmentCount: Object.keys(segments).length
  };
}

function splitWeekly(weeklySource, outputDir) {
  const data = readJson(weeklySource);
  const weeklyDir = join(outputDir, 'weekly-stats');
  const weekDir = join(weeklyDir, 'weeks');
  cleanDir(weeklyDir);
  mkdirSync(weekDir, { recursive: true });

  const weeks = (data.weeks || []).map((week) => {
    const file = `${week.weekLabel}.json`;
    writeJson(join(weekDir, file), week);
    return {
      weekLabel: week.weekLabel,
      previousWeekLabel: week.previousWeekLabel || null,
      generatedAt: week.generatedAt || null,
      summary: week.summary || null,
      comparison: week.comparison || null,
      file: `weeks/${file}`
    };
  });

  writeJson(join(weeklyDir, 'index.json'), {
    generatedAt: data.generatedAt,
    sourcePeriodResults: data.sourcePeriodResults,
    startDate: data.startDate,
    totalWeeks: data.totalWeeks,
    weeks
  });

  return {
    totalWeeks: weeks.length
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const statsOutputRoot = join(options.publicDataDir, 'stats-split');
  cleanDir(statsOutputRoot);

  const statsFiles = readdirSync(options.sourceStatsDir)
    .filter((file) => file.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b));

  const statsResults = statsFiles.map((file) => splitStatsFile(join(options.sourceStatsDir, file), statsOutputRoot));
  const weeklyResult = splitWeekly(options.weeklySource, options.publicDataDir);

  writeJson(join(statsOutputRoot, 'index.json'), {
    generatedAt: new Date().toISOString(),
    periods: statsResults
  });

  console.log(`Split weekly stats: ${weeklyResult.totalWeeks} weeks`);
  console.log(`Split period stats: ${statsResults.length} periods`);
  statsResults.forEach((result) => {
    console.log(`  ${result.period}: ${result.segmentCount} segments`);
  });
}

main();
