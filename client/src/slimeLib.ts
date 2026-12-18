import type { ApiResponse } from "./api";
import type { api } from "./api";

export type Slime = ApiResponse<typeof api, "getState">["slimes"][number];
export type MarketListing = ApiResponse<typeof api, "getState">["market"][number];

/** 退役送養回收價 estimate — must match sellValue() in server actions. */
export function sellValue(s: { c: number; m: number; y: number; intel: number }): number {
  return Math.round(25 + (s.c + s.m + s.y) * 0.28 + s.intel * 0.22);
}

export const isWhite = (s: { c: number; m: number; y: number }) =>
  s.c < 25 && s.m < 25 && s.y < 25;
export const isBlack = (s: { c: number; m: number; y: number }) =>
  s.c >= 85 && s.m >= 85 && s.y >= 85;

/** CMY subtractive mixing, exactly per spec: R=255(1-C/100) etc. */
export function cmyRgb(c: number, m: number, y: number) {
  return {
    r: Math.round(255 * (1 - c / 100)),
    g: Math.round(255 * (1 - m / 100)),
    b: Math.round(255 * (1 - y / 100)),
  };
}
export function cmyColor(c: number, m: number, y: number, alpha = 1) {
  const { r, g, b } = cmyRgb(c, m, y);
  return `rgba(${r},${g},${b},${alpha})`;
}
/** Darker rim/shadow derived from the body colour. */
export function cmyShade(c: number, m: number, y: number, alpha = 1) {
  const { r, g, b } = cmyRgb(c, m, y);
  const f = 0.62;
  return `rgba(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)},${alpha})`;
}

export function grade(v: number): { letter: string; color: string } {
  if (v >= 85) return { letter: "S", color: "#e84393" };
  if (v >= 70) return { letter: "A", color: "#f07818" };
  if (v >= 55) return { letter: "B", color: "#2e9e5b" };
  if (v >= 40) return { letter: "C", color: "#1a8fb5" };
  return { letter: "D", color: "#8a9a8f" };
}

/** 正式版模糊等級區間, e.g. lo/hi 落在不同級距時顯示 "C–A". */
export function gradeRange(lo: number, hi: number): string {
  const a = grade(lo).letter;
  const b = grade(hi).letter;
  return a === b ? a : `${a}–${b}`;
}

/** 衝刺距離模糊等級 (由智力決定長短, 正式版不顯示百分比/加成點數). */
export function sprintGrade(intel: number): { letter: string; color: string; label: string } {
  const g = grade(intel);
  const label =
    g.letter === "S" ? "超長衝刺" :
    g.letter === "A" ? "長衝刺" :
    g.letter === "B" ? "中等衝刺" :
    g.letter === "C" ? "短衝刺" : "極短衝刺";
  return { ...g, label };
}

/** 榮譽加成模糊等級 (正式版不顯示 Shift 點數). */
export function honorGrade(total: number): string {
  if (total <= 0) return "—";
  if (total >= 14) return "S";
  if (total >= 8) return "A";
  if (total >= 4) return "B";
  return "C";
}

/** 黑體突變機會模糊標籤 (正式版不顯示機率百分比). */
export function mutationChanceLabel(rate: number): string {
  if (rate >= 0.08) return "稍高";
  if (rate >= 0.04) return "低";
  return "微乎其微";
}

/** 腳質血統傾向模糊標籤 (正式版不顯示擲骰百分比). */
export function styleTendencyLabel(frontPct: number): string {
  if (frontPct >= 75) return "領頭傾向強";
  if (frontPct >= 60) return "略偏領頭";
  if (frontPct > 40) return "領頭／後上接近五五波";
  if (frontPct >= 25) return "略偏後上";
  return "後上傾向強";
}

/** 賽後狀態修正模糊揭曉 (正式版不顯示實際點數). */
export function conditionEffectLabel(delta: number): string {
  if (delta === 0) return "速力持平";
  const mag = Math.abs(delta) >= 10 ? "大幅" : Math.abs(delta) >= 5 ? "明顯" : "小幅";
  return delta > 0 ? `速力${mag}上升 ↑` : `速力${mag}下降 ↓`;
}

export function parseCmy(s: string | null): { c: number; m: number; y: number } | null {
  if (!s) return null;
  const parts = s.split(",").map(Number);
  const [c = 0, m = 0, y = 0] = parts;
  return { c, m, y };
}

export function formatTime(ms: number): string {
  const totalSec = ms / 1000;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec - min * 60;
  return min > 0
    ? `${min}:${sec.toFixed(2).padStart(5, "0")}`
    : `${sec.toFixed(2)} 秒`;
}

