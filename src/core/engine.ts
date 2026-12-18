// 《果凍德比 Slime Derby》核心引擎 — 純 TypeScript、無 React/DOM/伺服器依賴。
// 配種雙軌、榮譽 max 制、近親濃度 F、玻璃腳、血統出生快照、生命能量、
// 牧場12/殿堂20、市集、士氣與獎金結算全在此；UI 只渲染與跑 Canvas 比賽。
// 未來接 MCP / 讓 AI 遊玩：new SlimeDerbyGame(save?, rng?) 後呼叫同名方法即可，
// 存檔為可 JSON 序列化的 GameSave（exportSave/importSave）。
import {
  applyRaceHonor, cappedHonor, honorBreakdown,
  honorScore as honorScoreOf, netHonorBonus, parseTripleProgress,
  replayHonorHistory, serializeTripleProgress,
  type HonorBreakdown, type HonorState,
} from "./honor";
import {
  breedIntelBase, breedMuscleBase, breedTotalBonus, glassLegChance,
  inbreedShift, inbreedingCoefficient, rollChildIntel, rollChildMuscle,
  type AncestorOccurrence,
} from "./breeding";
export type { HonorBreakdown } from "./honor";
export { cappedHonor };

export type Sex = "M" | "F";
export type Style = "front" | "closer";
export type RaceType = "local" | "satsuki" | "derby" | "kiku";
export type Location = "farm" | "hall";

/** 可序列化果凍紀錄（原 SQLite row 的純前端對應）。 */
export interface SlimeRecord {
  id: number; name: string; c: number; m: number; y: number; intel: number;
  generation: number; parentAId: number | null; parentBId: number | null;
  parentACmy: string | null; parentBCmy: string | null;
  glassFoot: number; breedEnergy: number; sex: Sex; energy: number;
  fatherId: number | null; motherId: number | null; pedigree: string | null;
  g1Satsuki: number; g1Derby: number; g1Kiku: number;
  tripleCrown: number; crownStage: number; tripleCrownCount: number;
  sprintKing: number; milerKing: number; marathonKing: number;
  g1StreakType: "satsuki" | "derby" | "kiku" | null; g1StreakCount: number;
  tripleProgress: string; g1Wins: number; losses: number; undefeated: number;
  pendingRace: string | null; location: Location; hallAt: string | null;
  style: Style; morale: number; races: number; wins: number;
  bestTimeMs: number | null; createdAt: string;
}
export interface MarketRecord {
  id: number; name: string; c: number; m: number; y: number; intel: number;
  kind: "specialist" | "mixed" | "white"; price: number; sex: Sex; style: Style;
  createdAt: string;
}
export interface RaceRecord {
  id: number; slimeId: number; slimeName: string; rank: number; prize: number;
  timeMs: number; raceType: string; raceName: string; createdAt: string;
}
export interface GameSave {
  version: 1; gold: number; totalRaces: number; totalBreeds: number;
  seeded: number; marketRefreshCost: number; honorHallV2: number;
  slimes: SlimeRecord[]; market: MarketRecord[]; history: RaceRecord[];
  nextSlimeId: number; nextMarketId: number; nextRaceId: number;
}
export interface PedNodeOut {
  id: number; name: string; c: number; m: number; y: number; intel: number;
  sex: Sex; honor: number; honors: HonorBreakdown | null;
  style: Style | null; glassFoot: boolean;
}
export interface SlimeOut {
  id: number; name: string; sex: Sex; style: Style; morale: number;
  c: number; m: number; y: number; intel: number; energy: number;
  generation: number; fatherId: number | null; motherId: number | null;
  parentACmy: string | null; parentBCmy: string | null; glassFoot: boolean;
  pedigree: Array<PedNodeOut | null>; honor: HonorBreakdown; honorTotal: number;
  tripleCrownCount: number;
  tripleProgress: Array<"satsuki" | "derby" | "kiku">;
  g1StreakType: "satsuki" | "derby" | "kiku" | null; g1StreakCount: number;
  g1Satsuki: boolean; g1Derby: boolean; g1Kiku: boolean;
  g1Wins: number; losses: number; undefeated: boolean;
  races: number; wins: number; bestTimeMs: number | null;
  location: Location; hallAt: string | null;
}
export interface ListingOut {
  id: number; name: string; sex: Sex; style: Style; c: number; m: number;
  y: number; intel: number; kind: string; price: number;
}
export interface GameStateOut {
  slimes: SlimeOut[]; market: ListingOut[]; marketRefreshCost: number;
  farmLimit: number; hallLimit: number; farmCount: number; hallCount: number;
  gold: number; totalRaces: number; totalBreeds: number;
  history: Array<{ id: number; slimeName: string; rank: number; prize: number;
    timeMs: number; raceType: string; raceName: string; createdAt: string }>;
}

// 可注入亂數（測試 / AI 重現用）；預設 Math.random。
let rng: () => number = Math.random;
export function setRng(fn: (() => number) | null) { rng = fn ?? Math.random; }
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const rand = (lo: number, hi: number) => lo + rng() * (hi - lo);
const randInt = (lo: number, hi: number) => Math.round(rand(lo, hi));
const isWhite = (s: { c: number; m: number; y: number }) => s.c < 25 && s.m < 25 && s.y < 25;
const isBlack = (s: { c: number; m: number; y: number }) => s.c >= 85 && s.m >= 85 && s.y >= 85;
export const ENERGY_MAX = 100;
export const MORALE_START = 50;
export const MORALE_RANK_DELTA = [10, 5, 2, -2, -5, -10];
export const RACE_ENERGY_COST = 5;
export const BREED_ENERGY_COST = 10;
export const FARM_LIMIT = 12;
export const HALL_LIMIT = 20;
const RACE_NAMES: Record<RaceType, string> = {
  local: "地方賽事 1000m", satsuki: "皐月果凍賞 G1",
  derby: "果凍德比 G1", kiku: "菊花果凍賞 G1",
};
const PRIZES: Record<RaceType, number[]> = {
  local: [500, 300, 200, 120, 80, 50],
  satsuki: [1500, 900, 600, 0, 0, 0],
  derby: [1500, 900, 600, 0, 0, 0],
  kiku: [1500, 900, 600, 0, 0, 0],
};
export function emptySave(): GameSave {
  return { version: 1, gold: START_GOLD, totalRaces: 0, totalBreeds: 0,
    seeded: 0, marketRefreshCost: MARKET_REFRESH_BASE, honorHallV2: 1,
    slimes: [], market: [], history: [],
    nextSlimeId: 1, nextMarketId: 1, nextRaceId: 1 };
}
function newSlime(save: GameSave, partial: Partial<SlimeRecord> & Pick<SlimeRecord,"name"|"c"|"m"|"y"|"intel"|"sex"|"style">): SlimeRecord {
  const s: SlimeRecord = {
    id: save.nextSlimeId++, generation: 1, parentAId: null, parentBId: null,
    parentACmy: null, parentBCmy: null, glassFoot: 0, breedEnergy: 3,
    energy: ENERGY_MAX, fatherId: null, motherId: null, pedigree: null,
    g1Satsuki: 0, g1Derby: 0, g1Kiku: 0, tripleCrown: 0, crownStage: 0,
    tripleCrownCount: 0, sprintKing: 0, milerKing: 0, marathonKing: 0,
    g1StreakType: null, g1StreakCount: 0, tripleProgress: "", g1Wins: 0,
    losses: 0, undefeated: 1, pendingRace: null, location: "farm",
    hallAt: null, morale: MORALE_START, races: 0, wins: 0, bestTimeMs: null,
    createdAt: new Date().toISOString(), ...partial,
  };
  save.slimes.push(s);
  return s;
}

