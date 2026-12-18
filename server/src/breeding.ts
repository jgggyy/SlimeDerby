// 配種雙軌遺傳公式 (pure breeding math, mirrored in client slimeLib).
//
// 榮譽 max 制 (僅供肌肉軌): 單隻正榮譽只取已達成頭銜中數值最高的那
// 1 個 (神話 +15 / 無敗 +8 / 三冠王 +6 / 距離王者 +4 / G1 制霸最高
// +3, 無頭銜 0), 不同頭銜與重複達成一律不相加 — 見 honor.ts.
// 單隻淨加成 = max(頭銜列表, default=0) + (-5 if is_glass_leg else 0)
// (netHonorBonus; 沒有「未開胡」扣分, 無戰績退役不扣分).
// 血統總加成 (缺 BMS 不重複算雙倍淨加成):
//   total_bonus = clamp(父淨加成 + 母淨加成 + bms淨加成 + inbreed_shift,
//                       -15, 20)
//
// 軌道一 肌肉 C / M / Y (分別擲) — 三角分佈機率偏移:
//   base_muscle = 父*0.3 + 母*0.1 + (BMS ?? 母)*0.3  (無 BMS 時母方
//                 承接 30%, 合計占 40%, 但淨加成不重複計算)
//   mode        = clamp(total_bonus, -15, 30)
//   rand_val    = triangular(-15, +30, mode)   (地板/天花板固定,
//                 榮譽、玻璃腳與血統濃度只推重心, 不改區間)
//   child       = clamp(base_muscle + rand_val, 0, 100)
//
// 軌道二 腦袋 INT — 獨立純隨機, 完全排除榮譽、玻璃腳與近親位移:
//   base_int    = 父_INT*0.2 + 母_INT*0.4 + (BMS_INT ?? 母_INT)*0.3
//                 (無 BMS 時母方承接 30%, 合計占 70%)
//   child_int   = clamp(base_int + uniform(-10, +9), 0, 100)
//   獎盃買得到肌肉, 買不到腦子。
//
// 近親濃度 F (取代舊 2×2 / 3×3 / 3×4 / 4×4 查表矩陣):
//   抓父、母雙方近 5 代共同祖先, 每條共同祖先路徑累加
//   F = sum(0.5 ** (n1 + n2 + 1)), n1/n2 = 父方/母方到該共同祖先的
//   代數 (親代本人 n=0, 祖父母 n=1, ...). 例: 父×女 F=25%,
//   半同胞 F=12.5%, 表親 (兩位共同祖父母) F=6.25%.
//   純化強基因位移 inbreed_shift = min(F / 0.125, 1.0) * 8.0
//   (0%~12.5% 線性拉升 0→+8, 超過 12.5% 封頂 +8), 併入 total_bonus.
//   玻璃腳觸發機率綁定 F:
//     F <= 6.25%: 機率 = F * 1.6 (約 10% 以下)
//     F >  6.25%: 機率 = min(0.10 + (F - 0.0625) * 8.0, 1.0)
//     (12.5% 時約 60%, 25% 必中)

import { HONOR_TOTAL_CAP } from "./honor";

/** 肌肉三角分佈固定地板 / 天花板. */
export const MUSCLE_RANDOM_MIN = -15;
export const MUSCLE_RANDOM_MAX = 30;
/** INT 獨立純隨機區間 uniform(-10, +9), 不吃榮譽/玻璃腳/近親位移. */
export const INTEL_RANDOM_MIN = -10;
export const INTEL_RANDOM_MAX = 9;
/** 血統總加成下限 (玻璃腳淨加成可把 total_bonus 壓到 -15). */
export const TOTAL_BONUS_FLOOR = -15;

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

/**
 * 一側血統中的祖先出現紀錄. gen 是從子代往上數的代數: 親代本人
 * gen=1, 祖父母 gen=2, ..., 第 5 代 gen=5 (即公式裡的 n = gen - 1).
 * 同一祖先在同一側出現多次 (血統已近親) 時每條路徑各留一筆.
 */
export interface AncestorOccurrence {
  id: number;
  gen: number;
}

/**
 * 近親濃度 F = sum over common ancestors of 0.5 ** (n1 + n2 + 1),
 * n = gen - 1, so each sire/dam occurrence pair contributes
 * 0.5 ** (gen1 + gen2 - 1). 無共同祖先時 F=0.
 */
export function inbreedingCoefficient(
  sire: AncestorOccurrence[],
  dam: AncestorOccurrence[],
): number {
  const damGens = new Map<number, number[]>();
  for (const o of dam) {
    const gens = damGens.get(o.id);
    if (gens) gens.push(o.gen);
    else damGens.set(o.id, [o.gen]);
  }
  let f = 0;
  for (const o of sire) {
    const gens = damGens.get(o.id);
    if (!gens) continue;
    for (const gen2 of gens) f += 0.5 ** (o.gen + gen2 - 1);
  }
  return clamp(f, 0, 1);
}

