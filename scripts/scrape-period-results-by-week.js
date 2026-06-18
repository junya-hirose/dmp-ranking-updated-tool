import { existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DEFAULT_START_DATE = '2026-04-01';
const DEFAULT_OUTPUT_DIR = join(__dirname, '..', 'data', 'weekly-logs', 'by-week');

function getArg(flag, fallback = null) {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index === process.argv.length - 1) return fallback;
  return process.argv[index + 1];
}

function normalizeDate(dateStr) {
  const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid date: ${dateStr}`);
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function toDate(dateStr) {
  return new Date(`${normalizeDate(dateStr)}T00:00:00+09:00`);
}

function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getLatestWednesday(today = new Date()) {
  const date = new Date(today);
  const dayOfWeek = date.getDay();
  const daysFromWednesday = dayOfWeek >= 3 ? dayOfWeek - 3 : dayOfWeek + 4;
  date.setDate(date.getDate() - daysFromWednesday);
  return new Date(`${formatDate(date)}T00:00:00+09:00`);
}

function nextDay(dateStr) {
  const date = toDate(dateStr);
  date.setDate(date.getDate() + 1);
  return formatDate(date);
}

function endOfCycle(startDateStr, overallEndDateStr) {
  const startDate = toDate(startDateStr);
  const dayOfWeek = startDate.getDay();
  const daysUntilNextWednesday = ((3 - dayOfWeek + 7) % 7) || 7;
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + daysUntilNextWednesday);

  const overallEndDate = toDate(overallEndDateStr);
  if (endDate > overallEndDate) {
    return overallEndDateStr;
  }

  return formatDate(endDate);
}

function buildCycles(startDateStr, endDateStr) {
  const cycles = [];
  let cursor = normalizeDate(startDateStr);
  const normalizedEndDate = normalizeDate(endDateStr);

  while (cursor <= normalizedEndDate) {
    const cycleEnd = endOfCycle(cursor, normalizedEndDate);
    cycles.push({ startDate: cursor, endDate: cycleEnd });
    if (cycleEnd >= normalizedEndDate) break;
    cursor = nextDay(cycleEnd);
  }

  return cycles;
}

function main() {
  process.stdout.write('[BOOT] scrape-period-results-by-week.js starting\n');
  const startDate = normalizeDate(getArg('--start-date', DEFAULT_START_DATE));
  const endDate = normalizeDate(getArg('--end-date', formatDate(getLatestWednesday())));
  const outputDir = getArg('--output-dir', DEFAULT_OUTPUT_DIR);
  const scheduleUrlTemplate = getArg('--schedule-url-template', null);
  const noMerge = process.argv.includes('--no-merge');
  const dryRun = process.argv.includes('--dry-run');

  console.log(`[INFO] Args start=${startDate} end=${endDate}`);
  console.log(`[INFO] Output dir: ${outputDir}`);
  console.log(`[INFO] Merge mode: ${noMerge ? 'disabled' : 'enabled'}`);
  console.log(`[INFO] Schedule mode: ${scheduleUrlTemplate ? 'url-template' : 'form-post'}`);

  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }

  const cycles = buildCycles(startDate, endDate);
  console.log(`[INFO] Weekly scrape cycles: ${cycles.length}`);
  cycles.forEach((cycle, index) => {
    console.log(`[PLAN ${index + 1}/${cycles.length}] ${cycle.startDate} -> ${cycle.endDate}`);
  });

  if (dryRun) {
    console.log('[DONE] Dry run only. No scraping executed.');
    return;
  }

  for (const [index, cycle] of cycles.entries()) {
    const outputPath = join(outputDir, `period-results-${cycle.startDate}_to_${cycle.endDate}.json`);
    const args = [
      join(__dirname, 'scrape-period-results.js'),
      '--start-date',
      cycle.startDate,
      '--end-date',
      cycle.endDate,
      '--output',
      outputPath
    ];

    if (scheduleUrlTemplate) {
      args.push('--schedule-url-template', scheduleUrlTemplate);
    }

    if (noMerge) {
      args.push('--no-merge');
    } else {
      args.push('--no-merge');
    }

    console.log('='.repeat(60));
    console.log(`[${index + 1}/${cycles.length}] ${cycle.startDate} -> ${cycle.endDate}`);
    console.log(`[SPAWN] ${process.execPath} ${args.join(' ')}`);

    const result = spawnSync(process.execPath, args, {
      stdio: 'inherit',
      cwd: join(__dirname, '..')
    });

    if (result.status !== 0) {
      process.exit(result.status || 1);
    }
  }

  console.log('='.repeat(60));
  console.log(`[DONE] Saved weekly result files in: ${outputDir}`);
}

main();
