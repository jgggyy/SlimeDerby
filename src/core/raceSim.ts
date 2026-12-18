// 比賽模擬核心（純函數，無 DOM）：Canvas 只負責畫，結算在此。
let rng: () => number = Math.random;
export function setRaceRng(fn: (() => number) | null) { rng = fn ?? Math.random; }
// Physics + tactics simulation for the Slime Derby dual-track system:
// 地方賽事 1000m, plus the G1 triple-crown series — 皐月果凍賞 800m 泥地,
// 果凍德比 1200m 草地, 菊花果凍賞 1800m 長距離.
// C = hop cadence / base speed, M = jump power + mud resistance + guts,
// Y = stamina pool + 距離適性 (D_opt = 600 + Y×12). 腳質 is decided purely
// by pedigree dice at birth (never overridden by INT or white/black body):
// 黃金分割衝刺 sprintDist = track × (INT × 0.00382); while sprinting (and
// stamina remains) INT×61.8% is added to BOTH speed (C) and power (M) —
// 領頭型 ignites at 0m and burns it from the gate, 後上型 cruises cheaply
// and ignites over the final sprintDist.
// 動態士氣狀態: morale 0~100 maps to five condition tiers; at the start
// instant ONE hidden integer is rolled per racer from the tier's
// mirror-symmetric range, revealed only in the post-race report.
// 三階段運算順序 (C/M only — Y and D_opt never move):
//   1. 狀態後速力 = max(5, 原始 C/M + 狀態實數修正)
//   2. 有效巡航速力 = 狀態後速力×0.618 + 原始 INT×0.382 (黃金分割融合)
//   3. 衝刺速力 = 有效巡航速力 + 點火衝刺加成 (面板固定值, 純加法疊加,
//      嚴禁複利相乘)
// NPC opponents are locked to the middle three condition tiers
// (morale 20~79: 💧 不調 / 😐 普通 / 😊 好調) — 🔥 絕佳 (80+) and
// 💀 絕不佳 (<=19) never appear on an NPC; the peak burst is reserved
// for a player slime whose morale was raised through wins. Local NPC
// base stats sit in 22~38, G1 NPC stats in 55~85 (difficulty split).
// Distance aptitude (smoothed): D_opt ±250m is a no-penalty buffer;
// beyond it a short track drags C + acceleration to at most 90%
// (重油箱拖累) and a long track burns stamina ×1.6 past the buffer
// (超距失速); pure-white bodies burn half stamina while sprinting.

export type RaceType = "local" | "satsuki" | "derby" | "kiku";

export interface RaceConfig {
  raceType: RaceType;
  name: string;
  trackM: number;
  mudStart: number;
  mudEnd: number;
  surface: "grass" | "dirt";
  /** Final-straight marker (guts zone / canvas shading). Actual sprint
   *  distance is per-slime: INT×0.382% of the track, by running style. */
  sprintStart: number;
}

export const RACE_CONFIGS: Record<RaceType, RaceConfig> = {
  local: {
    raceType: "local", name: "地方賽事", trackM: 1000,
    mudStart: 400, mudEnd: 600, surface: "grass", sprintStart: 750,
  },
  satsuki: {
    raceType: "satsuki", name: "皐月果凍賞 G1", trackM: 800,
    mudStart: 150, mudEnd: 550, surface: "dirt", sprintStart: 550,
  },
  derby: {
    raceType: "derby", name: "果凍德比 G1", trackM: 1200,
    mudStart: 500, mudEnd: 650, surface: "grass", sprintStart: 950,
  },
  kiku: {
    raceType: "kiku", name: "菊花果凍賞 G1", trackM: 1800,
    mudStart: 700, mudEnd: 1000, surface: "grass", sprintStart: 1550,
  },
};

export const TRACK_M = 1000;
export const MUD_START = 400;
export const MUD_END = 600;
export const SPRINT_START = 750;

export type RunningStyle = "front" | "closer";

export interface RacerSpec {
  name: string;
  c: number;
  m: number;
  y: number;
  intel: number;
  /** 腳質: front 領頭型 / closer 後上型. */
  style: RunningStyle;
  /** 動態士氣分數 0~100 (newborn/bought = 50). Defaults to 50. */
  morale?: number;
  glassFoot?: boolean;
  isPlayer?: boolean;
}

/* ---------------- 動態士氣狀態系統 (mirror of slimeLib) ---------------- */

export type MoraleTierKey = "peak" | "good" | "normal" | "poor" | "awful";

