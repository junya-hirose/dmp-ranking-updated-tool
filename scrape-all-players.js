import fetch from 'node-fetch';
import * as cheerio from 'cheerio';
import fs from 'fs/promises';
import path from 'path';
import iconv from 'iconv-lite';

const DELAY_MS = 800; // 0.8秒間隔
const BATCH_SIZE = 100; // 100件ごとに保存
const CHUNK_SIZE = 1000; // 1000 IDごとにチャンク保存
const RAW_ARGS = process.argv.slice(2);
const chunksDirArg = RAW_ARGS.find(arg => arg.startsWith('--chunks-dir='))?.split('=')[1] || '';
const DATA_DIR = './data';
const PLAYER_DETAILS_FILE = path.join(DATA_DIR, 'player-details.json');
const PROGRESS_FILE = path.join(DATA_DIR, 'scraping-progress.json');
const CHUNKS_DIR = chunksDirArg || path.join(DATA_DIR, 'player-chunks');
const CHUNK_INDEX_FILE = path.join(CHUNKS_DIR, 'chunk-index.json');
const DMP_BASE_URL = 'https://www.dmp-ranking.com/';

async function loadTargetIds(idsFile) {
    if (!idsFile) return null;

    const raw = await fs.readFile(idsFile, 'utf-8');
    const parsed = JSON.parse(raw);
    const source = Array.isArray(parsed)
        ? parsed
        : (parsed.playerIds || parsed.players || parsed.ids || []);
    const ids = source
        .map(item => Number(typeof item === 'object' ? (item.playerId || item.userId || item.id) : item))
        .filter(id => Number.isInteger(id) && id > 0);

    return Array.from(new Set(ids)).sort((a, b) => a - b);
}

function extractResultRef($row) {
    const onclick = $row.attr('onclick') || $row.attr('onClick') || '';
    const match = onclick.match(/result\.asp\?ShopID=(\d+)&EventID=(\d+)&Seq=(\d+)/i);
    if (!match) return {};

    const shopId = Number(match[1]);
    const eventId = Number(match[2]);
    const seq = Number(match[3]);
    const resultUrl = new URL(`result.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`, DMP_BASE_URL).href;
    const eventUrl = new URL(`event.asp?ShopID=${shopId}&EventID=${eventId}&Seq=${seq}`, DMP_BASE_URL).href;

    return {
        shopId,
        eventId,
        seq,
        resultUrl,
        eventUrl
    };
}

// プレイヤー詳細をスクレイピング
function collectRowDisplaySignature($, $row) {
    const parts = [
        $row.attr('class') || '',
        $row.attr('style') || '',
        $row.attr('bgcolor') || ''
    ];

    $row.find('td').each((_, cell) => {
        const $cell = $(cell);
        parts.push($cell.attr('class') || '');
        parts.push($cell.attr('style') || '');
        parts.push($cell.attr('bgcolor') || '');
    });

    return parts.join(' ').trim();
}

function inferOfficialCountedFromDisplay(signature) {
    const value = String(signature || '').toLowerCase().replace(/\s+/g, '');
    const isCounted = /color:#ffff00|yellow|ffff00|ffff66|ffff99|ffffcc|ffffe0/.test(value);
    if (isCounted) {
        return {
            officialRowDisplay: 'yellow',
            officialCounted: true,
            officialCountedConfidence: 'medium'
        };
    }

    if (!value || /cursor:pointer/.test(value) || /white|ffffff|#fff/.test(value)) {
        return {
            officialRowDisplay: 'white-or-default',
            officialCounted: false,
            officialCountedConfidence: value ? 'medium' : 'low'
        };
    }

    return {
        officialRowDisplay: 'unknown',
        officialCounted: null,
        officialCountedConfidence: 'low'
    };
}

