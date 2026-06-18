import axios from 'axios';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { PERIOD_CONFIGS, getOfficialPeriodPointAdjustment, getPeriodConfig, getPeriodKeyFromTournament, isOfficialUnreflectedTournament } from './period-config.js';
import { EVENT_TYPE_ORDER, FORMAT_ORDER, classifyTournament } from './tournament-classifier.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DEFAULT_CHUNKS_DIR = join(__dirname, '..', '..', 'dmp-ranking-public-main', 'data', 'player-chunks');
const DEFAULT_OUTPUT_DIR = join(__dirname, '..', 'data', 'stats');
const DEFAULT_PUBLIC_STATS_DIR = join(__dirname, '..', '..', 'dmp-ranking-public-main', 'data', 'stats');
const DEFAULT_CACHE_FILE = join(__dirname, '..', 'data', 'event-meta-cache.json');
const DEFAULT_OFFICIAL_RANKINGS_DIR = join(__dirname, '..', 'data', 'period-rankings');
const REMOTE_NOTICE = '※リモート大会です。下記店舗は大会の会場ではありません';
const FETCH_DELAY_MS = 900;
const POINT_ELIGIBLE_EVENT_TYPES = new Set(['CS', '超CS', 'GP']);

function parseArgs(argv) {
  const options = {
    chunksDir: DEFAULT_CHUNKS_DIR,
    outputDir: DEFAULT_OUTPUT_DIR,
    publicStatsDir: DEFAULT_PUBLIC_STATS_DIR,
    cacheFile: DEFAULT_CACHE_FILE,
    officialRankingsDir: DEFAULT_OFFICIAL_RANKINGS_DIR,
    writePublic: false,
    cacheOnly: false
  };
  let target = 'all-periods';

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--') && target === 'all-periods') {
      target = arg;
      continue;
    }
    if (arg === '--chunks-dir') {
      options.chunksDir = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--output-dir') {
      options.outputDir = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--public-stats-dir') {
      options.publicStatsDir = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--cache-file') {
      options.cacheFile = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--official-rankings-dir') {
      options.officialRankingsDir = argv[index + 1];
      index += 1;
      continue;
    }
    if (arg === '--write-public') {
      options.writePublic = true;
      continue;
    }
    if (arg === '--cache-only') {
      options.cacheOnly = true;
    }
  }

  return {
    target,
    options: {
      ...options,
      chunksDir: resolve(options.chunksDir),
      outputDir: resolve(options.outputDir),
      publicStatsDir: resolve(options.publicStatsDir),
      cacheFile: resolve(options.cacheFile),
      officialRankingsDir: resolve(options.officialRankingsDir)
    }
  };
}

function parseJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function loadOfficialRankingPlayers(periodKey, officialRankingsDir) {
  if (!periodKey || periodKey === 'all' || !officialRankingsDir) return null;
  const file = join(officialRankingsDir, `${periodKey}.json`);
  if (!existsSync(file)) return null;

  const data = parseJson(file);
  const players = (data.players || data.rankings || [])
    .map((player) => ({
      rank: Number(player.rank || 0),
      playerId: Number(player.playerId || player.userId || 0),
      name: player.name || player.player || '',
      totalPoints: Number(player.points || player.totalPoints || 0)
    }))
    .filter((player) => player.rank && player.playerId);

  players.sort((a, b) => a.rank - b.rank);
  return {
    file,
    provisional: Boolean(data.provisional),
    players
  };
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function normalizeLabel(text) {
  return normalizeText(text).replace(/[：:]/g, '').trim();
}

function isGenericLabel(text) {
  return (
    !text ||
    text === '大会詳細 - DMPランキング' ||
    /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(text) ||
    /^[◎○〇△▲▼▽□■★☆◇◆・]+$/.test(text) ||
    /^(結果|大会結果|未|詳細|順位|名前|ポイント|開催日|参加人数|プレイヤー|プレイヤー名)$/.test(text) ||
    /^ShopID=/i.test(text) ||
    text.length <= 1
  );
}

const EVENT_META_LABELS = ['大会名', '開催日', '受付開始時刻', '大会開始時刻', '参加形式', 'フォーマット', '大会方式', '参加費', '定員'];
const EVENT_META_LABEL_PATTERN = new RegExp(`(${EVENT_META_LABELS.join('|')})[：:]`, 'g');

function normalizeFieldValue(label, value) {
  const normalized = normalizeText(value);
  if (!normalized) return '';

  if (label === '参加費') {
    const match = normalized.match(/^\d+\s*円/);
    return match ? match[0] : normalized;
  }

  if (label === '定員') {
    const match = normalized.match(/^\d+\s*人/);
    return match ? match[0] : normalized;
  }

  return normalized;
}

function inferFormatFromText(text) {
  const normalized = normalizeText(text);
  if (!normalized) return null;
  if (/デュエパーティー|デュエパ|DMEDH/i.test(normalized)) return 'デュエパーティー';
  if (/アドバンス|アド3|アド\b/i.test(normalized)) return 'アドバンス';
  if (/オリジナル|オリ\b/i.test(normalized)) return 'オリジナル';
  if (/2ブロック|２ブロック/i.test(normalized)) return '2ブロック';
  if (/\b(?:アド\/オリ|オリ\/アド)\b/i.test(normalized)) return '混合';
  return null;
}

function extractLabelValuePairs(text) {
  const normalized = normalizeText(text);
  if (!normalized) return [];

  const matches = [...normalized.matchAll(EVENT_META_LABEL_PATTERN)];
  if (matches.length === 0) return [];

  const pairs = [];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const label = match[1];
    const valueStart = match.index + match[0].length;
    const valueEnd = index + 1 < matches.length ? matches[index + 1].index : normalized.length;
    const value = normalizeText(normalized.slice(valueStart, valueEnd));
    if (value) pairs.push({ label, value });
  }
  return pairs;
}