/* ---- 完整遺傳血統與生命能量版 helpers (mirror server actions.ts) ---- */

export type PedNode = Slime["pedigree"][number];

export const sexSymbol = (sex: "M" | "F") => (sex === "M" ? "♂" : "♀");
export type RunningStyle = "front" | "closer";
export const styleLabel = (style: RunningStyle) =>
  style === "front" ? "領頭型" : "後上型";
export const styleIcon = (style: RunningStyle) =>
  style === "front" ? "🚀" : "🎯";
/** 距離適性最佳距離 (內部計算用, 正式版介面只顯示距離型態). */
const optimalDistance = (y: number) => 600 + y * 12;
/** 距離型態: 短途 (800/1000m) / 中距離 (1200m) / 長途耐力 (1800m). */
export const distanceType = (y: number) =>
  optimalDistance(y) < 1050
    ? "短途型"
    : optimalDistance(y) < 1450
      ? "中距離型"
      : "長途耐力型";
/** 距離適性寬容緩衝區: D_opt ±250m 內 100% 正常發揮, 無任何懲罰. */
export const DISTANCE_BUFFER_M = 250;
/**
 * 短途重油箱拖累 factor on C + acceleration (mirror of raceSim). Only
 * beyond the ±250m buffer, easing smoothly to a 90% floor (was 80%).
 */
export function tankDragFactor(y: number, trackM: number): number {
  const beyond = optimalDistance(y) - DISTANCE_BUFFER_M - trackM;
  if (beyond <= 0) return 1;
  return Math.max(0.9, 1 - beyond / 5000);
}
/** 適性提示 for a given track (正式版只給定性提示, 不顯示距離/倍率). */
export function distanceFit(y: number, trackM: number): string {
  const dOpt = optimalDistance(y);
  if (Math.abs(trackM - dOpt) <= DISTANCE_BUFFER_M)
    return "◎ 適性良好";
  if (trackM < dOpt)
    return "⚠️ 重油箱拖累（賽程偏短）";
  return "⚠️ 超距失速風險（賽程偏長）";
}

/* ---- 動態士氣狀態系統 (Condition / Morale Gauge 0~100) ---- */

export type MoraleTierKey = "peak" | "good" | "normal" | "poor" | "awful";

export interface MoraleTier {
  key: MoraleTierKey;
  icon: string;
  label: string;
  /** Inclusive morale-score band. */
  min: number;
  max: number;
  /** Hidden integer roll range applied to BOTH C and M at the start
   *  (mirror-symmetric; revealed only in the post-race report). */
  rollLo: number;
  rollHi: number;
  cls: string;
}

export const MORALE_TIERS: MoraleTier[] = [
  { key: "peak", icon: "🔥", label: "絕佳", min: 80, max: 100, rollLo: 0, rollHi: 15, cls: "bg-[#fff3cd] text-[#b8860b]" },
  { key: "good", icon: "😊", label: "好調", min: 60, max: 79, rollLo: -4, rollHi: 10, cls: "bg-[#e3f6e8] text-[#1e7a43]" },
  { key: "normal", icon: "😐", label: "普通", min: 40, max: 59, rollLo: -7, rollHi: 7, cls: "bg-[#eef3ee] text-[#5f7a68]" },
  { key: "poor", icon: "💧", label: "不調", min: 20, max: 39, rollLo: -10, rollHi: 4, cls: "bg-[#e3f2fd] text-[#1565c0]" },
  { key: "awful", icon: "💀", label: "絕不佳", min: 0, max: 19, rollLo: -15, rollHi: 0, cls: "bg-[#eceff1] text-[#455a64]" },
];

export function moraleTier(morale: number): MoraleTier {
  const score = Math.max(0, Math.min(100, morale));
  return MORALE_TIERS.find((t) => score >= t.min && score <= t.max) ?? MORALE_TIERS[2]!;
}

/** 名次士氣增減 (100% 鏡像對稱): +10/+5/+2/-2/-5/-10. Mirror of server. */
export const MORALE_RANK_DELTA = [10, 5, 2, -2, -5, -10];
export const moraleDeltaForRank = (rank: number) =>
  MORALE_RANK_DELTA[rank - 1] ?? 0;
export const moraleAfterRace = (morale: number, rank: number) =>
  Math.max(0, Math.min(100, morale + moraleDeltaForRank(rank)));
export const signed = (v: number) => (v > 0 ? `+${v}` : `${v}`);
export const ENERGY_MAX = 100;
export const RACE_ENERGY_COST = 5;
export const BREED_ENERGY_COST = 10;
/** 農場果凍最大數量 (mirror of server FARM_LIMIT). */
export const FARM_LIMIT = 12;
/** 殿堂保存最大數量, 入殿後無法配種、出賽 (mirror of server HALL_LIMIT). */
export const HALL_LIMIT = 20;