async function scrapePlayerDetail(playerId) {
    const url = `https://www.dmp-ranking.com/userresult.asp?UserID=${playerId}`;

    try {
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
        });

        if (!response.ok) {
            return null;
        }

        const buffer = await response.arrayBuffer();
        const html = iconv.decode(Buffer.from(buffer), 'Shift_JIS');
        const $ = cheerio.load(html);

        // プレイヤー名を取得（新形式: "ΩMEGA さんの成績"）
        const nameSpan = $('span.tx1618 b').first();

        if (!nameSpan.length) {
            return null; // プレイヤーが存在しない
        }

        const name = nameSpan.text().trim();

        if (!name) {
            return null;
        }

        // 全国順位、ポイントを取得
        const statsText = $('.tx1214').text();

        // 全国順位を取得
        const rankMatch = statsText.match(/全国[^\d]*(\d+)位/);
        const nationalRank = rankMatch ? parseInt(rankMatch[1]) : null;

        // ポイントを取得
        const pointsMatch = statsText.match(/ポイント[^\d]*(\d+)pts/);
        const totalPoints = pointsMatch ? parseInt(pointsMatch[1]) : 0;

        // メダル集計（ページ全体から抽出）
        const medalInfo = parseMedalsFromHtml(html);
        const medalCols = buildMedalColumnsV4(medalInfo.details);

        // 大会結果テーブルを取得（id="result"のテーブルのみ使用）
        const tournaments = [];
        const resultTable = $('#result');

        if (resultTable.length) {
            resultTable.find('tr').each((i, row) => {
                const $row = $(row);
                const cols = $(row).find('td');
                if (cols.length >= 5) {
                    const date = $(cols[0]).text().trim();
                    const tournament = $(cols[1]).text().trim();
                    const rank = $(cols[2]).text().trim();
                    const title = $(cols[3]).text().trim();
                    const pointsText = $(cols[4]).text().trim();
                    const points = parseInt(pointsText) || 0;

                    // 日付形式をチェック（YYYY/MM/DD）
                    if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(date) && tournament) {
                        const officialRowSignature = collectRowDisplaySignature($, $row);
                        tournaments.push({
                            date,
                            tournament,
                            rank,
                            title,
                            points,
                            officialRowSignature,
                            ...inferOfficialCountedFromDisplay(officialRowSignature),
                            ...extractResultRef($row)
                        });
                    }
                }
            });
        }

        return {
            playerId,
            name,
            totalPoints,
            nationalRank,
            tournamentCount: tournaments.length,
            gpGold: medalCols.gp_gold,
            gpSilver: medalCols.gp_silver,
            gpBronze: medalCols.gp_bronze,
            gpTop8: medalCols.gp_top8,
            choCsGold: medalCols.ccs_gold,
            choCsSilver: medalCols.ccs_silver,
            choCsBronze: medalCols.ccs_bronze,
            choCsTop8: medalCols.ccs_top8,
            areaGold: medalCols.area_gold,
            areaSilver: medalCols.area_silver,
            areaBronze: medalCols.area_bronze,
            areaTop8: medalCols.area_top8,
            csGold: medalCols.cs_gold,
            csSilver: medalCols.cs_silver,
            csBronze: medalCols.cs_bronze,
            csTop8: medalCols.cs_top8,
            otherMedals: medalCols.other,
            medals: medalInfo.details,
            medalTotal: medalInfo.total,
            medalJson: medalInfo.json,
            tournaments
        };

    } catch (error) {
        console.error(`Error scraping player ${playerId}:`, error.message);
        return null;
    }
}

