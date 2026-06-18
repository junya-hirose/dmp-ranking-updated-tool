import axios from 'axios';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const SCHEDULE_URL = 'https://www.dmp-ranking.com/schedule.asp';
const DEFAULT_START_DATE = '2026-04-01';
const DEFAULT_OUTPUT = join(__dirname, '..', 'data', 'weekly-logs', 'period-results-2026-04-01.json');
const DELAY_MS = 1100;
const REMOTE_NOTICE = '\u203B\u30EA\u30E2\u30FC\u30C8\u5927\u4F1A\u3067\u3059\u3002\u4E0B\u8A18\u5E97\u8217\u306F\u5927\u4F1A\u306E\u4F1A\u5834\u3067\u306F\u3042\u308A\u307E\u305B\u3093';

function getArg(flag, fallback = null) {
  const index = process.argv.indexOf(flag);
  if (index === -1 || index === process.argv.length - 1) return fallback;
  return process.argv[index + 1];
}

const startDate = getArg('--start-date', DEFAULT_START_DATE);
const endDate = getArg('--end-date', null);
const outputPath = getArg('--output', DEFAULT_OUTPUT);
const mergeExisting = !process.argv.includes('--no-merge');
const scheduleUrlTemplate = getArg('--schedule-url-template', SCHEDULE_URL);
const scheduleFormFromName = getArg('--schedule-form-from-name', 'EventFrom');
const scheduleFormToName = getArg('--schedule-form-to-name', 'EventTo');

async function fetchShiftJisPage(url, requestConfig = {}) {
  const response = await axios({
    method: requestConfig.method || 'get',
    url,
    data: requestConfig.data,
    responseType: 'arraybuffer',
    timeout: 30000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      ...(requestConfig.headers || {})
    }
  });

  return iconv.decode(Buffer.from(response.data), 'Shift_JIS');
}