/* ---- 五階榮譽殿堂 (mirror of server/src/honor.ts) ---- */

export type HonorBreakdown = Slime["honor"];
export type G1RaceType = "satsuki" | "derby" | "kiku";

export const G1_RACE_SHORT: Record<G1RaceType, string> = {
  satsuki: "皐月",
  derby: "德比",
  kiku: "菊花",
};
export const G1_DISTANCE_LABEL: Record<G1RaceType, string> = {
  satsuki: "短距離",
  derby: "中距離",
  kiku: "長距離",
};
export const DISTANCE_KINGS: Array<{
  race: G1RaceType;
  icon: string;
  label: string;
  key: "sprintKing" | "milerKing" | "marathonKing";
}> = [
  { race: "satsuki", icon: "⚡", label: "短跑王", key: "sprintKing" },
  { race: "derby", icon: "🐎", label: "千里馬", key: "milerKing" },
  { race: "kiku", icon: "🏔️", label: "馬拉松", key: "marathonKing" },
];

export interface HonorBadge {
  icon: string;
  label: string;
  cls: string;
}

/** Unlocked title badges for cards / fusion slots / pedigree nodes. */
export function honorBadges(h: HonorBreakdown): HonorBadge[] {
  const badges: HonorBadge[] = [];
  if (h.base > 0)
    badges.push({
      icon: "🏅",
      label: `G1制霸 ${h.base}/3`,
      cls: "bg-[#fff3cd] text-[#7a5b00]",
    });
  for (const king of DISTANCE_KINGS) {
    if (h[king.key])
      badges.push({
        icon: king.icon,
        label: king.label,
        cls: "bg-[#e3f2fd] text-[#1565c0]",
      });
  }
  if (h.tripleCrownCount > 0)
    badges.push({
      icon: "🏆",
      label: `三冠王×${h.tripleCrownCount}`,
      cls: "bg-[#23233a] text-[#ffe9a8]",
    });
  if (h.mythTitle)
    badges.push({
      icon: "👑",
      label: "神話",
      cls: "bg-[#4a2a7a] text-[#ffe9a8]",
    });
  else if (h.undefeatedTitle)
    badges.push({
      icon: "🛡️",
      label: "無敗",
      cls: "bg-[#ffe3e3] text-[#b02a2a]",
    });
  return badges;
}

/** 已解鎖稱號清單 (正式版不顯示加分點數, 只看稱號與榮譽等級). */
export function honorTitlesText(h: HonorBreakdown): string {
  const parts: string[] = [];
  if (h.base > 0) parts.push(`🏅G1制霸 ${h.base}/3`);
  for (const king of DISTANCE_KINGS) {
    if (h[king.key]) parts.push(`${king.icon}${king.label}`);
  }
  if (h.tripleCrownCount > 0)
    parts.push(`🏆三冠王×${h.tripleCrownCount}`);
  if (h.mythTitle) parts.push("👑神話");
  else if (h.undefeatedTitle) parts.push("🛡️無敗");
  return parts.length > 0 ? parts.join(" · ") : "尚未獲得榮譽稱號";
}

/**
 * Ancestor occurrences for one side of a prospective child,近 5 代
 * (mirror of sideAncestorOccurrences in server actions): parent gen 1,
 * grandparents gen 2, ... snapshot nodes 14..29 gen 5. Every occurrence
 * is kept so each common-ancestor path contributes to F.
 */
function sideAncestorOccurrences(
  parent: Slime,
): Array<{ id: number; gen: number }> {
  const occurrences = [{ id: parent.id, gen: 1 }];
  const add = (node: PedNode, gen: number) => {
    if (node) occurrences.push({ id: node.id, gen });
  };
  parent.pedigree.slice(0, 2).forEach((n) => add(n, 2));
  parent.pedigree.slice(2, 6).forEach((n) => add(n, 3));
  parent.pedigree.slice(6, 14).forEach((n) => add(n, 4));
  parent.pedigree.slice(14, 30).forEach((n) => add(n, 5));
  return occurrences;
}

/**
 * 近親濃度 F = sum(0.5 ** (n1 + n2 + 1)) over common ancestors
 * (mirror of inbreedingCoefficient in server breeding.ts; n = gen - 1).
 */
export function inbreedingCoefficient(
  sire: Array<{ id: number; gen: number }>,
  dam: Array<{ id: number; gen: number }>,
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
  return Math.max(0, Math.min(1, f));
}