function extractEventMetaFields($) {
  const fields = {};
  const pageText = normalizeText($('body').text());

  function assignField(label, value) {
    const normalized = normalizeFieldValue(label, value);
    if (!EVENT_META_LABELS.includes(label) || !normalized) return;
    if (isGenericLabel(normalized) && label !== '大会名') return;
    if (!fields[label]) fields[label] = normalized;
  }

  $('tr').each((_, row) => {
    const cells = $(row).find('th, td');
    if (cells.length < 2) return;

    cells.each((__, cell) => {
      extractLabelValuePairs($(cell).text()).forEach(({ label, value }) => assignField(label, value));
    });

    for (let cellIndex = 0; cellIndex < cells.length - 1; cellIndex += 1) {
      assignField(normalizeLabel($(cells[cellIndex]).text()), normalizeText($(cells[cellIndex + 1]).text()));
    }
  });

  EVENT_META_LABELS.forEach((label) => {
    $('th, td, div, span, p, b, strong, font').each((_, element) => {
      const current = $(element);
      const currentText = normalizeText(current.text());
      extractLabelValuePairs(currentText).forEach(({ label: pairLabel, value }) => assignField(pairLabel, value));

      if (normalizeLabel(currentText) !== label) return;
      assignField(label, current.next().text());
      assignField(label, current.nextAll('td,th,div,span,p').first().text());
      assignField(label, current.parent().next().text());
      assignField(label, current.closest('td,th').next().text());
    });
  });

  if (!fields['フォーマット']) {
    const inferredFormat = inferFormatFromText(pageText);
    if (inferredFormat) fields['フォーマット'] = inferredFormat;
  }

  return fields;
}

function collectEventNameCandidates($) {
  const candidates = [];

  function pushCandidate(text) {
    const normalized = normalizeText(text);
    if (!normalized) return;
    if (normalized.length < 6 || normalized.length > 180) return;
    if (/^(大会詳細 - DMPランキング|大会詳細|大会申込方法|大会規則|大会公式Twitter|サブイベント等備考)$/.test(normalized)) return;
    if (/^(開催日|受付開始時刻|大会開始時刻|参加形式|フォーマット|大会方式|参加費|定員)[：:]/.test(normalized)) return;
    if (/^(※リモート大会です。下記店舗は大会の会場ではありません|リモート使用アプリ\b)/.test(normalized)) return;
    if (!/(?:CS|ｃｓ|ＣＳ|CUP|cup|カップ|杯|フェス|FES|協賛|リモート|グランプリ|GP|全国大会|デュエパ)/i.test(normalized)) return;
    candidates.push(normalized);
  }

  $('.tx1618').each((_, element) => pushCandidate($(element).text()));
  $('td, div, span, p, a, h1, h2, h3, h4, b, strong, font').each((_, element) => pushCandidate($(element).text()));
  return [...new Set(candidates)];
}

