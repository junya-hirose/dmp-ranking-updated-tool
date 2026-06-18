export const EVENT_TYPE_ORDER = ['GP', '超CS', 'CS', 'ファン', 'リモート'];
export const FORMAT_ORDER = ['オリジナル', 'アドバンス', 'シールド戦', '2ブロック', 'デュエパーティー', '混合', 'ドラフト', '殿堂ゼロ', 'なんでもあり'];

const OFFICIAL_GP_EVENT_IDS = new Set([3, 32, 40, 50, 51, 58, 127, 149, 172, 188, 196, 197, 223, 235, 261, 291, 292, 302, 323]);
const GP_SIDE_CS_EVENT_IDS = new Set([55, 128, 150, 324, 325]);
const OFFICIAL_EXTRA_EVENT_IDS = new Set([216, 217, 237, 252, 281]);

export function sumTournamentPoints(participants = []) {
  return participants.reduce((sum, participant) => sum + Number(participant?.points || 0), 0);
}

export function detectFormat(name, eventMetaText, isDuelParty) {
  if (isDuelParty) return 'デュエパーティー';

  const formatSource = `${eventMetaText} ${name}`;
  if (formatSource.includes('アド/オリ') || formatSource.includes('オリ/アド')) return '混合';
  if (formatSource.includes('2ブロック') || formatSource.includes('２ブロック')) return '2ブロック';
  if (formatSource.includes('シールド戦')) return 'シールド戦';
  if (formatSource.includes('アドバンス') || formatSource.includes('アド3')) return 'アドバンス';
  if (formatSource.includes('オリジナル')) return 'オリジナル';
  return 'オリジナル';
}

function isStrictGpName(name) {
  return /DMGP|デュエル・マスターズ.?グランプリ|ジュニアグランプリ|^グランプリ\d|DMGP\d|DMGP20/i.test(name);
}

export function classifyTournament(tournament) {
  const eventId = Number(tournament?.eventId);
  const participantCount = Number(tournament?.participantCount || 0);
  const name = String(tournament?.displayName || tournament?.title || tournament?.tournament || '');
  const metaName = String(tournament?.eventMeta?.name || '');
  const eventMetaText = [
    tournament?.eventMeta?.name,
    tournament?.eventMeta?.participationType,
    tournament?.eventMeta?.format,
    tournament?.eventMeta?.tournamentSystem,
    tournament?.format
  ].filter(Boolean).join(' ');
  const normalizedName = name.toLowerCase();
  const normalizedEventMetaText = eventMetaText.toLowerCase();
  const isRemote = Boolean(tournament?.eventMeta?.isRemote);
  const pointTotal = sumTournamentPoints(tournament?.participants || []);
  const hasRankingPoints = pointTotal > 0 || Number(tournament?.distributedPoints || 0) > 0;
  const isFanEvent = /ファンイベント|fan\s*event/i.test(eventMetaText) || /ファンイベント|fan\s*event/i.test(name);
  const isDuelParty =
    normalizedEventMetaText.includes('デュエパーティー') ||
    normalizedEventMetaText.includes('デュエパ') ||
    normalizedEventMetaText.includes('dmedh') ||
    normalizedName.includes('デュエパーティー') ||
    normalizedName.includes('デュエパ') ||
    normalizedName.includes('dmedh');
  const detectedFormat = detectFormat(name, eventMetaText, isDuelParty);

  if (isRemote || eventId === 316 || eventId === 321) {
    return { eventType: 'リモート', format: detectedFormat };
  }

  if (isDuelParty || isFanEvent) {
    return { eventType: 'ファン', format: detectedFormat };
  }

  if (GP_SIDE_CS_EVENT_IDS.has(eventId)) {
    return { eventType: 'CS', format: detectedFormat };
  }

  if (eventId === 309 || eventId === 315) {
    return { eventType: 'CS', format: detectedFormat };
  }

  if (eventId === 314 || eventId === 310) {
    return { eventType: 'ファン', format: detectedFormat };
  }

  if (Number(tournament?.shopId) === 4707 && (name.includes('富士デュエマ') || metaName.includes('富士デュエマ'))) {
    return { eventType: 'ファン', format: 'デュエパーティー' };
  }

  if (OFFICIAL_GP_EVENT_IDS.has(eventId)) {
    return { eventType: 'GP', format: detectedFormat };
  }

  if (OFFICIAL_EXTRA_EVENT_IDS.has(eventId)) {
    return { eventType: EVENT_TYPE_ORDER[1], format: detectedFormat };
  }

  let eventType = 'CS';
  if (/CS/i.test(name)) {
    eventType = 'CS';
  } else if (/ファン|公認|デュエパ|交流会|体験会|ガンスリ/i.test(name)) {
    eventType = 'ファン';
  } else if (isStrictGpName(name)) {
    eventType = 'GP';
  } else if (hasRankingPoints) {
    eventType = 'CS';
  } else if (participantCount > 0 && participantCount < 20 && !/CS/i.test(name)) {
    eventType = 'ファン';
  }

  return { eventType, format: detectedFormat };
}