/** 純化強基因位移 inbreed_shift = min(F / 0.125, 1) * 8 (mirror server). */
export const inbreedShift = (f: number) =>
  Math.min(Math.max(0, f) / 0.125, 1.0) * 8.0;

/**
 * 玻璃腳觸發機率曲線 (mirror server): F <= 6.25% → F * 1.6;
 * F > 6.25% → min(0.10 + (F - 0.0625) * 8, 1). 12.5% 約 60%, 25% 必中.
 */
export function glassLegChance(f: number): number {
  const concentration = Math.max(0, f);
  return concentration <= 0.0625
    ? concentration * 1.6
    : Math.min(0.1 + (concentration - 0.0625) * 8.0, 1.0);
}

/** 血統濃度定性標籤 (正式版不顯示 F 百分比). */
export function concentrationLabel(f: number): string {
  if (f <= 0) return "無共同祖先";
  if (f < 0.03125) return "淡";
  if (f < 0.0625) return "中";
  if (f < 0.125) return "濃";
  if (f < 0.25) return "極濃";
  return "極限";
}

/** 玻璃腳風險定性標籤 (正式版不顯示機率百分比). */
export function glassRiskLabel(chance: number): string {
  if (chance <= 0) return "無";
  if (chance <= 0.1) return "低";
  if (chance <= 0.35) return "中";
  if (chance < 1) return "高";
  return "必定";
}

export interface BreedPrediction {
  c: number; m: number; y: number; intel: number;
  lo: { c: number; m: number; y: number; intel: number };
  hi: { c: number; m: number; y: number; intel: number };
  shift: number;
  honorFather: number;
  honorMother: number;
  honorBms: number;
  /** 單隻淨加成 = max 最高頭銜 + 玻璃腳 -5 (netBms 為 0 當母方承接). */
  netFather: number;
  netMother: number;
  netBms: number;
  /** is_glass_leg 狀態: 配種時拖累子代肌肉重心. */
  glassFather: boolean;
  glassMother: boolean;
  glassBms: boolean;
  /** 五階榮譽殿堂逐項明細 for father / mother / BMS (BMS may be a legacy
   *  snapshot with only the total recorded). */
  honorFatherDetail: HonorBreakdown;
  honorMotherDetail: HonorBreakdown;
  honorBmsDetail: HonorBreakdown | null;
  bmsName: string;
  /** True when the mother has no BMS: she carries his 30% base weight
   *  herself (muscle mother total 40%, INT mother total 70%), but her
   *  honor is not counted twice (honorBms contribution = 0). */
  bmsIsMother: boolean;
  /** 近親濃度 F (0 = 無共同祖先, 0.25 = 父女/母子級). */
  inbreedF: number;
  /** 子代玻璃腳觸發機率 (F 曲線). */
  glassChance: number;
  rate: number;
  blackPair: boolean;
  whiteInvolved: boolean;
  /** 前 2 代血統擲骰預覽: 領頭 / 後上百分比 (合計 100). */
  styleFrontPct: number;
  styleCloserPct: number;
}

/**
 * 前 2 代血統樹比例擲骰 odds — mirror of styleOdds() in server actions.
 * 父25 + 母25 / 母父BMS20 + 父父10 + 父母10 + 母母10; 缺失權重由親代
 * 平均承接. INT 與白/黑體永遠不覆蓋腳質.
 */
export function styleOdds(
  father: Slime,
  mother: Slime,
): { frontPct: number; closerPct: number } {
  const entries: Array<{ style: RunningStyle | null; weight: number }> = [
    { style: father.style, weight: 25 },
    { style: mother.style, weight: 25 },
    { style: mother.pedigree[0]?.style ?? null, weight: 20 },
    { style: father.pedigree[0]?.style ?? null, weight: 10 },
    { style: father.pedigree[1]?.style ?? null, weight: 10 },
    { style: mother.pedigree[1]?.style ?? null, weight: 10 },
  ];
  let front = 0;
  let missing = 0;
  for (const e of entries) {
    if (e.style === "front") front += e.weight;
    else if (e.style === null) missing += e.weight;
  }
  if (father.style === "front") front += missing / 2;
  if (mother.style === "front") front += missing / 2;
  return { frontPct: front, closerPct: 100 - front };
}