function pickEventNameFromStructure($) {
  const candidates = collectEventNameCandidates($);
  const scored = candidates
    .map((text) => {
      let score = 0;
      const isTx1618 = $('.tx1618').filter((_, element) => normalizeText($(element).text()) === text).length > 0;
      if (isTx1618) score += 20;
      if (/(?:CS|ｃｓ|ＣＳ|CUP|cup|カップ|杯|フェス|FES|協賛|グランプリ|GP|全国大会)/i.test(text)) score += 5;
      if (/リモート/i.test(text)) score += 2;
      if (text.length > 80) score -= 3;
      return { text, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.text.length - b.text.length;
    });

  return scored[0]?.text || null;
}

async function fetchShiftJis(url) {
  const response = await axios({
    method: 'get',
    url,
    responseType: 'arraybuffer',
    timeout: 30000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });
  return iconv.decode(Buffer.from(response.data), 'Shift_JIS');
}

function sleep(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function loadEventMetaCache(cacheFile) {
  if (!existsSync(cacheFile)) return {};
  try {
    return parseJson(cacheFile);
  } catch {
    return {};
  }
}

function saveEventMetaCache(cacheFile, cache) {
  mkdirSync(dirname(cacheFile), { recursive: true });
  writeFileSync(cacheFile, JSON.stringify(cache, null, 2), 'utf8');
}

async function enrichTournamentMeta(tournament, cache, options) {
  if (cache[tournament.key]) {
    return {
      ...cache[tournament.key],
      fromCache: true
    };
  }
  if (options.cacheOnly) {
    return {
      eventMeta: null,
      fetchedAt: null,
      cacheOnly: true,
      fromCache: false
    };
  }

  const html = await fetchShiftJis(tournament.eventUrl);
  const $ = cheerio.load(html);
  const fields = extractEventMetaFields($);
  const eventName = pickEventNameFromStructure($);
  const meta = {
    eventMeta: {
      name: eventName || null,
      eventDate: fields['開催日'] || null,
      checkInTime: fields['受付開始時刻'] || null,
      startTime: fields['大会開始時刻'] || null,
      participationType: fields['参加形式'] || null,
      format: fields['フォーマット'] || null,
      tournamentSystem: fields['大会方式'] || null,
      entryFee: fields['参加費'] || null,
      capacity: fields['定員'] || null,
      isRemote: normalizeText(html).includes(REMOTE_NOTICE)
    },
    fetchedAt: new Date().toISOString(),
    fromCache: false
  };
  cache[tournament.key] = meta;
  return meta;
}

function listChunkFiles(chunksDir) {
  return readdirSync(chunksDir)
    .filter((file) => /^chunk-\d+\.json$/.test(file))
    .map((file) => ({
      file,
      numeric: Number(file.match(/^chunk-(\d+)\.json$/)?.[1] || 0)
    }))
    .sort((a, b) => a.numeric - b.numeric)
    .map((entry) => join(chunksDir, entry.file));
}

function createTournamentAggregate(entry) {
  return {
    key: `${Number(entry.shopId || 0)}-${Number(entry.eventId || 0)}-${Number(entry.seq || 0)}`,
    date: entry.date,
    tournament: entry.tournament,
    title: entry.title || '',
    shopId: Number(entry.shopId || 0),
    eventId: Number(entry.eventId || 0),
    seq: Number(entry.seq || 0),
    resultUrl: entry.resultUrl || null,
    eventUrl: entry.eventUrl || null,
    participantCount: 0,
    listedPlayerCount: 0,
    distributedPoints: 0,
    resultParticipantCount: 0,
    participantCountSource: 'listed players',
    participants: []
  };
}

function createPlayerAggregate(playerId, name) {
  return {
    playerId,
    name,
    totalPoints: 0,
    rawPoints: 0,
    invalidPoints: 0,
    tournamentCount: 0,
    wins: 0,
    top8Count: 0,
    maxTournamentPoints: 0,
    isNewcomer: false,
    averagePoints: 0,
    rank: 0,
    entries: []
  };
}

function getOrCreatePlayer(playersMap, playerId, name) {
  if (!playersMap.has(playerId)) {
    playersMap.set(playerId, createPlayerAggregate(playerId, name));
  }
  const player = playersMap.get(playerId);
  if (!player.name && name) player.name = name;
  return player;
}

function updatePlayerAggregate(player, tournamentEntry) {
  const points = Number(tournamentEntry.points || 0);
  player.rawPoints += points;
  player.tournamentCount += 1;
  player.entries.push({
    tournamentKey: tournamentEntry.tournamentKey,
    date: tournamentEntry.date,
    eventType: tournamentEntry.eventType,
    points
  });
  if (points > player.maxTournamentPoints) player.maxTournamentPoints = points;
  if (String(tournamentEntry.rank || '').trim() === '1位') player.wins += 1;
  const numericRank = Number(String(tournamentEntry.rank || '').replace(/[^\d]/g, ''));
  if (numericRank && numericRank <= 8) player.top8Count += 1;
}

function getRankingEligiblePoints(entry) {
  const points = Number(entry.points || 0);
  if (!entry.eventType) return points;
  return POINT_ELIGIBLE_EVENT_TYPES.has(entry.eventType) ? points : 0;
}

function getRawRankingPoints(entries) {
  return (entries || []).reduce((sum, entry) => sum + getRankingEligiblePoints(entry), 0);
}

function getMaxRankingTournamentPoints(entries) {
  return Math.max(0, ...(entries || []).map((entry) => getRankingEligiblePoints(entry)));
}

function parseTournamentDateForEffective(dateStr) {
  const match = String(dateStr || '').match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function getEffectiveWeekKey(date) {
  const day = date.getDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(date);
  monday.setDate(date.getDate() - diff);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
}

function shouldApplyCsWeeklyCap(entry, periodConfig = null) {
  if (entry.eventType !== 'CS') return false;
  const date = parseTournamentDateForEffective(entry.date);
  if (!date) return false;
  const capStart = new Date(2024, 3, 1);
  if (periodConfig) {
    return periodConfig.start >= capStart;
  }
  return date >= capStart;
}

function calculateEffectivePoints(entries, periodConfig = null) {
  let total = 0;
  const weeklyEntries = new Map();

  for (const entry of entries || []) {
    const points = getRankingEligiblePoints(entry);
    if (points <= 0) continue;
    const date = parseTournamentDateForEffective(entry.date);
    if (!date || !shouldApplyCsWeeklyCap(entry, periodConfig)) {
      total += points;
      continue;
    }

    const weekKey = getEffectiveWeekKey(date);
    if (!weeklyEntries.has(weekKey)) weeklyEntries.set(weekKey, []);
    weeklyEntries.get(weekKey).push({ ...entry, points });
  }

  for (const weekEntries of weeklyEntries.values()) {
    weekEntries
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        return String(b.date || '').localeCompare(String(a.date || ''));
      })
      .slice(0, 2)
      .forEach((entry) => {
        total += Number(entry.points || 0);
      });
  }

  return total;
}

function finalizePlayers(playersMap, periodConfig = null, periodKey = null) {
  const players = [...playersMap.values()].map((player) => {
    const { entries, ...publicPlayer } = player;
    const effectivePoints = calculateEffectivePoints(player.entries, periodConfig);
    const rawRankingPoints = getRawRankingPoints(player.entries);
    const maxRankingTournamentPoints = getMaxRankingTournamentPoints(player.entries);
    const adjustment = getOfficialPeriodPointAdjustment(periodKey, player.playerId);
    const adjustmentPoints = Number(adjustment.points || 0);
    const totalPoints = effectivePoints + adjustmentPoints;
    return {
      ...publicPlayer,
      totalPoints,
      rawPoints: rawRankingPoints,
      maxTournamentPoints: maxRankingTournamentPoints,
      officialPeriodAdjustmentPoints: adjustmentPoints,
      officialPeriodAdjustmentReason: adjustment.reason || null,
      invalidPoints: Math.max(rawRankingPoints - effectivePoints, 0),
      averagePoints: player.tournamentCount > 0 ? Math.round(totalPoints / player.tournamentCount) : 0
    };
  });

  players.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.tournamentCount !== a.tournamentCount) return b.tournamentCount - a.tournamentCount;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return a.name.localeCompare(b.name, 'ja');
  });

  let previousPoints = null;
  let previousRank = 0;
  players.forEach((player, index) => {
    if (player.totalPoints === previousPoints) {
      player.rank = previousRank;
    } else {
      player.rank = index + 1;
      previousRank = player.rank;
      previousPoints = player.totalPoints;
    }
  });
  return players;
}