function honorStateOf(s: SlimeRecord): HonorState {
  return {
    g1Satsuki: s.g1Satsuki,
    g1Derby: s.g1Derby,
    g1Kiku: s.g1Kiku,
    sprintKing: s.sprintKing,
    milerKing: s.milerKing,
    marathonKing: s.marathonKing,
    tripleCrownCount: s.tripleCrownCount,
    g1StreakType: s.g1StreakType,
    g1StreakCount: s.g1StreakCount,
    tripleProgress: parseTripleProgress(s.tripleProgress),
    g1Wins: s.g1Wins,
    races: s.races,
    wins: s.wins,
    losses: s.losses,
    undefeated: s.undefeated,
  };
}

const honorScore = (s: SlimeRecord) => honorScoreOf(honorStateOf(s));
const honorDetail = (s: SlimeRecord): HonorBreakdown =>
  honorBreakdown(honorStateOf(s));

/* ------------------------------ Pedigree ------------------------------ */

// 30 ancestor nodes, flattened by generation:
// gen1 父母 [0..1], gen2 祖父母 [2..5], gen3 [6..13], gen4 [14..29].
// Within a generation, sire side first; gen2 is [父父, 父母, 母父, 母母],
// so the BMS (母親的父親) is index 4 overall (motherPed[0] before birth).
interface PedNode {
  id: number;
  name: string;
  c: number;
  m: number;
  y: number;
  intel: number;
  sex: Sex;
  honor: number;
  /** 五階榮譽殿堂逐項明細 snapshot. Null only for legacy snapshots taken
   *  before the honor hall existed (only the total was recorded then);
   *  live ancestors are refreshed from their row, so they always carry it. */
  honors: HonorBreakdown | null;
  /** 腳質 snapshot for the 前2代血統擲骰. Null only for legacy snapshots
   *  recorded before style was stored (and the ancestor has left the
   *  ranch): its weight is then carried by the parents. */
  style: Style | null;
  /** is_glass_leg snapshot: a glass-legged BMS drags the child's muscle
   *  mode by -5 via his net bonus, even after he leaves the ranch.
   *  Legacy snapshots without the field read as false. */
  glassFoot: boolean;
}
type Pedigree = Array<PedNode | null>;

const emptyPedigree = (): Pedigree => Array.from({ length: 30 }, () => null);

function nodeFromRow(s: SlimeRecord): PedNode {
  return {
    id: s.id, name: s.name, c: s.c, m: s.m, y: s.y,
    intel: s.intel, sex: s.sex, honor: honorScore(s),
    honors: honorDetail(s), style: s.style, glassFoot: s.glassFoot === 1,
  };
}

function parseHonors(raw: unknown): HonorBreakdown | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const num = (k: string) => (typeof o[k] === "number" ? o[k] : 0);
  const base = Math.max(0, Math.min(3, num("base")));
  const sprintKing = o.sprintKing === true;
  const milerKing = o.milerKing === true;
  const marathonKing = o.marathonKing === true;
  const kingsTotal =
    (sprintKing ? 4 : 0) + (milerKing ? 4 : 0) + (marathonKing ? 4 : 0);
  const tripleCrownCount = Math.max(0, num("tripleCrownCount"));
  // max 制: recompute from titles so legacy snapshots (summed totals up
  // to +54) collapse to the single highest title on read, never trusted.
  const tripleTotal = tripleCrownCount > 0 ? 6 : 0;
  const undefeatedBonus = Math.max(0, Math.min(15, num("undefeatedBonus")));
  return {
    base,
    sprintKing,
    milerKing,
    marathonKing,
    kingsTotal,
    tripleCrownCount,
    tripleTotal,
    undefeatedTitle: o.undefeatedTitle === true,
    mythTitle: o.mythTitle === true,
    undefeatedBonus,
    total: Math.max(
      0,
      base,
      sprintKing || milerKing || marathonKing ? 4 : 0,
      tripleTotal,
      undefeatedBonus,
    ),
  };
}

function parsePedigree(raw: string | null): Pedigree | null {
  if (!raw) return null;
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr) || arr.length !== 30) return null;
    return arr.map((n) => {
      if (!n || typeof n !== "object") return null;
      const o = n as Record<string, unknown>;
      if (typeof o.id !== "number" || typeof o.name !== "string") return null;
      const honors = parseHonors(o.honors);
      return {
        id: o.id,
        name: o.name,
        c: Number(o.c) || 0,
        m: Number(o.m) || 0,
        y: Number(o.y) || 0,
        intel: Number(o.intel) || 0,
        sex: o.sex === "M" ? "M" : "F",
        // Legacy snapshots may carry pre-cap totals (up to +54): re-cap.
        honor: honors ? honors.total : cappedHonor(Number(o.honor) || 0),
        honors,
        style: o.style === "front" || o.style === "closer" ? o.style : null,
        glassFoot: o.glassFoot === true,
      } satisfies PedNode;
    });
  } catch {
    return null;
  }
}

function parseCmyNode(
  id: number | null,
  cmy: string | null,
  sex: Sex,
  label: string,
): PedNode | null {
  if (id == null || !cmy) return null;
  const [c = 0, m = 0, y = 0] = cmy.split(",").map(Number);
  return { id, name: label, c, m, y, intel: 0, sex, honor: 0, honors: null, style: null, glassFoot: false };
}

/**
 * Resolve a slime's father/mother slots. Modern rows carry fatherId /
 * motherId; legacy rows may only have parentAId / parentBId recorded in
 * arbitrary slot order, so when the sexed ids are missing the A/B pair is
 * assigned by the live rows' sexes (♂ -> father slot, ♀ -> mother slot)
 * to keep the BMS （母親的父親） pointing at the right ancestor.
 */