export interface ConditionTier {
  key: MoraleTierKey;
  icon: string;
  label: string;
  min: number;
  max: number;
  /** Hidden integer roll range (100% mirror-symmetric), applied to C & M. */
  rollLo: number;
  rollHi: number;
}

export const CONDITION_TIERS: ConditionTier[] = [
  { key: "peak", icon: "🔥", label: "絕佳", min: 80, max: 100, rollLo: 0, rollHi: 15 },
  { key: "good", icon: "😊", label: "好調", min: 60, max: 79, rollLo: -4, rollHi: 10 },
  { key: "normal", icon: "😐", label: "普通", min: 40, max: 59, rollLo: -7, rollHi: 7 },
  { key: "poor", icon: "💧", label: "不調", min: 20, max: 39, rollLo: -10, rollHi: 4 },
  { key: "awful", icon: "💀", label: "絕不佳", min: 0, max: 19, rollLo: -15, rollHi: 0 },
];

export function conditionForMorale(morale: number): ConditionTier {
  const score = Math.max(0, Math.min(100, morale));
  return CONDITION_TIERS.find((t) => score >= t.min && score <= t.max) ?? CONDITION_TIERS[2]!;
}

/** 名次士氣增減 (鏡像對稱): +10/+5/+2/-2/-5/-10, clamped to 0~100. */
export const MORALE_RANK_DELTA = [10, 5, 2, -2, -5, -10];
export const moraleAfterRace = (morale: number, rank: number) =>
  Math.max(0, Math.min(100, morale + (MORALE_RANK_DELTA[rank - 1] ?? 0)));

/** NPC morale lock: middle three tiers only (💧 20~39 / 😐 40~59 / 😊 60~79). */
export const NPC_MORALE_MIN = 20;
export const NPC_MORALE_MAX = 79;
export const NPC_CONDITION_TIERS = CONDITION_TIERS.filter(
  (t) => t.key === "poor" || t.key === "normal" || t.key === "good",
);
/** NPC base-stat bands by track difficulty. */
export const NPC_STAT_BANDS = {
  local: [22, 38],
  g1: [55, 85],
} as const;

export interface Racer extends RacerSpec {
  lane: number;
  dist: number;
  stamina: number;
  staminaMax: number;
  effort: number;
  hopPhase: number; // radians-ish cycle for squash animation
  speed: number;
  form: number; // per-race condition 0.96..1.04
  finished: boolean;
  finishTimeMs: number | null;
  rank: number;
  prevRank: number;
  gutsUntil: number; // race seconds
  gutsCooldownUntil: number;
  emote: "" | "💡" | "🔥" | "💦" | "💡🔥";
  exhausted: boolean;
  /** 黃金分割衝刺中: inside the style's sprint window with stamina left,
   *  INT×61.8% boosts both C and M. 領頭型 shows 🔥, 後上型 💡🔥. */
  awakened: boolean;
  /** Sprint distance in metres: trackM × (INT × 0.00382). */
  sprintDistM: number;
  /** 距離適性最佳距離 D_opt = 600 + Y×12 (metres). */
  optimalDistM: number;
  /** 短途重油箱拖累 factor on C + acceleration: 1 inside the D_opt
   *  ±250m buffer, easing to a 0.90 floor beyond it. */
  tankDrag: number;
  /** 士氣分數 at entry (0~100) and its five-tier condition. The paddock
   *  shows only icon/label/expression — never the score or the roll. */
  morale: number;
  condition: ConditionTier;
  /** Hidden condition roll for this race: ONE integer added to both C
   *  and M. Null until the start instant; revealed post-race only. */
  moraleDelta: number | null;
  /** 純白體 (C/M/Y all < 25): sprint stamina drain halved. */
  whiteBody: boolean;
}

/** 距離適性: optimal race distance from stamina Y. Y25→900m, Y55→1260m,
 *  Y92→1704m. Short types suit 800/1000m, mid 1200m, long 1800m. */
export function optimalDistance(y: number): number {
  return 600 + y * 12;
}

/** 距離適性寬容緩衝區: D_opt ±250m 內 100% 正常發揮, 無任何懲罰. */
export const DISTANCE_BUFFER_M = 250;

/**
 * 短途重油箱拖累 (smoothed): inside D_opt −250m there is no drag at all;
 * beyond the buffer the heavy endurance tank eases speed C and start
 * acceleration down to a 90% floor at worst (was 80%) — a strong,
 * high-morale slime can still muscle through a modest distance gap.
 */