function mergeOfficialRankingPlayers(officialRanking, calculatedPlayers) {
  if (!officialRanking) return calculatedPlayers;
  if (!officialRanking.players.length) return [];

  const calculatedById = new Map(calculatedPlayers.map((player) => [Number(player.playerId), player]));
  return officialRanking.players.map((officialPlayer) => {
    const calculated = calculatedById.get(Number(officialPlayer.playerId)) || {};
    return {
      playerId: officialPlayer.playerId,
      name: officialPlayer.name || calculated.name || '',
      totalPoints: officialPlayer.totalPoints,
      rawPoints: Number(calculated.rawPoints || 0),
      invalidPoints: Number(calculated.invalidPoints || 0),
      tournamentCount: Number(calculated.tournamentCount || 0),
      wins: Number(calculated.wins || 0),
      top8Count: Number(calculated.top8Count || 0),
      maxTournamentPoints: Number(calculated.maxTournamentPoints || 0),
      isNewcomer: Boolean(calculated.isNewcomer),
      averagePoints: Number(calculated.tournamentCount || 0) > 0
        ? Math.round(Number(officialPlayer.totalPoints || 0) / Number(calculated.tournamentCount || 1))
        : 0,
      rank: officialPlayer.rank,
      officialRank: officialPlayer.rank,
      officialRankingSource: 'period-rankings',
      officialPeriodAdjustmentPoints: Number(calculated.officialPeriodAdjustmentPoints || 0),
      officialPeriodAdjustmentReason: calculated.officialPeriodAdjustmentReason || null
    };
  });
}

function takeThroughRank(players, cutoff) {
  const byRank = players.filter((player) => Number(player.rank || 0) > 0);
  if (byRank.length === players.length) {
    return players.filter((player) => Number(player.rank || 0) <= cutoff);
  }
  return players.slice(0, cutoff);
}