function resolveParents(s: SlimeRecord, byId: Map<number, SlimeRecord>) {
  let fatherId = s.fatherId ?? s.parentAId;
  let motherId = s.motherId ?? s.parentBId;
  let fatherCmy = s.parentACmy;
  let motherCmy = s.parentBCmy;
  if (s.fatherId == null || s.motherId == null) {
    const a = fatherId != null ? byId.get(fatherId) : undefined;
    const b = motherId != null ? byId.get(motherId) : undefined;
    if (a && b && a.sex === "F" && b.sex === "M") {
      [fatherId, motherId] = [motherId, fatherId];
      [fatherCmy, motherCmy] = [motherCmy, fatherCmy];
    }
  }
  return { fatherId, motherId, fatherCmy, motherCmy };
}

/**
 * Effective pedigree: the stored birth snapshot is authoritative — nodes
 * survive the ancestor being retired （送養， row deleted) or stored in the
 * hall. While the ancestor is still in the ranch its node is refreshed
 * from the live row, so renames and honor titles earned after the child's
 * birth still show (and count for BMS inheritance) until the ancestor
 * leaves, at which point the last synced snapshot is frozen. Rows with
 * no snapshot yet (pre-backfill legacy) fall back to walking parent ids;
 * ensureState backfills them before any read.
 */
function effectivePedigree(s: SlimeRecord, byId: Map<number, SlimeRecord>): Pedigree {
  const stored = parsePedigree(s.pedigree);
  if (stored) {
    return stored.map((n) => {
      if (!n) return null;
      const live = byId.get(n.id);
      return live ? nodeFromRow(live) : n;
    });
  }
  const { fatherId, motherId, fatherCmy, motherCmy } = resolveParents(s, byId);
  const ped = emptyPedigree();
  let current: Array<number | null> = [fatherId, motherId];
  let offset = 0;
  for (let gen = 0; gen < 4; gen++) {
    current.forEach((id, i) => {
      const row = id != null ? byId.get(id) : undefined;
      if (row) ped[offset + i] = nodeFromRow(row);
      else if (gen === 0) {
        ped[offset + i] =
          i === 0
            ? parseCmyNode(fatherId, fatherCmy, "M", "父方")
            : parseCmyNode(motherId, motherCmy, "F", "母方");
      }
    });
    offset += current.length;
    current = current.flatMap((id) => {
      const row = id != null ? byId.get(id) : undefined;
      return row ? [row.fatherId ?? row.parentAId, row.motherId ?? row.parentBId] : [null, null];
    });
  }
  return ped;
}

/** Child pedigree snapshot from both parents' effective pedigrees.
 *  Stored into the newborn's own `pedigree` JSON at birth. */
function childPedigree(
  father: SlimeRecord,
  mother: SlimeRecord,
  fatherPed: Pedigree,
  motherPed: Pedigree,
): Pedigree {
  return [
    nodeFromRow(father),
    nodeFromRow(mother),
    ...fatherPed.slice(0, 2),
    ...motherPed.slice(0, 2),
    ...fatherPed.slice(2, 6),
    ...motherPed.slice(2, 6),
    ...fatherPed.slice(6, 14),
    ...motherPed.slice(6, 14),
  ].map((n) => (n ? { ...n, honors: n.honors ? { ...n.honors } : null } : null));
}

/* --------------------- 血統快照回填 (legacy backfill) --------------------- */

/** Placeholder node recovered from legacy parent CMY only: colour dots
 *  survive, but name / INT / style / honor were never recorded. A real
 *  snapshot node always wins over a placeholder. */
const isPlaceholderNode = (n: PedNode) =>
  n.honors === null && n.style === null && (n.name === "父方" || n.name === "母方");

function mergeNode(
  existing: PedNode | null,
  candidate: PedNode | null,
  preferCandidate: boolean,
): PedNode | null {
  if (!candidate) return existing;
  if (!existing) return candidate;
  if (isPlaceholderNode(candidate) && !isPlaceholderNode(existing)) return existing;
  if (isPlaceholderNode(existing) && !isPlaceholderNode(candidate)) return candidate;
  return preferCandidate ? candidate : existing;
}

/** Pedigree recomputed from the parents' (merged) pedigrees + live rows. */
function computedPedigree(
  s: SlimeRecord,
  byId: Map<number, SlimeRecord>,
  mergedById: Map<number, Pedigree>,
): Pedigree {
  const { fatherId, motherId, fatherCmy, motherCmy } = resolveParents(s, byId);
  const father = fatherId != null ? byId.get(fatherId) : undefined;
  const mother = motherId != null ? byId.get(motherId) : undefined;
  const fatherPed = father ? (mergedById.get(father.id) ?? emptyPedigree()) : emptyPedigree();
  const motherPed = mother ? (mergedById.get(mother.id) ?? emptyPedigree()) : emptyPedigree();
  return [
    father ? nodeFromRow(father) : parseCmyNode(fatherId, fatherCmy, "M", "父方"),
    mother ? nodeFromRow(mother) : parseCmyNode(motherId, motherCmy, "F", "母方"),
    ...fatherPed.slice(0, 2),
    ...motherPed.slice(0, 2),
    ...fatherPed.slice(2, 6),
    ...motherPed.slice(2, 6),
    ...fatherPed.slice(6, 14),
    ...motherPed.slice(6, 14),
  ];
}

/**
 * A parent's own pedigree as recoverable from a child's snapshot:
 * child[2..3] = fatherPed[0..1], child[6..9] = fatherPed[2..5],
 * child[14..21] = fatherPed[6..13] (and the mother-side mirror). The
 * parent's gen-4 nodes are beyond the child's 4 generations.
 */
function parentPedigreeFromChild(childPed: Pedigree, side: "father" | "mother"): Pedigree {
  const ped = emptyPedigree();
  const gen1 = side === "father" ? childPed.slice(2, 4) : childPed.slice(4, 6);
  const gen2 = side === "father" ? childPed.slice(6, 10) : childPed.slice(10, 14);
  const gen3 = side === "father" ? childPed.slice(14, 22) : childPed.slice(22, 30);
  gen1.forEach((n, i) => (ped[i] = n));
  gen2.forEach((n, i) => (ped[2 + i] = n));
  gen3.forEach((n, i) => (ped[6 + i] = n));
  return ped;
}