function parseMedalsFromHtml(html) {
    const medalCounts = {};
    let total = 0;
    const src = String(html || '');
    const imgPattern = /<img[^>]*>/gi;
    let imgMatch;

    while ((imgMatch = imgPattern.exec(src)) !== null) {
        const tag = imgMatch[0];
        const imgSrc = (getAttr(tag, 'src') || '').toLowerCase();
        const alt = (getAttr(tag, 'alt') || '').toLowerCase();
        const title = (getAttr(tag, 'title') || '').toLowerCase();
        const cls = (getAttr(tag, 'class') || '').toLowerCase();
        const signature = `${imgSrc} ${alt} ${title} ${cls}`;

        if (!/(honorfolder\/|medal|gp|cho|area|cs|gold|silver|bronze|rainbow)/i.test(signature)) continue;
        if (/honorfolder\/\d+\//i.test(imgSrc)) continue;
        if (/(status_pro|ranking_icon|ticket|crown)/i.test(signature) && !/(gp|cho|area|cs|medal)/i.test(signature)) continue;

        let key = '';
        const srcKeyMatch = imgSrc.match(/honorfolder\/([^\/]+)\.(png|jpg|jpeg|gif)/i);
        if (srcKeyMatch) {
            key = srcKeyMatch[1].toLowerCase();
        }
        if (!key) {
            key = (alt || title || cls || 'medal').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toLowerCase();
        }
        if (!key) key = 'medal';

        const count = extractMedalCountNearImage(src, imgPattern.lastIndex);
        medalCounts[key] = (medalCounts[key] || 0) + count;
        total += count;
    }

    const keys = Object.keys(medalCounts).sort();
    const details = keys.length > 0 ? keys.map(k => `${k}:${medalCounts[k]}`).join(', ') : '';

    return {
        details,
        total,
        json: JSON.stringify(medalCounts)
    };
}

function extractMedalCountNearImage(html, startIndex) {
    const src = String(html || '');
    const start = Math.max(0, startIndex || 0);
    const nextImg = src.indexOf('<img', start);
    const segmentEnd = nextImg === -1 ? Math.min(src.length, start + 220) : nextImg;
    const segment = src.substring(start, segmentEnd);
    const tailText = cleanHtmlText(segment);
    const countMatch = tailText.match(/(?:x|X)\s*(\d{1,3})/);
    const count = countMatch ? parseInt(countMatch[1], 10) : 1;
    return isNaN(count) ? 1 : count;
}

function parseMedalMapV4(medalDetailsRaw) {
    const map = {};
    const raw = String(medalDetailsRaw || '').trim();
    if (!raw) return map;

    const parts = raw.split(',').map(s => s.trim()).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
        const m = parts[i].match(/^([^:]+):(\d+)$/);
        if (!m) continue;
        map[m[1].toLowerCase()] = parseInt(m[2], 10) || 0;
    }
    return map;
}

function classifyMedalKeyV4(rawKey) {
    const key = String(rawKey || '').toLowerCase();

    let event = 'other';
    if (/_gp$/.test(key)) event = 'gp';
    else if (/_ccs$/.test(key) || /_cho$/.test(key)) event = 'ccs';
    else if (/_area$/.test(key)) event = 'area';
    else if (/_cs$/.test(key)) event = 'cs';

    const base = key.replace(/_(gp|ccs|cho|area|cs)$/i, '');
    let lastTier = '';
    const explicitTier = base.match(/-(0[1-4])(?:_|$)/i);
    if (explicitTier) {
        lastTier = explicitTier[1];
    } else {
        const tierMatches = base.match(/0[1-4]/g) || [];
        lastTier = tierMatches.length > 0 ? tierMatches[tierMatches.length - 1] : '';
    }

    let tier = 'other';
    if (lastTier === '01') tier = 'gold';
    else if (lastTier === '02') tier = 'silver';
    else if (lastTier === '03') tier = 'bronze';
    else if (lastTier === '04') tier = 'top8';

    return { event, tier };
}

function buildMedalColumnsV4(medalDetailsRaw) {
    const medalMap = parseMedalMapV4(medalDetailsRaw);
    const keys = Object.keys(medalMap);

    const cols = {
        gp_gold: 0, gp_silver: 0, gp_bronze: 0, gp_top8: 0,
        ccs_gold: 0, ccs_silver: 0, ccs_bronze: 0, ccs_top8: 0,
        area_gold: 0, area_silver: 0, area_bronze: 0, area_top8: 0,
        cs_gold: 0, cs_silver: 0, cs_bronze: 0, cs_top8: 0,
        other: 0
    };

    for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        const count = medalMap[key] || 0;
        const cls = classifyMedalKeyV4(key);
        const bucket = `${cls.event}_${cls.tier}`;
        if (Object.prototype.hasOwnProperty.call(cols, bucket)) cols[bucket] += count;
        else cols.other += count;
    }

    return cols;
}