function buildPointDistribution(players) {
  const buckets = new Map();
  for (const player of players) {
    const points = Number(player.totalPoints || 0);
    const key = points >= 10000 ? '10000+' : `${Math.floor(points / 1000) * 1000}-${Math.floor(points / 1000) * 1000 + 999}`;
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  return Object.fromEntries(
    [...buckets.entries()].sort((a, b) => {
      const aValue = a[0] === '10000+' ? 10000 : Number(a[0].split('-')[0]);
      const bValue = b[0] === '10000+' ? 10000 : Number(b[0].split('-')[0]);
      return bValue - aValue;
    })
  );
}

function buildHighlights(players) {
  const mostEntriesValue = Math.max(0, ...players.map((player) => player.tournamentCount));
  const maxSinglePoints = Math.max(0, ...players.map((player) => player.maxTournamentPoints));
  const mostWinsValue = Math.max(0, ...players.map((player) => player.wins));
  const mostTop8Value = Math.max(0, ...players.map((player) => player.top8Count));
  const averagePointKing = players
    .filter((player) => player.tournamentCount >= 5)
    .sort((a, b) => (b.averagePoints - a.averagePoints) || (b.totalPoints - a.totalPoints))[0] || null;
  const efficiencyKing = players
    .filter((player) => player.tournamentCount >= 10)
    .sort((a, b) => (b.averagePoints - a.averagePoints) || (b.totalPoints - a.totalPoints))[0] || null;

  return {
    mostEntries: {
      value: mostEntriesValue,
      leaders: players.filter((player) => player.tournamentCount === mostEntriesValue && mostEntriesValue > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, tournamentCount: player.tournamentCount }))
    },
    maxSingleTournamentPoints: {
      points: maxSinglePoints,
      leaders: players.filter((player) => player.maxTournamentPoints === maxSinglePoints && maxSinglePoints > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, maxTournamentPoints: player.maxTournamentPoints }))
    },
    mostWins: {
      value: mostWinsValue,
      leaders: players.filter((player) => player.wins === mostWinsValue && mostWinsValue > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, wins: player.wins }))
    },
    mostTop8: {
      value: mostTop8Value,
      leaders: players.filter((player) => player.top8Count === mostTop8Value && mostTop8Value > 0)
        .map((player) => ({ playerId: player.playerId, name: player.name, top8Count: player.top8Count }))
    },
    averagePointKing: {
      minimumEntries: 5,
      player: averagePointKing ? {
        playerId: averagePointKing.playerId,
        name: averagePointKing.name,
        averagePoints: averagePointKing.averagePoints,
        entries: averagePointKing.tournamentCount
      } : null
    },
    efficiencyKing: {
      minimumEntries: 10,
      player: efficiencyKing ? {
        playerId: efficiencyKing.playerId,
        name: efficiencyKing.name,
        averagePoints: efficiencyKing.averagePoints,
        entries: efficiencyKing.tournamentCount
      } : null
    }
  };
}

function percent(value, total) {
  if (!total) return 0;
  return Math.round((value / total) * 1000) / 10;
}

function buildTournamentAnalysis(tournaments, players) {
  const totalTournamentCount = tournaments.length;
  const biggestTournament = tournaments.slice().sort((a, b) => b.participantCount - a.participantCount)[0] || null;
  const totalPoints = players.reduce((sum, player) => sum + Number(player.totalPoints || 0), 0);
  const top100Points = players.slice(0, 100).reduce((sum, player) => sum + Number(player.totalPoints || 0), 0);

  return {
    biggestTournament: biggestTournament ? {
      tournament: biggestTournament.tournament,
      participantCount: biggestTournament.participantCount,
      date: biggestTournament.date,
      eventType: biggestTournament.eventType,
      format: biggestTournament.format
    } : null,
    top100Concentration: {
      percentage: percent(top100Points, totalPoints),
      top100Points
    },
    newcomerRate: {
      percentage: 0,
      newcomers: 0
    },
    eventTypeBreakdown: EVENT_TYPE_ORDER.map((key) => {
      const count = tournaments.filter((tournament) => tournament.eventType === key).length;
      return { key, label: key, count, percentage: percent(count, totalTournamentCount) };
    }),
    formatBreakdown: FORMAT_ORDER.map((key) => {
      const count = tournaments.filter((tournament) => tournament.format === key).length;
      return { key, label: key, count, percentage: percent(count, totalTournamentCount) };
    })
  };
}

function buildFilterList(tournaments, field, order) {
  const allParticipants = tournaments.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0);
  const items = [{
    key: 'all',
    label: 'すべて',
    count: tournaments.length,
    participants: allParticipants
  }];

  for (const key of order) {
    const matched = tournaments.filter((tournament) => tournament[field] === key);
    if (matched.length === 0) continue;
    items.push({
      key,
      label: key,
      count: matched.length,
      participants: matched.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0)
    });
  }

  return items;
}