function normalizeDate(dateStr) {
  const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid --start-date: ${dateStr}`);
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function formatDateSlash(dateStr) {
  const normalized = normalizeDate(dateStr);
  const [year, month, day] = normalized.split('-');
  return `${year}/${month}/${day}`;
}

function buildScheduleUrl(rangeStartDate, rangeEndDate) {
  if (!rangeStartDate && !rangeEndDate) {
    return scheduleUrlTemplate;
  }

  return scheduleUrlTemplate
    .replaceAll('{startDate}', rangeStartDate || '')
    .replaceAll('{endDate}', rangeEndDate || '')
    .replaceAll('{startDateSlash}', rangeStartDate ? formatDateSlash(rangeStartDate) : '')
    .replaceAll('{endDateSlash}', rangeEndDate ? formatDateSlash(rangeEndDate) : '');
}

function buildScheduleRequest(rangeStartDate, rangeEndDate) {
  const scheduleUrl = buildScheduleUrl(rangeStartDate, rangeEndDate);
  const hasTemplatePlaceholders = scheduleUrlTemplate.includes('{startDate') || scheduleUrlTemplate.includes('{endDate');

  if (hasTemplatePlaceholders) {
    return {
      url: scheduleUrl,
      requestConfig: null
    };
  }

  const formData = new URLSearchParams();
  formData.set('Mode', 'Result');
  formData.set('Search', 'Search');
  if (rangeStartDate) formData.set(scheduleFormFromName, formatDateSlash(rangeStartDate));
  if (rangeEndDate) formData.set(scheduleFormToName, formatDateSlash(rangeEndDate));
  for (const key of ['Grade', 'EventDendo', 'Meisho', 'JudgeMei', 'Pref1', 'Pref2', 'Pref3', 'Venue']) {
    if (!formData.has(key)) formData.set(key, '');
  }

  return {
    url: scheduleUrl,
    requestConfig: {
      method: 'post',
      data: formData.toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: SCHEDULE_URL
      }
    }
  };
}

async function fetchTournamentIndex(scheduleRequest) {
  console.log(`[INFO] Fetching tournament result index: ${scheduleRequest.url}`);

  const html = await fetchShiftJisPage(scheduleRequest.url, scheduleRequest.requestConfig || undefined);
  const $ = cheerio.load(html);
  const tournaments = [];
  const seen = new Set();

  function normalizeText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function isUsableDisplayName(text) {
    if (!text) return false;
    if (text === 'å¤§ä¼šçµæžœ - DMPãƒ©ãƒ³ã‚­ãƒ³ã‚°') return false;
    if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(text)) return false;
    if (/^[â—Žâ—¯â—‹â–³â–²â–¼â–½â–¡â– â˜…â˜†â—‡â—†ãƒ»]+$/.test(text)) return false;
    if (/^(çµæžœ|å¤§ä¼šçµæžœ|æœª|è©³ç´°|é †ä½|åå‰|ãƒã‚¤ãƒ³ãƒˆ|é–‹å‚¬æ—¥|å‚åŠ äººæ•°|ã‚ªãƒªã‚¸ãƒŠãƒ«|ã‚¢ãƒ‰ãƒãƒ³ã‚¹|2ãƒ–ãƒ­ãƒƒã‚¯|æ··åˆ|å…¬èª)$/.test(text)) return false;
    if (/^ShopID=/i.test(text)) return false;
    if (text.length <= 1) return false;
    return true;
  }

  function extractDisplayName(element) {
    const row = $(element).closest('tr');
    const candidates = [];

    const pushCandidate = (value) => {
      const text = normalizeText(value);
      if (!isUsableDisplayName(text)) return;
      candidates.push(text);
    };

    pushCandidate($(element).text());
    row.find('td,th,a,span,div').each((_, node) => pushCandidate($(node).text()));

    const uniqueCandidates = [...new Set(candidates)];
    const keywordCandidates = uniqueCandidates
      .filter((text) =>
        /(?:CS|ï½ƒï½“|ï¼£ï¼³|cup|ã‚«ãƒƒãƒ—|ã‚°ãƒ©ãƒ³ãƒ—ãƒª|GP|å…¨å›½å¤§ä¼š|ãƒ•ã‚§ã‚¹|ãƒ•ã‚¡ãƒ³|ãƒ‡ãƒ¥ã‚¨ãƒ‘|ãƒªãƒ¢ãƒ¼ãƒˆ|ã‚¬ãƒ³ã‚¹ãƒª|äº¤æµä¼š|ä½“é¨“ä¼š)/i.test(text)
      )
      .sort((a, b) => b.length - a.length);

    return keywordCandidates[0] || uniqueCandidates.sort((a, b) => b.length - a.length)[0] || null;
  }

  $('[onclick]').each((_, el) => {
    const onclick = $(el).attr('onclick');
    if (!onclick || !onclick.includes('result.asp')) return;

    const match = onclick.match(/result\.asp\?ShopID=(\d+)&EventID=(\d+)&Seq=(\d+)/);
    if (!match) return;

    const shopId = Number(match[1]);
    const eventId = Number(match[2]);
    const seq = Number(match[3]);
    const key = `${shopId}-${eventId}-${seq}`;
    if (seen.has(key)) return;
    seen.add(key);

    tournaments.push({
      shopId,
      eventId,
      seq,
      key,
      url: `https://www.dmp-ranking.com/result.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`,
      resultUrl: `https://www.dmp-ranking.com/result.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`,
      eventUrl: `https://www.dmp-ranking.com/event.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`,
      listDisplayName: extractDisplayName(el)
    });
  });

  return tournaments;
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function parseInteger(value) {
  const normalized = String(value || '').replace(/[,\s]/g, '');
  const number = Number(normalized);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function extractResultParticipantCount($) {
  const bodyText = normalizeText($('body').text());
  const patterns = [
    /\u53c2\u52a0\u8005\u6570\s*[：:]\s*([\d,\s]+)\s*\u540d/,
    /\u53c2\u52a0\u8005\s*[：:]\s*([\d,\s]+)\s*\u540d/,
    /\u53c2\u52a0\u4eba\u6570\s*[：:]\s*([\d,\s]+)\s*\u540d/
  ];

  for (const pattern of patterns) {
    const match = bodyText.match(pattern);
    const participantCount = parseInteger(match?.[1]);
    if (participantCount) return participantCount;
  }

  return null;
}

function isFormatOnlyName(text) {
  return /^(ã‚ªãƒªã‚¸ãƒŠãƒ«|ã‚¢ãƒ‰ãƒãƒ³ã‚¹|2ãƒ–ãƒ­ãƒƒã‚¯|æ··åˆ|å…¬èª)$/.test(text);
}

function isGenericLabel(text) {
  return (
    !text ||
    text === 'å¤§ä¼šçµæžœ - DMPãƒ©ãƒ³ã‚­ãƒ³ã‚°' ||
    /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(text) ||
    /^[â—Žâ—¯â—‹â–³â–²â–¼â–½â–¡â– â˜…â˜†â—‡â—†ãƒ»]+$/.test(text) ||
    /^(çµæžœ|å¤§ä¼šçµæžœ|æœª|è©³ç´°|é †ä½|åå‰|ãƒã‚¤ãƒ³ãƒˆ|é–‹å‚¬æ—¥|å‚åŠ äººæ•°|ãƒ—ãƒ¬ã‚¤ãƒ¤ãƒ¼|ãƒ—ãƒ¬ã‚¤ãƒ¤ãƒ¼å)$/.test(text) ||
    /^ShopID=/i.test(text) ||
    text.length <= 1 ||
    isFormatOnlyName(text)
  );
}

function normalizeLabel(text) {
  return normalizeText(text).replace(/[ï¼š:]/g, '').trim();
}

const EVENT_META_LABELS = ['å¤§ä¼šå', 'é–‹å‚¬æ—¥', 'å—ä»˜é–‹å§‹æ™‚åˆ»', 'å¤§ä¼šé–‹å§‹æ™‚åˆ»', 'å‚åŠ å½¢å¼', 'ãƒ•ã‚©ãƒ¼ãƒžãƒƒãƒˆ', 'å¤§ä¼šæ–¹å¼', 'å‚åŠ è²»', 'å®šå“¡'];
const EVENT_META_LABEL_PATTERN = new RegExp(`(${EVENT_META_LABELS.join('|')})[ï¼š:]`, 'g');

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
    if (value) {
      pairs.push({ label, value });
    }
  }
  return pairs;
}