function cleanHtmlText(htmlPart) {
    let text = String(htmlPart || '');
    text = text.replace(/<br\s*\/?>/gi, ' ');
    text = text.replace(/<[^>]+>/g, ' ');
    text = decodeHtmlEntities(text);
    return text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeHtmlEntities(text) {
    return String(text || '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>');
}

function getAttr(tag, attrName) {
    const re = new RegExp(`${attrName}\\s*=\\s*["']([^"']*)["']`, 'i');
    const m = String(tag || '').match(re);
    return m ? m[1] : '';
}

// 進捗状況を読み込み
async function loadProgress() {
    try {
        const data = await fs.readFile(PROGRESS_FILE, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        return {
            lastProcessedId: 0,
            totalProcessed: 0,
            totalFound: 0,
            startTime: new Date().toISOString()
        };
    }
}

// 進捗状況を保存
async function saveProgress(progress) {
    await fs.writeFile(PROGRESS_FILE, JSON.stringify(progress, null, 2));
}

// 既存のプレイヤーデータを読み込み
async function loadExistingPlayers() {
    try {
        const data = await fs.readFile(PLAYER_DETAILS_FILE, 'utf8');
        const parsed = JSON.parse(data);
        return parsed.players || [];
    } catch (error) {
        return [];
    }
}

// プレイヤーデータを保存
async function savePlayers(players) {
    const data = {
        lastUpdated: new Date().toISOString(),
        totalPlayers: players.length,
        players: players.sort((a, b) => (b.totalPoints || 0) - (a.totalPoints || 0))
    };
    await fs.writeFile(PLAYER_DETAILS_FILE, JSON.stringify(data, null, 2));
}

async function loadChunkIndex() {
    try {
        const data = await fs.readFile(CHUNK_INDEX_FILE, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        return { chunks: [] };
    }
}

async function saveChunkIndex(indexData) {
    await fs.mkdir(CHUNKS_DIR, { recursive: true });
    await fs.writeFile(CHUNK_INDEX_FILE, JSON.stringify(indexData, null, 2));
}

function getChunkIndexForId(playerId) {
    return Math.floor((playerId - 1) / CHUNK_SIZE);
}

async function loadChunk(chunkIdx) {
    const chunkFile = path.join(CHUNKS_DIR, `chunk-${chunkIdx}.json`);
    try {
        const data = await fs.readFile(chunkFile, 'utf8');
        return JSON.parse(data);
    } catch (error) {
        return {
            chunkIndex: chunkIdx,
            playerIdRange: { min: null, max: null },
            playerCount: 0,
            players: []
        };
    }
}

async function saveChunk(chunkData) {
    await fs.mkdir(CHUNKS_DIR, { recursive: true });
    const chunkFile = path.join(CHUNKS_DIR, `chunk-${chunkData.chunkIndex}.json`);
    await fs.writeFile(chunkFile, JSON.stringify(chunkData, null, 2));
}

function updateChunkRange(chunkData) {
    if (!chunkData.players || chunkData.players.length === 0) {
        chunkData.playerIdRange = { min: null, max: null };
        chunkData.playerCount = 0;
        return;
    }
    chunkData.players.sort((a, b) => a.playerId - b.playerId);
    chunkData.playerIdRange = {
        min: chunkData.players[0].playerId,
        max: chunkData.players[chunkData.players.length - 1].playerId
    };
    chunkData.playerCount = chunkData.players.length;
}

// スリープ関数
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// メイン処理
async function main(maxId = 150000, testMode = false, chunked = false, options = {}) {
    const rescrapeExisting = Boolean(options.rescrapeExisting);
    const fromId = Number(options.fromId || 0);
    const stopAfterMisses = Number(options.stopAfterMisses || 0);
    const targetIds = await loadTargetIds(options.idsFile);
    const targetedMode = Array.isArray(targetIds);
    console.log('=== 全プレイヤースクレイピング開始 ===');
    console.log(`最大ID: ${maxId}`);
    console.log(`間隔: ${DELAY_MS}ms (${DELAY_MS / 1000}秒)`);
    if (chunked) {
        console.log(`📦 チャンク保存: ON (${CHUNK_SIZE}ID単位で更新)`);
    }

    if (testMode) {
        console.log('🧪 テストモード: 20人のみ取得');
    }
    if (rescrapeExisting) {
        console.log('🔁 既存プレイヤー再取得: ON');
    }
    if (targetedMode) {
        console.log(`Target player IDs: ${targetIds.length}`);
    }
    if (stopAfterMisses > 0) {
        console.log(`🛑 連続データなし ${stopAfterMisses}件で保存して終了`);
    }

    // 進捗とデータを読み込み
    const progress = await loadProgress();
    const existingPlayers = chunked ? [] : await loadExistingPlayers();
    const existingIds = new Set(existingPlayers.map(p => p.playerId));
    const playersById = new Map(existingPlayers.map(p => [p.playerId, p]));

    const chunkIndexData = chunked ? await loadChunkIndex() : null;
    const chunkCache = new Map();
    const dirtyChunks = new Set();

    console.log(`既存プレイヤー数: ${chunked ? 'チャンク保存のため全体JSON読み込みなし' : existingPlayers.length}`);
    console.log(`前回の進捗: ${progress.lastProcessedId}件処理済み`);

    const idsToProcess = targetedMode ? (testMode ? targetIds.slice(0, 20) : targetIds) : null;
    const startId = targetedMode ? (idsToProcess[0] || 0) : (fromId || progress.lastProcessedId + 1);
    const endId = targetedMode ? (startId + idsToProcess.length - 1) : (testMode ? Math.min(startId + 19, maxId) : maxId);
    const totalToProcess = targetedMode ? idsToProcess.length : (endId - startId + 1);

    console.log(`処理範囲: ID ${startId} ～ ${endId}`);

    let changedPlayers = 0;
    let processed = 0;
    let found = 0;
    let skipped = 0;
    let consecutiveMisses = 0;

    const startTime = Date.now();

    for (const id of (idsToProcess || Array.from({ length: totalToProcess }, (_, index) => startId + index))) {
        processed++;

        // 既に存在する場合はスキップ
        if (!rescrapeExisting && existingIds.has(id)) {
            skipped++;
            if (processed % 100 === 0) {
                console.log(`進捗: ${processed}/${endId - startId + 1} (既存: ${skipped}件)`);
            }
            continue;
        }

        // スクレイピング実行
        const player = await scrapePlayerDetail(id);

        if (player) {
            playersById.set(player.playerId, player);
            existingIds.add(player.playerId);
            changedPlayers++;
            found++;
            consecutiveMisses = 0;
            console.log(`✅ [${id}] ${player.name} - ${player.totalPoints}pts (順位: ${player.nationalRank || '-'})`);

            if (chunked) {
                const chunkIdx = getChunkIndexForId(player.playerId);
                if (!chunkCache.has(chunkIdx)) {
                    const chunkData = await loadChunk(chunkIdx);
                    chunkCache.set(chunkIdx, chunkData);
                }
                const chunkData = chunkCache.get(chunkIdx);
                const existingIndex = chunkData.players.findIndex(p => p.playerId === player.playerId);
                if (existingIndex >= 0) {
                    chunkData.players[existingIndex] = player;
                } else {
                    chunkData.players.push(player);
                }
                updateChunkRange(chunkData);
                dirtyChunks.add(chunkIdx);
            }
        } else {
            consecutiveMisses++;
            if (processed % 100 === 0) {
                console.log(`⏭️  [${id}] データなし`);
            }
        }

        // バッチ保存
        if (changedPlayers > 0 && changedPlayers % BATCH_SIZE === 0) {
            if (chunked && dirtyChunks.size > 0) {
                for (const chunkIdx of dirtyChunks) {
                    const chunkData = chunkCache.get(chunkIdx);
                    await saveChunk(chunkData);
                }
                await refreshChunkIndex(chunkIndexData, chunkCache);
                dirtyChunks.clear();
                console.log(`📦 チャンク中間保存: ${chunkCache.size}チャンク`);
            } else if (!chunked) {
                const allPlayers = Array.from(playersById.values());
                await savePlayers(allPlayers);
                console.log(`💾 中間保存: ${allPlayers.length}人 (更新: ${changedPlayers}人)`);
            }
        }

        // 進捗保存
        if (!targetedMode) {
            progress.lastProcessedId = id;
            progress.totalProcessed = progress.totalProcessed + 1;
            progress.totalFound = progress.totalFound + (player ? 1 : 0);
        }

        if (!targetedMode && processed % 50 === 0) {
            await saveProgress(progress);
        }

        // 進捗表示
        if (processed % 100 === 0) {
            const elapsed = (Date.now() - startTime) / 1000;
            const rate = processed / elapsed;
            const remaining = (totalToProcess - processed) / rate;
            console.log(`\n📊 進捗: ${processed}/${endId - startId + 1} (${((processed / (endId - startId + 1)) * 100).toFixed(1)}%)`);
            console.log(`   新規発見: ${found}人 | スキップ: ${skipped}人`);
            console.log(`   処理速度: ${rate.toFixed(2)}件/秒 | 残り時間: ${(remaining / 60).toFixed(1)}分\n`);
        }

        // レート制限
        await sleep(DELAY_MS);

        if (stopAfterMisses > 0 && consecutiveMisses >= stopAfterMisses) {
            console.log(`\n🛑 連続データなしが${consecutiveMisses}件に達したため保存して終了します (last ID: ${id})`);
            break;
        }
    }

    // 最終保存
    if (!chunked && changedPlayers > 0) {
        const allPlayers = Array.from(playersById.values());
        await savePlayers(allPlayers);
        console.log(`\n💾 最終保存: ${allPlayers.length}人 (更新: ${changedPlayers}人)`);
    }

    if (chunked && dirtyChunks.size > 0) {
        for (const chunkIdx of dirtyChunks) {
            const chunkData = chunkCache.get(chunkIdx);
            await saveChunk(chunkData);
        }
        await refreshChunkIndex(chunkIndexData, chunkCache);
        dirtyChunks.clear();
        console.log(`\n📦 チャンク最終保存: ${chunkCache.size}チャンク`);
    }

    if (!targetedMode) {
        await saveProgress(progress);
    }

    const totalTime = (Date.now() - startTime) / 1000;
    console.log('\n=== スクレイピング完了 ===');
    console.log(`処理件数: ${processed}件`);
    console.log(`新規発見: ${found}人`);
    console.log(`既存スキップ: ${skipped}件`);
    console.log(`総プレイヤー数: ${playersById.size}人`);
    console.log(`実行時間: ${(totalTime / 60).toFixed(1)}分`);
}

// コマンドライン引数を処理
const args = RAW_ARGS;
const testMode = args.includes('--test');
const chunked = args.includes('--chunked');
const rescrapeExisting = args.includes('--rescrape-existing');
const fromId = parseInt(args.find(arg => arg.startsWith('--from='))?.split('=')[1]) || 0;
const stopAfterMisses = parseInt(args.find(arg => arg.startsWith('--stop-after-misses='))?.split('=')[1]) || 0;
const maxId = parseInt(args.find(arg => arg.startsWith('--max='))?.split('=')[1]) || 150000;
const idsFile = args.find(arg => arg.startsWith('--ids-file='))?.split('=')[1] || '';

async function refreshChunkIndex(chunkIndexData, chunkCache) {
    if (!chunkIndexData) return;
    const map = new Map(chunkIndexData.chunks.map(c => [c.chunkIndex, c]));
    for (const [idx, chunkData] of chunkCache.entries()) {
        if (!chunkData || chunkData.players.length === 0) continue;
        map.set(idx, {
            chunkIndex: idx,
            minPlayerId: chunkData.playerIdRange.min,
            maxPlayerId: chunkData.playerIdRange.max,
            playerCount: chunkData.playerCount
        });
    }
    const merged = Array.from(map.values()).sort((a, b) => a.chunkIndex - b.chunkIndex);
    chunkIndexData.chunks = merged;
    await saveChunkIndex(chunkIndexData);
}

main(maxId, testMode, chunked, { rescrapeExisting, fromId, stopAfterMisses, idsFile }).catch(console.error);