/**
 * Backfill + sync every slime's pedigree snapshot, idempotently:
 *  - legacy slimes with no stored snapshot get one computed from their
 *    live ancestors (and legacy parentA/B records);
 *  - missing/placeholder nodes are recovered from descendants' snapshots
 *    when the intermediate slime never recorded them;
 *  - nodes for ancestors still in the ranch are refreshed to their final
 *    name / honor / style, so retiring an ancestor freezes that state
 *    into every descendant instead of erasing the node.
 * Foundation / market slimes get an explicit empty snapshot (30 nulls),
 * distinguishing "no recorded ancestors" from "not yet backfilled".
 * Only rows whose snapshot actually changes are written.
 */
function backfillPedigreeSnapshots(save: GameSave) {
  const rows = [...save.slimes].sort((a,b)=>a.id-b.id);
  if (rows.length === 0) return;
  const byId = new Map(rows.map((s) => [s.id, s]));
  const mergedById = new Map<number, Pedigree>(
    rows.map((s) => [s.id, parsePedigree(s.pedigree) ?? emptyPedigree()]),
  );
  // Forward (parents before children, id order) + reverse (recover a
  // parent's missing nodes from a child's snapshot) until stable; the
  // ranch is capped at 12 farm + 20 hall, so a few passes are trivial.
  for (let pass = 0; pass < 3; pass++) {
    for (const s of rows) {
      const computed = computedPedigree(s, byId, mergedById);
      const merged = mergedById.get(s.id) ?? emptyPedigree();
      mergedById.set(
        s.id,
        merged.map((n, i) => mergeNode(n, computed[i] ?? null, true)),
      );
    }
    for (const s of [...rows].reverse()) {
      const childPed = mergedById.get(s.id) ?? emptyPedigree();
      const { fatherId, motherId } = resolveParents(s, byId);
      const sides: Array<[number | null, "father" | "mother"]> = [
        [fatherId, "father"],
        [motherId, "mother"],
      ];
      for (const [parentId, side] of sides) {
        if (parentId == null || !byId.has(parentId)) continue;
        const derived = parentPedigreeFromChild(childPed, side);
        const merged = mergedById.get(parentId) ?? emptyPedigree();
        mergedById.set(
          parentId,
          merged.map((n, i) => mergeNode(n, derived[i] ?? null, false)),
        );
      }
    }
  }
  for (const s of rows) {
    const serialized = JSON.stringify(mergedById.get(s.id) ?? emptyPedigree());
    if (s.pedigree !== serialized) s.pedigree = serialized;
  }
}

/* --------------------------- 近親濃度 F 掃描 --------------------------- */

/**
 * Ancestor occurrences for one side of a prospective child,近 5 代:
 * the parent itself is generation 1, its parents generation 2, ... its
 * great-great-grandparents (pedigree snapshot nodes 14..29) generation
 * 5. Every occurrence is kept — an ancestor appearing twice on one side
 * contributes each path to F (see inbreedingCoefficient in breeding.ts).
 */
function sideAncestorOccurrences(
  parent: SlimeRecord,
  ped: Pedigree,
): AncestorOccurrence[] {
  const occurrences: AncestorOccurrence[] = [{ id: parent.id, gen: 1 }];
  const add = (node: PedNode | null, gen: number) => {
    if (node) occurrences.push({ id: node.id, gen });
  };
  ped.slice(0, 2).forEach((n) => add(n, 2));
  ped.slice(2, 6).forEach((n) => add(n, 3));
  ped.slice(6, 14).forEach((n) => add(n, 4));
  ped.slice(14, 30).forEach((n) => add(n, 5));
  return occurrences;
}

/* ------------------------------ 腳質血統擲骰 ------------------------------ */

/**
 * 前 2 代血統樹比例擲骰 — the ONLY thing that decides a newborn's style.
 * Weights: 父 25 + 母 25 (gen 1) / 母父 BMS 20 + 父父 10 + 父母 10 +
 * 母母 10 (gen 2). Missing ancestors (foundation stock, legacy snapshots
 * without a recorded style) hand their weight to the parents, split
 * evenly. INT, white body and black mutation NEVER override the roll.
 * Mirror of styleOdds() in client/src/slimeLib.ts (fusion-slot preview).
 */
function styleOdds(
  father: SlimeRecord,
  mother: SlimeRecord,
  fatherPed: Pedigree,
  motherPed: Pedigree,
): { frontPct: number; closerPct: number } {
  const entries: Array<{ style: Style | null; weight: number }> = [
    { style: father.style, weight: 25 },
    { style: mother.style, weight: 25 },
    { style: motherPed[0]?.style ?? null, weight: 20 }, // 母父 BMS
    { style: fatherPed[0]?.style ?? null, weight: 10 }, // 父父
    { style: fatherPed[1]?.style ?? null, weight: 10 }, // 父母
    { style: motherPed[1]?.style ?? null, weight: 10 }, // 母母
  ];
  let front = 0;
  let missing = 0;
  for (const e of entries) {
    if (e.style === "front") front += e.weight;
    else if (e.style === null) missing += e.weight;
  }
  // 缺失權重由親代平均承接: each parent absorbs half, in its own style.
  if (father.style === "front") front += missing / 2;
  if (mother.style === "front") front += missing / 2;
  return { frontPct: front, closerPct: 100 - front };
}

function rollStyle(frontPct: number): Style {
  return rng() * 100 < frontPct ? "front" : "closer";
}

/* ------------------------------ Output shapes ------------------------------ */

function toOut(s: SlimeRecord, pedigree: Pedigree): SlimeOut {
  return {
    id: s.id,
    name: s.name,
    sex: s.sex,
    style: s.style,
    morale: s.morale,
    c: s.c,
    m: s.m,
    y: s.y,
    intel: s.intel,
    energy: s.energy,
    generation: s.generation,
    fatherId: s.fatherId,
    motherId: s.motherId,
    parentACmy: s.parentACmy,
    parentBCmy: s.parentBCmy,
    glassFoot: s.glassFoot === 1,
    pedigree,
    honor: honorDetail(s),
    honorTotal: honorScore(s),
    tripleCrownCount: s.tripleCrownCount,
    tripleProgress: parseTripleProgress(s.tripleProgress),
    g1StreakType: s.g1StreakType,
    g1StreakCount: s.g1StreakCount,
    g1Satsuki: s.g1Satsuki === 1,
    g1Derby: s.g1Derby === 1,
    g1Kiku: s.g1Kiku === 1,
    g1Wins: s.g1Wins,
    losses: s.losses,
    undefeated: s.undefeated === 1,
    races: s.races,
    wins: s.wins,
    bestTimeMs: s.bestTimeMs,
    location: s.location,
    hallAt: s.hallAt,
  };
}

