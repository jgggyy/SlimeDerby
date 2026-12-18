// 五階榮譽殿堂 (Five-Tier Honor Hall) — pure honor state machine.
//
// Five breeding-inheritance title modules, applied to father + mother +
// BMS (母父) in the muscle (C/M/Y) inheritance track only — INT is
// hard-isolated from honor. Max 制 (只取最高榮譽): one slime's positive
// honor is max(已達成頭銜列表, default=0) — different titles and repeat
// completions NEVER add up (神話 +15 / 無敗 +8 / 三冠王 +6 / 距離王者
// +4 / G1 制霸最高 +3; e.g. 神話+三冠+G1制霸 together still count +15
// only). Net bonus = that max title plus -5 if the slime carries the
// glass-leg state (is_glass_leg, stored as slimes.glass_foot) — there is
// NO 未開胡 deduction: a slime retiring with no race record loses
// nothing, keeping its bloodline potential a surprise. The
// father+mother+BMS total bonus (plus the inbreeding-concentration
// shift) is clamped to [-15, +20]
// and only pushes the muscle triangular distribution's mode — the
// [-15, +30] floor/ceiling never move (see breeding.ts).
//   1. 🏅 G1 制霸基礎分: +1 per distinct G1 distance ever won (max +3).
//   2. ⚡ 短跑王 / 🐎 千里馬 / 🏔️ 馬拉松: +4 each, permanent, coexisting —
//      3 consecutive wins at the same G1 distance in the G1 record.
//   3. 🏆 三冠王: +6 once (repeat completions are recorded as history and
//      still count toward 無敗/神話 qualification, but never stack) —
//      3 consecutive G1 wins covering short/mid/long in any order;
//      progress resets on completion so the next triple can be challenged.
//   4. 🛡️ 無敗: +8 — career >= 10 races, 100% wins (0 losses), >= 8 G1
//      wins and >= 1 triple crown (up to 2 local warm-up wins may be mixed
//      in on the way to 10 races).
//   5. 👑 神話: +15, replaces 無敗 (highest of the two, never stacked) —
//      open condition only: 0 career losses, >= 10 G1 wins, >= 2 triple
//      crowns. No cap on total races or local warm-ups: the player decides
//      whether to mix in local races (they must still be won — any loss
//      anywhere ends the qualification).
//
// Streak rules: distance-king and triple-crown streaks are judged on the
// G1 record only ("在 G1 出賽紀錄中連續…"), so local races neither advance
// nor break them; a G1 non-win resets both streaks (unlocked titles and
// completed triple crowns are permanent). Any loss anywhere ends the
// 無敗/神話 qualification for good — the other modules are untouched.

/** 單隻榮譽加成硬封頂 (per-slime honor bonus cap). */
export const HONOR_SINGLE_CAP = 15;
/** 血統榮譽總和封頂: min(父 + 母 + BMS, 20). */
export const HONOR_TOTAL_CAP = 20;

export type G1RaceType = "satsuki" | "derby" | "kiku";
export type HonorRaceType = "local" | G1RaceType;

export const DISTANCE_KING: Record<
  G1RaceType,
  { icon: string; label: string; field: "sprintKing" | "milerKing" | "marathonKing" }
> = {
  satsuki: { icon: "⚡", label: "短跑王", field: "sprintKing" },
  derby: { icon: "🐎", label: "千里馬", field: "milerKing" },
  kiku: { icon: "🏔️", label: "馬拉松", field: "marathonKing" },
};

export interface HonorState {
  g1Satsuki: number;
  g1Derby: number;
  g1Kiku: number;
  sprintKing: number;
  milerKing: number;
  marathonKing: number;
  tripleCrownCount: number;
  /** Current same-distance G1 win streak (distance-king progress). */
  g1StreakType: G1RaceType | null;
  g1StreakCount: number;
  /** Last up-to-2 G1 wins since the last triple completion / G1 non-win,
   *  oldest first. A third win distinct from both completes a triple;
   *  otherwise the window slides (S,S,D -> [S,D], so K still completes). */
  tripleProgress: G1RaceType[];
  g1Wins: number;
  races: number;
  wins: number;
  losses: number;
  undefeated: number;
}

export const emptyHonorState = (): HonorState => ({
  g1Satsuki: 0,
  g1Derby: 0,
  g1Kiku: 0,
  sprintKing: 0,
  milerKing: 0,
  marathonKing: 0,
  tripleCrownCount: 0,
  g1StreakType: null,
  g1StreakCount: 0,
  tripleProgress: [],
  g1Wins: 0,
  races: 0,
  wins: 0,
  losses: 0,
  undefeated: 1,
});

