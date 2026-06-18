const PERIOD_CONFIGS = [
  {
    periodKey: '2017',
    label: '2017年度',
    start: '2017/04/01',
    end: '2018/02/25'
  },
  {
    periodKey: '2018',
    label: '2018年度',
    start: '2018/03/01',
    end: '2019/02/24'
  },
  {
    periodKey: '2019',
    label: '2019年度',
    start: '2019/03/01',
    end: '2020/02/24'
  },
  {
    periodKey: '2020',
    label: '2020年度',
    start: '2020/02/29',
    end: '2021/02/28'
  },
  {
    periodKey: '2021',
    label: '2021年度',
    start: '2021/03/01',
    end: '2022/03/31'
  },
  {
    periodKey: '2022-1st',
    label: '2022年上期',
    start: '2022/04/01',
    end: '2022/09/30'
  },
  {
    periodKey: '2022-2nd',
    label: '2022年下期',
    start: '2022/10/01',
    end: '2023/03/31'
  },
  {
    periodKey: '2023-1st',
    label: '2023年上期',
    start: '2023/04/01',
    end: '2023/09/30'
  },
  {
    periodKey: '2023-2nd',
    label: '2023年下期',
    start: '2023/10/01',
    end: '2024/03/31'
  },
  {
    periodKey: '2024-1st',
    label: '2024年上期',
    start: '2024/04/01',
    end: '2024/09/30'
  },
  {
    periodKey: '2024-2nd',
    label: '2024年下期',
    start: '2024/10/01',
    end: '2025/03/31'
  },
  {
    periodKey: '2025-1st',
    label: '2025年上期',
    start: '2025/04/01',
    end: '2025/09/30'
  },
  {
    periodKey: '2025-2nd',
    label: '2025年下期',
    start: '2025/10/01',
    end: '2026/03/31'
  }
];

const NATIONAL_FINAL_PERIOD_RULES = [
  {
    periodKey: '2017',
    patterns: [
      /全国大会\s*2017.*日本一決定戦/,
      /2017年度.*日本一決定戦/
    ]
  },
  {
    periodKey: '2018',
    patterns: [
      /全国大会\s*2018.*日本一決定戦/,
      /2018年度.*日本一決定戦/
    ]
  },
  {
    periodKey: '2019',
    patterns: [
      /全国大会\s*2019.*日本一決定戦/,
      /2019年度.*日本一決定戦/
    ]
  }
];

const OFFICIAL_UNREFLECTED_TOURNAMENTS = [
  {
    periodKey: '2018',
    tournamentKey: '1-32-1',
    playerIds: [2485, 15539, 12407],
    reason: 'official-final-ranking-unreflected-gp6th-128th-team'
  },
  {
    periodKey: '2025-2nd',
    tournamentKey: '3792-306-1',
    reason: 'official-final-ranking-unreflected-cutoff'
  }
];

const OFFICIAL_PERIOD_POINT_ADJUSTMENTS = [
  {
    periodKey: '2022-2nd',
    reason: 'official-period-ranking-only-20230321-sendai-izumi-furuuchi-cs-candidate',
    note: 'Official final ranking includes points that are no longer present in current userresult/tournament data. User-provided 2023/03/21 BSB Sendai Izumi Furuuchi result explains at least Shino/Norimaki/Shian.',
    players: [
      { playerId: 5703, points: 1000, name: '志乃' },
      { playerId: 69644, points: 500, name: '(ノリマキ)' },
      { playerId: 29984, points: 250, name: 'しあ一ん' },
      { playerId: 29684, points: 250, name: '卜モ八⺍匕ー' },
      { playerId: 3623, points: 150, name: 'はたなか' },
      { playerId: 699, points: 150, name: 'しろ' },
      { playerId: 64592, points: 150, name: '金子  .' },
      { playerId: 44767, points: 150, name: 'tatu/' },
      { playerId: 5934, points: 100, name: 'あべこ' },
      { playerId: 24608, points: 100, name: 'まゆずみ' },
      { playerId: 40904, points: 100, name: 'とひおな' },
      { playerId: 75666, points: 100, name: 'せイ帝' },
      { playerId: 7033, points: 100, name: 'たん' },
      { playerId: 78114, points: 100, name: '言葉狩りのゾロ' },
      { playerId: 65971, points: 100, name: 'とろろだるま' },
      { playerId: 44081, points: 100, name: 'マカク' },
      { playerId: 1567, points: 50, name: 'UMEBA' },
      { playerId: 886, points: 50, name: 'あーしぇ' },
      { playerId: 33590, points: 50, name: 'ぼーい。' },
      { playerId: 66984, points: 50, name: '百鬼夜行' },
      { playerId: 243, points: 50, name: '緑おでん' },
      { playerId: 8586, points: 50, name: 'キズナ' },
      { playerId: 35741, points: 50, name: 'コットン' },
      { playerId: 71535, points: 50, name: 'タナトスの花' },
      { playerId: 10061, points: 50, name: 'コーオン' },
      { playerId: 52354, points: 50, name: 'あんこ玉' },
      { playerId: 65775, points: 50, name: '浮球' },
      { playerId: 80635, points: 50, name: 'Genji_Star' },
      { playerId: 13181, points: 50, name: 'Yoshiki.' },
      { playerId: 93586, points: 50, name: '楪' },
      { playerId: 76091, points: 50, name: '雪化粧🏢◆🐧' }
    ]
  }
];

