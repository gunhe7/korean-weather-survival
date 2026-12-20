window.RUN_DATA = (function () {
  const SEASON_DURATION = 15; // 봄 15초, 여름 15초, 가을 15초, 겨울 15초 (동일 비율, 1년 = 60초)
  const YEAR_DURATION = SEASON_DURATION * 4;
  const MAX_CHAR_LEVEL = 10;

  // 브롤스타즈 스타일 캐릭터 업그레이드 비용 테이블 (Lv.1 -> Lv.10, 총 7,200 PP + 18,400 G 소모)
  const CHAR_UPGRADE_COSTS = {
    1: { pp: 50,   gold: 150  },
    2: { pp: 100,  gold: 300  },
    3: { pp: 180,  gold: 550  },
    4: { pp: 300,  gold: 900  },
    5: { pp: 480,  gold: 1400 },
    6: { pp: 750,  gold: 2100 },
    7: { pp: 1150, gold: 3000 },
    8: { pp: 1700, gold: 4200 },
    9: { pp: 2490, gold: 5800 }
  };

  const SEASONS = [
    {
      id: 'spring',
      name: '봄',
      icon: '',
      weatherLabel: '황사 · 미세먼지 · 꽃샘추위',
      hazards: '황사 구름 · 미세먼지 스모그 · 꽃샘 강풍 · 그루터기 · 라바콘',
      tip: '황사·미세먼지 경보 시 마스크 버튼을 눌러 착용하세요!',
      drainBonus: 0,
      sky: ['#0b88fe', '#5bc4ff', '#ffe8f5'],
      skyBg: 'bg_sky_spring',
      mountain: '#7ea2d6',
      groundBase: '#5b2813',
      tile: 'ground_spring',
      tree: 'nat_sp_tree1',
      treeAlt: 'nat_sp_tree2',
      bush: 'nat_sp_bush',
      tuft1: 'nat_sp_tuft1',
      tuft2: 'nat_sp_tuft2',
      prop: 'nat_sp_tuft1',
      particleSprite: 'nat_sp_petal',
      accent: '#ff8fb8'
    },
    {
      id: 'summer',
      name: '여름',
      icon: '',
      weatherLabel: '폭염 · 장마 폭우 · 침수',
      hazards: '폭염 열기 · 침수 파도 · 침수 바리케이드 · 날아오는 우산 · 번개구름',
      tip: '폭우엔 우산, 폭염엔 파라솔·나무 그늘, 침수엔 차 지붕을 밟으세요!',
      drainBonus: 0.45,
      sky: ['#0079fc', '#2ec0ff', '#a8f2ff'],
      skyBg: 'bg_sky_summer',
      mountain: '#6a96cc',
      groundBase: '#1e1412',
      tile: 'ground_summer',
      tree: 'nat_su_tree1',
      treeAlt: 'nat_su_tree2',
      bush: 'nat_su_bush',
      tuft1: 'nat_su_tuft1',
      tuft2: 'nat_su_tuft2',
      prop: 'nat_su_tuft2',
      particleSprite: 'nat_su_leaf',
      accent: '#3bc972'
    },
    {
      id: 'autumn',
      name: '가을',
      icon: '',
      weatherLabel: '가을 태풍 · 강풍 · 단풍',
      hazards: '태풍 소용돌이 · 쓰러진 나무 · 낙엽 더미 · 도로 표지판 · 강풍',
      tip: '강풍이 불 땐 우산을 접고 슬라이드로 맞바람을 돌파하세요!',
      drainBonus: 0.15,
      sky: ['#168bff', '#6ac3ff', '#ffe2b4'],
      skyBg: 'bg_sky_autumn',
      mountain: '#7b8ab8',
      groundBase: '#5b2813',
      tile: 'ground_autumn',
      tree: 'nat_au_tree1',
      treeAlt: 'nat_au_tree2',
      bush: 'nat_au_bush',
      tuft1: 'nat_au_tuft1',
      tuft2: 'nat_au_tuft2',
      prop: 'nat_au_tuft2',
      particleSprite: 'nat_au_leaf',
      accent: '#ff9638'
    },
    {
      id: 'winter',
      name: '겨울',
      icon: '',
      weatherLabel: '북극한파 · 폭설 · 우박 · 빙판길',
      hazards: '얼음 가시 · 폭설 눈더미 · 눈사람 · 대각선 우박 낙하 · 눈보라',
      tip: '빙판길 미끄러짐 주의 · 우박 낙하 시 타이밍 맞춰 우산을 펼치세요!',
      drainBonus: 0.55,
      sky: ['#017afc', '#55beff', '#e4f4ff'],
      skyBg: 'bg_sky_winter',
      mountain: '#89a7db',
      groundBase: '#375668',
      tile: 'ground_winter',
      tree: 'nat_wi_tree1',
      treeAlt: 'nat_wi_tree2',
      bush: 'nat_wi_bush',
      tuft1: 'nat_wi_tuft1',
      tuft2: 'nat_wi_tuft2',
      prop: 'nat_wi_prop',
      particleSprite: null,
      accent: '#63beff'
    }
  ];

  // 5종 K-날씨 캐릭터 (하트 체력제 + 7단계 풀 애니메이션 + 고유 패시브 + 레벨 성장)
  const CHARACTERS = [
    {
      id: 'umbrella_master',
      name: '우비 소년',
      tier: '장마 특화',
      icon: '',
      spriteKey: 'yellow_idle_0',
      animSkin: 'yellow',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_yellow.png?v=20261121hd192',
      auraType: 'raincoat',
      price: 0,
      gemPrice: 0,
      baseHp: 5,
      goldMult: 1.15,
      scoreMult: 1.12,
      rainGraceBonus: 1.5,
      floodResist: true,
      canGlide: true,
      passiveName: '방수 우비 & 우산 활강',
      passiveDesc: '빗물 내성(+1.5초 여유), 침수 물저항 완화, 공중 점프 꾹 눌러 우산 활강!',
      desc: '노란 우비를 쓴 기본 생존 러너! 장마와 폭우에 강하고 공중에서 우산으로 활강합니다.',
      tag: '기본 · 빗물 내성 · 침수 특화 · 활강',
      colors: { top: '#f2c738', outer: '#e0ad1f', pants: '#2b3d57', shoes: '#f2c738', hat: null, umbrella: true }
    },
    {
      id: 'long_padding',
      name: '탐험가',
      tier: '자동 장비 · 입문',
      icon: '',
      spriteKey: 'blue_idle_0',
      animSkin: 'blue',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_blue.png?v=20261121hd193',
      auraType: 'padding',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.08,
      scoreMult: 1.12,
      autoGear: true,
      passiveName: '오토 기어 (자동 장비)',
      passiveDesc: '비가 오면 우산 자동 펼침, 태풍 경고 시 우산 자동 접힘! 수동 조작 실수를 방지합니다.',
      desc: '극지 방한 파카와 고글을 갖춘 오토 기어 탐험가! 우산 타이밍을 자동으로 맞춰줍니다.',
      tag: '우산 자동 펼침·접힘',
      colors: { top: '#ffd23f', outer: '#f5a618', pants: '#2c2e3b', shoes: '#2c2e3b', hat: '#ffd23f' }
    },
    {
      id: 'short_sleeve',
      name: '한복 소년',
      tier: '날씨 캔슬 · 전략',
      icon: '',
      spriteKey: 'hanbok_idle_0',
      animSkin: 'hanbok',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_hanbok.png?v=20261121hd192',
      auraType: 'hanbok',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.15,
      scoreMult: 1.25,
      clearSkyCancel: true,
      passiveName: '쾌청 캔슬 (날씨 지우개)',
      passiveDesc: '피버(FEVER) 발동 시 현재 진행 중인 악천후 기믹(황사·강풍 등)을 일시적으로 맑음으로 강제 전환!',
      desc: '피버 타이밍을 설계해 악천후를 단번에 지워버리는 전략형 러너!',
      tag: '피버 시 악천후 즉시 맑음 전환',
      colors: { top: '#ffffff', outer: '#7ab3f0', pants: '#3b5998', shoes: '#5ec9f2', hat: null }
    },
    {
      id: 'iced_americano',
      name: '스키어',
      tier: '3단 점프 · 숙련',
      icon: '',
      spriteKey: 'skier_idle_0',
      animSkin: 'skier',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_skier.png?v=20261121hd193',
      auraType: 'skier',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.12,
      scoreMult: 1.2,
      tripleJumpStomp: true,
      passiveName: '3단 점프 / 급강하',
      passiveDesc: '공중에서 1회 추가 점프(총 3단 점프), 또는 공중에서 슬라이드 입력 시 즉시 바닥으로 급강하(스톰프)!',
      desc: '정밀한 컨트롤을 선호하는 숙련자용 아크로바틱 러너!',
      tag: '공중 3단 점프 · 즉시 급강하 스톰프',
      colors: { top: '#2b70d4', outer: '#1d54a8', pants: '#232c3d', shoes: '#d9e3f0', hat: null }
    },
    {
      id: 'fashionista',
      name: '산타',
      tier: '니어미스 · 생존',
      icon: '',
      spriteKey: 'santa_idle_0',
      animSkin: 'santa',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_santa.png?v=20261121hd193',
      auraType: 'santa',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.35,
      scoreMult: 1.22,
      nearMissShield: true,
      passiveName: '아슬아슬 보호막',
      passiveDesc: '장애물을 연속 회피(니어미스 5회)할 때마다 게이지가 차고, 달성 시 1회용 보호막 자동 생성!',
      desc: '하이리스크·하이리턴 생존형! 연속 회피로 보호막을 끊임없이 생성합니다.',
      tag: '연속 회피 5회 시 보호막 자동 생성',
      colors: { top: '#d93232', outer: '#b82222', pants: '#2a2a33', shoes: '#362720', hat: null }
    },
    {
      id: 'mask_master',
      name: '마기꾼',
      tier: '상시 마스크 · 면역',
      icon: '',
      spriteKey: 'maskman_idle_0',
      animSkin: 'maskman',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_maskman.png?v=20261121hd192',
      auraType: 'maskman',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.18,
      scoreMult: 1.22,
      alwaysMask: true,
      passiveName: '상시 마스크 착용',
      passiveDesc: '모든 상황에서 마스크를 상시 착용! 마스크 버튼 없이도 황사·미세먼지·코로나 돌진을 자동 차단합니다.',
      desc: '언제나 마스크를 완벽하게 착용한 수수께끼 러너! 황사와 코로나 바이러스를 별도 조작 없이 자동 방어합니다.',
      tag: '상시 마스크 유지 · 마스크 버튼 제거 · 코로나·황사 자동 차단',
      colors: { top: '#ede8ff', outer: '#7c4dff', pants: '#1f1c2e', shoes: '#5b38c9', hat: null }
    },
    {
      id: 'puppy',
      name: '강아지',
      tier: '우천 질주 · 스피드',
      icon: '',
      spriteKey: 'puppy_idle_0',
      animSkin: 'puppy',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_puppy.png?v=20261121hd175',
      auraType: 'puppy',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.15,
      scoreMult: 1.24,
      rainDashSec: 5,
      passiveName: '우천 5초 질주',
      passiveDesc: '비가 내릴 때마다 5초 동안 무적 질주합니다! 질주 중에는 장애물을 돌파하고 비 피해를 받지 않습니다.',
      desc: '빨간 스카프를 두른 활기찬 강아지 러너! 비가 내릴 때마다 5초간 신나게 무적 질주로 구간을 돌파합니다.',
      tag: '비가 내릴 때마다 5초 무적 질주',
      colors: { top: '#fff6eb', outer: '#c97b42', pants: '#e53935', shoes: '#b06430', hat: null }
    },
    {
      id: 'pengi',
      name: '펭이',
      tier: '빙판 질주 · 파괴',
      icon: '',
      spriteKey: 'pengi_idle_0',
      animSkin: 'pengi',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_pengi.png?v=20261121hd190',
      auraType: 'pengi',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.16,
      scoreMult: 1.24,
      iceSlideSmash: true,
      passiveName: '빙판 배 슬라이드',
      passiveDesc: '빙판길에서 슬라이드를 누르면 모든 날씨 효과를 무시하고 빠른 속도로 장애물을 파괴합니다!',
      desc: '파란 털모자와 목도리를 두른 씩씩한 꼬마 펭귄! 빙판길에서 슬라이드를 유지하면 날씨 영향을 받지 않고 초고속으로 장애물을 통쾌하게 부숩니다.',
      tag: '빙판길 슬라이드 시 날씨 면역 · 고속 질주 · 장애물 파괴',
      colors: { top: '#eaf8ff', outer: '#329dff', pants: '#272a45', shoes: '#ffa724', hat: null }
    },
    {
      id: 'gonnyong',
      name: '곤뇽',
      tier: '자동 폭주 · 파괴',
      icon: '',
      spriteKey: 'gonnyong_idle_0',
      animSkin: 'gonnyong',
      animFrames: 4,
      runFrames: 4,
      avatar: 'assets/chars/port_gonnyong.png?v=20261121hd281',
      auraType: 'gonnyong',
      price: 20000,
      gemPrice: 300,
      baseHp: 5,
      goldMult: 1.16,
      scoreMult: 1.24,
      autoRampageCd: 25,
      autoRampageDur: 3,
      passiveName: '공룡 폭주',
      passiveDesc: '25초마다 자동으로 발동해 3초 동안 무적 상태가 되며 모든 장애물을 파괴합니다!',
      desc: '노란 등가시를 뽐내는 용감한 꼬마 공룡! 25초마다 자동으로 공룡 폭주가 발동해 3초간 무적 상태로 모든 장애물을 통쾌하게 부숴버립니다.',
      tag: '25초마다 자동 발동 · 3초 무적 · 장애물 파괴',
      colors: { top: '#8ee03e', outer: '#ffd428', pants: '#fff1cc', shoes: '#58b322', hat: null }
    }
  ];

  // 1회용 출발 부스터
  const BOOSTERS = [
    {
      id: 'shield',
      name: '기상 보호막',
      icon: 'assets/atlas/spr_shield.png?v=20261121hd44',
      price: 80,
      desc: '첫 장애물 충돌 1회 완벽 방어 + 방어 직후 잠시 무적 유지!'
    },
    {
      id: 'boost',
      name: 'FEVER! 쾌속 출발',
      icon: 'assets/design/orb_bolt.png?v=20261121hd44',
      price: 100,
      desc: '시작 후 6.5초간 FEVER 무적 질주 + 코인 자석 자동 발동!'
    }
  ];

  // 일일 퀘스트 (매일 초기화 · 실버 상자 3개 + 최종 골드 상자 1개!)
  const DAILY_MISSIONS = [
    { id: 'daily_dist', metric: 'dist', title: '누적 2,500m 달리기', icon: '', iconKey: 'm_dist', target: 2500, unit: 'm', rewardChest: 'silver' },
    { id: 'daily_jumps', metric: 'jumps', title: '점프 90회 성공', icon: '', iconKey: 'm_jump', target: 90, unit: '회', rewardChest: 'silver' },
    { id: 'daily_dodges', metric: 'dodges', title: '장애물 55회 회피', icon: '', iconKey: 'm_dodge', target: 55, unit: '회', rewardChest: 'silver' },
    { id: 'daily_coins', metric: 'coins', title: '코인 100개 획득', icon: '', iconKey: 'coin', target: 100, unit: '개', rewardChest: 'gold' }
  ];

  // 주간 퀘스트 (매주 월요일 초기화 · 골드 상자 4개 + 고난도 다이아 상자 2개!)
  const WEEKLY_MISSIONS = [
    { id: 'weekly_consec3', metric: 'consecDays', title: '5일 연속 출석하기', icon: '', iconKey: 'm_streak', target: 5, unit: '일', rewardChest: 'gold' },
    { id: 'weekly_dist', metric: 'dist', title: '누적 45,000m 달리기', icon: '', iconKey: 'm_dist', target: 45000, unit: 'm', rewardChest: 'gold' },
    { id: 'weekly_runs', metric: 'runs', title: '생존 도전 40회 플레이', icon: '', iconKey: 'm_play', target: 40, unit: '회', rewardChest: 'gold' },
    { id: 'weekly_dodges', metric: 'dodges', title: '장애물 800회 회피', icon: '', iconKey: 'm_dodge', target: 800, unit: '회', rewardChest: 'gold' },
    { id: 'weekly_comp_wins', metric: 'compWins', title: '경쟁전 15승 달성', icon: '', iconKey: 'trophy', target: 15, unit: '승', rewardChest: 'diamond' },
    { id: 'weekly_year2', metric: 'year2Runs', title: '2년 차 이상 생존 15회', icon: '', iconKey: 'crown', target: 15, unit: '회', rewardChest: 'diamond' }
  ];

  // 스킨 등급 정의 (오직 4등급: 희귀 · 영웅 · 전설 · 신화! 마일리지 교환 가격 & 중복 골드 보상)
  const SKIN_RARITIES = {
    rare:      { id: 'rare',      name: '희귀', color: '#47c8ff', bg: '#18548a', dupGold: 300,  mileagePrice: 5 },
    epic:      { id: 'epic',      name: '영웅', color: '#d084ff', bg: '#5a238a', dupGold: 650,  mileagePrice: 20 },
    legendary: { id: 'legendary', name: '전설', color: '#ffca42', bg: '#8f5200', dupGold: 1200, mileagePrice: 70 },
    mythic:    { id: 'mythic',    name: '신화', color: '#ff3850', bg: '#7d081c', dupGold: 2500, mileagePrice: 300 }
  };
  const SKIN_RARITY_ORDER = ['mythic', 'legendary', 'epic', 'rare'];

  // 스킨 전용 뽑기 & 인게임 상자 드랍 설정 (중복 획득 시에만 1 마일리지 적립!)
  const SKIN_GACHA = {
    gemCostPerPull: 200,
    mileagePerPull: 0,
    dupMileageBonus: 1,
    rates: { rare: 74.7, epic: 20, legendary: 5, mythic: 0.3 },
    runChestDropWeights: { wood: 56, silver: 27, gold: 13, diamond: 4 }
  };

  // 38종 수집형 스킨 (희귀 32종 · 전설 3종: 썬더, 프로스트 레이서, 크리스탈 헌터 · 신화 3종: 화이트 냥이 후드, 명계의 군주 하데스, 얼음황제!)
  const SKINS = [
    // 희귀 (32) — 의상·비늘 색상만 변경(피부·배·눈·입·외곽선 원본 유지!)
    { id: 'mint_rain',        name: '민트 우비',       rarity: 'rare', charId: 'umbrella_master', filter: 'none', customAvatar: 'assets/chars/skin_port_mint_rain.png?v=20261121hd192',        outfitColor: { mode: 'yellow',  h: 158, s: 0.76, lm: 1.02 }, glow: '#5ef5c8', trail: ['#5ef5c8', '#ffffff'] },
    { id: 'coral_rain',       name: '코랄 우비',       rarity: 'rare', charId: 'umbrella_master', filter: 'none', customAvatar: 'assets/chars/skin_port_coral_rain.png?v=20261121hd192',       outfitColor: { mode: 'yellow',  h: 12,  s: 0.88, lm: 0.96 }, glow: '#ff8a6b', trail: ['#ff8a6b', '#ffe0b5'] },
    { id: 'teal_pad',         name: '청록 패딩',       rarity: 'rare', charId: 'long_padding',    filter: 'none', customAvatar: 'assets/chars/skin_port_teal_pad.png?v=20261121hd193',         outfitColor: { mode: 'yellow',  h: 174, s: 0.78, lm: 0.96 }, glow: '#4ce0d2', trail: ['#4ce0d2', '#c8fff9'] },
    { id: 'jade_hanbok',      name: '비취 한복',       rarity: 'rare', charId: 'short_sleeve',    filter: 'none', customAvatar: 'assets/chars/skin_port_jade_hanbok.png?v=20261121hd192',      outfitColor: { mode: 'blue',    h: 156, s: 0.72, lm: 1.02 }, glow: '#78ebb4', trail: ['#78ebb4', '#e0fff0'] },
    { id: 'pine_santa',       name: '숲속 산타',       rarity: 'rare', charId: 'fashionista',     filter: 'none', customAvatar: 'assets/chars/skin_port_pine_santa.png?v=20261121hd193',       outfitColor: { mode: 'red',     h: 136, s: 0.72, lm: 0.96 }, glow: '#5cd67d', trail: ['#5cd67d', '#ffe86b'] },
    { id: 'cherry_rain',      name: '벚꽃 우비',       rarity: 'rare', charId: 'umbrella_master', filter: 'none', customAvatar: 'assets/chars/skin_port_cherry_rain.png?v=20261121hd192',      outfitColor: { mode: 'yellow',  h: 332, s: 0.84, lm: 1.05 }, glow: '#ff8ec7', trail: ['#ff8ec7', '#ffe6f2'] },
    { id: 'crimson_pad',      name: '크림슨 패딩',     rarity: 'rare', charId: 'long_padding',    filter: 'none', customAvatar: 'assets/chars/skin_port_crimson_pad.png?v=20261121hd193',      outfitColor: { mode: 'yellow',  h: 350, s: 0.86, lm: 0.92 }, glow: '#ff5e78', trail: ['#ff5e78', '#ffd1d9'] },
    { id: 'royal_hanbok',     name: '어사 한복',       rarity: 'rare', charId: 'short_sleeve',    filter: 'none', customAvatar: 'assets/chars/skin_port_royal_hanbok.png?v=20261121hd192',     outfitColor: { mode: 'blue',    h: 40,  s: 0.88, lm: 1.06 }, glow: '#ffd659', trail: ['#ffd659', '#ff9944'] },
    { id: 'aurora_skier',     name: '오로라 스키어',   rarity: 'rare', charId: 'iced_americano',  filter: 'none', customAvatar: 'assets/chars/skin_port_aurora_skier.png?v=20261121hd193',     outfitColor: { mode: 'blue',    h: 162, s: 0.76, lm: 1.04 }, glow: '#6bffd8', trail: ['#6bffd8', '#78aaff'] },
    { id: 'gold_santa',       name: '황금 산타',       rarity: 'rare', charId: 'fashionista',     filter: 'none', customAvatar: 'assets/chars/skin_port_gold_santa.png?v=20261121hd193',       outfitColor: { mode: 'red',     h: 44,  s: 0.92, lm: 1.14 }, glow: '#ffdf4d', trail: ['#ffdf4d', '#ffffff'] },
    { id: 'thunder_rain',     name: '뇌우 폭풍 우비',  rarity: 'rare', charId: 'umbrella_master', filter: 'none', customAvatar: 'assets/chars/skin_port_thunder_rain.png?v=20261121hd192',     outfitColor: { mode: 'yellow',  h: 215, s: 0.86, lm: 0.90 }, glow: '#78c4ff', trail: ['#78c4ff', '#ffe959'] },
    { id: 'glacier_pad',      name: '빙하 수호대원',   rarity: 'rare', charId: 'long_padding',    filter: 'none', customAvatar: 'assets/chars/skin_port_glacier_pad.png?v=20261121hd193',      outfitColor: { mode: 'yellow',  h: 198, s: 0.84, lm: 1.02 }, glow: '#8cf4ff', trail: ['#8cf4ff', '#ffffff'] },
    { id: 'eclipse_hanbok',   name: '월식 선비',       rarity: 'rare', charId: 'short_sleeve',    filter: 'none', customAvatar: 'assets/chars/skin_port_eclipse_hanbok.png?v=20261121hd192',   outfitColor: { mode: 'blue',    h: 274, s: 0.74, lm: 0.96 }, glow: '#c87aff', trail: ['#c87aff', '#75d8ff'] },
    { id: 'cyber_skier',      name: '사이버 스키어',   rarity: 'rare', charId: 'iced_americano',  filter: 'none', customAvatar: 'assets/chars/skin_port_cyber_skier.png?v=20261121hd193',      outfitColor: { mode: 'blue',    h: 316, s: 0.84, lm: 1.04 }, glow: '#ff6be6', trail: ['#ff6be6', '#5ef2ff'] },
    { id: 'solar_rain',       name: '태양신 우비',     rarity: 'rare', charId: 'umbrella_master', filter: 'none', customAvatar: 'assets/chars/skin_port_solar_rain.png?v=20261121hd192',       outfitColor: { mode: 'yellow',  h: 26,  s: 0.96, lm: 0.96 }, glow: '#ffbb29', trail: ['#fff078', '#ff7b29'] },
    { id: 'phoenix_pad',      name: '불사조 패딩',     rarity: 'rare', charId: 'long_padding',    filter: 'none', customAvatar: 'assets/chars/skin_port_phoenix_pad.png?v=20261121hd193',      outfitColor: { mode: 'yellow',  h: 18,  s: 0.94, lm: 0.96 }, glow: '#ff6b2b', trail: ['#ff6b2b', '#ffe852'] },
    { id: 'dragon_hanbok',    name: '청룡 도령',       rarity: 'rare', charId: 'short_sleeve',    filter: 'none', customAvatar: 'assets/chars/skin_port_dragon_hanbok.png?v=20261121hd192',    outfitColor: { mode: 'blue',    h: 186, s: 0.86, lm: 1.04 }, glow: '#38e8ff', trail: ['#38e8ff', '#ffe259'] },
    { id: 'frost_santa',      name: '겨울왕국 산타',   rarity: 'rare', charId: 'fashionista',     filter: 'none', customAvatar: 'assets/chars/skin_port_frost_santa.png?v=20261121hd193',      outfitColor: { mode: 'red',     h: 202, s: 0.86, lm: 1.10 }, glow: '#75e6ff', trail: ['#75e6ff', '#ffffff'] },
    { id: 'mythic_typhoon',   name: '태풍의 지배자',   rarity: 'rare', charId: 'umbrella_master', filter: 'none', customAvatar: 'assets/chars/skin_port_mythic_typhoon.png?v=20261121hd192',   outfitColor: { mode: 'yellow',  h: 292, s: 0.80, lm: 0.92 }, glow: '#ff52b8', trail: ['#ff52b8', '#5ef5ff', '#ffe859'] },
    { id: 'mythic_celestial', name: '천상의 기상술사', rarity: 'rare', charId: 'iced_americano',  filter: 'none', customAvatar: 'assets/chars/skin_port_mythic_celestial.png?v=20261121hd193', outfitColor: { mode: 'blue',    h: 268, s: 0.78, lm: 1.06 }, glow: '#c96bff', trail: ['#c96bff', '#ffe866', '#66f2ff'] },
    { id: 'cobalt_maskman',   name: '코발트 마기꾼',   rarity: 'rare', charId: 'mask_master',     filter: 'none', customAvatar: 'assets/chars/skin_port_cobalt_maskman.png?v=20261121hd206',   outfitColor: { mode: 'maskman_outfit', h: 214, s: 0.72, lm: 1.48 }, glow: '#4da6ff', trail: ['#4da6ff', '#d6ecff'] },
    { id: 'crimson_maskman',  name: '크림슨 마기꾼',   rarity: 'rare', charId: 'mask_master',     filter: 'none', customAvatar: 'assets/chars/skin_port_crimson_maskman.png?v=20261121hd206',  outfitColor: { mode: 'maskman_outfit', h: 354, s: 0.76, lm: 1.44 }, glow: '#ff5268', trail: ['#ff5268', '#ffd6dc'] },
    { id: 'emerald_maskman',  name: '에메랄드 마기꾼', rarity: 'rare', charId: 'mask_master',     filter: 'none', customAvatar: 'assets/chars/skin_port_emerald_maskman.png?v=20261121hd206',  outfitColor: { mode: 'maskman_outfit', h: 152, s: 0.68, lm: 1.42 }, glow: '#47e89c', trail: ['#47e89c', '#d8ffec'] },
    { id: 'sky_puppy',        name: '하늘 스카프 강아지',   rarity: 'rare', charId: 'puppy', filter: 'none', customAvatar: 'assets/chars/skin_port_sky_puppy.png?v=20261121hd206',      outfitColor: { mode: 'scarf', h: 198, s: 0.88, lm: 1.02 }, glow: '#4cd8ff', trail: ['#4cd8ff', '#ffffff'] },
    { id: 'mint_puppy',       name: '민트 스카프 강아지',   rarity: 'rare', charId: 'puppy', filter: 'none', customAvatar: 'assets/chars/skin_port_mint_puppy.png?v=20261121hd206',     outfitColor: { mode: 'scarf', h: 156, s: 0.78, lm: 0.98 }, glow: '#4cf0a8', trail: ['#4cf0a8', '#e0fff2'] },
    { id: 'lavender_puppy',   name: '라벤더 스카프 강아지', rarity: 'rare', charId: 'puppy', filter: 'none', customAvatar: 'assets/chars/skin_port_lavender_puppy.png?v=20261121hd206', outfitColor: { mode: 'scarf', h: 274, s: 0.76, lm: 1.06 }, glow: '#c27dff', trail: ['#c27dff', '#f2e0ff'] },
    { id: 'berry_pengi',      name: '딸기 모자 펭이',  rarity: 'rare', charId: 'pengi', filter: 'none', customAvatar: 'assets/chars/skin_port_berry_pengi.png?v=20261121hd206', outfitColor: { mode: 'pengi_gear', h: 344, s: 0.86, lm: 0.96 }, glow: '#ff6e9c', trail: ['#ff6e9c', '#ffe3ec'] },
    { id: 'mint_pengi',       name: '민트 모자 펭이',  rarity: 'rare', charId: 'pengi', filter: 'none', customAvatar: 'assets/chars/skin_port_mint_pengi.png?v=20261121hd206',  outfitColor: { mode: 'pengi_gear', h: 158, s: 0.78, lm: 0.96 }, glow: '#52f0b8', trail: ['#52f0b8', '#e0fff4'] },
    { id: 'sunny_pengi',      name: '레몬 모자 펭이',  rarity: 'rare', charId: 'pengi', filter: 'none', customAvatar: 'assets/chars/skin_port_sunny_pengi.png?v=20261121hd206', outfitColor: { mode: 'pengi_gear', h: 44,  s: 0.94, lm: 0.98 }, glow: '#ffd84d', trail: ['#ffd84d', '#fff8d6'] },
    { id: 'flame_gonnyong',   name: '파이어 곤뇽',     rarity: 'rare', charId: 'gonnyong', filter: 'none', customAvatar: 'assets/chars/skin_port_flame_gonnyong.png?v=20261121hd282', outfitColor: { mode: 'gonnyong_dino', h: 6,   s: 0.84, lm: 0.96, spikeH: 48,  spikeS: 0.98, spikeLm: 1.04 }, glow: '#ff5d47', trail: ['#ff5d47', '#ffe04d'] },
    { id: 'aqua_gonnyong',    name: '아쿠아 곤뇽',     rarity: 'rare', charId: 'gonnyong', filter: 'none', customAvatar: 'assets/chars/skin_port_aqua_gonnyong.png?v=20261121hd282',  outfitColor: { mode: 'gonnyong_dino', h: 204, s: 0.84, lm: 1.00, spikeH: 172, spikeS: 0.90, spikeLm: 1.02 }, glow: '#4cd8ff', trail: ['#4cd8ff', '#a8fff0'] },
    { id: 'berry_gonnyong',   name: '베리 곤뇽',       rarity: 'rare', charId: 'gonnyong', filter: 'none', customAvatar: 'assets/chars/skin_port_berry_gonnyong.png?v=20261121hd282', outfitColor: { mode: 'gonnyong_dino', h: 276, s: 0.74, lm: 1.02, spikeH: 334, spikeS: 0.88, spikeLm: 1.06 }, glow: '#c975ff', trail: ['#c975ff', '#ff9cd6'] },
    // 클랜 전용 스킨 (클랜 상점 클랜 포인트 구매 전용 · 뽑기/상자/마일리지 교환 풀 제외!)
    // recolorAvatar: 기본 초상화를 outfitColor로 실시간 재색상 (실패 시 customAvatar 폴백)
    { id: 'cs_skin_storm_knight', name: '폭풍 기사단 우비 소년', rarity: 'rare', charId: 'umbrella_master', clanExclusive: true, recolorAvatar: true, filter: 'none', customAvatar: 'assets/chars/skin_port_thunder_rain.png?v=20261121hd192', outfitColor: { mode: 'yellow', h: 236, s: 0.70, lm: 0.82 }, glow: '#7c8cff', trail: ['#7c8cff', '#4ef2ff'], desc: '클랜 상점 전용! 폭풍 기사단의 짙은 남색 우비.' },
    { id: 'cs_skin_aurora_guard', name: '오로라 수호자', rarity: 'rare', charId: 'iced_americano', clanExclusive: true, recolorAvatar: true, filter: 'none', customAvatar: 'assets/chars/skin_port_aurora_skier.png?v=20261121hd193', outfitColor: { mode: 'blue', h: 176, s: 0.84, lm: 1.10 }, glow: '#5ef7c8', trail: ['#5ef7c8', '#9d8cff'], desc: '클랜 상점 전용! 극지의 오로라를 두른 수호자 스키복.' },
    // 전설 스페셜 스킨 (스킨 뽑기 5% · 다이아 상자 5% · 마일리지 70 교환!)
    {
      id: 'thunder_legendary',
      name: '썬더',
      rarity: 'legendary',
      charId: 'short_sleeve',
      filter: 'none',
      customAnimSkin: 'thunder',
      customAnimFrames: 4,
      customRunFrames: 8,
      customAvatar: 'assets/chars/port_thunder.png?v=20261121hd156',
      glow: '#ffca42',
      trail: ['#ffe857', '#ff9d14', '#ffffff'],
      desc: '8프레임 전용 풀애니메이션(달리기·점프·슬라이드) & 황금 번개 망토 전설 스킨!'
    },
    {
      id: 'cyber_cyan_legendary',
      name: '프로스트 레이서',
      rarity: 'legendary',
      charId: 'iced_americano',
      filter: 'none',
      customAnimSkin: 'cyber_cyan',
      customAnimFrames: 4,
      customRunFrames: 4,
      customAvatar: 'assets/chars/port_cyber_cyan.png?v=20261121hd196',
      glow: '#38e8ff',
      trail: ['#47ecff', '#1e90ff', '#ffffff'],
      desc: '전용 4프레임 풀애니메이션(달리기·점프·슬라이드) & 눈꽃 이어머프·고글 설원 질주 전설 스킨!'
    },
    {
      id: 'cyber_violet_legendary',
      name: '크리스탈 헌터',
      rarity: 'legendary',
      charId: 'long_padding',
      filter: 'none',
      customAnimSkin: 'cyber_violet',
      customAnimFrames: 4,
      customRunFrames: 4,
      customAvatar: 'assets/chars/port_cyber_violet.png?v=20261121hd195',
      glow: '#c975ff',
      trail: ['#d98cff', '#8e38ff', '#ffffff'],
      desc: '전용 4프레임 풀애니메이션(달리기·점프·슬라이드) & 보랏빛 수정 고글·망토 전설 스킨!'
    },
    // 신화 스페셜 스킨 (스킨 뽑기 · 마일리지 300 교환!)
    {
      id: 'catgirl_hoodie',
      name: '화이트 냥이 후드',
      rarity: 'mythic',
      charId: 'umbrella_master',
      filter: 'none',
      customAnimSkin: 'catgirl',
      customAnimFrames: 4,
      customRunFrames: 4,
      customAvatar: 'assets/chars/port_catgirl.png?v=20261121hd194',
      customUmbrella: 'catgirl_umbrella',
      customMask: 'catgirl_mask',
      customShieldVfx: 'catgirl_shield',
      customShieldOver: true,
      customBoosterPrefix: 'catgirl_booster',
      customBoosterFrames: 4,
      customAuraPrefix: 'catgirl_aura',
      customAuraFrames: 6,
      glow: '#ff96dc',
      trail: ['#ff96dc', '#ffffff', '#ffc4ee'],
      desc: '전용 핑크 냥이 오라 · 고양이 귀 우산 & 마스크 · 무지개 방울 보호막 · 4프레임 발바닥 혜성 부스터!'
    },
    {
      id: 'hades_mythic',
      name: '명계의 군주 하데스',
      rarity: 'mythic',
      charId: 'umbrella_master',
      filter: 'none',
      customAnimSkin: 'hades',
      customAnimFrames: 4,
      customRunFrames: 4,
      customAvatar: 'assets/chars/port_hades.png?v=20261121hd195',
      customUmbrella: 'hades_umbrella',
      customMask: 'hades_mask',
      customShieldPrefix: 'hades_shield',
      customShieldFrames: 6,
      customBoosterPrefix: 'hades_booster',
      customBoosterFrames: 12,
      customAuraPrefix: 'hades_aura',
      customAuraFrames: 6,
      glow: '#a84cff',
      trail: ['#a84cff', '#d28eff', '#6f2dff'],
      desc: '뒤에서 은은하게 빛나는 명계 오라 · 전용 보라 우산 & 마스크 · 6프레임 보호막 · 12프레임 불꽃 부스터!'
    },
    // 신화 시즌패스 전용 스킨 (시즌 1 골드 패스 80티어 최종 보상 · 산타복 전용!)
    {
      id: 'ice_emperor_mythic',
      name: '얼음황제',
      rarity: 'mythic',
      charId: 'fashionista',
      seasonExclusive: true,
      passSeasonId: 's1',
      filter: 'none',
      customAnimSkin: 'ice_emperor',
      customAnimFrames: 4,
      customRunFrames: 4,
      customAvatar: 'assets/chars/port_ice_emperor.png?v=20261121hd196',
      customUmbrella: 'ice_emperor_umbrella',
      customMask: 'ice_emperor_mask',
      customShieldVfx: 'ice_emperor_shield',
      customBoosterPrefix: 'ice_emperor_booster',
      customBoosterFrames: 4,
      customAuraPrefix: 'ice_emperor_aura',
      customAuraFrames: 6,
      glow: '#62d4ff',
      trail: ['#8ef2ff', '#7a6bff', '#ffffff'],
      desc: '시즌 1 골드 패스 80티어 최종 보상 신화 스킨! 시즌 기간에는 골드 패스로만 획득 · 시즌 종료 후 스킨 뽑기에 출시 · 전용 눈꽃 우산 & 마스크 · 빙결 구체 보호막 · 혜성 부스터!'
    }
  ];

  // 4종 상자 정의 (나무·실버: 골드 구매 | 골드 40보석 · 다이아 100보석 | 뽑기권 교환 비율 포함!)
  const CHESTS = {
    wood: {
      id: 'wood',
      name: '나무 상자',
      icon: 'assets/chests/chest_wood_0.png',
      accent: '#e09a42',
      glow: 'rgba(255, 198, 92, 0.55)',
      source: '달리기 중 획득 · 400m+ 일일 최대 3회 · 출석 · 상점',
      shopGold: 500,
      shopGems: null,
      ticketCost: 15,
      goldRange: [60, 140],
      gemRange: [1, 1],
      ppRange: [8, 18],
      rates: { gold: 76, rare: 23, epic: 0.5, legendary: 0, mythic: 0, diamond: 0.5 }
    },
    silver: {
      id: 'silver',
      name: '실버 상자',
      icon: 'assets/chests/chest_silver_0.png',
      accent: '#82c8ff',
      glow: 'rgba(112, 206, 255, 0.6)',
      source: '달리기 중 획득 · 일일 퀘스트 · 연속 출석 · 상점',
      shopGold: 1000,
      shopGems: null,
      ticketCost: 10,
      goldRange: [140, 280],
      gemRange: [1, 2],
      ppRange: [20, 40],
      rates: { gold: 66.5, rare: 30, epic: 1.5, legendary: 0, mythic: 0, diamond: 2 }
    },
    gold: {
      id: 'gold',
      name: '골드 상자',
      icon: 'assets/chests/chest_gold_0.png',
      accent: '#ffd845',
      glow: 'rgba(255, 214, 62, 0.72)',
      source: '달리기 중 획득 · 퀘스트 · 보석 상점(40 보석)',
      shopGold: null,
      shopGems: 40,
      ticketCost: 5,
      goldRange: [280, 560],
      gemRange: [2, 5],
      ppRange: [45, 85],
      rates: { gold: 54.5, rare: 30, epic: 10, legendary: 0.5, mythic: 0, diamond: 5 }
    },
    diamond: {
      id: 'diamond',
      name: '다이아 상자',
      icon: 'assets/chests/chest_diamond_0.png',
      accent: '#78e6ff',
      glow: 'rgba(148, 128, 255, 0.78)',
      source: '달리기 중 희귀 등장 · 주간 고난도 퀘스트 · 7일 출석 · 보석 상점(100 보석)',
      shopGold: null,
      shopGems: 100,
      ticketCost: 2,
      goldRange: [600, 1150],
      gemRange: [5, 10],
      ppRange: [95, 175],
      rates: { gold: 40, rare: 25, epic: 20, legendary: 5, mythic: 0, diamond: 10 }
    }
  };
  const CHEST_ORDER = ['wood', 'silver', 'gold', 'diamond'];

  // 7일 연속 출석 보상 (나무 → 실버 → 골드 → 7일차 다이아 상자!)
  const ATTENDANCE_REWARDS = [
    { day: 1, label: '나무 상자', chest: 'wood', gold: 0, gems: 0, booster: null },
    { day: 2, label: '실버 상자', chest: 'silver', gold: 0, gems: 0, booster: null },
    { day: 3, label: '나무 상자 + 80G', chest: 'wood', gold: 80, gems: 0, booster: null },
    { day: 4, label: '실버 상자', chest: 'silver', gold: 0, gems: 0, booster: null },
    { day: 5, label: '실버 상자 + 150G', chest: 'silver', gold: 150, gems: 0, booster: null },
    { day: 6, label: '골드 상자 + 보석 2개', chest: 'gold', gold: 0, gems: 2, booster: null },
    { day: 7, label: '다이아 상자', chest: 'diamond', gold: 0, gems: 0, booster: null }
  ];

  // 장기 마스터리 업적 시스템 (총 69종 · 전 업적 보석 지급 · 균형 경제 적용)
  const ACHIEVEMENTS = [
    // 기존 마스터리 업적 17종
    { id: 'ach_dist_30k',       tier: 'normal',  icon: '', iconKey: 'm_dist',   title: '장거리 주자 I',       desc: '누적 30,000m 달리기',                            metric: 'totalDistanceEver',     target: 30000,   rewardGems: 8 },
    { id: 'ach_dist_150k',      tier: 'hard',    icon: '', iconKey: 'm_dist',   title: '장거리 주자 II',      desc: '누적 150,000m 달리기',                           metric: 'totalDistanceEver',     target: 150000,  rewardGems: 18 },
    { id: 'ach_dist_500k',      tier: 'extreme', icon: '', iconKey: 'crown',    title: '지구 반 바퀴',        desc: '누적 500,000m 달리기',                           metric: 'totalDistanceEver',     target: 500000,  rewardGems: 35 },
    { id: 'ach_best_dist_5k',   tier: 'hard',    icon: '', iconKey: 'm_dist',   title: '극한 마라토너 I',     desc: '단일 주행 5,000m 돌파',                          metric: 'bestDistanceM',         target: 5000,    rewardGems: 25 },
    { id: 'ach_score_30k',      tier: 'normal',  icon: '', iconKey: 'm_play',   title: '하이 스코어러',       desc: '단일 최고 점수 30,000점 돌파',                   metric: 'bestScore',             target: 30000,   rewardGems: 12 },
    { id: 'ach_score_80k',      tier: 'hard',    icon: '', iconKey: 'crown',    title: '날씨의 지배자',       desc: '단일 최고 점수 80,000점 돌파',                   metric: 'bestScore',             target: 80000,   rewardGems: 30 },
    { id: 'ach_year_5',         tier: 'hard',    icon: '', iconKey: 'crown',    title: '오계절 초월자',       desc: '단일 주행 5년 차 이상 생존',                     metric: 'bestYear',              target: 5,       rewardGems: 22 },
    { id: 'ach_plays_100',      tier: 'normal',  icon: '', iconKey: 'm_play',   title: '베테랑 러너',         desc: '누적 100판 플레이',                              metric: 'playCount',             target: 100,     rewardGems: 10 },
    { id: 'ach_plays_500',      tier: 'hard',    icon: '', iconKey: 'crown',    title: '백전노장',            desc: '누적 500판 플레이',                              metric: 'playCount',             target: 500,     rewardGems: 28 },
    { id: 'ach_dodges_3000',    tier: 'normal',  icon: '', iconKey: 'm_dodge',  title: '회피의 화신 I',       desc: '누적 장애물 3,000회 회피',                       metric: 'totalDodgesEver',       target: 3000,    rewardGems: 15 },
    { id: 'ach_combo_50',       tier: 'hard',    icon: '', iconKey: 'm_dodge',  title: '무결점 반사신경 I',   desc: '장애물 50연속 회피 성공',                        metric: 'maxDodgeComboEver',     target: 50,      rewardGems: 22 },
    { id: 'ach_coins_10k',      tier: 'normal',  icon: '', iconKey: 'crown',    title: '황금 재벌 I',         desc: '누적 코인 10,000개 수집',                        metric: 'totalCoinsEver',        target: 10000,   rewardGems: 12 },
    { id: 'ach_comp_wins_30',   tier: 'hard',    icon: '', iconKey: 'trophy',   title: '경쟁전 승부사',       desc: '경쟁전 누적 30승 달성',                          metric: 'compWins',              target: 30,      rewardGems: 18 },
    { id: 'ach_comp_wins_150',  tier: 'extreme', icon: '', iconKey: 'trophy',   title: '트로피 정복자 I',     desc: '경쟁전 누적 150승 달성',                         metric: 'compWins',              target: 150,     rewardGems: 45 },
    { id: 'ach_att_30',         tier: 'hard',    icon: '', iconKey: 'm_streak', title: '개근의 전설 I',       desc: '누적 30일 출석 달성',                            metric: 'totalAttendanceDays',   target: 30,      rewardGems: 22 },
    { id: 'ach_chars_all',      tier: 'hard',    icon: '', iconKey: 'crown',    title: 'K-날씨 컬렉터',       desc: '캐릭터 7종 이상 수집',                           metric: 'unlockedCount',         target: 7,       rewardGems: 32 },
    { id: 'ach_skins_15',       tier: 'hard',    icon: '', iconKey: 'crown',    title: 'K-패셔니스타',        desc: '스킨 15종 이상 수집',                            metric: 'unlockedSkinCount',     target: 15,      rewardGems: 30 },

    // 신규 고난도 업적 52종 — 1. 초장거리 · 극한 마라톤 (5)
    { id: 'ach_best_dist_8k',   tier: 'hard',    icon: '', iconKey: 'm_dist',   title: '극한 마라토너 II',    desc: '단일 주행 8,000m 돌파',                          metric: 'bestDistanceM',         target: 8000,    rewardGems: 38 },
    { id: 'ach_best_dist_15k',  tier: 'extreme', icon: '', iconKey: 'm_dist',   title: '한반도 종주자',       desc: '단일 주행 15,000m 돌파',                         metric: 'bestDistanceM',         target: 15000,   rewardGems: 68 },
    { id: 'ach_best_dist_25k',  tier: 'mythic',  icon: '', iconKey: 'crown',    title: '끝없는 지평선',       desc: '단일 주행 25,000m 돌파',                         metric: 'bestDistanceM',         target: 25000,   rewardGems: 105 },
    { id: 'ach_dist_1m',        tier: 'extreme', icon: '', iconKey: 'm_dist',   title: '백만 미터 돌파',      desc: '누적 1,000,000m 달리기',                         metric: 'totalDistanceEver',     target: 1000000, rewardGems: 65 },
    { id: 'ach_dist_3m',        tier: 'mythic',  icon: '', iconKey: 'crown',    title: '성층권 질주자',       desc: '누적 3,000,000m 달리기',                         metric: 'totalDistanceEver',     target: 3000000, rewardGems: 110 },

    // 2. 초고득점 · 극한 장기 생존 (6)
    { id: 'ach_score_150k',     tier: 'hard',    icon: '', iconKey: 'crown',    title: '기상 레전드',         desc: '단일 최고 점수 150,000점 돌파',                  metric: 'bestScore',             target: 150000,  rewardGems: 40 },
    { id: 'ach_score_300k',     tier: 'extreme', icon: '', iconKey: 'crown',    title: '하늘의 화신',         desc: '단일 최고 점수 300,000점 돌파',                  metric: 'bestScore',             target: 300000,  rewardGems: 72 },
    { id: 'ach_score_500k',     tier: 'mythic',  icon: '', iconKey: 'gem',      title: '날씨의 신화',         desc: '단일 최고 점수 500,000점 돌파',                  metric: 'bestScore',             target: 500000,  rewardGems: 115 },
    { id: 'ach_year_8',         tier: 'hard',    icon: '', iconKey: 'm_play',   title: '팔년 생존가',         desc: '단일 주행 8년 차 이상 생존',                     metric: 'bestYear',              target: 8,       rewardGems: 35 },
    { id: 'ach_year_12',        tier: 'extreme', icon: '', iconKey: 'crown',    title: '십이지 정복자',       desc: '단일 주행 12년 차 이상 생존',                    metric: 'bestYear',              target: 12,      rewardGems: 62 },
    { id: 'ach_year_20',        tier: 'mythic',  icon: '', iconKey: 'gem',      title: '영겁의 생존자',       desc: '단일 주행 20년 차 이상 생존',                    metric: 'bestYear',              target: 20,      rewardGems: 105 },

    // 3. 노히트 무피격 극한 생존 (4)
    { id: 'ach_nohit_1k',       tier: 'hard',    icon: '', iconKey: 'heart',    title: '무결점 주행 I',       desc: '피격 0회(노히트) 상태로 1,000m 돌파',            metric: 'bestNoHitDistM',        target: 1000,    rewardGems: 20 },
    { id: 'ach_nohit_2k5',      tier: 'hard',    icon: '', iconKey: 'heart',    title: '무결점 주행 II',      desc: '피격 0회(노히트) 상태로 2,500m 돌파',            metric: 'bestNoHitDistM',        target: 2500,    rewardGems: 38 },
    { id: 'ach_nohit_5k',       tier: 'extreme', icon: '', iconKey: 'heart',    title: '철벽의 유령',         desc: '피격 0회(노히트) 상태로 5,000m 돌파',            metric: 'bestNoHitDistM',        target: 5000,    rewardGems: 72 },
    { id: 'ach_nohit_10k',      tier: 'mythic',  icon: '', iconKey: 'gem',      title: '완벽한 불사신',       desc: '피격 0회(노히트) 상태로 10,000m 돌파',           metric: 'bestNoHitDistM',        target: 10000,   rewardGems: 120 },

    // 4. 신의 반사신경 · 연속 회피 & 누적 회피 (6)
    { id: 'ach_combo_100',      tier: 'hard',    icon: '', iconKey: 'm_dodge',  title: '무결점 반사신경 II',  desc: '장애물 100연속 회피 성공',                       metric: 'maxDodgeComboEver',     target: 100,     rewardGems: 36 },
    { id: 'ach_combo_200',      tier: 'extreme', icon: '', iconKey: 'm_dodge',  title: '초감각 회피마스터',   desc: '장애물 200연속 회피 성공',                       metric: 'maxDodgeComboEver',     target: 200,     rewardGems: 68 },
    { id: 'ach_combo_350',      tier: 'mythic',  icon: '', iconKey: 'gem',      title: '시간을 읽는 자',      desc: '장애물 350연속 회피 성공',                       metric: 'maxDodgeComboEver',     target: 350,     rewardGems: 105 },
    { id: 'ach_dodges_15k',     tier: 'hard',    icon: '', iconKey: 'm_dodge',  title: '회피의 화신 II',      desc: '누적 장애물 15,000회 회피',                      metric: 'totalDodgesEver',       target: 15000,   rewardGems: 30 },
    { id: 'ach_dodges_50k',     tier: 'extreme', icon: '', iconKey: 'm_dodge',  title: '바람의 그림자',       desc: '누적 장애물 50,000회 회피',                      metric: 'totalDodgesEver',       target: 50000,   rewardGems: 62 },
    { id: 'ach_dodges_150k',    tier: 'mythic',  icon: '', iconKey: 'crown',    title: '만물 회피의 경지',    desc: '누적 장애물 150,000회 회피',                     metric: 'totalDodgesEver',       target: 150000,  rewardGems: 100 },

    // 5. 악천후 카운터 · 패링 · 피버 마스터 (6)
    { id: 'ach_covid_50',       tier: 'hard',    icon: '', iconKey: 'mask',     title: '방역 수호자 I',       desc: '코로나 바이러스 누적 50회 차단 또는 격파',       metric: 'totalCovidBlocksEver',  target: 50,      rewardGems: 20 },
    { id: 'ach_covid_250',      tier: 'extreme', icon: '', iconKey: 'mask',     title: '방역 수호자 II',      desc: '코로나 바이러스 누적 250회 차단 또는 격파',      metric: 'totalCovidBlocksEver',  target: 250,     rewardGems: 52 },
    { id: 'ach_hail_100',       tier: 'hard',    icon: '', iconKey: 'umbrella', title: '우박 방패장인 I',     desc: '겨울 우박 누적 100회 방어 또는 격파',            metric: 'totalHailBlocksEver',   target: 100,     rewardGems: 22 },
    { id: 'ach_hail_500',       tier: 'extreme', icon: '', iconKey: 'umbrella', title: '우박 방패장인 II',    desc: '겨울 우박 누적 500회 방어 또는 격파',            metric: 'totalHailBlocksEver',   target: 500,     rewardGems: 58 },
    { id: 'ach_fever_100',      tier: 'hard',    icon: '', iconKey: 'm_fever',  title: '피버 폭주기관차 I',   desc: '피버 모드 누적 100회 발동',                      metric: 'totalFeverEver',        target: 100,     rewardGems: 24 },
    { id: 'ach_fever_500',      tier: 'extreme', icon: '', iconKey: 'm_fever',  title: '피버 폭주기관차 II',  desc: '피버 모드 누적 500회 발동',                      metric: 'totalFeverEver',        target: 500,     rewardGems: 62 },

    // 6. 파괴 · 점프 · 단일 코인 폭식 (6)
    { id: 'ach_smash_200',      tier: 'hard',    icon: '', iconKey: 'm_fever',  title: '장애물 분쇄자 I',     desc: '피버·질주·빙판 슬라이드로 장애물 200개 파괴',    metric: 'totalSmashedEver',      target: 200,     rewardGems: 22 },
    { id: 'ach_smash_1000',     tier: 'extreme', icon: '', iconKey: 'm_fever',  title: '장애물 분쇄자 II',    desc: '피버·질주·빙판 슬라이드로 장애물 1,000개 파괴',  metric: 'totalSmashedEver',      target: 1000,    rewardGems: 58 },
    { id: 'ach_jumps_10k',      tier: 'hard',    icon: '', iconKey: 'm_jump',   title: '하늘 도약가 I',       desc: '누적 점프 10,000회 달성',                        metric: 'totalJumpsEver',        target: 10000,   rewardGems: 20 },
    { id: 'ach_jumps_50k',      tier: 'extreme', icon: '', iconKey: 'm_jump',   title: '하늘 도약가 II',      desc: '누적 점프 50,000회 달성',                        metric: 'totalJumpsEver',        target: 50000,   rewardGems: 54 },
    { id: 'ach_single_coins_300', tier: 'hard',  icon: '', iconKey: 'crown',    title: '황금 사냥꾼 I',       desc: '단일 주행 코인 300개 이상 수집',                 metric: 'bestSingleCoins',       target: 300,     rewardGems: 25 },
    { id: 'ach_single_coins_700', tier: 'extreme', icon: '', iconKey: 'crown',  title: '황금 사냥꾼 II',      desc: '단일 주행 코인 700개 이상 수집',                 metric: 'bestSingleCoins',       target: 700,     rewardGems: 64 },

    // 7. 재벌 & 천판 돌파 지구력 (4)
    { id: 'ach_coins_50k',      tier: 'hard',    icon: '', iconKey: 'crown',    title: '황금 재벌 II',        desc: '누적 코인 50,000개 수집',                        metric: 'totalCoinsEver',        target: 50000,   rewardGems: 32 },
    { id: 'ach_coins_200k',     tier: 'extreme', icon: '', iconKey: 'gem',      title: '억만장자 러너',       desc: '누적 코인 200,000개 수집',                       metric: 'totalCoinsEver',        target: 200000,  rewardGems: 72 },
    { id: 'ach_plays_1000',     tier: 'extreme', icon: '', iconKey: 'm_play',   title: '천전불패 러너',       desc: '누적 1,000판 플레이',                            metric: 'playCount',             target: 1000,    rewardGems: 52 },
    { id: 'ach_plays_2500',     tier: 'mythic',  icon: '', iconKey: 'crown',    title: '전설의 단골손님',     desc: '누적 2,500판 플레이',                            metric: 'playCount',             target: 2500,    rewardGems: 95 },

    // 8. 경쟁전 아레나 정복 (7)
    { id: 'ach_comp_wins_300',  tier: 'extreme', icon: '', iconKey: 'trophy',   title: '트로피 정복자 II',    desc: '경쟁전 누적 300승 달성',                         metric: 'compWins',              target: 300,     rewardGems: 64 },
    { id: 'ach_comp_wins_600',  tier: 'mythic',  icon: '', iconKey: 'trophy',   title: '아레나 절대군주',     desc: '경쟁전 누적 600승 달성',                         metric: 'compWins',              target: 600,     rewardGems: 105 },
    { id: 'ach_comp_streak_5',  tier: 'hard',    icon: '', iconKey: 'trophy',   title: '연승의 폭풍 I',       desc: '경쟁전 5연승 달성',                              metric: 'bestCompWinStreak',     target: 5,       rewardGems: 24 },
    { id: 'ach_comp_streak_12', tier: 'extreme', icon: '', iconKey: 'trophy',   title: '연승의 폭풍 II',      desc: '경쟁전 12연승 달성',                             metric: 'bestCompWinStreak',     target: 12,      rewardGems: 64 },
    { id: 'ach_trophy_1500',    tier: 'hard',    icon: '', iconKey: 'trophy',   title: '챔피언의 증명',       desc: '트로피 1,500점 돌파',                            metric: 'trophies',              target: 1500,    rewardGems: 35 },
    { id: 'ach_trophy_4000',    tier: 'mythic',  icon: '', iconKey: 'gem',      title: '천상계 랭커',         desc: '트로피 4,000점 돌파',                            metric: 'trophies',              target: 4000,    rewardGems: 90 },
    { id: 'ach_comp_score_100k', tier: 'extreme', icon: '', iconKey: 'trophy',  title: '경쟁전 압도적 지배',  desc: '경쟁전 단일 최고 점수 100,000점 돌파',           metric: 'compBestScore',         target: 100000,  rewardGems: 60 },

    // 9. 올컬렉션 · 만렙 육성 · 상자 · 뽑기 · 백일 출석 (8)
    { id: 'ach_chars_all_8',    tier: 'hard',    icon: '', iconKey: 'crown',    title: 'K-날씨 완전체',       desc: '전체 캐릭터 8종 수집 완료',                      metric: 'unlockedCount',         target: 8,       rewardGems: 42 },
    { id: 'ach_max_chars_3',    tier: 'hard',    icon: '', iconKey: 'pp',       title: '정예 육성가',         desc: '캐릭터 3종 최고 레벨(Lv.10) 달성',               metric: 'maxLevelCharCount',     target: 3,       rewardGems: 45 },
    { id: 'ach_max_chars_8',    tier: 'mythic',  icon: '', iconKey: 'pp',       title: '전원 만렙 달성',      desc: '전체 캐릭터 8종 최고 레벨(Lv.10) 달성',          metric: 'maxLevelCharCount',     target: 8,       rewardGems: 120 },
    { id: 'ach_skins_25',       tier: 'extreme', icon: '', iconKey: 'crown',    title: '궁극의 패셔니스타',   desc: '스킨 25종 이상 수집',                            metric: 'unlockedSkinCount',     target: 25,      rewardGems: 82 },
    { id: 'ach_mythic_skins_3', tier: 'mythic',  icon: '', iconKey: 'gem',      title: '신화 수집가',         desc: '신화 등급 스킨 3종 전부 수집',                   metric: 'mythicSkinCount',       target: 3,       rewardGems: 105 },
    { id: 'ach_chests_300',     tier: 'hard',    icon: '', iconKey: 'chest',    title: '보물 사냥꾼',         desc: '상자 누적 300개 개봉',                           metric: 'totalChestsOpened',     target: 300,     rewardGems: 40 },
    { id: 'ach_gacha_100',      tier: 'extreme', icon: '', iconKey: 'gem',      title: '소환의 대가',         desc: '스킨 뽑기 누적 100회 도전',                      metric: 'totalGachaPulls',       target: 100,     rewardGems: 48 },
    { id: 'ach_att_100',        tier: 'mythic',  icon: '', iconKey: 'm_streak', title: '백일의 약속',         desc: '누적 100일 출석 달성',                           metric: 'totalAttendanceDays',   target: 100,     rewardGems: 85 }
  ];

  // 스테이지(연도/계절 최초 도달) 마일스톤 보상
  const STAGE_MILESTONES = [
    { id: 'y1_summer', year: 1, seasonIdx: 1, label: '첫 여름 돌파', rewardGold: 25 },
    { id: 'y1_autumn', year: 1, seasonIdx: 2, label: '첫 가을 돌파', rewardGold: 35 },
    { id: 'y1_winter', year: 1, seasonIdx: 3, label: '첫 겨울 돌파', rewardGold: 50 },
    { id: 'y2_spring', year: 2, seasonIdx: 0, label: '첫 2년 차 진입', rewardGold: 80 },
    { id: 'y3_spring', year: 3, seasonIdx: 0, label: '첫 3년 차 진입', rewardGold: 150 }
  ];

  // 실시간 한국 기상 환경 변수 패턴 (조작감·물리·장비 연동)
  const WEATHER_EVENTS = {
    clear: {
      id: 'clear', icon: '', label: '맑음',
      actionTip: '쾌청한 구간', color: '#63d8ff'
    },
    dust: {
      id: 'dust', icon: '', label: '황사 · 미세먼지',
      actionTip: '마스크 착용 필수!', color: '#e6c24c'
    },
    gust: {
      id: 'gust', icon: '', label: '강풍 돌풍',
      actionTip: '우산 접기 · 맞바람 주의!', color: '#a6e4ff'
    },
    typhoon: {
      id: 'typhoon', icon: '', label: '초강력 태풍',
      actionTip: '슬라이드 버티기 · 낙하 좌우 회피!', color: '#42b8ff'
    },
    rain: {
      id: 'rain', icon: '', label: '국지성 폭우',
      actionTip: '우산 펴기 · 물벼락 주의!', color: '#5cb3ff'
    },
    flood: {
      id: 'flood', icon: '', label: '장마 도로 침수',
      actionTip: '우산 펴기 · 차 지붕 밟기!', color: '#3b82d6'
    },
    heat: {
      id: 'heat', icon: '', label: '폭염 땡볕 경보',
      actionTip: '우산(양산) 펴기!', color: '#ff8a3d'
    },
    ice_road: {
      id: 'ice_road', icon: '', label: '겨울 빙판길',
      actionTip: '미끄럼 · 슬라이드 가속 주의!', color: '#8ee8ff'
    },
    covid: {
      id: 'covid', icon: '', label: '코로나 바이러스 경보',
      actionTip: '돌진 타이밍에 맞춰 마스크 착용!', color: '#ff3b5c'
    }
  };

  const SEASON_WEATHER_POOL = {
    spring: ['dust', 'gust', 'rain'],
    summer: ['heat', 'rain', 'flood', 'typhoon'],
    autumn: ['gust', 'rain', 'typhoon', 'clear'],
    winter: ['ice_road', 'gust', 'dust']
  };

  // 계절별 한국 날씨 특화 장애물 (신규 사계절·공중 코믹 장애물 시트 32종!)
  // lane: 'low' (1단 점프), 'tall' (2단 점프), 'air' (슬라이드 통과!), 'icicle' (상단 고드름 낙하)
  const OBSTACLES_BY_SEASON = {
    spring: [
      { id: 'spring_air_bird', name: '돌진 파랑새', lane: 'air', w: 48, h: 36, tag: 'wind', sprite: 'obs_air_bird', speedBonus: 48, warn: true },
      { id: 'spring_air_pinecone', name: '날아오는 솔방울', lane: 'air', w: 42, h: 36, tag: 'wind', sprite: 'obs_air_pinecone', speedBonus: 44, warn: true },
      { id: 'spring_air_gift', name: '강풍 선물상자', lane: 'air', w: 44, h: 36, tag: 'dust', sprite: 'obs_air_gift', speedBonus: 40, warn: true },
      { id: 'spring_log', name: '쓰러진 벚꽃 통나무', lane: 'low', w: 50, h: 32, tag: 'wind', sprite: 'obs_sp_log' },
      { id: 'spring_bush', name: '벚꽃 덤불', lane: 'low', w: 48, h: 33, tag: 'dust', sprite: 'obs_sp_bush' },
      { id: 'spring_rock', name: '이끼 벚꽃 바위', lane: 'low', w: 46, h: 33, tag: 'wind', sprite: 'obs_sp_rock' },
      { id: 'spring_fence', name: '벚꽃 나무 울타리', lane: 'low', w: 50, h: 32, tag: 'wind', sprite: 'obs_sp_fence' },
      { id: 'spring_tree', name: '만개한 벚꽃나무', lane: 'tall', w: 47, h: 48, tag: 'wind', sprite: 'obs_sp_tree' },
      { id: 'spring_lantern', name: '벚꽃 돌등불', lane: 'tall', w: 45, h: 47, tag: 'dust', sprite: 'obs_sp_lantern' }
    ],
    summer: [
      { id: 'summer_tube', name: '해변 튜브', lane: 'low', w: 48, h: 32, tag: 'rain', sprite: 'obs_su_tube' },
      { id: 'summer_coral', name: '산호초 바위', lane: 'low', w: 44, h: 35, tag: 'heat', sprite: 'obs_su_coral' },
      { id: 'summer_fence', name: '해변 구명 울타리', lane: 'low', w: 50, h: 33, tag: 'rain', sprite: 'obs_su_fence' },
      { id: 'summer_palm', name: '해변 야자수', lane: 'tall', w: 42, h: 49, tag: 'heat', sprite: 'obs_su_palm' },
      { id: 'summer_parasol', name: '비치 파라솔', lane: 'tall', w: 48, h: 48, tag: 'heat', sprite: 'obs_su_parasol' },
      { id: 'summer_surfboard', name: '파도 서핑보드', lane: 'tall', w: 42, h: 49, tag: 'rain', sprite: 'obs_su_surfboard' },
      { id: 'summer_air_bird', name: '돌진 바닷새', lane: 'air', w: 48, h: 36, tag: 'wind', sprite: 'obs_air_bird', speedBonus: 54, warn: true },
      { id: 'summer_air_gift', name: '날아오는 선물상자', lane: 'air', w: 44, h: 36, tag: 'wind', sprite: 'obs_air_gift', speedBonus: 46, warn: true },
      { id: 'summer_air_iceball', name: '우박 가시공', lane: 'air', w: 38, h: 42, tag: 'rain', sprite: 'obs_air_iceball', speedBonus: 56, warn: true }
    ],
    autumn: [
      { id: 'autumn_log', name: '쓰러진 단풍 통나무', lane: 'low', w: 50, h: 33, tag: 'wind', sprite: 'obs_au_log' },
      { id: 'autumn_leaves', name: '가을 낙엽 더미', lane: 'low', w: 48, h: 33, tag: 'wind', sprite: 'obs_au_leaves' },
      { id: 'autumn_rock', name: '단풍 바위', lane: 'low', w: 50, h: 32, tag: 'wind', sprite: 'obs_au_rock' },
      { id: 'autumn_fence', name: '가을 나무 울타리', lane: 'low', w: 48, h: 33, tag: 'wind', sprite: 'obs_au_fence' },
      { id: 'autumn_tree', name: '붉은 단풍나무', lane: 'tall', w: 48, h: 48, tag: 'wind', sprite: 'obs_au_tree' },
      { id: 'autumn_lantern', name: '가을 돌등불', lane: 'tall', w: 48, h: 47, tag: 'wind', sprite: 'obs_au_lantern' },
      { id: 'autumn_air_maple', name: '날아오는 단풍잎', lane: 'air', w: 46, h: 36, tag: 'wind', sprite: 'obs_air_maple', speedBonus: 52, warn: true },
      { id: 'autumn_air_pinecone', name: '돌풍 솔방울', lane: 'air', w: 42, h: 36, tag: 'wind', sprite: 'obs_air_pinecone', speedBonus: 56, warn: true },
      { id: 'autumn_air_bird', name: '가을 강풍 철새', lane: 'air', w: 48, h: 36, tag: 'wind', sprite: 'obs_air_bird', speedBonus: 60, warn: true }
    ],
    winter: [
      { id: 'winter_pond', name: '얼어붙은 빙판 연못', lane: 'low', w: 50, h: 34, tag: 'cold', sprite: 'obs_wi_pond' },
      { id: 'winter_rock', name: '눈 덮인 바위', lane: 'low', w: 45, h: 35, tag: 'cold', sprite: 'obs_wi_rock' },
      { id: 'winter_fence', name: '눈 덮인 울타리', lane: 'low', w: 47, h: 34, tag: 'cold', sprite: 'obs_wi_fence' },
      { id: 'winter_tree', name: '눈 쌓인 전나무', lane: 'tall', w: 42, h: 49, tag: 'cold', sprite: 'obs_wi_tree' },
      { id: 'winter_snowman', name: '겨울 눈사람', lane: 'tall', w: 42, h: 49, tag: 'cold', sprite: 'obs_wi_snowman' },
      { id: 'winter_crystal', name: '거대 얼음 수정', lane: 'tall', w: 49, h: 44, tag: 'cold', sprite: 'obs_wi_crystal' },
      { id: 'winter_icicle', name: '낙하 고드름', lane: 'icicle', w: 30, h: 46, tag: 'cold', sprite: 'obs_air_icicle', warn: true },
      { id: 'winter_air_snowball', name: '날아오는 눈덩이', lane: 'air', w: 48, h: 36, tag: 'cold', sprite: 'obs_air_snowball', speedBonus: 50, warn: true },
      { id: 'winter_air_iceball', name: '얼음 가시공', lane: 'air', w: 38, h: 42, tag: 'cold', sprite: 'obs_air_iceball', speedBonus: 58, warn: true },
      { id: 'winter_air_snowflake', name: '눈보라 거대 눈결정', lane: 'air', w: 44, h: 37, tag: 'cold', sprite: 'obs_air_snowflake', speedBonus: 54, warn: true },
      { id: 'winter_air_gift', name: '날아오는 산타 선물', lane: 'air', w: 44, h: 36, tag: 'cold', sprite: 'obs_air_gift', speedBonus: 48, warn: true }
    ]
  };

  // 시간이 지날수록(매초 · 매 계절 · 매 연차) 확실하게 빨라지고 콤보가 매서워지는 연속 난이도 곡선!
  function getYearDifficulty(year, elapsedSec = null) {
    const baseExtra = Math.max(0, (year || 1) - 1);
    const effYears = (typeof elapsedSec === 'number' && Number.isFinite(elapsedSec))
      ? Math.max(0, elapsedSec / YEAR_DURATION)
      : baseExtra;
    return {
      year,
      effYears,
      speedMult: Math.min(2.85, 1 + effYears * 0.56),
      spawnRateMult: Math.min(2.75, 1 + effYears * 0.78),
      extraObsSpeedMult: Math.min(2.65, 1 + effYears * 0.58),
      weatherPaceMult: Math.min(2.2, 1 + effYears * 0.38),
      exposureGracePenalty: Math.min(1.35, effYears * 0.38),
      heatRateMult: Math.min(2.3, 1 + effYears * 0.42),
      doubleWaveChance: effYears < 0.22 ? 0 : Math.min(0.78, 0.18 + (effYears - 0.22) * 0.55),
      tripleWaveChance: effYears < 0.72 ? 0 : Math.min(0.42, 0.14 + (effYears - 0.72) * 0.22),
      dmgMult: 1 + effYears * 0.2,
      scoreMult: 1 + effYears * 0.35,
      goldBonus: 0
    };
  }

  function getSkinById(id) {
    if (!id) return null;
    return SKINS.find((s) => s.id === id) || null;
  }

  function getSkinsForChar(charId) {
    return SKINS.filter((s) => s.charId === charId);
  }

  function getCharUpgradeCost(currentLv) {
    const lv = Math.max(1, Math.floor(Number(currentLv) || 1));
    if (lv >= MAX_CHAR_LEVEL) return null;
    const row = CHAR_UPGRADE_COSTS[lv];
    return row ? { pp: row.pp, gold: row.gold, nextLevel: lv + 1 } : null;
  }

  function getCharLevelPrice(currentLv) {
    const cost = getCharUpgradeCost(currentLv);
    return cost ? cost.gold : 0;
  }

  function getCharEffectiveStats(charDef, charLv = 1, unlockedCount = 1) {
    const lv = Math.max(1, Math.min(MAX_CHAR_LEVEL, Math.floor(Number(charLv) || 1)));
    const lvSteps = lv - 1;
    const hpBonus = 0;                       // 모든 캐릭터 체력은 레벨과 무관하게 5칸 고정!
    const lvGoldBonus = lvSteps * 0.03;      // 레벨당 골드 배율 +3% (Lv.10 총 +27%)
    const lvScoreBonus = lvSteps * 0.05;     // 레벨당 점수 배율 +5% (Lv.10 총 +45%)
    const dexScoreBonus = Math.max(0, unlockedCount - 1) * 0.03; // 도감 수집 보너스: 추가 해금당 점수 +3%!
    return {
      level: lv,
      maxHp: 5,
      hpBonus,
      goldMult: Number(((charDef.goldMult || 1) + lvGoldBonus).toFixed(2)),
      scoreMult: Number(((charDef.scoreMult || 1) + lvScoreBonus + dexScoreBonus).toFixed(2)),
      dexScorePct: Math.round(dexScoreBonus * 100)
    };
  }

  const WEEKLY_TOP1_GEMS = 5000;
  const WEEKLY_TOP_REWARDS = {
    1: { rank: 1, gems: 5000, frameId: 'rank_1', frameName: '1위 닉네임 장식' },
    2: { rank: 2, gems: 3000, frameId: 'rank_2', frameName: '2위 닉네임 장식' },
    3: { rank: 3, gems: 1000, frameId: 'rank_3', frameName: '3위 닉네임 장식' }
  };

  // ===================== 1v1 & 2v2 COMPETITIVE TROPHY RACE (SHARED TROPHIES · OVERWATCH 5-DIVISION TIERS) =====================
  const COMP_MODES = {
    '1v1': { id: '1v1', name: '1대1', players: 2, teamSize: 1, desc: '실시간 1대1 점수 대결' },
    '2v2': { id: '2v2', name: '2대2', players: 4, teamSize: 2, desc: '친구와 팀 합산 2대2 대결' }
  };
  const COMP_MATCH_PLAYERS = 2; // 기본 1대1 (2대2는 4인)
  const COMP_MATCH_DURATION = 60; // 60-second full 4-season competitive sprint!
  const COMP_DIVS_PER_TIER = 5;   // 오버워치식 세부 티어 5단계 (5 → 4 → 3 → 2 → 1)
  const COMP_DIV_STEP = 300;      // 모든 티어 공통: 세부 티어당 300 트로피 (일반 티어당 1,500)
  const COMP_TROPHY_DELTAS = [36, -28]; // 기본 승리/패배 트로피 증감
  const COMP_GOLD_REWARDS = [0, 0];     // 티어별 시즌 종료 보상으로 통합!
  const COMP_AI_MAX_TROPHIES = 2999;    // 브론즈~실버 구간(0~2,999)까지만 1분 대기 후 AI 보충 허용! 골드(3,000+) 전원 실제 유저
  const COMP_TIERS = [
    {
      id: 'bronze', name: '브론즈', minTrophies: 0, color: '#d98c54', img: 'assets/tiers/tier_bronze.png',
      seasonReward: { gems: 0, diamondChests: 5 },
      winDelta: 36, lossDelta: -28, trophyDeltas: [36, -28]
    },
    {
      id: 'silver', name: '실버', minTrophies: 1500, color: '#b6c8de', img: 'assets/tiers/tier_silver.png',
      seasonReward: { gems: 500, diamondChests: 10 },
      winDelta: 33, lossDelta: -29, trophyDeltas: [33, -29]
    },
    {
      id: 'gold', name: '골드', minTrophies: 3000, color: '#ffcf40', img: 'assets/tiers/tier_gold.png',
      seasonReward: { gems: 1000, diamondChests: 15 },
      winDelta: 30, lossDelta: -30, trophyDeltas: [30, -30]
    },
    {
      id: 'platinum', name: '플래티넘', minTrophies: 4500, color: '#3fe6d8', img: 'assets/tiers/tier_platinum.png',
      seasonReward: { gems: 1500, diamondChests: 18 },
      winDelta: 27, lossDelta: -27, trophyDeltas: [27, -27]
    },
    {
      id: 'diamond', name: '다이아', minTrophies: 6000, color: '#4ea8ff', img: 'assets/tiers/tier_diamond.png',
      seasonReward: { gems: 2000, diamondChests: 20 },
      winDelta: 24, lossDelta: -24, trophyDeltas: [24, -24]
    },
    {
      id: 'master', name: '마스터', minTrophies: 7500, color: '#c475ff', img: 'assets/tiers/tier_master.png',
      seasonReward: { gems: 4000, diamondChests: 30 },
      winDelta: 21, lossDelta: -21, trophyDeltas: [21, -21]
    },
    {
      id: 'grandmaster', name: '그랜드 마스터', minTrophies: 9000, color: '#ff5268', img: 'assets/tiers/tier_grandmaster.png',
      seasonReward: { gems: 6000, diamondChests: 40 },
      winDelta: 18, lossDelta: -18, trophyDeltas: [18, -18]
    },
    {
      id: 'champion', name: '챔피언', minTrophies: 10500, color: '#ffe566', img: 'assets/tiers/tier_champion.png',
      seasonReward: { gems: 10000, diamondChests: 100 },
      winDelta: 15, lossDelta: -15, trophyDeltas: [15, -15]
    }
  ];

  function getCompTierByDivIndex(divIndex) {
    const totalDivs = COMP_TIERS.length * COMP_DIVS_PER_TIER;
    const di = Math.max(0, Math.min(totalDivs - 1, Math.floor(Number(divIndex) || 0)));
    const majorIdx = Math.floor(di / COMP_DIVS_PER_TIER);
    const stepInMajor = di % COMP_DIVS_PER_TIER;
    const division = COMP_DIVS_PER_TIER - stepInMajor; // 5 → 4 → 3 → 2 → 1
    const cur = COMP_TIERS[majorIdx];
    const isMaxDiv = di >= totalDivs - 1;
    let next = null;
    if (!isMaxDiv) {
      const nextDi = di + 1;
      const nextMajorIdx = Math.floor(nextDi / COMP_DIVS_PER_TIER);
      const nextDiv = COMP_DIVS_PER_TIER - (nextDi % COMP_DIVS_PER_TIER);
      const nextMajor = COMP_TIERS[nextMajorIdx];
      next = {
        ...nextMajor,
        majorName: nextMajor.name,
        name: `${nextMajor.name} ${nextDiv}`,
        division: nextDiv,
        index: nextMajorIdx,
        divIndex: nextDi,
        minTrophies: nextDi * COMP_DIV_STEP
      };
    }
    return {
      ...cur,
      majorName: cur.name,
      name: `${cur.name} ${division}`,
      division,
      index: majorIdx,
      divIndex: di,
      divMinTrophies: di * COMP_DIV_STEP,
      divMaxTrophies: isMaxDiv ? null : (di + 1) * COMP_DIV_STEP,
      divSpan: COMP_DIV_STEP,
      next
    };
  }

  function getCompTier(trophies = 0) {
    const t = Math.max(0, Math.floor(Number(trophies) || 0));
    const totalDivs = COMP_TIERS.length * COMP_DIVS_PER_TIER;
    const di = Math.min(totalDivs - 1, Math.floor(t / COMP_DIV_STEP));
    const info = getCompTierByDivIndex(di);
    const isMaxDiv = !info.next;
    const inDivTrophies = isMaxDiv ? COMP_DIV_STEP : Math.max(0, Math.min(COMP_DIV_STEP, t - info.divMinTrophies));
    const pct = isMaxDiv ? 100 : Math.max(0, Math.min(100, Math.round((inDivTrophies / COMP_DIV_STEP) * 100)));
    return { ...info, inDivTrophies, progressPct: pct, trophies: t };
  }

  function getCompTrophyDeltas(trophies = 0) {
    const tier = getCompTier(trophies);
    return (tier && Array.isArray(tier.trophyDeltas)) ? tier.trophyDeltas : COMP_TROPHY_DELTAS;
  }

  function getCompMatchTrophyDelta(trophies = 0, outcome = 'win') {
    if (outcome === 'draw') return 0;
    const tier = getCompTier(trophies);
    if (outcome === 'win') return (tier && typeof tier.winDelta === 'number') ? tier.winDelta : 36;
    return (tier && typeof tier.lossDelta === 'number') ? tier.lossDelta : -28;
  }

  // ===================== 60-DAY UNIFIED SEASON (SEASON PASS & COMPETITIVE SYNC) =====================
  const GAME_SEASON_DAYS = 60;
  const GAME_SEASON_MS = GAME_SEASON_DAYS * 86400000;
  const GAME_SEASON_EPOCH_MS = Date.UTC(2026, 10, 20, 15, 0, 0); // 시즌 1 시작: 2026-11-21 00:00 KST (60일 고정!)

  function getGameSeasonInfo(nowMs = Date.now()) {
    const elapsed = Math.max(0, nowMs - GAME_SEASON_EPOCH_MS);
    const seasonNo = Math.floor(elapsed / GAME_SEASON_MS) + 1;
    const seasonId = `s${seasonNo}`;
    const startsAt = GAME_SEASON_EPOCH_MS + (seasonNo - 1) * GAME_SEASON_MS;
    const endsAt = startsAt + GAME_SEASON_MS;
    const remainMs = Math.max(0, endsAt - nowMs);
    const totalSec = Math.floor(remainMs / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad2 = (n) => String(n).padStart(2, '0');
    const countdownText = days > 0
      ? `${days}일 ${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`
      : `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
    const daysLeft = Math.max(0, Math.ceil(remainMs / 86400000));
    return { seasonNo, seasonId, startsAt, endsAt, remainMs, daysLeft, countdownText, durationDays: GAME_SEASON_DAYS };
  }

  // 시즌 초기화 소프트 리셋 규칙:
  // - 그랜드 마스터 / 챔피언 -> 무조건 마스터 5 (7,500 트로피)
  // - 그 외 티어 -> 전 시즌 티어의 세부티어 5단계 하락 (최소 브론즈 5 = 0)
  function getCompSeasonResetTrophies(prevTrophies = 0) {
    const t = Math.max(0, Math.floor(Number(prevTrophies) || 0));
    const prevTier = getCompTier(t);
    if (prevTier.index >= 6) {
      return (5 * COMP_DIVS_PER_TIER) * COMP_DIV_STEP; // 마스터 5 (divIndex 25 = 7,500)
    }
    const newDivIdx = Math.max(0, prevTier.divIndex - COMP_DIVS_PER_TIER);
    return newDivIdx * COMP_DIV_STEP;
  }
  const PROFILE_NAME_COLORS = [
    { id: '#ffffff', name: '스노우 화이트', color: '#ffffff' },
    { id: '#ffe24a', name: '챔피언 골드', color: '#ffe24a' },
    { id: '#62e8ff', name: '아이스 스카이', color: '#62e8ff' },
    { id: '#62f5a0', name: '에메랄드 민트', color: '#62f5a0' },
    { id: '#ff82cc', name: '체리 핑크', color: '#ff82cc' },
    { id: '#c992ff', name: '네온 퍼플', color: '#c992ff' },
    { id: '#ff7466', name: '선셋 코랄', color: '#ff7466' },
    { id: 'rainbow', name: '무지개 프리즘', color: 'rainbow', requiresGoldPass: true }
  ];
  const PROFILE_NAME_FRAMES = [
    { id: 'none', name: '기본 네임바', img: '', desc: '깔끔한 기본 프로필 닉네임 바' },
    { id: 'rank_1', name: '1위 닉네임 장식', img: 'assets/ui/rank_frame_1.png', desc: '주간 랭킹 1위 보상 · 30일 기간제 (황금 월계관)' },
    { id: 'rank_2', name: '2위 닉네임 장식', img: 'assets/ui/rank_frame_2.png', desc: '주간 랭킹 2위 보상 · 30일 기간제 (겨울 눈꽃)' },
    { id: 'rank_3', name: '3위 닉네임 장식', img: 'assets/ui/rank_frame_3.png', desc: '주간 랭킹 3위 보상 · 30일 기간제 (가을 단풍)' }
  ];
  const HOME_BACKGROUNDS = [
    {
      id: 'default',
      name: '사계절 서울 낮',
      desc: '벚꽃 잎이 흩날리는 맑은 서울 사계절 기본 게임 배경',
      img: 'assets/world/bg_sky_spring.jpg?v=20261121hd100',
      weatherFx: 'petals',
      fxLabel: '벚꽃 흩날림',
      gemPrice: 0,
      isDefault: true
    },
    {
      id: 'moonlight_han',
      name: '달빛 한강 야경',
      desc: '보름달과 네온 남산 야경이 빛나는 감성적인 밤 게임 배경',
      img: 'assets/home_bg_moonlight.jpg?v=20261121hd240',
      weatherFx: 'rain',
      fxLabel: '별빛 야경 · 비 내림',
      gemPrice: 3000,
      isDefault: false
    }
  ];
  const SCORE_ROAD_STEP = 1000;

  // 브롤스타즈 트로피 로드 스타일: 1,000점 간격 최고점수 달성 보상 (균형 경제 · PP 포함!)
  function getScoreRoadMilestone(scoreVal) {
    const score = Math.max(SCORE_ROAD_STEP, Math.round(scoreVal / SCORE_ROAD_STEP) * SCORE_ROAD_STEP);
    const step = Math.floor(score / SCORE_ROAD_STEP);

    if (step % 20 === 0) {
      return { score, kind: 'chest', chest: 'diamond', amount: 1, label: '다이아 상자 ×1', tier: 'mythic', tag: '대보상' };
    }
    if (step % 10 === 0) {
      return { score, kind: 'chest', chest: 'gold', amount: 1, label: '골드 상자 ×1', tier: 'gold', tag: '특급' };
    }
    if (step % 5 === 0) {
      return { score, kind: 'chest', chest: 'silver', amount: 1, label: '실버 상자 ×1', tier: 'silver', tag: '마일스톤' };
    }

    const cycle = step % 4;
    if (cycle === 1) {
      const goldAmt = 80 + Math.min(270, Math.floor((step - 1) / 3) * 20);
      return { score, kind: 'gold', amount: goldAmt, label: `${goldAmt.toLocaleString('ko-KR')} G`, tier: 'coin', tag: '골드' };
    }
    if (cycle === 2) {
      const ppAmt = 25 + Math.min(95, Math.floor(step / 4) * 10);
      return { score, kind: 'pp', amount: ppAmt, label: `${ppAmt.toLocaleString('ko-KR')} PP`, tier: 'pp', tag: '파워포인트' };
    }
    if (cycle === 3) {
      const gemAmt = 2 + Math.min(6, Math.floor(step / 10));
      return { score, kind: 'gems', amount: gemAmt, label: `보석 ${gemAmt}개`, tier: 'gem', tag: '보석' };
    }
    // cycle === 0 (4000, 8000, 12000, 16000...)
    if (step <= 12) {
      return { score, kind: 'chest', chest: 'wood', amount: 1, label: '나무 상자 ×1', tier: 'wood', tag: '상자' };
    }
    return { score, kind: 'chest', chest: 'silver', amount: 1, label: '실버 상자 ×1', tier: 'silver', tag: '상자' };
  }

  // 보석으로 구매하는 골드 패키지 (보석 10개 ~ 1,000개 구간 · 브롤스타즈 상점 스타일!)
  const GOLD_PACKS = [
    { id: 'gold_pack_1', name: '골드 주머니',   gold: 500,   gemCost: 10,   bonusTag: '',             accent: '#ffe047', tier: 'sm'  },
    { id: 'gold_pack_2', name: '골드 가방',     gold: 1650,  gemCost: 30,   bonusTag: '+10% 보너스',  accent: '#ffcb2b', tier: 'sm'  },
    { id: 'gold_pack_3', name: '골드 상자',     gold: 4800,  gemCost: 80,   bonusTag: '+20% 보너스',  accent: '#ffae19', tier: 'md'  },
    { id: 'gold_pack_4', name: '골드 금고',     gold: 13000, gemCost: 200,  bonusTag: '+30% 인기!',   accent: '#ff9619', tier: 'md'  },
    { id: 'gold_pack_5', name: '대형 골드 금고', gold: 23600, gemCost: 350,  bonusTag: '+35% 추천!',   accent: '#ff8a1f', tier: 'lg'  },
    { id: 'gold_pack_6', name: '황금 보물고',   gold: 35000, gemCost: 500,  bonusTag: '+40% 특가!',   accent: '#ff7b1f', tier: 'lg'  },
    { id: 'gold_pack_7', name: '왕실 보물고',   gold: 54500, gemCost: 750,  bonusTag: '+45% 대용량!', accent: '#ff6629', tier: 'xl'  },
    { id: 'gold_pack_8', name: '전설의 황금성', gold: 75000, gemCost: 1000, bonusTag: '+50% MAX!',    accent: '#ffe857', tier: 'max' }
  ];

  // 실제 결제 보석 패키지 (100개 = ₩1,000 고정 단가 · 최대 10,000보석까지!)
  const GEM_PACKS = [
    { id: 'gem_pack_100',   productId: 'com.gunhe7.kweathersurvival.gems100',   name: '보석 100개',    gems: 100,   krwPrice: 1000,   badge: '스타터',      accent: '#39e38a', tier: 'sm',  pile: 1 },
    { id: 'gem_pack_300',   productId: 'com.gunhe7.kweathersurvival.gems300',   name: '보석 300개',    gems: 300,   krwPrice: 3000,   badge: '인기!',       accent: '#2fd8ff', tier: 'md',  pile: 1 },
    { id: 'gem_pack_500',   productId: 'com.gunhe7.kweathersurvival.gems500',   name: '보석 500개',    gems: 500,   krwPrice: 5000,   badge: '추천!',       accent: '#59b2ff', tier: 'md',  pile: 2 },
    { id: 'gem_pack_1000',  productId: 'com.gunhe7.kweathersurvival.gems1000',  name: '보석 1,000개',  gems: 1000,  krwPrice: 10000,  badge: '스킨 뽑기 팩', accent: '#a96dff', tier: 'lg',  pile: 2 },
    { id: 'gem_pack_2000',  productId: 'com.gunhe7.kweathersurvival.gems2000',  name: '보석 2,000개',  gems: 2000,  krwPrice: 20000,  badge: '더블 팩',     accent: '#d66bff', tier: 'lg',  pile: 3 },
    { id: 'gem_pack_3000',  productId: 'com.gunhe7.kweathersurvival.gems3000',  name: '보석 3,000개',  gems: 3000,  krwPrice: 30000,  badge: '프리미엄 팩',  accent: '#ff70be', tier: 'xl',  pile: 3 },
    { id: 'gem_pack_5000',  productId: 'com.gunhe7.kweathersurvival.gems5000',  name: '보석 5,000개',  gems: 5000,  krwPrice: 50000,  badge: '마스터 팩',    accent: '#ff5ea8', tier: 'xl',  pile: 4 },
    { id: 'gem_pack_10000', productId: 'com.gunhe7.kweathersurvival.gems10000', name: '보석 10,000개', gems: 10000, krwPrice: 100000, badge: '챔피언 MAX!',  accent: '#ffe047', tier: 'max', pile: 5 }
  ];

  // 브롤스타즈 스타일 시즌 1 패스 (80티어 · 무료/골드 명확한 가치 분리 · 골드패스 ₩9,900 최종 보상: 신화 스킨 얼음황제!)
  const SEASON_PASS = (() => {
    const tiers = [];
    for (let t = 1; t <= 80; t++) {
      let free;
      if (t === 80) {
        free = { kind: 'chest', chest: 'diamond', amount: 1, label: '다이아 상자 ×1' };
      } else if (t === 40 || t === 60) {
        free = { kind: 'chest', chest: 'gold', amount: 1, label: '골드 상자 ×1' };
      } else if (t % 10 === 0) {
        free = { kind: 'ticket', amount: 1, label: '뽑기권 ×1' };
      } else if (t % 5 === 0) {
        free = { kind: 'chest', chest: 'silver', amount: 1, label: '실버 상자 ×1' };
      } else if (t % 4 === 0) {
        const g = 5 + Math.floor(t / 20) * 3;
        free = { kind: 'gems', amount: g, label: `보석 ${g}개` };
      } else if (t % 2 === 0) {
        const chestTier = t >= 46 ? 'silver' : 'wood';
        free = { kind: 'chest', chest: chestTier, amount: 1, label: chestTier === 'silver' ? '실버 상자 ×1' : '나무 상자 ×1' };
      } else {
        const coins = 120 + Math.floor(t / 2) * 20;
        free = { kind: 'gold', amount: coins, label: `${coins.toLocaleString('ko-KR')} G` };
      }

      let gold;
      if (t === 80) {
        gold = { kind: 'skin', skinId: 'ice_emperor_mythic', amount: 1, label: '신화 스킨\n얼음황제' };
      } else if (t === 70) {
        gold = { kind: 'chest', chest: 'diamond', amount: 2, label: '다이아 상자 ×2' };
      } else if (t === 15 || t === 30 || t === 45 || t === 60) {
        gold = { kind: 'chest', chest: 'diamond', amount: 1, label: '다이아 상자 ×1' };
      } else if (t % 20 === 0 || t % 10 === 0) {
        const tk = t >= 40 ? 4 : 2;
        gold = { kind: 'ticket', amount: tk, label: `뽑기권 ×${tk}` };
      } else if (t % 4 === 0) {
        const g = 25 + Math.floor(t / 10) * 5;
        gold = { kind: 'gems', amount: g, label: `보석 ${g}개` };
      } else if (t % 3 === 0) {
        gold = { kind: 'chest', chest: 'gold', amount: 1, label: '골드 상자 ×1' };
      } else if (t % 2 === 0) {
        const tk = t >= 50 ? 2 : 1;
        gold = { kind: 'ticket', amount: tk, label: `뽑기권 ×${tk}` };
      } else {
        const coins = 500 + Math.floor(t / 2) * 70;
        gold = { kind: 'gold', amount: coins, label: `${coins.toLocaleString('ko-KR')} G` };
      }

      tiers.push({ tier: t, free, gold });
    }
    return {
      seasonId: 's1',
      title: '시즌 1 : 얼음황제 패스',
      xpPerTier: 180,
      maxTier: 80,
      bonusXpStep: 1200,
      bonusReward: { kind: 'chest', chest: 'gold', amount: 1, label: '골드 상자 ×1' },
      startsAt: GAME_SEASON_EPOCH_MS,
      endsAt: GAME_SEASON_EPOCH_MS + GAME_SEASON_MS, // 한 시즌 60일 고정 (경쟁전과 동일 시작·종료!)
      skipGemCost: 100,
      goldPriceKrw: 9900,
      productId: 'com.gunhe7.kweathersurvival.goldpass_s1',
      finalSkinId: 'ice_emperor_mythic',
      tiers
    };
  })();

  // 시즌 패스 전용 일일 미션 (매일 초기화 · 총 +400 XP/일)
  const PASS_DAILY_MISSIONS = [
    { id: 'pm_runs_2', metric: 'runs', title: '생존 도전 4회 플레이', iconKey: 'm_play', target: 4, unit: '회', xp: 75 },
    { id: 'pm_dist_600', metric: 'dist', title: '누적 2,000m 달리기', iconKey: 'm_dist', target: 2000, unit: 'm', xp: 75 },
    { id: 'pm_coins_60', metric: 'coins', title: '코인 80개 모으기', iconKey: 'coin', target: 80, unit: '개', xp: 75 },
    { id: 'pm_jumps_30', metric: 'jumps', title: '점프 80회 성공', iconKey: 'm_jump', target: 80, unit: '회', xp: 75 },
    { id: 'pm_dodges_15', metric: 'dodges', title: '장애물 45회 회피', iconKey: 'm_dodge', target: 45, unit: '회', xp: 100 }
  ];

  // 시즌 패스 전용 주간 미션 (매주 월요일 00시 초기화 · 무료/골드 패스 모두 수령 가능 · 총 +1,200 XP/주)
  const PASS_WEEKLY_MISSIONS = [
    { id: 'pw_runs_12', metric: 'runs', title: '주간 생존 도전 20회 플레이', iconKey: 'm_play', target: 20, unit: '회', xp: 150 },
    { id: 'pw_dist_5000', metric: 'dist', title: '주간 누적 12,000m 달리기', iconKey: 'm_dist', target: 12000, unit: 'm', xp: 200 },
    { id: 'pw_coins_250', metric: 'coins', title: '주간 코인 500개 모으기', iconKey: 'coin', target: 500, unit: '개', xp: 150 },
    { id: 'pw_dodges_120', metric: 'dodges', title: '주간 장애물 280회 회피', iconKey: 'm_dodge', target: 280, unit: '회', xp: 200 },
    { id: 'pw_year2_3', metric: 'year2Runs', title: '2년차 이상 생존 6회 달성', iconKey: 'umbrella', target: 6, unit: '회', xp: 250 },
    { id: 'pw_comp_3', metric: 'compWins', title: '주간 경쟁전 6승 달성', iconKey: 'trophy', target: 6, unit: '승', xp: 250 }
  ];

  // 골드 패스 전용 주간 미션 (매주 월요일 00시 초기화 · 진행도는 상시 누적, 골드 패스 보유 시 수령 가능 · 총 +2,400 XP/주)
  const PASS_GOLD_MISSIONS = [
    { id: 'pg_dist_8000', metric: 'dist', title: '주간 누적 18,000m 질주', iconKey: 'm_dist', target: 18000, unit: 'm', xp: 350, goldOnly: true },
    { id: 'pg_dodges_220', metric: 'dodges', title: '주간 장애물 450회 완벽 회피', iconKey: 'm_dodge', target: 450, unit: '회', xp: 350, goldOnly: true },
    { id: 'pg_fevers_8', metric: 'fevers', title: '피버 모드 15회 발동', iconKey: 'm_fever', target: 15, unit: '회', xp: 400, goldOnly: true },
    { id: 'pg_smashed_25', metric: 'smashed', title: '피버로 장애물 50개 격파', iconKey: 'm_fever', target: 50, unit: '개', xp: 400, goldOnly: true },
    { id: 'pg_comp_5', metric: 'compWins', title: '주간 경쟁전 10승 달성', iconKey: 'trophy', target: 10, unit: '승', xp: 450, goldOnly: true },
    { id: 'pg_score_30k', metric: 'bestScoreWeek', title: '단일 최고 점수 45,000점 돌파', iconKey: 'gem', target: 45000, unit: '점', xp: 450, goldOnly: true }
  ];

  function isPassSkinReleased(sk, nowMs = Date.now()) {
    if (!sk || !sk.seasonExclusive) return true;
    const curS = getGameSeasonInfo(nowMs);
    if (!sk.passSeasonId || sk.passSeasonId !== curS.seasonId) return true; // 이전 시즌 패스 스킨은 즉시 뽑기 출시!
    return nowMs >= (curS.endsAt || Infinity);
  }

  function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) return obj;
    Object.freeze(obj);
    Object.keys(obj).forEach((k) => {
      const val = obj[k];
      if (val && typeof val === 'object' && !Object.isFrozen(val)) {
        deepFreeze(val);
      }
    });
    return obj;
  }

  return deepFreeze({
    SEASON_DURATION,
    YEAR_DURATION,
    MAX_CHAR_LEVEL,
    CHAR_UPGRADE_COSTS,
    WEEKLY_TOP1_GEMS,
    WEEKLY_TOP_REWARDS,
    GAME_SEASON_DAYS,
    GAME_SEASON_MS,
    GAME_SEASON_EPOCH_MS,
    getGameSeasonInfo,
    getCompSeasonResetTrophies,
    COMP_MODES,
    COMP_MATCH_PLAYERS,
    COMP_MATCH_DURATION,
    COMP_DIVS_PER_TIER,
    COMP_DIV_STEP,
    COMP_TROPHY_DELTAS,
    COMP_GOLD_REWARDS,
    COMP_AI_MAX_TROPHIES,
    COMP_TIERS,
    getCompTierByDivIndex,
    getCompTier,
    getCompTrophyDeltas,
    getCompMatchTrophyDelta,
    PROFILE_NAME_COLORS,
    PROFILE_NAME_FRAMES,
    HOME_BACKGROUNDS,
    SCORE_ROAD_STEP,
    getScoreRoadMilestone,
    GOLD_PACKS,
    GEM_PACKS,
    SEASON_PASS,
    PASS_DAILY_MISSIONS,
    PASS_WEEKLY_MISSIONS,
    PASS_GOLD_MISSIONS,
    isPassSkinReleased,
    SEASONS,
    CHARACTERS,
    BOOSTERS,
    DAILY_MISSIONS,
    WEEKLY_MISSIONS,
    SKIN_RARITIES,
    SKIN_RARITY_ORDER,
    SKIN_GACHA,
    SKINS,
    CHESTS,
    CHEST_ORDER,
    ATTENDANCE_REWARDS,
    ACHIEVEMENTS,
    STAGE_MILESTONES,
    WEATHER_EVENTS,
    SEASON_WEATHER_POOL,
    OBSTACLES_BY_SEASON,
    getYearDifficulty,
    getCharUpgradeCost,
    getCharLevelPrice,
    getCharEffectiveStats,
    getSkinById,
    getSkinsForChar
  });
})();