export interface HonorBreakdown {
  /** 🏅 G1 制霸基礎分 0..3 */
  base: number;
  sprintKing: boolean;
  milerKing: boolean;
  marathonKing: boolean;
  /** ⚡/🐎/🏔️ 已解鎖數量換算 (0/4/8/12; max 制下僅作明細, 不相加) */
  kingsTotal: number;
  tripleCrownCount: number;
  /** 🏆 = +6 if ever completed (repeats never stack) */
  tripleTotal: number;
  undefeatedTitle: boolean;
  mythTitle: boolean;
  /** 🛡️ +8 or 👑 +15 (highest of the two), else 0 */
  undefeatedBonus: number;
  /** max 制正榮譽: 只取最高那 1 個頭銜, 一律不相加. */
  total: number;
}

const baseScore = (s: HonorState) =>
  (s.g1Satsuki ? 1 : 0) + (s.g1Derby ? 1 : 0) + (s.g1Kiku ? 1 : 0);

const zeroLosses = (s: HonorState) => s.losses === 0 && s.undefeated !== 0;

const allWins = (s: HonorState) =>
  zeroLosses(s) && s.races >= 10 && s.wins >= s.races;

export function honorBreakdown(s: HonorState): HonorBreakdown {
  const base = baseScore(s);
  const kingsTotal =
    (s.sprintKing ? 4 : 0) + (s.milerKing ? 4 : 0) + (s.marathonKing ? 4 : 0);
  // 頭銜不疊加: 三冠王不管達成幾次只計 +6 一次 (次數僅作歷史紀錄與
  // 無敗/神話資格判定).
  const tripleTotal = s.tripleCrownCount > 0 ? 6 : 0;
  // 👑 神話 open condition: 0 losses + >=10 G1 wins + >=2 triple crowns.
  // Deliberately no total-race / local warm-up cap — mixing in local
  // races is the player's choice (wins keep the qualification, a loss
  // ends it via zeroLosses).
  const mythTitle =
    zeroLosses(s) && s.g1Wins >= 10 && s.tripleCrownCount >= 2;
  const undefeatedTitle =
    !mythTitle && allWins(s) && s.g1Wins >= 8 && s.tripleCrownCount >= 1;
  const undefeatedBonus = mythTitle ? 15 : undefeatedTitle ? 8 : 0;
  return {
    base,
    sprintKing: s.sprintKing !== 0,
    milerKing: s.milerKing !== 0,
    marathonKing: s.marathonKing !== 0,
    kingsTotal,
    tripleCrownCount: s.tripleCrownCount,
    tripleTotal,
    undefeatedTitle,
    mythTitle,
    undefeatedBonus,
    // max 制: 只取最高那 1 個頭銜 (神話 +15 / 無敗 +8 / 三冠王 +6 /
    // 距離王者 +4 / G1 制霸 base 最高 +3), 不同頭銜與重複達成不相加.
    total: Math.max(
      0,
      base,
      s.sprintKing || s.milerKing || s.marathonKing ? 4 : 0,
      tripleTotal,
      undefeatedBonus,
    ),
  };
}

export const honorScore = (s: HonorState) => honorBreakdown(s).total;

/** Clamp any stored/legacy honor total into the per-slime cap. */
export const cappedHonor = (v: number) =>
  Math.max(0, Math.min(HONOR_SINGLE_CAP, v || 0));

/** 玻璃腳 (is_glass_leg) 對單隻淨加成的偏移: 配種時拖累下一代肌肉重心. */
export const GLASS_LEG_NET_PENALTY = -5;

/**
 * 單隻淨加成 = max(已達成頭銜列表, default=0) + (-5 if is_glass_leg
 * else 0). 沒有「未開胡」扣分: 無戰績退役不扣分, 保留血統潛力驚喜感.
 * 肌肉軌專用, INT 永遠不吃.
 */
export const netHonorBonus = (positiveHonor: number, isGlassLeg = false) =>
  cappedHonor(positiveHonor) + (isGlassLeg ? GLASS_LEG_NET_PENALTY : 0);

export interface HonorTransition {
  next: HonorState;
  notes: string[];
}

/**
 * Settle one finished race into the honor state. `raceName` is only used
 * for the first-title note. Pure: the input state is not mutated.
 */