function parseDateString(dateStr) {
  const match = String(dateStr || '').match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!match) return null;
  return new Date(
    parseInt(match[1], 10),
    parseInt(match[2], 10) - 1,
    parseInt(match[3], 10)
  );
}

function toDateRange(config) {
  if (!config) return null;
  return {
    periodKey: config.periodKey,
    label: config.label,
    start: parseDateString(config.start),
    end: parseDateString(config.end),
    startText: config.start,
    endText: config.end
  };
}

function getTournamentKey(tournament) {
  const shopId = Number(tournament?.shopId || tournament?.ShopID || 0);
  const eventId = Number(tournament?.eventId || tournament?.EventID || 0);
  const seq = Number(tournament?.seq || tournament?.Seq || 0);
  if (!shopId || !eventId || !seq) return String(tournament?.tournamentKey || tournament?.key || '');
  return `${shopId}-${eventId}-${seq}`;
}

function getOfficialUnreflectedTournamentRule(tournament, periodKey = null, playerId = null) {
  const tournamentKey = getTournamentKey(tournament);
  if (!tournamentKey) return null;
  const normalizedPlayerId = Number(playerId || 0);
  return OFFICIAL_UNREFLECTED_TOURNAMENTS.find((rule) => {
    if (periodKey && rule.periodKey !== periodKey) return false;
    if (Array.isArray(rule.playerIds) && rule.playerIds.length > 0) {
      if (!normalizedPlayerId || !rule.playerIds.includes(normalizedPlayerId)) return false;
    }
    return rule.tournamentKey === tournamentKey;
  }) || null;
}

function isOfficialUnreflectedTournament(tournament, periodKey = null, playerId = null) {
  return Boolean(getOfficialUnreflectedTournamentRule(tournament, periodKey, playerId));
}

function getOfficialPeriodPointAdjustment(periodKey, playerId) {
  const normalizedPlayerId = Number(playerId || 0);
  if (!periodKey || !normalizedPlayerId) {
    return {
      points: 0,
      reason: null,
      note: null
    };
  }

  let points = 0;
  let reason = null;
  let note = null;
  for (const rule of OFFICIAL_PERIOD_POINT_ADJUSTMENTS) {
    if (periodKey !== 'all' && rule.periodKey !== periodKey) continue;
    const playerRule = rule.players.find((player) => Number(player.playerId) === normalizedPlayerId);
    if (!playerRule) continue;
    points += Number(playerRule.points || 0);
    reason = rule.reason || reason;
    note = rule.note || note;
  }

  return {
    points,
    reason,
    note
  };
}

function getPeriodConfig(periodKey) {
  const config = PERIOD_CONFIGS.find(item => item.periodKey === periodKey);
  return toDateRange(config);
}

function getPeriodKeyFromDate(dateStr) {
  const date = parseDateString(dateStr);
  if (!date) return null;

  for (const config of PERIOD_CONFIGS) {
    const range = toDateRange(config);
    if (date >= range.start && date <= range.end) {
      return range.periodKey;
    }
  }

  return null;
}

function normalizeTournamentText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function getPeriodKeyFromTournament(tournament) {
  const text = [
    tournament?.tournament,
    tournament?.title,
    tournament?.name,
    tournament?.displayName,
    tournament?.eventMeta?.name
  ].map(normalizeTournamentText).filter(Boolean).join(' ');

  for (const rule of NATIONAL_FINAL_PERIOD_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(text))) {
      return rule.periodKey;
    }
  }

  return getPeriodKeyFromDate(tournament?.date || tournament?.eventDate || tournament?.eventMeta?.eventDate);
}

function getPeriodLabel(periodKey) {
  return getPeriodConfig(periodKey)?.label || periodKey || '';
}

export {
  PERIOD_CONFIGS,
  getPeriodConfig,
  getPeriodKeyFromDate,
  getPeriodKeyFromTournament,
  getPeriodLabel,
  getOfficialPeriodPointAdjustment,
  getOfficialUnreflectedTournamentRule,
  isOfficialUnreflectedTournament,
  parseDateString
};