/** Client mirror of the server breed formula, for the fusion-room preview. */
export function predictBreed(
  father: Slime,
  mother: Slime,
): BreedPrediction {
  const bms = mother.pedigree[0] ?? {
    id: mother.id, name: mother.name, c: mother.c, m: mother.m,
    y: mother.y, intel: mother.intel, sex: mother.sex,
    honor: mother.honorTotal, honors: mother.honor, style: mother.style,
    glassFoot: mother.glassFoot,
  };
  const bmsIsMother = bms.id === mother.id;

  // 近親濃度 F (近 5 代共同祖先累加) + 玻璃腳機率曲線, mirror server.
  const inbreedF = inbreedingCoefficient(
    sideAncestorOccurrences(father),
    sideAncestorOccurrences(mother),
  );
  const glassChance = glassLegChance(inbreedF);

  // 雙軌遺傳 + 榮譽 max 制 (mirror of server breeding.ts):
  // 肌肉 C/M/Y 分別擲 = 父30% + 母10% + (BMS ?? 母)30% +
  //   triangular(-15, +30, mode); 單隻淨加成 = max 最高頭銜 (server
  //   已以 max 制結算 honorTotal / bms.honor) + 玻璃腳 -5 (無未開胡
  //   扣分), total_bonus = clamp(父淨 + 母淨 + bms淨 + inbreed_shift,
  //   -15, 20) (母方承接 BMS 權重時淨加成不重複計算), mode =
  //   clamp(total_bonus, -15, 30) 只推三角分佈重心, 地板/天花板固定.
  // 腦袋 INT = 父20% + 母40% + (BMS ?? 母)30% + uniform(-10, +9),
  //   hard-isolated from honor, glass leg and inbreeding.
  const capped = (v: number) => Math.max(0, Math.min(15, v || 0));
  const honorFather = capped(father.honorTotal);
  const honorMother = capped(mother.honorTotal);
  const honorBms = bmsIsMother ? 0 : capped(bms.honor);
  const glassFather = father.glassFoot;
  const glassMother = mother.glassFoot;
  const glassBms = !bmsIsMother && bms.glassFoot;
  const netFather = honorFather + (glassFather ? -5 : 0);
  const netMother = honorMother + (glassMother ? -5 : 0);
  const netBms = bmsIsMother ? 0 : honorBms + (glassBms ? -5 : 0);
  const shift = Math.max(
    -15,
    Math.min(20, netFather + netMother + netBms + inbreedShift(inbreedF)),
  );
  const muscleLoBound = -15;
  const muscleHiBound = 30;

  const muscleKeys = ["c", "m", "y"] as const;
  type MuscleKey = (typeof muscleKeys)[number];
  const muscleBase = (k: MuscleKey) =>
    father[k] * 0.3 + mother[k] * 0.1 + bms[k] * 0.3;
  const intelBase = father.intel * 0.2 + mother.intel * 0.4 + bms.intel * 0.3;
  const clamp100 = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
  // 預估中值 = 三角分佈期望值 (地板 + 天花板 + mode) / 3.
  const mode = Math.max(-15, Math.min(30, shift));
  const mid = (k: MuscleKey) =>
    clamp100(muscleBase(k) + (muscleLoBound + muscleHiBound + mode) / 3);
  const loOf = (k: MuscleKey) => clamp100(muscleBase(k) + muscleLoBound);
  const hiOf = (k: MuscleKey) => clamp100(muscleBase(k) + muscleHiBound);

  const whiteInvolved = isWhite(father) || isWhite(mother);
  let rate = 0;
  if (whiteInvolved) {
    // 正式版階梯式黑化突變率: 白×彩 1% / 白×白 4% / 白體近親 8%
    // (近親 = F>0; 介面只顯示模糊機會標籤, 不顯示百分比).
    if (inbreedF > 0) rate = 0.08;
    else if (isWhite(father) && isWhite(mother)) rate = 0.04;
    else rate = 0.01;
  }

  const odds = styleOdds(father, mother);
  return {
    c: mid("c"), m: mid("m"), y: mid("y"), intel: clamp100(intelBase - 0.5),
    lo: { c: loOf("c"), m: loOf("m"), y: loOf("y"), intel: clamp100(intelBase - 10) },
    hi: { c: hiOf("c"), m: hiOf("m"), y: hiOf("y"), intel: clamp100(intelBase + 9) },
    shift,
    honorFather,
    honorMother,
    honorBms,
    netFather,
    netMother,
    netBms,
    glassFather,
    glassMother,
    glassBms,
    honorFatherDetail: father.honor,
    honorMotherDetail: mother.honor,
    honorBmsDetail: bmsIsMother ? null : bms.honors,
    bmsName: bmsIsMother ? `${mother.name}（母方承接）` : bms.name,
    bmsIsMother,
    inbreedF,
    glassChance,
    rate,
    blackPair: isBlack(father) && isBlack(mother),
    whiteInvolved,
    styleFrontPct: odds.frontPct,
    styleCloserPct: odds.closerPct,
  };
}