function buildSummary(players, tournaments) {
  const totalParticipants = tournaments.reduce((sum, tournament) => sum + Number(tournament.participantCount || 0), 0);
  const top100 = players.slice(0, 100);
  return {
    totalPlayers: players.length,
    totalTournaments: tournaments.length,
    totalParticipants,
    averagePoints: top100.length > 0 ? Math.round(top100.reduce((sum, player) => sum + player.totalPoints, 0) / top100.length) : 0,
    averageParticipation: players.length > 0 ? Math.round((totalParticipants / players.length) * 10) / 10 : 0,
    topPlayer: players[0]?.name || null,
    topPoints: players[0]?.totalPoints || 0
  };
}

function createPeriodAggregate(periodConfig) {
  return {
    periodConfig,
    tournaments: new Map(),
    playersAll: new Map(),
    playersBySegment: new Map()
  };
}

function createAllPeriodsAggregate() {
  return {
    periodKey: 'all',
    periodLabel: '全期間',
    includedPeriods: PERIOD_CONFIGS.map((config) => config.periodKey),
    tournaments: new Map(),
    playersAll: new Map(),
    playersBySegment: new Map()
  };
}

function addSegmentEntry(aggregate, segmentKey, playerId, playerName, tournamentEntry) {
  if (!aggregate.playersBySegment.has(segmentKey)) {
    aggregate.playersBySegment.set(segmentKey, new Map());
  }
  const player = getOrCreatePlayer(aggregate.playersBySegment.get(segmentKey), playerId, playerName);
  updatePlayerAggregate(player, tournamentEntry);
}

function setPlayerEntryEventType(playersMap, playerId, tournamentKey, eventType) {
  const player = playersMap.get(playerId);
  if (!player) return;
  const entry = player.entries.find((item) => item.tournamentKey === tournamentKey);
  if (entry) entry.eventType = eventType;
}

function buildSegmentOutput(playersMap, tournaments, options = {}) {
  const players = finalizePlayers(playersMap, options.periodConfig || null, options.periodKey || null);
  const output = {
    summary: buildSummary(players, tournaments),
    rankings: {
      top10: players.slice(0, 10),
      top100: takeThroughRank(players, 100),
      top1000: takeThroughRank(players, 1000)
    },
    pointDistribution: buildPointDistribution(players),
    highlights: buildHighlights(players),
    tournamentAnalysis: buildTournamentAnalysis(tournaments, players)
  };
  if (options.includeTournaments !== false) {
    output.tournaments = tournaments;
  }
  return output;
}

function buildPeriodOutput(periodKey, aggregate, options = {}) {
  const tournaments = [...aggregate.tournaments.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.tournament.localeCompare(b.tournament, 'ja'));
  const calculatedPlayers = finalizePlayers(aggregate.playersAll, aggregate.periodConfig, periodKey);
  const officialRanking = loadOfficialRankingPlayers(periodKey, options.officialRankingsDir);
  const players = mergeOfficialRankingPlayers(officialRanking, calculatedPlayers);
  const filters = {
    eventTypes: buildFilterList(tournaments, 'eventType', EVENT_TYPE_ORDER),
    formats: buildFilterList(tournaments, 'format', FORMAT_ORDER)
  };

  const segments = {};
  const eventTypeKeys = filters.eventTypes.map((item) => item.key);
  const formatKeys = filters.formats.map((item) => item.key);
  for (const eventTypeKey of eventTypeKeys) {
    for (const formatKey of formatKeys) {
      if (eventTypeKey === 'all' && formatKey === 'all') continue;
      const segmentKey = `${eventTypeKey}__${formatKey}`;
      const playersMap = aggregate.playersBySegment.get(segmentKey);
      if (!playersMap || playersMap.size === 0) continue;
      const segmentTournaments = tournaments.filter((tournament) => {
        if (eventTypeKey !== 'all' && tournament.eventType !== eventTypeKey) return false;
        if (formatKey !== 'all' && tournament.format !== formatKey) return false;
        return true;
      });
      segments[segmentKey] = buildSegmentOutput(playersMap, segmentTournaments, { includeTournaments: false, periodConfig: aggregate.periodConfig });
    }
  }

  return {
    period: periodKey,
    periodLabel: aggregate.periodConfig.label,
    dateRange: {
      start: aggregate.periodConfig.start.toISOString(),
      end: aggregate.periodConfig.end.toISOString()
    },
    generatedAt: new Date().toISOString(),
    rebuiltFrom: officialRanking ? 'official period-rankings + player-chunks/event.asp meta' : 'player-chunks + event.asp meta',
    rankingSource: officialRanking
      ? {
          type: 'official-period-ranking',
          file: officialRanking.file,
          provisional: officialRanking.provisional,
          players: officialRanking.players.length
        }
      : {
          type: 'player-chunks-calculated'
        },
    summary: buildSummary(players, tournaments),
    rankings: {
      top100: takeThroughRank(players, 100),
      top1000: takeThroughRank(players, 1000)
    },
    pointDistribution: buildPointDistribution(players),
    highlights: buildHighlights(players),
    tournamentAnalysis: buildTournamentAnalysis(tournaments, players),
    tournaments,
    filters,
    segments
  };
}

