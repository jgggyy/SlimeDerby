// 《果凍德比 Slime Derby》server actions — 正式版 (黑化突變率鎖定正式
// 階梯, 介面只顯示 S/A/B/C/D 模糊等級與定性提示). All genetics / mutation / honor / prize settlement happens
// here so numbers are authoritative; the client only renders and
// simulates the race visuals (distance-aptitude physics lives in raceSim).
//
// Core systems:
//  1. 統一生命能量池 Energy 100: race -5, breeding -10 each parent, no regen.
//  2. 四代血統 + 雙軌遺傳 (server/src/breeding.ts):
//     肌肉 C/M/Y 分別擲 = clamp(father*.3 + mother*.1 +
//     (BMS ?? mother)*.3 + triangular(-15, +30, mode), 0, 100), where
//     mode = clamp(total_bonus, -15, 30) and total_bonus =
//     clamp(父淨加成 + 母淨加成 + bms淨加成 + inbreed_shift, -15, 20).
//     地板/天花板固定, 榮譽、玻璃腳與血統濃度只推重心 (機率偏移).
//     腦袋 INT = clamp(father*.2 + mother*.4 + (BMS ?? mother)*.3 +
//     uniform(-10, +9), 0, 100) — hard-isolated from honor, glass leg
//     and inbreeding displacement.
//  3. 五階榮譽殿堂 (server/src/honor.ts): 🏅 G1 制霸基礎分 (each distance
//     first title +1, max +3) + ⚡/🐎/🏔️ 距離王者 (3 straight same-distance
//     G1 wins, +4 each) + 🏆 三冠王 (3 straight G1 wins covering short/mid/
//     long in any order, +6 counted ONCE however many completions) +
//     🛡️ 無敗 (+8: >=10 races all wins, >=8 G1 wins, >=1 triple) /
//     👑 神話 (+15, open condition: 0 losses, >=10 G1 wins, >=2 triples;
//     local warm-ups uncapped, player's choice). Max 制: one slime's
//     positive honor is only its single highest title (never summed);
//     net bonus = max title + (-5 if is_glass_leg) — no 未開胡
//     deduction, retiring with no race record loses nothing — and
//     total_bonus (`shift`) clamps to [-15, +20]; a mother without BMS
//     carries the 30% base weight but her net bonus is not
//     double-counted. Any loss ends 無敗/神話 only; G1 streaks
//     judge the G1 record, so local races neither advance nor break them.
//  4. 近親濃度 F (共同祖先累加 0.5**(n1+n2+1), 取代 2×2/3×4/4×4 查表):
//     inbreed_shift = min(F/0.125, 1)*8 推肌肉重心, 玻璃腳機率綁定
//     F 曲線 (6.25%→10%, 12.5%→60%, 25% 必中) + 雙軌賽制 (地方賽 /
//     G1 三冠).
//  5. 腳質純血統擲骰: style is rolled 100% from the first 2 pedigree
//     generations (父25/母25/母父BMS20/父父10/父母10/母母10, missing
//     weight split between the parents). INT and white/black body NEVER
//     override style — 後上型黑化狂戰士 and 領頭型純白智將 are both legal.
//  6. 動態士氣狀態: morale 0~100 persisted per slime (newborn/bought = 50
//     😐 普通). Race rank moves it +10/+5/+2/-2/-5/-10 (mirror-symmetric,
//     clamped 0~100); breeding never touches it. The hidden per-race
//     C/M roll by condition tier lives in client raceSim (cast at the
//     start instant, revealed post-race); this server owns the score.
//     NPC opponents are locked to the middle three condition tiers
//     (morale 20~79) in client raceSim — 🔥 絕佳 is the player's reward
//     for raising morale through wins, never an NPC roll.
//  7. 農場/殿堂容量: farm holds at most 12 slimes (breeding a child and
//     buying from the market are blocked at the cap); the hall （殿堂保存）
//     holds at most 20 retired slimes. Moving a slime into the hall is
//     permanent — hall slimes can never breed or race again (server-side
//     locked), but their pedigree/honor still count as ancestors/BMS.
//     Pre-existing saves over the farm cap keep every slime; only new
//     additions are blocked until the farm is back under the cap.
//  8. 血統出生快照: every newborn's 30 ancestor nodes (name / sex / CMY /
//     INT / style / five-tier honor incl. the BMS node) are snapshotted
//     into its own `pedigree` JSON at birth. While an ancestor is still
//     in the ranch its snapshot node is kept in sync (rename / new honor
//     titles), so breeding always reads the ancestor's final state; once
//     the ancestor is retired （送養 = row deleted) or stored in the hall,
//     the frozen snapshot remains — descendant pedigree trees, inbreeding
//     scans, style odds and BMS inheritance never depend on the ancestor
//     row still existing. Legacy saves without a snapshot are backfilled
//     on open (ensureState -> backfillPedigreeSnapshots), recovering nodes
//     from live ancestors, legacy parentA/B records and descendants'
//     snapshots where possible.

