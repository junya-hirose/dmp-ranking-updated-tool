import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const FINALIZED_PERIODS = [
  '2017',
  '2018',
  '2019',
  '2020',
  '2021',
  '2022-1st',
  '2022-2nd',
  '2023-1st',
  '2023-2nd',
  '2024-1st',
  '2024-2nd',
  '2025-1st',
  '2025-2nd'
];

const PROVISIONAL_PERIODS = ['2026-1st'];

function parseArgs(argv) {
  const options = {
    periods: null,
    includeProvisional: false,
    maxPages: null,
    debugHtml: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--periods') {
      options.periods = argv[index + 1].split(',').map((period) => period.trim()).filter(Boolean);
      index += 1;
    } else if (arg.startsWith('--periods=')) {
      options.periods = arg.split('=').slice(1).join('=').split(',').map((period) => period.trim()).filter(Boolean);
    } else if (arg === '--include-provisional') {
      options.includeProvisional = true;
    } else if (arg === '--max-pages') {
      options.maxPages = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--max-pages=')) {
      options.maxPages = arg.split('=')[1];
    } else if (arg === '--debug-html') {
      options.debugHtml = true;
    }
  }

  return options;
}

function buildPeriods(options) {
  if (options.periods?.length) return options.periods;
  return options.includeProvisional
    ? [...FINALIZED_PERIODS, ...PROVISIONAL_PERIODS]
    : FINALIZED_PERIODS;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const periods = buildPeriods(options);
  const scraper = join(__dirname, 'scrape-period-rankings.js');

  console.log('Official period rankings batch');
  console.log(`Periods: ${periods.join(', ')}`);
  console.log('Current/provisional periods are excluded by default.');

  for (let index = 0; index < periods.length; index += 1) {
    const period = periods[index];
    const args = [scraper, period];
    if (options.maxPages) args.push('--max-pages', options.maxPages);
    if (options.debugHtml) args.push('--debug-html');

    console.log('='.repeat(60));
    console.log(`[${index + 1}/${periods.length}] ${period}`);

    const result = spawnSync(process.execPath, args, {
      cwd: __dirname,
      stdio: 'inherit'
    });

    if (result.status !== 0) {
      throw new Error(`Failed to scrape period ranking: ${period}`);
    }
  }

  console.log('='.repeat(60));
  console.log('Official period rankings batch completed.');
}

main();