export function tankDragFactor(y: number, trackM: number): number {
  const beyond = optimalDistance(y) - DISTANCE_BUFFER_M - trackM;
  if (beyond <= 0) return 1;
  return Math.max(0.9, 1 - beyond / 5000);
}

export const isWhiteBody = (s: { c: number; m: number; y: number }) =>
  s.c < 25 && s.m < 25 && s.y < 25;

export function staminaPool(y: number, trackM = TRACK_M): number {
  // Longer races get a somewhat larger tank so 1800m tests Y without
  // turning the whole field into exhausted crawlers.
  return (70 + y * 1.5) * Math.pow(trackM / TRACK_M, 0.7);
}

export function makeRacer(spec: RacerSpec, lane: number, trackM = TRACK_M): Racer {
  const pool = staminaPool(spec.y, trackM);
  // NPC 狀態鎖定中間三階: non-player racers are clamped to morale
  // 20~79 no matter what the caller rolled — no 🔥 絕佳 / 💀 絕不佳 NPC.
  const morale = spec.isPlayer
    ? Math.max(0, Math.min(100, spec.morale ?? 50))
    : Math.max(NPC_MORALE_MIN, Math.min(NPC_MORALE_MAX, spec.morale ?? 50));
  return {
    ...spec,
    morale,
    condition: conditionForMorale(morale),
    // Not rolled yet: the hidden integer is cast at the start instant
    // (first stepRace), never in the paddock.
    moraleDelta: null,
    lane,
    dist: 0,
    stamina: pool,
    staminaMax: pool,
    // 領頭型開局點火: effort starts already at sprint level from 0m;
    // 後上型 starts in cheap conservation cruise.
    effort: targetEffort(
      spec.style,
      spec.intel,
      inSprintWindow(spec.style, spec.intel, 0, trackM),
    ),
    hopPhase: rng() * Math.PI * 2,
    speed: 0,
    form: 0.965 + rng() * 0.07,
    finished: false,
    finishTimeMs: null,
    rank: lane + 1,
    prevRank: lane + 1,
    gutsUntil: 0,
    gutsCooldownUntil: 0,
    emote: "",
    exhausted: false,
    awakened: false,
    sprintDistM: trackM * (spec.intel * 0.00382),
    optimalDistM: optimalDistance(spec.y),
    tankDrag: tankDragFactor(spec.y, trackM),
    whiteBody: isWhiteBody(spec),
  };
}

/**
 * Base cruising speed (m/s) from cadence (C) and jump power (M).
 * C is the main speed stat; M contributes less here but owns the mud
 * zone and 鬥根性 guts, so power builds still have their stage.
 */
export function baseSpeed(c: number, m: number): number {
  return (8 + c * 0.095 + m * 0.065) * 1.45;
}

/** 黃金分割: sprint distance ratio = INT×0.382% (INT 100 → 38.2% of track). */
export function sprintRatio(intel: number): number {
  return (intel * 0.382) / 100;
}

/**
 * 黃金分割點火衝刺加成: INT×61.8%, rounded to the exact integer shown
 * on the panel (mirror of sprintBonus in slimeLib) so the value added
 * in stage 3 is precisely the 面板顯示的固定加成.
 */
export function sprintBonus(intel: number): number {
  return Math.round(intel * 0.618);
}

/**
 * Is this racer inside its style's sprint window at `dist` metres?
 * sprintDist = totalDistance × (INT × 0.00382). 領頭型 ignites at 0m and
 * sprints until it has covered sprintDist; 後上型 cruises until the final
 * sprintDist before the line, then ignites to the finish.
 */
export function inSprintWindow(
  style: RunningStyle,
  intel: number,
  dist: number,
  trackM: number,
): boolean {
  const sprintDist = trackM * (intel * 0.00382);
  return style === "front"
    ? dist < sprintDist
    : dist >= trackM - sprintDist;
}

/**
 * Effort by running style.
 * 領頭型: full burn from the gate while the sprint window lasts, then
 * regular cruising — stamina decides whether it survives to the line.
 * 後上型: low-cost small hops (cheaper the smarter) until the final
 * sprint window, then precise ignition.
 */
export function targetEffort(
  style: RunningStyle,
  intel: number,
  sprinting: boolean,
): number {
  if (sprinting) return style === "front" ? 1.16 : 1.22;
  if (style === "front") return 1.0; // sprint spent: regular cruise
  return 0.94 - intel * 0.001; // closer conserving: INT 100 → 0.84
}