// 零死局開局: 650 金 + 1 隻隨機基礎彩色果凍 (非白體、非黑化種, ⚡100/100).
function autoName(c: number, m: number, y: number, generation: number): string {
  if (isBlack({ c, m, y })) return "黑曜";
  if (isWhite({ c, m, y })) return "雪球";
  const pools: Array<[number, string[]]> = [
    [c, ["青青", "海鹽", "蘇打", "薄荷"]],
    [m, ["桃桃", "莓果", "櫻花", "葡萄"]],
    [y, ["蛋黃", "布丁", "檸檬", "蜂蜜"]],
  ];
  pools.sort((a, b) => b[0] - a[0]);
  const top = pools[0];
  const second = pools[1];
  if (top && second && second[0] >= 45) {
    const key = [c >= 45 ? "C" : "", m >= 45 ? "M" : "", y >= 45 ? "Y" : ""].join("");
    const blended: Record<string, string> = {
      CM: "紫薯",
      CY: "抹茶",
      MY: "橘子",
      CMY: "可可",
    };
    const name = blended[key];
    if (name) return generation > 1 ? `${name}${generation}世` : name;
  }
  const pool = top?.[1] ?? ["果凍"];
  const base = pool[randInt(0, pool.length - 1)] ?? "果凍";
  return generation > 1 ? `${base}${generation}世` : base;
}
export const START_GOLD = 650;

function rollStarter() {
  const genes = [randInt(15, 40), randInt(15, 40), randInt(15, 40)];
  genes[randInt(0, 2)] = randInt(70, 90);
  const [c = 0, m = 0, y = 0] = genes;
  return {
    name: autoName(c, m, y, 1),
    c, m, y,
    intel: randInt(30, 60),
    sex: (rng() < 0.5 ? "M" : "F") as Sex,
    style: (rng() < 0.5 ? "front" : "closer") as Style,
    morale: MORALE_START,
  };
}

/* ------------------------------ Slime Market ------------------------------ */

// 動態刷新費: 初始 100 金, 每次手動刷新 +50, 完成一場出賽重置回 100.
export const MARKET_REFRESH_BASE = 100;
export const MARKET_REFRESH_STEP = 50;
// 市集禁售稀有種: 不上架純白體/黑化種 (白黑僅能靠配種培育), 單價 250~350 金.
type MarketKind = "specialist" | "mixed";

/** 退役送養回收價 — deliberately far below market price (no arbitrage).
 *  Keep in sync with sellValue() in client/src/slimeLib.ts. */
function sellValue(s: { c: number; m: number; y: number; intel: number }): number {
  return Math.round(25 + (s.c + s.m + s.y) * 0.28 + s.intel * 0.22);
}

function rollListing(kind: MarketKind, sex?: Sex) {
  let c = 0, m = 0, y = 0, intel = 0;
  if (kind === "specialist") {
    const genes = [randInt(8, 35), randInt(8, 35), randInt(8, 35)];
    genes[randInt(0, 2)] = randInt(78, 96);
    [c = 0, m = 0, y = 0] = genes;
    intel = randInt(25, 60);
  } else {
    const genes = [randInt(45, 75), randInt(45, 75), randInt(15, 45)];
    genes.sort(() => rng() - 0.5);
    [c = 0, m = 0, y = 0] = genes;
    intel = randInt(35, 70);
  }
  // 保證至少一項 >= 30 且非白非黑 (specialist/mixed 基因範圍本身已滿足).
  return {
    name: autoName(c, m, y, 1),
    sex: sex ?? ((rng() < 0.5 ? "M" : "F") as Sex),
    style: (rng() < 0.5 ? "front" : "closer") as Style,
    c, m, y, intel, kind,
    price: randInt(25, 35) * 10,
  };
}

/** Fresh shelf of 4: guaranteed at least one ♂ and one ♀, no white/black. */
function rollShelf() {
  const kinds: MarketKind[] = ["specialist", "mixed", "specialist", "mixed"];
  kinds.sort(() => rng() - 0.5);
  const sexes: Sex[] = ["M", "F", rng() < 0.5 ? "M" : "F", rng() < 0.5 ? "M" : "F"];
  sexes.sort(() => rng() - 0.5);
  return kinds.map((kind, i) => rollListing(kind, sexes[i]));
}

function shelfValid(rows: Array<{ c: number; m: number; y: number; price: number; sex: Sex; kind: string }>) {
  return (
    rows.length === 4 &&
    rows.some((r) => r.sex === "M") &&
    rows.some((r) => r.sex === "F") &&
    rows.every(
      (r) =>
        r.kind !== "white" &&
        r.price >= 250 && r.price <= 350 &&
        Math.max(r.c, r.m, r.y) >= 30 &&
        !isWhite(r) && !isBlack(r),
    )
  );
}

function ensureMarket(save: GameSave): MarketRecord[] {
  const rows = [...save.market].sort((a, b) => a.id - b.id);
  if (!shelfValid(rows)) {
    save.market = rollShelf().map((l) => ({
      ...l, id: save.nextMarketId++, createdAt: new Date().toISOString(),
    }));
    return [...save.market].sort((a, b) => a.id - b.id);
  }
  return rows;
}

function ensureState(save: GameSave): GameSave {
  if (save.seeded === 0) {
    if (save.slimes.length === 0) {
      newSlime(save, {
        ...rollStarter(), generation: 1, energy: ENERGY_MAX,
        pedigree: JSON.stringify(emptyPedigree()),
      });
    }
    save.seeded = 1;
  }
  // Legacy 父母槽順序修正（同空間版 ensureState）。
  const byId = new Map(save.slimes.map((s) => [s.id, s]));
  for (const s of save.slimes) {
    const f = s.fatherId != null ? byId.get(s.fatherId) : undefined;
    const mo = s.motherId != null ? byId.get(s.motherId) : undefined;
    if (f && mo && f.sex === "F" && mo.sex === "M") {
      [s.fatherId, s.motherId] = [s.motherId, s.fatherId];
      [s.parentAId, s.parentBId] = [s.parentBId, s.parentAId];
      [s.parentACmy, s.parentBCmy] = [s.parentBCmy, s.parentACmy];
    }
  }
  if (save.honorHallV2 === 0) {
    const bySlime = new Map<number, Array<{ raceType: string; rank: number }>>();
    for (const r of [...save.history].sort((a, b) => a.id - b.id)) {
      const list = bySlime.get(r.slimeId) ?? [];
      list.push({ raceType: r.raceType, rank: r.rank });
      bySlime.set(r.slimeId, list);
    }
    for (const s of save.slimes) {
      const replay = replayHonorHistory(bySlime.get(s.id) ?? []);
      const tripleCrownCount = Math.max(replay.tripleCrownCount, s.tripleCrown === 1 ? 1 : 0);
      s.sprintKing = replay.sprintKing;
      s.milerKing = replay.milerKing;
      s.marathonKing = replay.marathonKing;
      s.tripleCrownCount = tripleCrownCount;
      s.g1StreakType = replay.g1StreakType;
      s.g1StreakCount = replay.g1StreakCount;
      s.tripleProgress = serializeTripleProgress(
        tripleCrownCount > replay.tripleCrownCount ? [] : replay.tripleProgress,
      );
      s.tripleCrown = tripleCrownCount > 0 ? 1 : 0;
      s.crownStage = replay.tripleProgress.length;
    }
    save.honorHallV2 = 1;
  }
  backfillPedigreeSnapshots(save);
  return save;
}