import {
defineAction,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";
import {
applyRaceHonor,
cappedHonor,
honorBreakdown,
honorScore as honorScoreOf,
netHonorBonus,
parseTripleProgress,
replayHonorHistory,
serializeTripleProgress,
type HonorBreakdown,
type HonorState,
} from "./honor";
import {
breedIntelBase,
breedMuscleBase,
breedTotalBonus,
glassLegChance,
inbreedShift,
inbreedingCoefficient,
rollChildIntel,
rollChildMuscle,
type AncestorOccurrence,
} from "./breeding";

type SlimeRow = typeof schema.slimes.$inferSelect;
type Sex = "M" | "F";
type Style = "front" | "closer";
type RaceType = "local" | "satsuki" | "derby" | "kiku";

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const randInt = (lo: number, hi: number) => Math.round(rand(lo, hi));

const isWhite = (s: { c: number; m: number; y: number }) =>
  s.c < 25 && s.m < 25 && s.y < 25;
const isBlack = (s: { c: number; m: number; y: number }) =>
  s.c >= 85 && s.m >= 85 && s.y >= 85;

export const ENERGY_MAX = 100;
export const MORALE_START = 50;
/** 名次士氣增減 (100% 鏡像對稱). Mirror of slimeLib/raceSim. */
export const MORALE_RANK_DELTA = [10, 5, 2, -2, -5, -10];
export const RACE_ENERGY_COST = 5;
export const BREED_ENERGY_COST = 10;
/** 農場果凍最大數量 (配種誕生與市集購入都受此上限). */
export const FARM_LIMIT = 12;
/** 殿堂保存最大數量 (入殿後無法再配種、出賽). */
export const HALL_LIMIT = 20;

const RACE_NAMES: Record<RaceType, string> = {
  local: "地方賽事 1000m",
  satsuki: "皐月果凍賞 G1",
  derby: "果凍德比 G1",
  kiku: "菊花果凍賞 G1",
};
// 地方賽全名次有獎金；G1 僅前三名有獎金，4～6 名掛零。
const PRIZES: Record<RaceType, number[]> = {
  local: [500, 300, 200, 120, 80, 50],
  satsuki: [1500, 900, 600, 0, 0, 0],
  derby: [1500, 900, 600, 0, 0, 0],
  kiku: [1500, 900, 600, 0, 0, 0],
};

/* --------------------------- 五階榮譽殿堂 --------------------------- */

/** Row -> pure honor state (server/src/honor.ts owns the rules). */
function honorStateOf(s: SlimeRow): HonorState {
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

const honorScore = (s: SlimeRow) => honorScoreOf(honorStateOf(s));
const honorDetail = (s: SlimeRow): HonorBreakdown =>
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

function nodeFromRow(s: SlimeRow): PedNode {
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
function resolveParents(s: SlimeRow, byId: Map<number, SlimeRow>) {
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
function effectivePedigree(s: SlimeRow, byId: Map<number, SlimeRow>): Pedigree {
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
  father: SlimeRow,
  mother: SlimeRow,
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
  s: SlimeRow,
  byId: Map<number, SlimeRow>,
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
async function backfillPedigreeSnapshots(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.slimes).orderBy(asc(schema.slimes.id));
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
    if (s.pedigree !== serialized) {
      await db
        .update(schema.slimes)
        .set({ pedigree: serialized })
        .where(eq(schema.slimes.id, s.id));
    }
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
  parent: SlimeRow,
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
  father: SlimeRow,
  mother: SlimeRow,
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
  return Math.random() * 100 < frontPct ? "front" : "closer";
}

/* ------------------------------ Output shapes ------------------------------ */

const honorBreakdownOut = z.object({
  base: z.number(),
  sprintKing: z.boolean(),
  milerKing: z.boolean(),
  marathonKing: z.boolean(),
  kingsTotal: z.number(),
  tripleCrownCount: z.number(),
  tripleTotal: z.number(),
  undefeatedTitle: z.boolean(),
  mythTitle: z.boolean(),
  undefeatedBonus: z.number(),
  total: z.number(),
});

const pedNodeOut = z
  .object({
    id: z.number(),
    name: z.string(),
    c: z.number(),
    m: z.number(),
    y: z.number(),
    intel: z.number(),
    sex: z.enum(["M", "F"]),
    honor: z.number(),
    honors: honorBreakdownOut.nullable(),
    style: z.enum(["front", "closer"]).nullable(),
    glassFoot: z.boolean(),
  })
  .nullable();

const slimeOut = z.object({
  id: z.number(),
  name: z.string(),
  sex: z.enum(["M", "F"]),
  style: z.enum(["front", "closer"]),
  morale: z.number(),
  c: z.number(),
  m: z.number(),
  y: z.number(),
  intel: z.number(),
  energy: z.number(),
  generation: z.number(),
  fatherId: z.number().nullable(),
  motherId: z.number().nullable(),
  parentACmy: z.string().nullable(),
  parentBCmy: z.string().nullable(),
  glassFoot: z.boolean(),
  pedigree: z.array(pedNodeOut),
  /** 五階榮譽殿堂逐項明細 (🏅基礎 / ⚡🐎🏔️距離王者 / 🏆三冠 / 🛡️無敗·👑神話). */
  honor: honorBreakdownOut,
  honorTotal: z.number(),
  tripleCrownCount: z.number(),
  /** Triple-crown window: last up-to-2 G1 win types, oldest first. */
  tripleProgress: z.array(z.enum(["satsuki", "derby", "kiku"])),
  g1StreakType: z.enum(["satsuki", "derby", "kiku"]).nullable(),
  g1StreakCount: z.number(),
  g1Satsuki: z.boolean(),
  g1Derby: z.boolean(),
  g1Kiku: z.boolean(),
  g1Wins: z.number(),
  losses: z.number(),
  undefeated: z.boolean(),
  races: z.number(),
  wins: z.number(),
  bestTimeMs: z.number().nullable(),
  /** farm = 農場現役 (上限 12) / hall = 殿堂保存 (上限 20, 無法配種出賽). */
  location: z.enum(["farm", "hall"]),
  hallAt: z.string().nullable(),
});

function toOut(s: SlimeRow, pedigree: Pedigree): z.infer<typeof slimeOut> {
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
    hallAt: s.hallAt ? s.hallAt.toISOString() : null,
  };
}

// 零死局開局: 650 金 + 1 隻隨機基礎彩色果凍 (非白體、非黑化種, ⚡100/100).
// 650 金足夠再從市集 (250~350 金) 引入至少一隻異性配種夥伴.
export const START_GOLD = 650;

function rollStarter() {
  const genes = [randInt(15, 40), randInt(15, 40), randInt(15, 40)];
  genes[randInt(0, 2)] = randInt(70, 90);
  const [c = 0, m = 0, y = 0] = genes;
  return {
    name: autoName(c, m, y, 1),
    c, m, y,
    intel: randInt(30, 60),
    sex: (Math.random() < 0.5 ? "M" : "F") as Sex,
    style: (Math.random() < 0.5 ? "front" : "closer") as Style,
    morale: MORALE_START,
  };
}

/* ------------------------------ Slime Market ------------------------------ */

// 動態刷新費: 初始 100 金, 每次手動刷新 +50, 完成一場出賽重置回 100.
export const MARKET_REFRESH_BASE = 100;
export const MARKET_REFRESH_STEP = 50;
// 市集禁售稀有種: 不上架純白體/黑化種 (白黑僅能靠配種培育), 單價 250~350 金.
type MarketKind = "specialist" | "mixed";

const listingOut = z.object({
  id: z.number(),
  name: z.string(),
  sex: z.enum(["M", "F"]),
  style: z.enum(["front", "closer"]),
  c: z.number(),
  m: z.number(),
  y: z.number(),
  intel: z.number(),
  kind: z.enum(["specialist", "mixed", "white"]),
  price: z.number(),
});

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
    genes.sort(() => Math.random() - 0.5);
    [c = 0, m = 0, y = 0] = genes;
    intel = randInt(35, 70);
  }
  // 保證至少一項 >= 30 且非白非黑 (specialist/mixed 基因範圍本身已滿足).
  return {
    name: autoName(c, m, y, 1),
    sex: sex ?? ((Math.random() < 0.5 ? "M" : "F") as Sex),
    style: (Math.random() < 0.5 ? "front" : "closer") as Style,
    c, m, y, intel, kind,
    price: randInt(25, 35) * 10,
  };
}

/** Fresh shelf of 4: guaranteed at least one ♂ and one ♀, no white/black. */
function rollShelf() {
  const kinds: MarketKind[] = ["specialist", "mixed", "specialist", "mixed"];
  kinds.sort(() => Math.random() - 0.5);
  const sexes: Sex[] = ["M", "F", Math.random() < 0.5 ? "M" : "F", Math.random() < 0.5 ? "M" : "F"];
  sexes.sort(() => Math.random() - 0.5);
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

async function ensureMarket(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.marketListings).orderBy(asc(schema.marketListings.id));
  if (!shelfValid(rows)) {
    // 舊存檔貨架可能含白化種/舊定價 — 免費換上符合新規格的貨架.
    await db.delete(schema.marketListings);
    for (const listing of rollShelf()) {
      await db.insert(schema.marketListings).values(listing);
    }
    return db.select().from(schema.marketListings).orderBy(asc(schema.marketListings.id));
  }
  return rows;
}

async function ensureState(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.gameState).limit(1);
  let state = rows[0];
  if (!state) {
    const [inserted] = await db
      .insert(schema.gameState)
      .values({ id: 1, gold: START_GOLD, mode: "official", seeded: 0 })
      .returning();
    state = inserted;
  }
  // 正式版鎖定: 舊測試版存檔 (mode=test) 一律轉為正式費率, 存檔內容保留.
  if (state && state.mode !== "official") {
    await db
      .update(schema.gameState)
      .set({ mode: "official" })
      .where(eq(schema.gameState.id, 1));
    state = { ...state, mode: "official" };
  }
  if (state && state.seeded === 0) {
    const existing = await db.select().from(schema.slimes).limit(1);
    if (existing.length === 0) {
      await db.insert(schema.slimes).values({
        ...rollStarter(),
        generation: 1,
        energy: ENERGY_MAX,
        // Foundation stock: explicit empty bloodline snapshot.
        pedigree: JSON.stringify(emptyPedigree()),
      });
    }
    await db
      .update(schema.gameState)
      .set({ seeded: 1 })
      .where(eq(schema.gameState.id, 1));
    state = { ...state, seeded: 1 };
  }
  // Legacy saves recorded parents in arbitrary slot order; when the recorded
  // father is ♀ and mother is ♂, swap them so BMS (母親的父親) resolves to
  // the right slime. Idempotent: corrected rows no longer match.
  const all = await db.select().from(schema.slimes);
  const byId = new Map(all.map((s) => [s.id, s]));
  for (const s of all) {
    const f = s.fatherId != null ? byId.get(s.fatherId) : undefined;
    const mo = s.motherId != null ? byId.get(s.motherId) : undefined;
    if (f && mo && f.sex === "F" && mo.sex === "M") {
      await db
        .update(schema.slimes)
        .set({
          fatherId: s.motherId,
          motherId: s.fatherId,
          parentAId: s.motherId,
          parentBId: s.fatherId,
          parentACmy: s.parentBCmy,
          parentBCmy: s.parentACmy,
        })
        .where(eq(schema.slimes.id, s.id));
    }
  }
  // 五階榮譽殿堂 backfill (once): saves from before the honor hall only
  // recorded the old ordered-triple flag. Replay each slime's recorded G1
  // history to derive distance kings, triple-crown count and streak
  // progress under the new rules; never downgrade a triple the old system
  // already awarded. Existing slimes, gold and records are preserved.
  if (state && state.honorHallV2 === 0) {
    const results = await db
      .select()
      .from(schema.raceResults)
      .orderBy(asc(schema.raceResults.id));
    const bySlime = new Map<number, Array<{ raceType: string; rank: number }>>();
    for (const r of results) {
      const list = bySlime.get(r.slimeId) ?? [];
      list.push({ raceType: r.raceType, rank: r.rank });
      bySlime.set(r.slimeId, list);
    }
    for (const s of all) {
      const replay = replayHonorHistory(bySlime.get(s.id) ?? []);
      const tripleCrownCount = Math.max(
        replay.tripleCrownCount,
        s.tripleCrown === 1 ? 1 : 0,
      );
      await db
        .update(schema.slimes)
        .set({
          sprintKing: replay.sprintKing,
          milerKing: replay.milerKing,
          marathonKing: replay.marathonKing,
          tripleCrownCount,
          g1StreakType: replay.g1StreakType,
          g1StreakCount: replay.g1StreakCount,
          tripleProgress: serializeTripleProgress(
            tripleCrownCount > replay.tripleCrownCount
              ? []
              : replay.tripleProgress,
          ),
          tripleCrown: tripleCrownCount > 0 ? 1 : 0,
          crownStage: replay.tripleProgress.length,
        })
        .where(eq(schema.slimes.id, s.id));
    }
    await db
      .update(schema.gameState)
      .set({ honorHallV2: 1 })
      .where(eq(schema.gameState.id, 1));
    state = { ...state, honorHallV2: 1 };
  }
  // 血統出生快照回填 + 同步 (idempotent, runs after the honor backfill so
  // snapshot nodes capture final honor titles): legacy slimes without a
  // stored pedigree get one from their live ancestors / descendants'
  // snapshots, and every descendant's snapshot is refreshed to each
  // still-present ancestor's current name/honor/style. After this, an
  // ancestor can be retired （送養） or stored in the hall without erasing
  // any descendant's pedigree tree or BMS inheritance.
  await backfillPedigreeSnapshots(ctx);
  return state;
}