export interface RaceState {
  racers: Racer[];
  timeSec: number;
  done: boolean;
  config: RaceConfig;
}

export function createRace(
  specs: RacerSpec[],
  config: RaceConfig = RACE_CONFIGS.local,
): RaceState {
  return {
    racers: specs.map((s, i) => makeRacer(s, i, config.trackM)),
    timeSec: 0,
    done: false,
    config,
  };
}

/**
 * 開跑瞬間擲骰: cast each racer's hidden condition integer from its
 * tier's mirror-symmetric range. ONE integer per racer, added to BOTH
 * speed C and power M (Y and INT are never touched). Idempotent — a
 * racer already rolled keeps its number.
 */
export function rollMoraleConditions(state: RaceState): void {
  for (const r of state.racers) {
    if (r.moraleDelta !== null) continue;
    const { rollLo, rollHi } = r.condition;
    r.moraleDelta = rollLo + Math.floor(rng() * (rollHi - rollLo + 1));
  }
}

/**
 * 三階段運算順序 — stages 1+2 (僅套用於速度 C 與力量 M; 體力 Y 與
 * 最佳賽道距離 D_opt 維持原值不動):
 *   第一階段 狀態後速度 = max(5, 原始速度 C + 狀態實數修正)
 *            狀態後力量 = max(5, 原始力量 M + 狀態實數修正)
 *   第二階段 有效巡航速度 = 狀態後速度×0.618 + 原始智力 INT×0.382
 *            有效巡航力量 = 狀態後力量×0.618 + 原始智力 INT×0.382
 * The condition roll is applied to the raw panel FIRST, then the
 * condition-adjusted values are fused with raw INT by golden ratio.
 * This is the 有效巡航 shown in the post-race report for verification.
 */
export function cruiseStats(
  r: Pick<Racer, "c" | "m" | "intel" | "moraleDelta">,
): { c: number; m: number } {
  const delta = r.moraleDelta ?? 0;
  const condC = Math.max(5, r.c + delta);
  const condM = Math.max(5, r.m + delta);
  return {
    c: condC * 0.618 + r.intel * 0.382,
    m: condM * 0.618 + r.intel * 0.382,
  };
}

/**
 * 第三階段 點火衝刺加成 (純加法疊加, 嚴禁複利相乘):
 *   最終衝刺速度 = 有效巡航速度 + 點火衝刺加成 (面板固定值)
 *   最終衝刺力量 = 有效巡航力量 + 點火衝刺加成
 * The bonus is simply added on top of the stage-2 cruise values —
 * never multiplied through them. Tank drag （重油箱拖累， a separate
 * distance-aptitude factor) still scales cruising speed C only,
 * before the sprint bonus is added, exactly as before this hotfix;
 * the report shows the stage-2 cruise plus the drag multiplier.
 */
export function effectiveStats(
  r: Pick<Racer, "c" | "m" | "intel" | "moraleDelta" | "tankDrag">,
  sprinting: boolean,
): { c: number; m: number } {
  const cruise = cruiseStats(r);
  const bonus = sprinting ? sprintBonus(r.intel) : 0;
  return {
    c: cruise.c * r.tankDrag + bonus,
    m: cruise.m + bonus,
  };
}

function updateRanks(racers: Racer[]) {
  const sorted = [...racers].sort((a, b) => {
    if (a.finished && b.finished)
      return (a.finishTimeMs ?? 0) - (b.finishTimeMs ?? 0);
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.dist - a.dist;
  });
  sorted.forEach((r, i) => {
    r.prevRank = r.rank;
    r.rank = i + 1;
  });
  return sorted;
}

