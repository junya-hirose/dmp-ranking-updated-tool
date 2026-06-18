import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const sourceFile = join(__dirname, '..', 'data', 'stats', 'all.json');
const outputFile = join(__dirname, '..', 'data', 'player-tournament-classification-index.json');

function main() {
  const raw = JSON.parse(readFileSync(sourceFile, 'utf8'));
  const tournaments = Array.isArray(raw.tournaments) ? raw.tournaments : [];
  const index = {};

  for (const tournament of tournaments) {
    const key = `${Number(tournament?.shopId || 0)}-${Number(tournament?.eventId || 0)}-${Number(tournament?.seq || 0)}`;
    index[key] = [
      tournament?.eventType || 'CS',
      tournament?.format || 'オリジナル'
    ];
  }

  const output = {
    generatedAt: new Date().toISOString(),
    source: 'stats/all.json',
    tournamentCount: tournaments.length,
    index
  };

  mkdirSync(dirname(outputFile), { recursive: true });
  writeFileSync(outputFile, JSON.stringify(output), 'utf8');
  console.log(`✅ player tournament classification index: ${outputFile}`);
  console.log(`📊 tournaments: ${tournaments.length.toLocaleString()}`);
}

main();