function buildAllPeriodsOutput(aggregate) {
  const tournaments = [...aggregate.tournaments.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.tournament.localeCompare(b.tournament, 'ja'));
  const players = finalizePlayers(aggregate.playersAll, null, 'all');
  const filters = {
    eventTypes: buildFilterList(tournaments, 'eventType', EVENT_TYPE_ORDER),
    formats: buildFilterList(tournaments, 'format', FORMAT_ORDER)
  };

  const segments = {};
  const eventTypeKeys = filters.eventTypes.map((item) => item.key);
  const formatKeys = filters.formats.map((item) => item.key);
  for (const eventTypeKey of eventTypeKeys) {
    for (const formatKey of formatKeys) {
      if (eventTypeKey === 'all' && formatKey === 'all') continue;
      const segmentKey = `${eventTypeKey}__${formatKey}`;
      const playersMap = aggregate.playersBySegment.get(segmentKey);
      if (!playersMap || playersMap.size === 0) continue;
      const segmentTournaments = tournaments.filter((tournament) => {
        if (eventTypeKey !== 'all' && tournament.eventType !== eventTypeKey) return false;
        if (formatKey !== 'all' && tournament.format !== formatKey) return false;
        return true;
      });
      segments[segmentKey] = buildSegmentOutput(playersMap, segmentTournaments, { includeTournaments: false });
    }
  }

  return {
    period: 'all',
    periodLabel: aggregate.periodLabel,
    generatedAt: new Date().toISOString(),
    includedPeriods: aggregate.includedPeriods,
    rebuiltFrom: 'player-chunks + event.asp meta + official period adjustments',
    rankingSource: {
      type: 'player-chunks-calculated-all-periods',
      note: 'No official all-period ranking exists; ended period ranking pages are used as source of truth for each period.'
    },
    summary: buildSummary(players, tournaments),
    rankings: {
      top100: takeThroughRank(players, 100),
      top1000: takeThroughRank(players, 1000)
    },
    pointDistribution: buildPointDistribution(players),
    highlights: buildHighlights(players),
    tournamentAnalysis: buildTournamentAnalysis(tournaments, players),
    tournaments,
    filters,
    segments
  };
}