function normalizeFieldValue(label, value) {
  const normalized = normalizeText(value);
  if (!normalized) return '';

  if (label === 'å‚åŠ è²»') {
    const match = normalized.match(/^\d+\s*å††/);
    return match ? match[0] : normalized;
  }

  if (label === 'å®šå“¡') {
    const match = normalized.match(/^\d+\s*äºº/);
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

function extractEventMetaFields($) {
  const fields = {};
  const pageText = normalizeText($('body').text());

  function assignField(label, value) {
    const normalized = normalizeFieldValue(label, value);
    if (!EVENT_META_LABELS.includes(label) || !normalized) return;
    if (isGenericLabel(normalized) && label !== 'å¤§ä¼šå') return;
    if (!fields[label]) {
      fields[label] = normalized;
    }
  }

  $('tr').each((_, row) => {
    const cells = $(row).find('th, td');
    if (cells.length < 2) return;

    cells.each((__, cell) => {
      extractLabelValuePairs($(cell).text()).forEach(({ label, value }) => {
        assignField(label, value);
      });
    });

    for (let i = 0; i < cells.length - 1; i += 1) {
      const label = normalizeLabel($(cells[i]).text());
      const value = normalizeText($(cells[i + 1]).text());
      assignField(label, value);
    }
  });

  EVENT_META_LABELS.forEach((label) => {
    $('th, td, div, span, p, b, strong, font').each((_, element) => {
      const current = $(element);
      const currentText = normalizeText(current.text());

      extractLabelValuePairs(currentText).forEach(({ label: pairLabel, value }) => {
        assignField(pairLabel, value);
      });

      const text = normalizeLabel(currentText);
      if (text !== label) return;

      assignField(label, current.next().text());
      assignField(label, current.nextAll('td,th,div,span,p').first().text());
      assignField(label, current.parent().next().text());
      assignField(label, current.closest('td,th').next().text());

      const row = current.closest('tr');
      if (row.length) {
        const rowCells = row.find('th,td');
        rowCells.each((cellIndex, cell) => {
          if (cell !== current[0] && !$(cell).find(current).length) return;
          assignField(label, rowCells.eq(cellIndex + 1).text());
        });
      }
    });
  });

  if (!fields['フォーマット']) {
    const inferredFormat = inferFormatFromText(pageText);
    if (inferredFormat) {
      fields['フォーマット'] = inferredFormat;
    }
  }

  return fields;
}

function collectEventNameCandidates($) {
  const candidates = [];

  function pushCandidate(text) {
    const normalized = normalizeText(text);
    if (!normalized) return;
    if (normalized.length < 6 || normalized.length > 180) return;
    if (/^(å¤§ä¼šè©³ç´° - DMPãƒ©ãƒ³ã‚­ãƒ³ã‚°|å¤§ä¼šè©³ç´°|å¤§ä¼šç”³è¾¼æ–¹æ³•|å¤§ä¼šè¦å‰‡|å¤§ä¼šå…¬å¼Twitter|ã‚µãƒ–ã‚¤ãƒ™ãƒ³ãƒˆç­‰å‚™è€ƒ)$/.test(normalized)) return;
    if (/^(é–‹å‚¬æ—¥|å—ä»˜é–‹å§‹æ™‚åˆ»|å¤§ä¼šé–‹å§‹æ™‚åˆ»|å‚åŠ å½¢å¼|ãƒ•ã‚©ãƒ¼ãƒžãƒƒãƒˆ|å¤§ä¼šæ–¹å¼|å‚åŠ è²»|å®šå“¡)[ï¼š:]/.test(normalized)) return;
    if (/^(â€»ãƒªãƒ¢ãƒ¼ãƒˆå¤§ä¼šã§ã™ã€‚ä¸‹è¨˜åº—èˆ—ã¯å¤§ä¼šã®ä¼šå ´ã§ã¯ã‚ã‚Šã¾ã›ã‚“|ãƒªãƒ¢ãƒ¼ãƒˆä½¿ç”¨ã‚¢ãƒ—ãƒª\b)/.test(normalized)) return;
    if (/^@?[A-Za-z0-9_]+(?:CS|Cup|CUP|GP)$/i.test(normalized)) return;
    if (!/(?:CS|ï½ƒï½“|ï¼£ï¼³|CUP|cup|ã‚«ãƒƒãƒ—|æ¯|ãƒ•ã‚§ã‚¹|FES|å”è³›|ãƒªãƒ¢ãƒ¼ãƒˆ|ã‚°ãƒ©ãƒ³ãƒ—ãƒª|GP|å…¨å›½å¤§ä¼š|ãƒ‡ãƒ¥ã‚¨ãƒ‘)/i.test(normalized)) return;
    candidates.push(normalized);
  }

  $('.tx1618').each((_, element) => {
    pushCandidate($(element).text());
  });

  $('td, div, span, p, a, h1, h2, h3, h4, b, strong, font').each((_, element) => {
    pushCandidate($(element).text());
  });

  return [...new Set(candidates)];
}

function extractTx1618Texts($) {
  return $('.tx1618')
    .map((_, element) => normalizeText($(element).text()))
    .get()
    .filter((text) => text && !isGenericLabel(text));
}

function pickEventNameFromStructure($) {
  const candidates = collectEventNameCandidates($);
  const scored = candidates
    .map((text) => {
      let score = 0;
      const isTx1618 = $('.tx1618').filter((_, element) => normalizeText($(element).text()) === text).length > 0;
      if (isTx1618) score += 20;
      if (/(?:CS|ï½ƒï½“|ï¼£ï¼³|CUP|cup|ã‚«ãƒƒãƒ—|æ¯|ãƒ•ã‚§ã‚¹|FES|å”è³›|ã‚°ãƒ©ãƒ³ãƒ—ãƒª|GP|å…¨å›½å¤§ä¼š)/i.test(text)) score += 5;
      if (/ãƒªãƒ¢ãƒ¼ãƒˆ/i.test(text)) score += 2;
      if (/å¤§ä¼šç”³è¾¼æ–¹æ³•|å¤§ä¼šè©³ç´°|å¤§ä¼šè¦å‰‡|å¤§ä¼šå…¬å¼Twitter|ã‚µãƒ–ã‚¤ãƒ™ãƒ³ãƒˆç­‰å‚™è€ƒ/.test(text)) score -= 10;
      if (/â€»ãƒªãƒ¢ãƒ¼ãƒˆå¤§ä¼šã§ã™ã€‚ä¸‹è¨˜åº—èˆ—ã¯å¤§ä¼šã®ä¼šå ´ã§ã¯ã‚ã‚Šã¾ã›ã‚“|ãƒªãƒ¢ãƒ¼ãƒˆä½¿ç”¨ã‚¢ãƒ—ãƒª/.test(text)) score -= 8;
      if (text.length > 80) score -= 3;
      if (text.length <= 50) score += 1;
      return { text, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.text.length - b.text.length;
    });

  return scored[0]?.text || null;
}

function chooseDisplayName(eventName, listDisplayName) {
  const metaName = normalizeText(eventName);
  const listName = normalizeText(listDisplayName);

  if (!metaName) return listName || null;
  if (!listName) return metaName;

  if (/^@?[A-Za-z0-9_]+(?:CS|Cup|CUP|GP)$/i.test(metaName)) {
    return listName;
  }

  const metaHasJapanese = /[\u3040-\u30ff\u3400-\u9fff]/.test(metaName);
  const listHasJapanese = /[\u3040-\u30ff\u3400-\u9fff]/.test(listName);

  if (!metaHasJapanese && listHasJapanese) {
    return listName;
  }

  if (metaName.length < 12 && listName.length > metaName.length + 8) {
    return listName;
  }

  return metaName;
}

async function scrapeTournamentMeta(tournament) {
  try {
    const html = await fetchShiftJisPage(tournament.eventUrl);
    const $ = cheerio.load(html);
    const title = $('title').text().trim();
    const tx1618Names = extractTx1618Texts($);
    const eventStructuredName = tx1618Names[0] || null;
    const fields = extractEventMetaFields($);
    const eventNameFromStructure = eventStructuredName || pickEventNameFromStructure($);
    const isRemote = normalizeText(html).includes(REMOTE_NOTICE);
    return {
      eventPageTitle: title,
      eventMeta: {
        name: eventNameFromStructure || null,
        eventDate: fields['é–‹å‚¬æ—¥'] || null,
        checkInTime: fields['å—ä»˜é–‹å§‹æ™‚åˆ»'] || null,
        startTime: fields['å¤§ä¼šé–‹å§‹æ™‚åˆ»'] || null,
        participationType: fields['å‚åŠ å½¢å¼'] || null,
        format: fields['ãƒ•ã‚©ãƒ¼ãƒžãƒƒãƒˆ'] || null,
        tournamentSystem: fields['å¤§ä¼šæ–¹å¼'] || null,
        entryFee: fields['å‚åŠ è²»'] || null,
        capacity: fields['å®šå“¡'] || null,
        isRemote
      },
      eventStructuredName
    };
  } catch (error) {
    return {
      eventMetaError: error.message
    };
  }
}

async function scrapeTournamentResult(tournament) {
  try {
    const html = await fetchShiftJisPage(tournament.resultUrl || tournament.url);
    const $ = cheerio.load(html);
    const title = $('title').text().trim();
    const resultStructuredNames = extractTx1618Texts($);
    let eventDate = null;
    const dateMatch = html.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (dateMatch) {
      const year = dateMatch[1];
      const month = dateMatch[2].padStart(2, '0');
      const day = dateMatch[3].padStart(2, '0');
      eventDate = `${year}-${month}-${day}`;
    }

    const participants = [];
    $('tr[onclick]').each((_, row) => {
      const onclick = $(row).attr('onclick');
      if (!onclick || !onclick.includes('UserID=')) return;

      const userIdMatch = onclick.match(/UserID=(\d+)/);
      if (!userIdMatch) return;

      const userId = Number(userIdMatch[1]);
      const cells = $(row).find('td');
      if (cells.length < 3) return;

      const rank = $(cells[1]).text().trim();
      const name = $(cells[2]).text().trim();

      let points = 0;
      cells.each((__, cell) => {
        const text = $(cell).text().trim();
        if (!text.includes('pt') && !text.includes('pts')) return;
        const pointsMatch = text.match(/(\d+)\s*pts?/);
        if (pointsMatch) points = Number(pointsMatch[1]);
      });

      participants.push({
        userId,
        name,
        rank,
        points
      });
    });
    const meta = await scrapeTournamentMeta(tournament);
    const resultParticipantCount = extractResultParticipantCount($);
    const resultStructuredName = resultStructuredNames[0] || null;
    const eventStructuredName = meta.eventStructuredName || meta.eventMeta?.name || null;
    const structuredNamesMatch = Boolean(
      resultStructuredName &&
      eventStructuredName &&
      resultStructuredName === eventStructuredName
    );
    const preferredStructuredName =
      (structuredNamesMatch && eventStructuredName) ||
      eventStructuredName ||
      resultStructuredName ||
      meta.eventMeta?.name ||
      null;
    const finalDisplayName = chooseDisplayName(preferredStructuredName, tournament.listDisplayName);

    return {
      ...tournament,
      displayName: finalDisplayName,
      title,
      resultPageTitle: title,
      eventPageTitle: meta.eventPageTitle || null,
      eventMeta: meta.eventMeta || null,
      resultStructuredName,
      eventStructuredName,
      structuredNamesMatch,
      eventDate,
      participantCount: resultParticipantCount || participants.length,
      listedPlayerCount: participants.length,
      participantCountSource: resultParticipantCount ? 'result page' : 'listed players',
      participants,
      eventMetaError: meta.eventMetaError || null,
      scrapedAt: new Date().toISOString(),
      hasData: participants.length > 0
    };
  } catch (error) {
    return {
      ...tournament,
      error: error.message,
      scrapedAt: new Date().toISOString(),
      hasData: false
    };
  }
}

function loadExistingOutput() {
  if (!mergeExisting || !existsSync(outputPath)) {
    return null;
  }

  try {
    return JSON.parse(readFileSync(outputPath, 'utf8'));
  } catch (error) {
    console.warn(`[WARN] Failed to read existing output for merge: ${error.message}`);
    return null;
  }
}

function mergeTournamentResults(existingOutput, currentResults) {
  const tournamentMap = new Map();

  for (const tournament of existingOutput?.tournaments || []) {
    if (!tournament?.key) continue;
    tournamentMap.set(tournament.key, tournament);
  }

  for (const tournament of currentResults) {
    if (!tournament?.key) continue;
    tournamentMap.set(tournament.key, tournament);
  }

  return [...tournamentMap.values()].sort((a, b) => {
    if (a.eventDate === b.eventDate) return a.key.localeCompare(b.key);
    return String(a.eventDate).localeCompare(String(b.eventDate));
  });
}

async function main() {
  const normalizedStartDate = normalizeDate(startDate);
  const normalizedEndDate = endDate ? normalizeDate(endDate) : null;
  console.log(`[INFO] Scraping tournaments on or after ${normalizedStartDate}`);
  if (normalizedEndDate) {
    console.log(`[INFO] Scraping tournaments on or before ${normalizedEndDate}`);
  }

  const scheduleRequest = buildScheduleRequest(normalizedStartDate, normalizedEndDate);
  const tournaments = await fetchTournamentIndex(scheduleRequest);
  console.log(`[INFO] Indexed result URLs: ${tournaments.length}`);

  const results = [];
  for (let i = 0; i < tournaments.length; i++) {
    const tournament = tournaments[i];
    console.log(`[${i + 1}/${tournaments.length}] ${tournament.key}`);
    const result = await scrapeTournamentResult(tournament);

    const isInRange =
      result.eventDate &&
      result.eventDate >= normalizedStartDate &&
      (!normalizedEndDate || result.eventDate <= normalizedEndDate);

    if (isInRange) {
      results.push(result);
      console.log(`  [OK] ${result.eventDate} / ${result.participantCount} players / ${result.hasData ? 'data' : 'no-data'}`);
    } else {
      console.log(`  [SKIP] ${result.eventDate || 'date-unknown'}`);
    }

    if (i < tournaments.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
  }

  results.sort((a, b) => {
    if (a.eventDate === b.eventDate) return a.key.localeCompare(b.key);
    return String(a.eventDate).localeCompare(String(b.eventDate));
  });

  const existingOutput = loadExistingOutput();
  const mergedResults = mergeTournamentResults(existingOutput, results);

  const output = {
    scrapedAt: new Date().toISOString(),
    source: SCHEDULE_URL,
    fetchedScheduleUrl: scheduleRequest.url,
    fetchedScheduleMethod: scheduleRequest.requestConfig?.method || 'get',
    startDate: normalizedStartDate,
    endDate: normalizedEndDate,
    totalIndexedTournaments: tournaments.length,
    totalPeriodTournaments: mergedResults.length,
    tournamentsWithData: mergedResults.filter((t) => t.hasData).length,
    tournamentsWithoutData: mergedResults.filter((t) => !t.hasData).length,
    merge: {
      enabled: mergeExisting,
      previousTournaments: existingOutput?.tournaments?.length || 0,
      scrapedTournaments: results.length
    },
    tournaments: mergedResults
  };

  const outputDir = dirname(outputPath);
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }

  writeFileSync(outputPath, JSON.stringify(output, null, 2), 'utf-8');
  console.log('='.repeat(60));
  console.log(`[DONE] Saved: ${outputPath}`);
  console.log(`[INFO] Period tournaments: ${output.totalPeriodTournaments}`);
  console.log(`[INFO] With data: ${output.tournamentsWithData}`);
  console.log(`[INFO] Without data: ${output.tournamentsWithoutData}`);
}

main().catch((error) => {
  console.error('[ERROR] Failed to scrape tournaments:', error);
  process.exit(1);
});