/** Advance the race by dt seconds (already scaled by playback speed). */
export function stepRace(state: RaceState, dt: number): RaceState {
  if (state.done || dt <= 0) return state;
  // 開跑瞬間: the first simulated step casts every hidden condition roll.
  rollMoraleConditions(state);
  state.timeSec += dt;
  const t = state.timeSec;

  for (const r of state.racers) {
    if (r.finished) {
      r.speed = 0;
      continue;
    }
    const cfg = state.config;
    const progress = r.dist / cfg.trackM;
    // 黃金分割衝刺窗 (sprintDist = 賽程 × INT×0.00382): 領頭型從 0m 起跑
    // 瞬間立刻點火 (🔥), 跑滿 sprintDist 後關閉轉巡航; 後上型省力跟跑,
    // 進入距終點最後 sprintDist 時點火 (💡🔥) 直至終點. 衝刺中且體力
    // 未耗盡時 INT×61.8% 同時疊加速度 (C) 與力量 (M); 體力燒乾則熄火.
    // 三階段順序: 先狀態加減 (max(5, 原始 C/M + 修正)) → 再黃金分割
    // 融合 (×0.618 + INT×0.382) 得有效巡航 → 衝刺時純加法疊加面板
    // 點火加成, 互不複利. 只動 C/M, 絕不更動 Y、INT 與 D_opt.
    // 距離適性緩衝區外重油箱拖累最多把巡航速度 C 打 90% 折.
    const inWindow = inSprintWindow(r.style, r.intel, r.dist, cfg.trackM);
    r.awakened = inWindow && r.stamina > 0;
    const { c: effC, m: effM } = effectiveStats(r, r.awakened);

    let effort = targetEffort(r.style, r.intel, inWindow);

    // 鬥根性 guts: in the final straight (last 25%), being overtaken (or
    // staring at a rival just ahead) can ignite a red-eye surge, scaled by M.
    if (
      progress >= 0.75 &&
      t >= r.gutsCooldownUntil &&
      r.stamina > r.staminaMax * 0.04 &&
      effM >= 45
    ) {
      const overtaken = r.rank > r.prevRank;
      const rivalAhead = state.racers.some(
        (o) => o !== r && !o.finished && o.dist > r.dist && o.dist - r.dist < 9,
      );
      if ((overtaken || rivalAhead) && rng() < (Math.min(effM, 130) / 100) * dt * 1.6) {
        r.gutsUntil = t + 3;
        r.gutsCooldownUntil = t + 8;
      }
    }
    const guts = t < r.gutsUntil;
    if (guts) effort += 0.38;

    // Smooth effort changes so pacing shifts read as decisions, not
    // teleports. 重油箱拖累 also dulls acceleration: ramping effort up
    // (起跑加速) is scaled by the same tank-drag factor (90% floor).
    const ramp = effort > r.effort ? r.tankDrag : 1;
    r.effort += (effort - r.effort) * Math.min(1, dt * 2.2 * ramp);

    // Stamina: effort burns quadratically and drain scales with actual
    // speed. 後上型 pre-sprint hops are cheap (smarter = cheaper); the
    // 黃金分割 bonus is paid for by burning stamina while sprinting, so a
    // 領頭型 that torches its tank early cruises home exhausted.
    const conservation = r.awakened
      ? 1.22 - r.intel / 140
      : r.style === "closer"
        ? 1.05 - r.intel / 160
        : 1.18 - r.intel / 200;
    const speedFactor = Math.max(
      0.45,
      Math.min(1.35, (baseSpeed(effC, effM) * r.effort) / 26),
    );
    const awakeningBurn = r.awakened ? 1 + (r.intel / 100) * 0.8 : 1;
    // 長途超距失速 (smoothed): the D_opt +250m buffer is penalty-free;
    // only past the buffer does stamina burn ×1.6 (was ×2.5 past D_opt),
    // so a stat/morale leader can overcome a modest distance gap.
    // 純白體專屬節能: sprint drain halved, so a white closer can spend
    // its full 38.2% sprint window on 800–1000m.
    const bufferEnd = r.optimalDistM + DISTANCE_BUFFER_M;
    const overDistance =
      cfg.trackM > bufferEnd && r.dist > bufferEnd ? 1.6 : 1;
    const whiteSprintSaving = r.whiteBody && r.awakened ? 0.5 : 1;
    const drain =
      Math.pow(r.effort, 2.2) *
      2.0 *
      conservation *
      speedFactor *
      awakeningBurn *
      overDistance *
      whiteSprintSaving *
      (r.glassFoot ? 1.4 : 1) *
      (guts ? 1.5 : 1);
    r.stamina = Math.max(0, r.stamina - drain * dt);
    r.exhausted = r.stamina <= 0;
    if (r.exhausted) r.awakened = false;

    const staminaFactor = r.exhausted
      ? 0.48
      : r.stamina < r.staminaMax * 0.18
        ? 0.88
        : 1;
    const inMud = r.dist >= cfg.mudStart && r.dist < cfg.mudEnd;
    const mudFactor = inMud ? 0.68 + (Math.min(effM, 100) / 100) * 0.32 : 1;

    r.speed =
      baseSpeed(effC, effM) * r.effort * staminaFactor * mudFactor * r.form;
    r.dist += r.speed * dt;

    // Hop cycle: cadence from effective C (awakening visibly quickens it).
    const cadence =
      (1.1 + (Math.min(effC, 130) / 100) * 2.1) * (0.7 + r.effort * 0.45);
    r.hopPhase += dt * cadence * Math.PI * 2 * (r.exhausted ? 0.35 : 1);

    // Emotion bubble. 領頭型開局點火冒 🔥; 後上型末段點火冒 💡🔥.
    if (r.exhausted) r.emote = "💦";
    else if (r.awakened) r.emote = r.style === "front" ? "🔥" : "💡🔥";
    else if (r.stamina < r.staminaMax * 0.12) r.emote = "💦";
    else if (guts) r.emote = "🔥";
    else if (r.style === "closer" && r.intel >= 65 && !inWindow) r.emote = "💡";
    else r.emote = "";

    if (r.dist >= cfg.trackM) {
      r.dist = cfg.trackM;
      r.finished = true;
      r.finishTimeMs = Math.round(t * 1000);
      r.emote = "";
    }
  }

  updateRanks(state.racers);
  if (state.racers.every((r) => r.finished)) state.done = true;
  return state;
}