function loadAll(save: GameSave): GameStateOut {
  ensureState(save);
  const rows = [...save.slimes].sort((a, b) => a.id - b.id);
  const byId = new Map(rows.map((s) => [s.id, s]));
  const history = [...save.history].sort((a, b) => b.id - a.id).slice(0, 10);
  const market = ensureMarket(save);
  return {
    slimes: rows.map((s) => toOut(s, effectivePedigree(s, byId))),
    market: market.map((l) => ({
      id: l.id, name: l.name, sex: l.sex, style: l.style, c: l.c, m: l.m, y: l.y,
      intel: l.intel, kind: l.kind, price: l.price,
    })),
    marketRefreshCost: save.marketRefreshCost ?? MARKET_REFRESH_BASE,
    farmLimit: FARM_LIMIT,
    hallLimit: HALL_LIMIT,
    farmCount: rows.filter((s) => s.location === "farm").length,
    hallCount: rows.filter((s) => s.location === "hall").length,
    gold: save.gold ?? 0,
    totalRaces: save.totalRaces ?? 0,
    totalBreeds: save.totalBreeds ?? 0,
    history: history.map((h) => ({
      id: h.id, slimeName: h.slimeName, rank: h.rank, prize: h.prize,
      timeMs: h.timeMs, raceType: h.raceType, raceName: h.raceName,
      createdAt: h.createdAt,
    })),
  };
}

/** 驗證並正規化匯入存檔（JSON 匯入 / localStorage 讀取共用）。 */
export function parseSave(raw: unknown): GameSave {
  if (!raw || typeof raw !== "object") throw new Error("存檔格式不正確。");
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.slimes) || !Array.isArray(o.market) || !Array.isArray(o.history)) {
    throw new Error("存檔缺少必要欄位（slimes/market/history）。");
  }
  const base = emptySave();
  const save: GameSave = {
    ...base,
    gold: typeof o.gold === "number" ? o.gold : base.gold,
    totalRaces: typeof o.totalRaces === "number" ? o.totalRaces : 0,
    totalBreeds: typeof o.totalBreeds === "number" ? o.totalBreeds : 0,
    seeded: typeof o.seeded === "number" ? o.seeded : 1,
    marketRefreshCost: typeof o.marketRefreshCost === "number" ? o.marketRefreshCost : MARKET_REFRESH_BASE,
    honorHallV2: typeof o.honorHallV2 === "number" ? o.honorHallV2 : 1,
    slimes: o.slimes as SlimeRecord[],
    market: o.market as MarketRecord[],
    history: o.history as RaceRecord[],
    nextSlimeId: typeof o.nextSlimeId === "number" ? o.nextSlimeId : 1,
    nextMarketId: typeof o.nextMarketId === "number" ? o.nextMarketId : 1,
    nextRaceId: typeof o.nextRaceId === "number" ? o.nextRaceId : 1,
  };
  // 補齊舊/手改存檔缺欄位，避免結算讀到 undefined。
  for (const s of save.slimes) {
    s.glassFoot ??= 0; s.breedEnergy ??= 3; s.energy ??= ENERGY_MAX;
    s.morale ??= MORALE_START; s.location ??= "farm"; s.hallAt ??= null;
    s.pendingRace ??= null; s.tripleProgress ??= ""; s.undefeated ??= 1;
    s.g1Satsuki ??= 0; s.g1Derby ??= 0; s.g1Kiku ??= 0;
    s.sprintKing ??= 0; s.milerKing ??= 0; s.marathonKing ??= 0;
    s.tripleCrownCount ??= 0; s.g1StreakType ??= null; s.g1StreakCount ??= 0;
    s.g1Wins ??= 0; s.losses ??= 0; s.races ??= 0; s.wins ??= 0;
    s.bestTimeMs ??= null; s.createdAt ??= new Date().toISOString();
  }
  save.nextSlimeId = Math.max(save.nextSlimeId, ...save.slimes.map((s) => s.id + 1), 1);
  save.nextMarketId = Math.max(save.nextMarketId, ...save.market.map((s) => s.id + 1), 1);
  save.nextRaceId = Math.max(save.nextRaceId, ...save.history.map((s) => s.id + 1), 1);
  ensureState(save);
  return save;
}

export class SlimeDerbyGame {
  save: GameSave;
  constructor(save?: GameSave | null, rngFn?: (() => number) | null) {
    if (rngFn !== undefined) setRng(rngFn);
    this.save = save ? parseSave(save) : ensureState(emptySave());
  }
  exportSave(): GameSave { return JSON.parse(JSON.stringify(this.save)) as GameSave; }
  importSave(raw: unknown): GameStateOut {
    this.save = parseSave(raw);
    return this.getState();
  }
  getState(): GameStateOut { return loadAll(this.save); }