/**
 * 純化強基因位移: inbreed_shift = min(F / 0.125, 1.0) * 8.0.
 * F=0 → 0, F=6.25% → +4, F>=12.5% → 封頂 +8. 肌肉軌專用.
 */
export function inbreedShift(f: number): number {
  return Math.min(Math.max(0, f) / 0.125, 1.0) * 8.0;
}

/**
 * 玻璃腳觸發機率曲線 (綁定近親濃度 F):
 * F <= 6.25% → F * 1.6; F > 6.25% → min(0.10 + (F - 0.0625) * 8.0, 1.0).
 * F=12.5% → 60%, F=25% → 100% 必中.
 */
export function glassLegChance(f: number): number {
  const concentration = Math.max(0, f);
  return concentration <= 0.0625
    ? concentration * 1.6
    : Math.min(0.1 + (concentration - 0.0625) * 8.0, 1.0);
}

/**
 * 血統總加成: clamp(父淨加成 + 母淨加成 + bms淨加成 + inbreed_shift,
 * -15, 20). 三方都傳入淨加成 (max 制最高頭銜 + 玻璃腳 -5, 見
 * netHonorBonus); 母方無 BMS 時 bmsNet 傳 null (她承接 30% 血統
 * 權重, 但淨加成不重複計算雙倍). 肌肉軌專用.
 */
export function breedTotalBonus(
  fatherNet: number,
  motherNet: number,
  bmsNet: number | null,
  shift: number,
): number {
  const sum = fatherNet + motherNet + (bmsNet ?? 0) + shift;
  return clamp(sum, TOTAL_BONUS_FLOOR, HONOR_TOTAL_CAP);
}

/** 肌肉三角分佈重心: mode = clamp(total_bonus, -15, 30). */
export function breedMuscleMode(totalBonus: number): number {
  return clamp(totalBonus, MUSCLE_RANDOM_MIN, MUSCLE_RANDOM_MAX);
}

/**
 * triangular(-15, +30, mode) 抽樣 (inverse CDF). `roll` 是 uniform
 * [0, 1) 樣本, 可注入供測試. 期望值 = (-15 + 30 + mode) / 3.
 */
export function triangularMuscleRandom(
  mode: number,
  roll: number = Math.random(),
): number {
  const lo = MUSCLE_RANDOM_MIN;
  const hi = MUSCLE_RANDOM_MAX;
  const c = clamp(mode, lo, hi);
  const u = clamp(roll, 0, 1);
  const fc = (c - lo) / (hi - lo);
  return u < fc
    ? lo + Math.sqrt(u * (hi - lo) * (c - lo))
    : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - c));
}

/** 三角分佈期望值 (融合預覽中值用): (地板 + 天花板 + mode) / 3. */
export const expectedMuscleRandom = (mode: number) =>
  (MUSCLE_RANDOM_MIN + MUSCLE_RANDOM_MAX + clamp(mode, MUSCLE_RANDOM_MIN, MUSCLE_RANDOM_MAX)) / 3;

/** 肌肉血統基礎值: 父 30% + 母 10% + (BMS ?? 母) 30%. */
export const breedMuscleBase = (father: number, mother: number, bms: number) =>
  father * 0.3 + mother * 0.1 + bms * 0.3;

/** 腦袋血統基礎值: 父 20% + 母 40% + (BMS ?? 母) 30%. */
export const breedIntelBase = (father: number, mother: number, bms: number) =>
  father * 0.2 + mother * 0.4 + bms * 0.3;

/**
 * 子代單項肌肉: clamp(base + triangular(-15, +30, mode), 0, 100),
 * C / M / Y 分別擲, mode = clamp(total_bonus, -15, 30).
 */
export function rollChildMuscle(
  base: number,
  totalBonus: number,
  roll: number = Math.random(),
): number {
  const mode = breedMuscleMode(totalBonus);
  return clamp(Math.round(base + triangularMuscleRandom(mode, roll)), 0, 100);
}

/**
 * 子代 INT: clamp(base + uniform(-10, +9), 0, 100). 完全排除榮譽、
 * 玻璃腳與近親位移. `roll` 是 uniform [0, 1) 樣本, 可注入供測試.
 */
export function rollChildIntel(
  base: number,
  roll: number = Math.random(),
): number {
  const rand =
    INTEL_RANDOM_MIN + clamp(roll, 0, 1) * (INTEL_RANDOM_MAX - INTEL_RANDOM_MIN);
  return clamp(Math.round(base + rand), 0, 100);
}