export function standings(state: RaceState): Racer[] {
  return [...state.racers].sort((a, b) => a.rank - b.rank);
}

// AI opponents: six gene-build personalities, jittered each race, with
// the difficulty split tuned so a newborn player slime (stats ~25~35,
// morale 50) with the right style/distance can reliably fight for a
// local win and bank morale, while G1 stays a bred-generation target.
//   地方賽事 NPC (1000m): base four stats each strictly in 22~38.
//   G1 殿堂賽事 NPC (800/1200/1800m): base four stats each in 55~85.
//   NPC 狀態鎖定中間三階: every opponent's morale is rolled inside
//     20~79 (💧 不調 / 😐 普通 / 😊 好調) — never 🔥 絕佳 (80+) and
//     never 💀 絕不佳 (<=19). The peak burst belongs to the player.
interface AiProfile {
  name: string;
  /** -1..1 bias per stat within the level's stat band. */
  c: number; m: number; y: number; intel: number;
}
const AI_PROFILES: AiProfile[] = [
  { name: "疾風青", c: 1, m: -0.7, y: -0.2, intel: -0.5 },
  { name: "力量桃", c: -0.7, m: 1, y: 0, intel: -0.6 },
  { name: "耐力黃", c: -0.3, m: -0.4, y: 1, intel: 0.2 },
  { name: "智將雪", c: -0.9, m: -0.8, y: -0.5, intel: 1 },
  { name: "平衡凍", c: 0.2, m: 0.1, y: 0.3, intel: 0.4 },
  { name: "紫薯俠", c: 0.6, m: 0.7, y: -0.4, intel: 0 },
];

export function makeOpponents(level: "local" | "g1" = "local"): RacerSpec[] {
  const pool = [...AI_PROFILES].sort(() => rng() - 0.5).slice(0, 5);
  const [lo, hi] = NPC_STAT_BANDS[level];
  const center = (lo + hi) / 2;
  const half = (hi - lo) / 2;
  const stat = (bias: number) =>
    Math.max(lo, Math.min(hi, Math.round(center + bias * (half - 3) + (rng() * 6 - 3))));
  // 中間三階跳動: each of 💧/😐/😊 appears at least once, the other two
  // slots roll randomly among the same three tiers; the score is rolled
  // inside the tier band (always within 20~79).
  const tiers = [
    ...NPC_CONDITION_TIERS,
    NPC_CONDITION_TIERS[Math.floor(rng() * NPC_CONDITION_TIERS.length)]!,
    NPC_CONDITION_TIERS[Math.floor(rng() * NPC_CONDITION_TIERS.length)]!,
  ].sort(() => rng() - 0.5);
  return pool.map((a, i) => {
    const tier = tiers[i] ?? NPC_CONDITION_TIERS[1]!;
    return {
      name: level === "g1" ? `${a.name}·G1` : a.name,
      c: stat(a.c),
      m: stat(a.m),
      y: stat(a.y),
      intel: stat(a.intel),
      morale: Math.max(
        NPC_MORALE_MIN,
        Math.min(
          NPC_MORALE_MAX,
          tier.min + Math.floor(rng() * (tier.max - tier.min + 1)),
        ),
      ),
      // 腳質不由 INT 或體色覆蓋: AI 對手每場同樣擲骰決定領頭/後上,
      // 高智力對手也可能領頭開局點火, 低智力也可能後上末段爆發.
      style: rng() < 0.5 ? "front" : "closer",
    } satisfies RacerSpec;
  });
}