  breed(args: { fatherId: number; motherId: number }) {
    const save = this.save;
    if (args.fatherId === args.motherId) {
      throw new Error("要選一隻 ♂ 父方和一隻 ♀ 母方才能配種喔。");
    }
    ensureState(save);
    const rows = save.slimes;
    const byId = new Map(rows.map((s) => [s.id, s]));
    const father = byId.get(args.fatherId);
    const mother = byId.get(args.motherId);
    if (!father || !mother) throw new Error("找不到選定的史萊姆，請重新選擇。");
    if (father.sex !== "M") throw new Error(`${father.name} 是 ♀ 母方，請放進母方槽。`);
    if (mother.sex !== "F") throw new Error(`${mother.name} 是 ♂ 父方，請放進父方槽。`);
    for (const p of [father, mother]) {
      if (p.location === "hall") {
        throw new Error(`${p.name} 已保存進殿堂，無法再配種。請改選農場裡的果凍。`);
      }
    }
    const farmCount = rows.filter((s) => s.location === "farm").length;
    if (farmCount >= FARM_LIMIT) {
      throw new Error(`農場已滿（${farmCount}/${FARM_LIMIT} 隻），先騰出位置再來配種。`);
    }
    for (const p of [father, mother]) {
      if (p.energy < BREED_ENERGY_COST) {
        throw new Error(`${p.name} 生命能量只剩 ⚡ ${p.energy}/100，不足 ${BREED_ENERGY_COST} 點無法配種。`);
      }
    }
    const fatherPed = effectivePedigree(father, byId);
    const motherPed = effectivePedigree(mother, byId);
    const bmsNode = motherPed[0] ?? nodeFromRow(mother);
    const bmsIsMother = bmsNode.id === mother.id;
    const inbreedF = inbreedingCoefficient(
      sideAncestorOccurrences(father, fatherPed),
      sideAncestorOccurrences(mother, motherPed),
    );
    const glassChance = glassLegChance(inbreedF);
    const shift = breedTotalBonus(
      netHonorBonus(honorScore(father), father.glassFoot === 1),
      netHonorBonus(honorScore(mother), mother.glassFoot === 1),
      bmsIsMother ? null : netHonorBonus(bmsNode.honor, bmsNode.glassFoot),
      inbreedShift(inbreedF),
    );
    const generation = Math.max(father.generation, mother.generation) + 1;
    const fatherWhite = isWhite(father);
    const motherWhite = isWhite(mother);
    const fatherBlack = isBlack(father);
    const motherBlack = isBlack(mother);
    let c: number, m: number, y: number, intel: number;
    const odds = styleOdds(father, mother, fatherPed, motherPed);
    const style: Style = rollStyle(odds.frontPct);
    let event: "normal" | "white" | "black" | "collapse" | "glass" = "normal";
    let glassFoot = false;
    let mutationRate = 0;
    let message = "";
    const muscleKeys = ["c", "m", "y"] as const;
    const inheritMuscle = (key: (typeof muscleKeys)[number]) =>
      rollChildMuscle(breedMuscleBase(father[key], mother[key], bmsNode[key]), shift, rng());
    const inheritIntel = () =>
      rollChildIntel(breedIntelBase(father.intel, mother.intel, bmsNode.intel), rng());
    if (fatherBlack && motherBlack && rng() < 0.7) {
      c = randInt(5, 95); m = randInt(5, 95); y = randInt(5, 95);
      intel = inheritIntel();
      event = "collapse";
      message = "基因崩解，子代成為雜色果凍。";
    } else {
      if (fatherWhite || motherWhite) {
        if (inbreedF > 0) mutationRate = 0.08;
        else if (fatherWhite && motherWhite) mutationRate = 0.04;
        else mutationRate = 0.01;
      }
      if (mutationRate > 0 && rng() < mutationRate) {
        c = randInt(85, 100); m = randInt(85, 100); y = randInt(85, 100);
        intel = randInt(10, 25);
        event = "black";
        message = "✨ 黑體誕生！";
      } else {
        c = inheritMuscle("c"); m = inheritMuscle("m"); y = inheritMuscle("y");
        intel = inheritIntel();
        if (isWhite({ c, m, y })) {
          intel = randInt(85, 100);
          event = "white";
          message = "🤍 白體誕生！";
        }
        if (!message) message = "融合完成，新果凍誕生！";
      }
    }
    if (rng() < glassChance) {
      glassFoot = true;
      if (event === "normal") event = "glass";
      message += " 子代帶有玻璃腳。";
    }
    const pedigree = childPedigree(father, mother, fatherPed, motherPed);
    const child = newSlime(save, {
      name: autoName(c, m, y, generation),
      sex: rng() < 0.5 ? "M" : "F",
      style, morale: MORALE_START, c, m, y, intel,
      energy: ENERGY_MAX, generation,
      fatherId: father.id, motherId: mother.id,
      parentAId: father.id, parentBId: mother.id,
      parentACmy: `${father.c},${father.m},${father.y}`,
      parentBCmy: `${mother.c},${mother.m},${mother.y}`,
      pedigree: JSON.stringify(pedigree),
      glassFoot: glassFoot ? 1 : 0,
    });
    father.energy = Math.max(0, father.energy - BREED_ENERGY_COST);
    mother.energy = Math.max(0, mother.energy - BREED_ENERGY_COST);
    save.totalBreeds += 1;
    return {
      child: toOut(child, pedigree), event, message, mutationRate, shift,
      inbreedF, glassLegChance: glassChance,
      bmsName: bmsIsMother ? `${mother.name}（母方承接）` : bmsNode.name,
      styleFrontPct: odds.frontPct, styleCloserPct: odds.closerPct,
    };
  }

  renameSlime(args: { id: number; name: string }) {
    const name = args.name.trim();
    if (!name) throw new Error("名字不能空白。");
    if (name.length > 12) throw new Error("名字最多 12 個字。");
    const s = this.save.slimes.find((x) => x.id === args.id);
    if (s) s.name = name;
    backfillPedigreeSnapshots(this.save);
    return { ok: true };
  }

  retireSlime(args: { id: number }) {
    const save = this.save;
    ensureState(save);
    const slime = save.slimes.find((s) => s.id === args.id);
    if (!slime) throw new Error("找不到這隻史萊姆。");
    if (slime.location === "farm" &&
        save.slimes.filter((s) => s.location === "farm").length <= 1) {
      throw new Error("農場至少要留一隻果凍喔。");
    }
    const payout = sellValue(slime);
    save.gold += payout;
    backfillPedigreeSnapshots(save);
    save.slimes = save.slimes.filter((s) => s.id !== args.id);
    return { ok: true, payout, gold: save.gold };
  }

  moveToHall(args: { id: number }) {
    const save = this.save;
    ensureState(save);
    const slime = save.slimes.find((s) => s.id === args.id);
    if (!slime) throw new Error("找不到這隻史萊姆。");
    if (slime.location === "hall") throw new Error(`${slime.name} 已經保存進殿堂了。`);
    if (slime.pendingRace) {
      throw new Error(`${slime.name} 已報名出賽但尚未結算，先完成或棄賽這場比賽，才能送入殿堂保存。`);
    }
    const farmCount = save.slimes.filter((s) => s.location === "farm").length;
    const hallCount = save.slimes.filter((s) => s.location === "hall").length;
    if (hallCount >= HALL_LIMIT) {
      throw new Error(`殿堂保存已滿（${hallCount}/${HALL_LIMIT} 隻），先騰出位置。`);
    }
    if (farmCount <= 1) {
      throw new Error("農場至少要留一隻果凍喔，不能把最後一隻也送進殿堂。");
    }
    slime.location = "hall";
    slime.hallAt = new Date().toISOString();
    return { ok: true, farmCount: farmCount - 1, hallCount: hallCount + 1 };
  }