async function loadAll(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const state = await ensureState(ctx);
  const rows = await db.select().from(schema.slimes).orderBy(asc(schema.slimes.id));
  const byId = new Map(rows.map((s) => [s.id, s]));
  const history = await db
    .select()
    .from(schema.raceResults)
    .orderBy(desc(schema.raceResults.id))
    .limit(10);
  const market = await ensureMarket(ctx);
  return {
    slimes: rows.map((s) => toOut(s, effectivePedigree(s, byId))),
    market: market.map((l) => ({
      id: l.id, name: l.name, sex: l.sex, style: l.style, c: l.c, m: l.m, y: l.y,
      intel: l.intel, kind: l.kind, price: l.price,
    })),
    marketRefreshCost: state?.marketRefreshCost ?? MARKET_REFRESH_BASE,
    farmLimit: FARM_LIMIT,
    hallLimit: HALL_LIMIT,
    farmCount: rows.filter((s) => s.location === "farm").length,
    hallCount: rows.filter((s) => s.location === "hall").length,
    gold: state?.gold ?? 0,
    totalRaces: state?.totalRaces ?? 0,
    totalBreeds: state?.totalBreeds ?? 0,
    history: history.map((h) => ({
      id: h.id,
      slimeName: h.slimeName,
      rank: h.rank,
      prize: h.prize,
      timeMs: h.timeMs,
      raceType: h.raceType,
      raceName: h.raceName,
      createdAt: h.createdAt.toISOString(),
    })),
  };
}