async function main() {
  const { target, options } = parseArgs(process.argv.slice(2));
  const periodKeys = target === 'all-periods' ? PERIOD_CONFIGS.map((config) => config.periodKey) : [target];
  const aggregates = new Map();
  const allPeriodsAggregate = target === 'all-periods' ? createAllPeriodsAggregate() : null;
  for (const periodKey of periodKeys) {
    const config = getPeriodConfig(periodKey);
    if (!config) throw new Error(`Unsupported period: ${periodKey}`);
    aggregates.set(periodKey, createPeriodAggregate(config));
  }

  const chunkFiles = listChunkFiles(options.chunksDir);
  console.log(`[PLAYERS] player-chunks を走査中... (${chunkFiles.length} chunks)`);

  for (let chunkIndex = 0; chunkIndex < chunkFiles.length; chunkIndex += 1) {
    const chunkFile = chunkFiles[chunkIndex];
    const chunkData = parseJson(chunkFile);
    console.log(`[CHUNK ${chunkIndex + 1}/${chunkFiles.length}] ${chunkFile}`);

    for (const player of chunkData.players || []) {
      const playerId = Number(player.playerId || 0);
      if (!playerId) continue;

      for (const tournamentEntry of player.tournaments || []) {
        const periodKey = getPeriodKeyFromTournament(tournamentEntry);
        if (!periodKey || !aggregates.has(periodKey)) continue;
        if (isOfficialUnreflectedTournament(tournamentEntry, periodKey, playerId)) continue;

        const aggregate = aggregates.get(periodKey);
        const tournamentKey = `${Number(tournamentEntry.shopId || 0)}-${Number(tournamentEntry.eventId || 0)}-${Number(tournamentEntry.seq || 0)}`;
        if (!aggregate.tournaments.has(tournamentKey)) {
          aggregate.tournaments.set(tournamentKey, createTournamentAggregate(tournamentEntry));
        }

        const tournament = aggregate.tournaments.get(tournamentKey);
        const normalizedEntry = {
          tournamentKey,
          date: tournamentEntry.date,
          points: Number(tournamentEntry.points || 0),
          rank: String(tournamentEntry.rank || '')
        };

        tournament.participantCount += 1;
        tournament.listedPlayerCount += 1;
        tournament.distributedPoints += normalizedEntry.points;
        tournament.participants.push({
          userId: playerId,
          name: player.name,
          rank: normalizedEntry.rank,
          points: normalizedEntry.points,
          date: normalizedEntry.date,
          tournamentKey: normalizedEntry.tournamentKey
        });

        const playerAll = getOrCreatePlayer(aggregate.playersAll, playerId, player.name);
        updatePlayerAggregate(playerAll, normalizedEntry);

        if (allPeriodsAggregate) {
          if (!allPeriodsAggregate.tournaments.has(tournamentKey)) {
            allPeriodsAggregate.tournaments.set(tournamentKey, createTournamentAggregate(tournamentEntry));
          }

          const allTournament = allPeriodsAggregate.tournaments.get(tournamentKey);
          allTournament.participantCount += 1;
          allTournament.listedPlayerCount += 1;
          allTournament.distributedPoints += normalizedEntry.points;
          allTournament.participants.push({
            userId: playerId,
            name: player.name,
            rank: normalizedEntry.rank,
            points: normalizedEntry.points,
            date: normalizedEntry.date,
            tournamentKey: normalizedEntry.tournamentKey
          });

          const allPlayer = getOrCreatePlayer(allPeriodsAggregate.playersAll, playerId, player.name);
          updatePlayerAggregate(allPlayer, normalizedEntry);
        }
      }
    }
  }

  const eventMetaCache = loadEventMetaCache(options.cacheFile);
  const aggregatesToEnrich = [
    ...[...aggregates.entries()].map(([periodKey, aggregate]) => ({ label: periodKey, aggregate })),
    ...(allPeriodsAggregate ? [{ label: 'all', aggregate: allPeriodsAggregate }] : [])
  ];
  for (const { label, aggregate } of aggregatesToEnrich) {
    const tournaments = [...aggregate.tournaments.values()];
    console.log(`[META] ${label} の大会メタ情報を補完中... (${tournaments.length} tournaments)`);
    for (let index = 0; index < tournaments.length; index += 1) {
      const tournament = tournaments[index];
      let meta = {
        eventMeta: null,
        fetchedAt: null,
        fromCache: false,
        cacheOnly: options.cacheOnly
      };
      try {
        meta = await enrichTournamentMeta(tournament, eventMetaCache, options);
        tournament.eventMeta = meta.eventMeta || null;
      } catch (error) {
        tournament.eventMeta = null;
        tournament.eventMetaError = error.message;
      }
      const { eventType, format } = classifyTournament(tournament);
      tournament.eventType = eventType;
      tournament.format = format;

      for (const participant of tournament.participants) {
        setPlayerEntryEventType(aggregate.playersAll, participant.userId, participant.tournamentKey || tournament.key, eventType);
        const entry = {
          tournamentKey: participant.tournamentKey || tournament.key,
          date: participant.date || tournament.date,
          eventType,
          points: participant.points,
          rank: participant.rank
        };
        addSegmentEntry(aggregate, `${eventType}__all`, participant.userId, participant.name, entry);
        addSegmentEntry(aggregate, `all__${format}`, participant.userId, participant.name, entry);
        addSegmentEntry(aggregate, `${eventType}__${format}`, participant.userId, participant.name, entry);
      }

      if (!meta.fromCache && !meta.cacheOnly && index < tournaments.length - 1) {
        await sleep(FETCH_DELAY_MS);
      }
    }
    saveEventMetaCache(options.cacheFile, eventMetaCache);
  }

  mkdirSync(options.outputDir, { recursive: true });
  for (const [periodKey, aggregate] of aggregates) {
    const output = buildPeriodOutput(periodKey, aggregate, options);
    const outputFile = join(options.outputDir, `${periodKey}.json`);
    writeFileSync(outputFile, JSON.stringify(output, null, 2), 'utf8');
    console.log(`✅ ${periodKey} を再生成: ${outputFile}`);
  }

  if (allPeriodsAggregate) {
    const allOutput = buildAllPeriodsOutput(allPeriodsAggregate);
    const outputFile = join(options.outputDir, 'all.json');
    writeFileSync(outputFile, JSON.stringify(allOutput, null, 2), 'utf8');
    console.log(`✅ all を再生成: ${outputFile}`);
  }

  if (options.writePublic) {
    mkdirSync(options.publicStatsDir, { recursive: true });
    for (const periodKey of aggregates.keys()) {
      const src = join(options.outputDir, `${periodKey}.json`);
      const dest = join(options.publicStatsDir, `${periodKey}.json`);
      writeFileSync(dest, readFileSync(src, 'utf8'), 'utf8');
      console.log(`📦 公開側へ同期: ${dest}`);
    }
    if (allPeriodsAggregate) {
      const src = join(options.outputDir, 'all.json');
      const dest = join(options.publicStatsDir, 'all.json');
      writeFileSync(dest, readFileSync(src, 'utf8'), 'utf8');
      console.log(`📦 公開側へ同期: ${dest}`);
    }
  }
}

main().catch((error) => {
  console.error(`❌ 再構築に失敗しました: ${error.message}`);
  process.exit(1);
});