  buySlime(args: { listingId: number }) {
    const save = this.save;
    ensureState(save);
    const listings = ensureMarket(save);
    const listing = listings.find((l) => l.id === args.listingId);
    if (!listing) throw new Error("這隻果凍已經被買走了，請重新整理市集。");
    const farmCount = save.slimes.filter((s) => s.location === "farm").length;
    if (farmCount >= FARM_LIMIT) {
      throw new Error(`農場已滿（${farmCount}/${FARM_LIMIT} 隻），先騰出位置再來購入。`);
    }
    if (save.gold < listing.price) {
      throw new Error(`金幣不足：${listing.name} 要 ${listing.price} 金，你只有 ${save.gold} 金。`);
    }
    const slime = newSlime(save, {
      name: listing.name, sex: listing.sex, style: listing.style,
      c: listing.c, m: listing.m, y: listing.y, intel: listing.intel,
      energy: ENERGY_MAX, morale: MORALE_START, generation: 1,
      pedigree: JSON.stringify(emptyPedigree()),
    });
    save.market = save.market.filter((l) => l.id !== listing.id);
    const remaining = listings.filter((l) => l.id !== listing.id);
    const needSex: Sex | undefined = !remaining.some((l) => l.sex === "M")
      ? "M" : !remaining.some((l) => l.sex === "F") ? "F" : undefined;
    const kind: MarketKind = rng() < 0.5 ? "specialist" : "mixed";
    save.market.push({
      ...rollListing(kind, needSex), id: save.nextMarketId++,
      createdAt: new Date().toISOString(),
    });
    save.gold -= listing.price;
    return { slime: toOut(slime, emptyPedigree()), gold: save.gold };
  }

  refreshMarket() {
    const save = this.save;
    ensureState(save);
    const cost = save.marketRefreshCost ?? MARKET_REFRESH_BASE;
    if (save.gold < cost) {
      throw new Error(`金幣不足：本次刷新市集要 ${cost} 金，你只有 ${save.gold} 金。`);
    }
    save.market = [];
    const market = ensureMarket(save);
    save.gold -= cost;
    save.marketRefreshCost = cost + MARKET_REFRESH_STEP;
    return {
      market: market.map((l) => ({
        id: l.id, name: l.name, sex: l.sex, style: l.style, c: l.c, m: l.m,
        y: l.y, intel: l.intel, kind: l.kind, price: l.price,
      })),
      gold: save.gold,
      marketRefreshCost: save.marketRefreshCost,
    };
  }

  enterRace(args: { slimeId: number; raceType: RaceType }) {
    const save = this.save;
    ensureState(save);
    const slime = save.slimes.find((s) => s.id === args.slimeId);
    if (!slime) throw new Error("找不到出賽的史萊姆。");
    if (slime.location === "hall") {
      throw new Error(`${slime.name} 已保存進殿堂，無法再出賽。請改派農場裡的果凍出賽。`);
    }
    if (slime.pendingRace === args.raceType) {
      return { energy: slime.energy, raceName: RACE_NAMES[args.raceType] };
    }
    if (slime.energy < RACE_ENERGY_COST) {
      throw new Error(`${slime.name} 生命能量只剩 ⚡ ${slime.energy}/100，不足 ${RACE_ENERGY_COST} 點無法報名出賽。`);
    }
    slime.energy -= RACE_ENERGY_COST;
    slime.pendingRace = args.raceType;
    return { energy: slime.energy, raceName: RACE_NAMES[args.raceType] };
  }

  abandonRace(args: { slimeId: number }) {
    const slime = this.save.slimes.find((s) => s.id === args.slimeId);
    if (slime) slime.pendingRace = null;
    return { ok: true };
  }

  recordRace(args: { slimeId: number; raceType: RaceType; rank: number; timeMs: number }) {
    const save = this.save;
    ensureState(save);
    const slime = save.slimes.find((s) => s.id === args.slimeId);
    if (!slime) throw new Error("找不到出賽的史萊姆。");
    if (slime.location === "hall") {
      throw new Error(`${slime.name} 已保存進殿堂，無法再出賽或結算比賽。`);
    }
    if (slime.pendingRace !== args.raceType) {
      throw new Error("這場比賽尚未報名（或已結算），請重新報名出賽。");
    }
    const prize = PRIZES[args.raceType][args.rank - 1] ?? 0;
    save.gold += prize;
    const moraleBefore = clamp(slime.morale);
    const moraleDelta = MORALE_RANK_DELTA[args.rank - 1] ?? 0;
    const moraleAfter = clamp(moraleBefore + moraleDelta);
    const { next, notes } = applyRaceHonor(
      honorStateOf(slime), args.raceType, args.rank, RACE_NAMES[args.raceType],
    );
    const detail = honorBreakdown(next);
    Object.assign(slime, {
      g1Satsuki: next.g1Satsuki, g1Derby: next.g1Derby, g1Kiku: next.g1Kiku,
      sprintKing: next.sprintKing, milerKing: next.milerKing,
      marathonKing: next.marathonKing, tripleCrownCount: next.tripleCrownCount,
      g1StreakType: next.g1StreakType, g1StreakCount: next.g1StreakCount,
      tripleProgress: serializeTripleProgress(next.tripleProgress),
      tripleCrown: next.tripleCrownCount > 0 ? 1 : 0,
      crownStage: next.tripleProgress.length,
      g1Wins: next.g1Wins, losses: next.losses, undefeated: next.undefeated,
      morale: moraleAfter, pendingRace: null,
      races: next.races, wins: next.wins,
      bestTimeMs: args.raceType === "local"
        ? slime.bestTimeMs == null ? args.timeMs : Math.min(slime.bestTimeMs, args.timeMs)
        : slime.bestTimeMs,
    });
    save.history.push({
      id: save.nextRaceId++, slimeId: slime.id, slimeName: slime.name,
      rank: args.rank, prize, timeMs: args.timeMs, raceType: args.raceType,
      raceName: RACE_NAMES[args.raceType], createdAt: new Date().toISOString(),
    });
    save.totalRaces += 1;
    save.marketRefreshCost = MARKET_REFRESH_BASE;
    backfillPedigreeSnapshots(save);
    return {
      prize, gold: save.gold, energy: slime.energy,
      honorNote: notes.join("；"), honorTotal: detail.total, honor: detail,
      moraleBefore, moraleDelta, moraleAfter,
    };
  }

  resetGame(): GameStateOut {
    const fresh = emptySave();
    ensureState(fresh);
    this.save = fresh;
    return this.getState();
  }
}