export function applyRaceHonor(
  prev: HonorState,
  raceType: HonorRaceType,
  rank: number,
  raceName: string,
): HonorTransition {
  const next: HonorState = {
    ...prev,
    tripleProgress: [...prev.tripleProgress],
    races: prev.races + 1,
  };
  // Player-facing notes are unlock announcements only (plus losing an
  // already-held 無敗/神話 title): progress, streaks and qualification
  // state stay hidden for the player to discover.
  const notes: string[] = [];
  const won = rank === 1;
  const before = honorBreakdown(prev);

  if (won) {
    next.wins += 1;
    if (raceType !== "local") {
      next.g1Wins += 1;
      // 1. 🏅 G1 制霸基礎分: each distance counts once, no streak needed.
      const flag =
        raceType === "satsuki"
          ? "g1Satsuki"
          : raceType === "derby"
            ? "g1Derby"
            : "g1Kiku";
      if (!next[flag]) {
        next[flag] = 1;
        notes.push(`🏅 ${raceName}首冠！`);
      }
      // 2. ⚡/🐎/🏔️ 距離王者: 3 consecutive same-distance G1 wins.
      if (next.g1StreakType === raceType) next.g1StreakCount += 1;
      else {
        next.g1StreakType = raceType;
        next.g1StreakCount = 1;
      }
      const king = DISTANCE_KING[raceType];
      if (next.g1StreakCount >= 3 && !next[king.field]) {
        next[king.field] = 1;
        notes.push(`${king.icon} ${king.label}解鎖！`);
      }
      // 3. 🏆 三冠王: 3 consecutive G1 wins, all different distances, any
      // order. Completion resets progress; the next triple starts fresh.
      const candidate = [...next.tripleProgress, raceType];
      if (candidate.length === 3 && new Set(candidate).size === 3) {
        next.tripleCrownCount += 1;
        next.tripleProgress = [];
        notes.push(
          next.tripleCrownCount === 1
            ? "🏆 三冠王達成！"
            : `🏆 三冠王第 ${next.tripleCrownCount} 次達成！`,
        );
      } else {
        // Slide the window: S,S,D keeps [S,D] so a following K still
        // completes with three consecutive distinct-distance wins.
        next.tripleProgress = candidate.slice(-2);
      }
    }
    // 4/5. 🛡️ 無敗 / 👑 神話 unlock transitions (checked after every win,
    // local warm-ups included — 神話 has no warm-up cap, only 0 losses).
    const after = honorBreakdown(next);
    if (after.mythTitle && !before.mythTitle) {
      notes.push(
        "👑 神話解鎖！",
      );
    } else if (after.undefeatedTitle && !before.undefeatedTitle) {
      notes.push(
        "🛡️ 無敗解鎖！",
      );
    }
  } else {
    next.losses += 1;
    next.undefeated = 0;
    if (before.undefeatedBonus > 0) {
      notes.push(
        `⚠️ ${before.mythTitle ? "👑 神話" : "🛡️ 無敗"}稱號取消`,
      );
    }
    if (raceType !== "local") {
      // A G1 non-win breaks both G1 streaks; unlocked titles stay.
      next.tripleProgress = [];
      next.g1StreakType = null;
      next.g1StreakCount = 0;
    }
  }

  return { next, notes };
}

/**
 * Replay a slime's recorded G1 history (oldest first) to backfill the
 * honor-hall fields for saves created before this system existed.
 * Local races are ignored for streaks, exactly as in live settlement.
 */
export function replayHonorHistory(
  entries: Array<{ raceType: string; rank: number }>,
): Pick<
  HonorState,
  | "sprintKing"
  | "milerKing"
  | "marathonKing"
  | "tripleCrownCount"
  | "g1StreakType"
  | "g1StreakCount"
  | "tripleProgress"
> {
  let state = emptyHonorState();
  for (const e of entries) {
    if (e.raceType !== "satsuki" && e.raceType !== "derby" && e.raceType !== "kiku") {
      continue;
    }
    state = applyRaceHonor(state, e.raceType, e.rank, "").next;
  }
  return {
    sprintKing: state.sprintKing,
    milerKing: state.milerKing,
    marathonKing: state.marathonKing,
    tripleCrownCount: state.tripleCrownCount,
    g1StreakType: state.g1StreakType,
    g1StreakCount: state.g1StreakCount,
    tripleProgress: state.tripleProgress,
  };
}

export function parseTripleProgress(raw: string | null): G1RaceType[] {
  if (!raw) return [];
  return raw
    .split(",")
    .filter(
      (t): t is G1RaceType => t === "satsuki" || t === "derby" || t === "kiku",
    )
    .slice(-2);
}

export const serializeTripleProgress = (p: G1RaceType[]) => p.join(",");