const stateResponse = z.object({
  slimes: z.array(slimeOut),
  market: z.array(listingOut),
  marketRefreshCost: z.number(),
  farmLimit: z.number(),
  hallLimit: z.number(),
  farmCount: z.number(),
  hallCount: z.number(),
  gold: z.number(),
  totalRaces: z.number(),
  totalBreeds: z.number(),
  history: z.array(
    z.object({
      id: z.number(),
      slimeName: z.string(),
      rank: z.number(),
      prize: z.number(),
      timeMs: z.number(),
      raceType: z.string(),
      raceName: z.string(),
      createdAt: z.string(),
    }),
  ),
});

// Cute auto-names by dominant colour, so newborns arrive with a name.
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

export const Actions = {
  getState: defineAction({
    description:
      "Loads the ranch, market, counters and recent race history.",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<z.infer<typeof stateResponse>> {
      return loadAll(ctx);
    },
  }),

  breed: defineAction({
    description:
      "Breeds a father (♂) and mother (♀), charging each 10 life energy.",
    request: z.object({
      fatherId: z.number().int().positive(),
      motherId: z.number().int().positive(),
    }),
    response: z.object({
      child: slimeOut,
      event: z.enum(["normal", "white", "black", "collapse", "glass"]),
      message: z.string(),
      mutationRate: z.number(),
      shift: z.number(),
      /** 近親濃度 F (0 = 無共同祖先, 0.25 = 父女/母子級). */
      inbreedF: z.number(),
      /** 本次配種的玻璃腳觸發機率 (F 曲線結算值). */
      glassLegChance: z.number(),
      bmsName: z.string(),
      styleFrontPct: z.number(),
      styleCloserPct: z.number(),
    }),
    async handler(ctx, args) {
      if (args.fatherId === args.motherId) {
        throw new Error("要選一隻 ♂ 父方和一隻 ♀ 母方才能配種喔。");
      }
      const db = ctx.db<typeof schema>();
      const state = await ensureState(ctx);
      const rows = await db.select().from(schema.slimes);
      const byId = new Map(rows.map((s) => [s.id, s]));
      const father = byId.get(args.fatherId);
      const mother = byId.get(args.motherId);
      if (!father || !mother) throw new Error("找不到選定的史萊姆，請重新選擇。");
      if (father.sex !== "M") throw new Error(`${father.name} 是 ♀ 母方，請放進母方槽。`);
      if (mother.sex !== "F") throw new Error(`${mother.name} 是 ♂ 父方，請放進父方槽。`);
      for (const p of [father, mother]) {
        if (p.location === "hall") {
          throw new Error(
            `${p.name} 已保存進殿堂，無法再配種。請改選農場裡的果凍。`,
          );
        }
      }
      const farmCount = rows.filter((s) => s.location === "farm").length;
      if (farmCount >= FARM_LIMIT) {
        throw new Error(
          `農場已滿（${farmCount}/${FARM_LIMIT} 隻），先騰出位置再來配種。`,
        );
      }
      for (const p of [father, mother]) {
        if (p.energy < BREED_ENERGY_COST) {
          throw new Error(
            `${p.name} 生命能量只剩 ⚡ ${p.energy}/100，不足 ${BREED_ENERGY_COST} 點無法配種。`,
          );
        }
      }

      const fatherPed = effectivePedigree(father, byId);
      const motherPed = effectivePedigree(mother, byId);
      // BMS = 母親的父親, read from the mother's birth snapshot
      // (motherPed[0], kept in sync while he is still in the ranch), so
      // BMS inheritance works even after he is retired or stored in the
      // hall. Foundation mothers have no recorded father, so the mother
      // herself carries his 30% weight in both tracks (muscle mother
      // total 40%, INT mother total 70%).
      const bmsNode = motherPed[0] ?? nodeFromRow(mother);
      const bmsIsMother = bmsNode.id === mother.id;

      // 近親濃度 F: 近 5 代共同祖先累加 0.5**(n1+n2+1) (取代舊
      // 2×2/3×3/3×4/4×4 查表). inbreed_shift 純化強基因位移併入
      // total_bonus; 玻璃腳機率綁定 F 曲線, 出生結算時擲一次.
      const inbreedF = inbreedingCoefficient(
        sideAncestorOccurrences(father, fatherPed),
        sideAncestorOccurrences(mother, motherPed),
      );
      const glassChance = glassLegChance(inbreedF);
      // 血統總加成 total_bonus (肌肉軌專用): clamp(父淨加成 + 母淨加成 +
      // bms淨加成 + inbreed_shift, -15, 20). 單隻淨加成 = max 最高頭銜
      // + 玻璃腳 -5 (honor.ts; 無未開胡扣分). When the mother carries
      // the BMS weight herself her net bonus is NOT counted a second
      // time. INT never reads this value.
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
      // 腳質純血統擲骰: 前 2 代加權 (父25/母25/母父BMS20/父父10/父母10/
      // 母母10, 缺失由親代平均承接), 出生時 100% 依比例擲骰. INT 高低、
      // 純白體、黑化突變、基因崩解一律不得覆蓋 — 後上型黑化狂戰士與
      // 領頭型純白智將都合法.
      const odds = styleOdds(father, mother, fatherPed, motherPed);
      const style: Style = rollStyle(odds.frontPct);
      let event: "normal" | "white" | "black" | "collapse" | "glass" = "normal";
      let glassFoot = false;
      let mutationRate = 0;
      let message = "";

      // 雙軌遺傳:
      // 肌肉 C/M/Y 分別擲 — 父30% + 母10% + (BMS ?? 母)30% +
      //   triangular(-15, +30, mode), mode = clamp(total_bonus, -15,
      //   30); 地板/天花板固定, 榮譽、玻璃腳與血統濃度只推重心.
      // 腦袋 INT — 父20% + 母40% + (BMS ?? 母)30% + uniform(-10, +9),
      //   完全排除榮譽、玻璃腳與近親位移.
      const muscleKeys = ["c", "m", "y"] as const;
      const inheritMuscle = (key: (typeof muscleKeys)[number]) =>
        rollChildMuscle(
          breedMuscleBase(father[key], mother[key], bmsNode[key]),
          shift,
          Math.random(),
        );
      const inheritIntel = () =>
        rollChildIntel(
          breedIntelBase(father.intel, mother.intel, bmsNode.intel),
          Math.random(),
        );

      if (fatherBlack && motherBlack && Math.random() < 0.7) {
        c = randInt(5, 95);
        m = randInt(5, 95);
        y = randInt(5, 95);
        // 肌肉崩解重骰, 但腦袋仍走 INT 軌道 (母系主導, 不吃榮譽/近親).
        intel = inheritIntel();
        event = "collapse";
        message = "基因崩解，子代成為雜色果凍。";
      } else {
        // 正式版階梯式黑化突變率: 白×彩 1% / 白×白 4% / 白體近親 8%
        // (近親 = 有共同祖先 F>0; 玻璃腳風險另依 F 曲線結算,
        // 介面只顯示模糊機會標籤).
        if (fatherWhite || motherWhite) {
          if (inbreedF > 0) mutationRate = 0.08;
          else if (fatherWhite && motherWhite) mutationRate = 0.04;
          else mutationRate = 0.01;
        }

        if (mutationRate > 0 && Math.random() < mutationRate) {
          c = randInt(85, 100);
          m = randInt(85, 100);
          y = randInt(85, 100);
          // 陰陽反轉: 黑體是白體的極端反轉 — 三圍暴增, INT 反轉暴跌.
          // 腳質不強制: 血統擲骰說了算, 後上型黑化狂戰士完全合法.
          intel = randInt(10, 25);
          event = "black";
          message = "✨ 黑體誕生！";
        } else {
          c = inheritMuscle("c");
          m = inheritMuscle("m");
          y = inheritMuscle("y");
          intel = inheritIntel();
          if (isWhite({ c, m, y })) {
            // 聖光智將: INT 85~100. 腳質不強制: 領頭型純白智將合法.
            intel = randInt(85, 100);
            event = "white";
            message = "🤍 白體誕生！";
          }
          if (!message) message = "融合完成，新果凍誕生！";
        }
      }

      // 玻璃腳 (is_glass_leg): 出生時依近親濃度 F 曲線擲一次, 不分
      // 白/黑/崩解事件 (F=0 機率為 0, F=25% 必中). 帶玻璃腳者比賽
      // 體力消耗較高, 日後配種淨加成 -5 拖累下一代肌肉重心.
      if (Math.random() < glassChance) {
        glassFoot = true;
        if (event === "normal") event = "glass";
        message += " 子代帶有玻璃腳。";
      }

      // 出生時快照血統: freeze all 30 ancestor nodes (incl. BMS at
      // index 4) into the newborn's own pedigree JSON, so retiring or
      // hall-storing any ancestor later cannot erase this bloodline.
      const pedigree = childPedigree(father, mother, fatherPed, motherPed);
      const [child] = await db
        .insert(schema.slimes)
        .values({
          name: autoName(c, m, y, generation),
          sex: Math.random() < 0.5 ? "M" : "F",
          style,
          morale: MORALE_START,
          c,
          m,
          y,
          intel,
          energy: ENERGY_MAX,
          generation,
          fatherId: father.id,
          motherId: mother.id,
          parentAId: father.id,
          parentBId: mother.id,
          parentACmy: `${father.c},${father.m},${father.y}`,
          parentBCmy: `${mother.c},${mother.m},${mother.y}`,
          pedigree: JSON.stringify(pedigree),
          glassFoot: glassFoot ? 1 : 0,
        })
        .returning();
      if (!child) throw new Error("融合失敗，請再試一次。");
      // Each breeding costs both parents 10 life energy.
      await db
        .update(schema.slimes)
        .set({ energy: Math.max(0, father.energy - BREED_ENERGY_COST) })
        .where(eq(schema.slimes.id, father.id));
      await db
        .update(schema.slimes)
        .set({ energy: Math.max(0, mother.energy - BREED_ENERGY_COST) })
        .where(eq(schema.slimes.id, mother.id));
      await db
        .update(schema.gameState)
        .set({ totalBreeds: (state?.totalBreeds ?? 0) + 1 })
        .where(eq(schema.gameState.id, 1));
      ctx.invalidateQueries();
      return {
        child: toOut(child, pedigree),
        event,
        message,
        mutationRate,
        shift,
        inbreedF,
        glassLegChance: glassChance,
        bmsName: bmsIsMother ? `${mother.name}（母方承接）` : bmsNode.name,
        styleFrontPct: odds.frontPct,
        styleCloserPct: odds.closerPct,
      };
    },
  }),

  renameSlime: defineAction({
    description:
      "Renames one slime and syncs the new name into descendants' pedigree snapshots.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "名字不能空白。").max(12, "名字最多 12 個字。"),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.slimes)
        .set({ name: args.name })
        .where(eq(schema.slimes.id, args.id));
      // Keep descendants' birth snapshots showing the current name, so a
      // later retirement freezes the final name, not the birth-time one.
      await backfillPedigreeSnapshots(ctx);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  retireSlime: defineAction({
    description:
"Retires a slime for a small gold payout, freeing farm or hall space.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), payout: z.number(), gold: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const state = await ensureState(ctx);
      const rows = await db.select().from(schema.slimes);
      const slime = rows.find((s) => s.id === args.id);
      if (!slime) throw new Error("找不到這隻史萊姆。");
      if (
        slime.location === "farm" &&
        rows.filter((s) => s.location === "farm").length <= 1
      ) {
        throw new Error("農場至少要留一隻果凍喔。");
      }
      const payout = sellValue(slime);
      const gold = (state?.gold ?? 0) + payout;
      // Freeze this slime's final state into every descendant's pedigree
      // snapshot before the row is deleted （送養不影響子代血統/BMS 傳承）.
      await backfillPedigreeSnapshots(ctx);
      await db.delete(schema.slimes).where(eq(schema.slimes.id, args.id));
      await db
        .update(schema.gameState)
        .set({ gold })
        .where(eq(schema.gameState.id, 1));
      ctx.invalidateQueries();
      return { ok: true, payout, gold };
    },
  }),

  moveToHall: defineAction({
    description:
      "Permanently stores a farm slime in the hall, where it can no longer breed or race.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      ok: z.boolean(),
      farmCount: z.number(),
      hallCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureState(ctx);
      const rows = await db.select().from(schema.slimes);
      const slime = rows.find((s) => s.id === args.id);
      if (!slime) throw new Error("找不到這隻史萊姆。");
      if (slime.location === "hall") {
        throw new Error(`${slime.name} 已經保存進殿堂了。`);
      }
      if (slime.pendingRace) {
        throw new Error(
          `${slime.name} 已報名出賽但尚未結算，先完成或棄賽這場比賽，才能送入殿堂保存。`,
        );
      }
      const farmCount = rows.filter((s) => s.location === "farm").length;
      const hallCount = rows.filter((s) => s.location === "hall").length;
      if (hallCount >= HALL_LIMIT) {
        throw new Error(
          `殿堂保存已滿（${hallCount}/${HALL_LIMIT} 隻），先騰出位置。`,
        );
      }
      if (farmCount <= 1) {
        throw new Error("農場至少要留一隻果凍喔，不能把最後一隻也送進殿堂。");
      }
      await db
        .update(schema.slimes)
        .set({ location: "hall", hallAt: new Date() })
        .where(eq(schema.slimes.id, slime.id));
      ctx.invalidateQueries();
      return { ok: true, farmCount: farmCount - 1, hallCount: hallCount + 1 };
    },
  }),

  buySlime: defineAction({
    description:
      "Buys one market listing with gold; the slime joins the farm.",
    request: z.object({ listingId: z.number().int().positive() }),
    response: z.object({ slime: slimeOut, gold: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const state = await ensureState(ctx);
      const listings = await ensureMarket(ctx);
      const listing = listings.find((l) => l.id === args.listingId);
      if (!listing) throw new Error("這隻果凍已經被買走了，請重新整理市集。");
      const farmRows = await db.select().from(schema.slimes);
      const farmCount = farmRows.filter((s) => s.location === "farm").length;
      if (farmCount >= FARM_LIMIT) {
        throw new Error(
          `農場已滿（${farmCount}/${FARM_LIMIT} 隻），先騰出位置再來購入。`,
        );
      }
      const gold = state?.gold ?? 0;
      if (gold < listing.price) {
        throw new Error(
          `金幣不足：${listing.name} 要 ${listing.price} 金，你只有 ${gold} 金。`,
        );
      }
      const [slime] = await db
        .insert(schema.slimes)
        .values({
          name: listing.name,
          sex: listing.sex,
          style: listing.style,
          c: listing.c,
          m: listing.m,
          y: listing.y,
          intel: listing.intel,
          energy: ENERGY_MAX,
          morale: MORALE_START,
          generation: 1,
          // Market stock is foundation: explicit empty bloodline snapshot.
          pedigree: JSON.stringify(emptyPedigree()),
        })
        .returning();
      if (!slime) throw new Error("購入失敗，請再試一次。");
      await db
        .delete(schema.marketListings)
        .where(eq(schema.marketListings.id, listing.id));
      // 補貨維持保證: 貨架永遠至少一隻 ♂ 與一隻 ♀, 且不上架白/黑稀有種.
      const remaining = listings.filter((l) => l.id !== listing.id);
      const needSex: Sex | undefined = !remaining.some((l) => l.sex === "M")
        ? "M"
        : !remaining.some((l) => l.sex === "F")
          ? "F"
          : undefined;
      const kind: MarketKind = Math.random() < 0.5 ? "specialist" : "mixed";
      await db.insert(schema.marketListings).values(rollListing(kind, needSex));
      const newGold = gold - listing.price;
      await db
        .update(schema.gameState)
        .set({ gold: newGold })
        .where(eq(schema.gameState.id, 1));
      ctx.invalidateQueries();
      return { slime: toOut(slime, emptyPedigree()), gold: newGold };
    },
  }),

  refreshMarket: defineAction({
    description:
      "Restocks all four market stalls for the current refresh fee.",
    request: z.object({}),
    response: z.object({
      market: z.array(listingOut),
      gold: z.number(),
      marketRefreshCost: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const state = await ensureState(ctx);
      const gold = state?.gold ?? 0;
      const cost = state?.marketRefreshCost ?? MARKET_REFRESH_BASE;
      if (gold < cost) {
        throw new Error(
          `金幣不足：本次刷新市集要 ${cost} 金，你只有 ${gold} 金。`,
        );
      }
      await db.delete(schema.marketListings);
      const market = await ensureMarket(ctx);
      const newGold = gold - cost;
      const nextCost = cost + MARKET_REFRESH_STEP;
      await db
        .update(schema.gameState)
        .set({ gold: newGold, marketRefreshCost: nextCost })
        .where(eq(schema.gameState.id, 1));
      ctx.invalidateQueries();
      return {
        market: market.map((l) => ({
          id: l.id, name: l.name, sex: l.sex, style: l.style, c: l.c, m: l.m, y: l.y,
          intel: l.intel, kind: l.kind, price: l.price,
        })),
        gold: newGold,
        marketRefreshCost: nextCost,
      };
    },
  }),

  enterRace: defineAction({
    description:
      "Enters a farm slime into a local or G1 race, paying 5 life energy up front.",
    request: z.object({
      slimeId: z.number().int().positive(),
      raceType: z.enum(["local", "satsuki", "derby", "kiku"]),
    }),
    response: z.object({ energy: z.number(), raceName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await ensureState(ctx);
      const rows = await db
        .select()
        .from(schema.slimes)
        .where(eq(schema.slimes.id, args.slimeId));
      const slime = rows[0];
      if (!slime) throw new Error("找不到出賽的史萊姆。");
      if (slime.location === "hall") {
        throw new Error(
          `${slime.name} 已保存進殿堂，無法再出賽。請改派農場裡的果凍出賽。`,
        );
      }
      if (slime.pendingRace === args.raceType) {
        return { energy: slime.energy, raceName: RACE_NAMES[args.raceType] };
      }
      if (slime.energy < RACE_ENERGY_COST) {
        throw new Error(
          `${slime.name} 生命能量只剩 ⚡ ${slime.energy}/100，不足 ${RACE_ENERGY_COST} 點無法報名出賽。`,
        );
      }
      const energy = slime.energy - RACE_ENERGY_COST;
      await db
        .update(schema.slimes)
        .set({ energy, pendingRace: args.raceType })
        .where(eq(schema.slimes.id, slime.id));
      ctx.invalidateQueries();
      return { energy, raceName: RACE_NAMES[args.raceType] };
    },
  }),

  abandonRace: defineAction({
    description:
      "Withdraws a pending race entry (the 5 life energy entry cost is not refunded).",
    request: z.object({ slimeId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.slimes)
        .set({ pendingRace: null })
        .where(eq(schema.slimes.id, args.slimeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  recordRace: defineAction({
    description:
      "Settles a finished race: prize, morale, honor titles and race history.",
    request: z.object({
      slimeId: z.number().int().positive(),
      raceType: z.enum(["local", "satsuki", "derby", "kiku"]),
      rank: z.number().int().min(1).max(6),
      timeMs: z.number().int().positive().max(600000),
    }),
    response: z.object({
      prize: z.number(),
      gold: z.number(),
      energy: z.number(),
      honorNote: z.string(),
      honorTotal: z.number(),
      honor: honorBreakdownOut,
      moraleBefore: z.number(),
      moraleDelta: z.number(),
      moraleAfter: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const state = await ensureState(ctx);
      const rows = await db
        .select()
        .from(schema.slimes)
        .where(eq(schema.slimes.id, args.slimeId));
      const slime = rows[0];
      if (!slime) throw new Error("找不到出賽的史萊姆。");
      if (slime.location === "hall") {
        throw new Error(`${slime.name} 已保存進殿堂，無法再出賽或結算比賽。`);
      }
      if (slime.pendingRace !== args.raceType) {
        throw new Error("這場比賽尚未報名（或已結算），請重新報名出賽。");
      }
      const prize = PRIZES[args.raceType][args.rank - 1] ?? 0;
      const gold = (state?.gold ?? 0) + prize;
      // 動態士氣: only the entered slime moves, by rank, clamped 0~100.
      const moraleBefore = Math.max(0, Math.min(100, slime.morale));
      const moraleDelta = MORALE_RANK_DELTA[args.rank - 1] ?? 0;
      const moraleAfter = Math.max(0, Math.min(100, moraleBefore + moraleDelta));
      // 五階榮譽殿堂: pure state machine in honor.ts (base / distance
      // kings / triple crown counted once / undefeated / myth).
      const { next, notes } = applyRaceHonor(
        honorStateOf(slime),
        args.raceType,
        args.rank,
        RACE_NAMES[args.raceType],
      );
      const detail = honorBreakdown(next);

      await db
        .update(schema.slimes)
        .set({
          g1Satsuki: next.g1Satsuki,
          g1Derby: next.g1Derby,
          g1Kiku: next.g1Kiku,
          sprintKing: next.sprintKing,
          milerKing: next.milerKing,
          marathonKing: next.marathonKing,
          tripleCrownCount: next.tripleCrownCount,
          g1StreakType: next.g1StreakType,
          g1StreakCount: next.g1StreakCount,
          tripleProgress: serializeTripleProgress(next.tripleProgress),
          // Legacy fields kept in sync for old snapshots.
          tripleCrown: next.tripleCrownCount > 0 ? 1 : 0,
          crownStage: next.tripleProgress.length,
          g1Wins: next.g1Wins,
          losses: next.losses,
          undefeated: next.undefeated,
          morale: moraleAfter,
          pendingRace: null,
          races: next.races,
          wins: next.wins,
          // Best time only comparable on the 1000m local track.
          bestTimeMs:
            args.raceType === "local"
              ? slime.bestTimeMs == null
                ? args.timeMs
                : Math.min(slime.bestTimeMs, args.timeMs)
              : slime.bestTimeMs,
        })
        .where(eq(schema.slimes.id, slime.id));
      await db.insert(schema.raceResults).values({
        slimeId: slime.id,
        slimeName: slime.name,
        rank: args.rank,
        prize,
        timeMs: args.timeMs,
        raceType: args.raceType,
        raceName: RACE_NAMES[args.raceType],
      });
      await db
        .update(schema.gameState)
        .set({
          gold,
          totalRaces: (state?.totalRaces ?? 0) + 1,
          // 派史萊姆出賽一場 (地方或 G1), 市集刷新費重置回 100 金.
          marketRefreshCost: MARKET_REFRESH_BASE,
        })
        .where(eq(schema.gameState.id, 1));
      // Sync any newly earned honor titles into descendants' pedigree
      // snapshots, so BMS inheritance keeps them even if this slime is
      // retired before its daughter is bred.
      await backfillPedigreeSnapshots(ctx);
      ctx.invalidateQueries();
      return {
        prize,
        gold,
        energy: slime.energy,
        honorNote: notes.join("；"),
        honorTotal: detail.total,
        honor: detail,
        moraleBefore,
        moraleDelta,
        moraleAfter,
      };
    },
  }),

  resetGame: defineAction({
    description:
      "Resets to a fresh opening with 650 gold and one random slime.",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<z.infer<typeof stateResponse>> {
      const db = ctx.db<typeof schema>();
      await ensureState(ctx);
      await db.delete(schema.slimes);
      await db.delete(schema.raceResults);
      await db.delete(schema.marketListings);
      await db.insert(schema.slimes).values({
        ...rollStarter(),
        generation: 1,
        energy: ENERGY_MAX,
        pedigree: JSON.stringify(emptyPedigree()),
      });
      await db
        .update(schema.gameState)
        .set({
          gold: START_GOLD, mode: "official", totalRaces: 0, totalBreeds: 0,
          seeded: 1, marketRefreshCost: MARKET_REFRESH_BASE,
        })
        .where(eq(schema.gameState.id, 1));
      ctx.invalidateQueries();
      return loadAll(ctx);
    },
  }),
} satisfies ActionsModule;
