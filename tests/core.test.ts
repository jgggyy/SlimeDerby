import { describe, expect, it } from "vitest";
import {
  SlimeDerbyGame, breedIntelBase, breedMuscleBase, breedTotalBonus,
  glassLegChance, inbreedShift, inbreedingCoefficient, netHonorBonus,
  rollChildIntel, rollChildMuscle,
} from "../src/core";
import { createRace, makeOpponents, rollMoraleConditions, standings, stepRace, RACE_CONFIGS } from "../src/core/raceSim";

function seeded(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe("雙軌遺傳", () => {
  it("肌肉 base 父30/母10/BMS30，INT base 父20/母40/BMS30", () => {
    expect(breedMuscleBase(100, 0, 100)).toBe(60);
    expect(breedIntelBase(90, 40, 90)).toBe(61); // 母系主導
  });
  it("肌肉三角分佈地板/天花板固定，INT uniform(-10,+9)", () => {
    for (let i = 0; i < 200; i++) {
      const u = i / 200;
      const muscle = rollChildMuscle(63, 20, u);
      expect(muscle).toBeGreaterThanOrEqual(48);
      expect(muscle).toBeLessThanOrEqual(93);
      const intel = rollChildIntel(61, u);
      expect(intel).toBeGreaterThanOrEqual(51);
      expect(intel).toBeLessThanOrEqual(70);
    }
  });
  it("滿榮譽不鎖死 100", () => {
    const vals = new Set(Array.from({ length: 500 }, (_, i) =>
      rollChildMuscle(breedMuscleBase(100, 100, 100), 20, i / 500)));
    expect(vals.size).toBeGreaterThan(5);
    expect(Math.min(...vals)).toBeLessThan(100);
  });
});

describe("榮譽 max 制與近親 F", () => {
  it("淨加成 = 最高頭銜 + 玻璃腳 -5，總加成夾 [-15,20]", () => {
    expect(netHonorBonus(15, false)).toBe(15);
    expect(netHonorBonus(15, true)).toBe(10);
    expect(netHonorBonus(0, false)).toBe(0); // 無未開胡扣分
    expect(breedTotalBonus(15, 15, 15, 8)).toBe(20);
    expect(breedTotalBonus(-5, -5, -5, 0)).toBe(-15);
  });
  it("F 累加與玻璃腳曲線", () => {
    // 父女級：共同祖先路徑 F=0.25
    const f = inbreedingCoefficient(
      [{ id: 1, gen: 1 }],
      [{ id: 2, gen: 1 }, { id: 1, gen: 2 }],
    );
    expect(f).toBeCloseTo(0.25);
    expect(glassLegChance(0)).toBe(0);
    expect(glassLegChance(0.0625)).toBeCloseTo(0.1);
    expect(glassLegChance(0.125)).toBeCloseTo(0.6);
    expect(glassLegChance(0.25)).toBe(1);
    expect(inbreedShift(0.125)).toBe(8);
    expect(inbreedShift(0.25)).toBe(8);
  });
});

describe("遊玩流程（純前端引擎）", () => {
  it("開局 650 金 + 1 隻、市集 4 隻一公一母", () => {
    const g = new SlimeDerbyGame(null, seeded());
    const s = g.getState();
    expect(s.gold).toBe(650);
    expect(s.slimes).toHaveLength(1);
    expect(s.market).toHaveLength(4);
    expect(s.market.some((l) => l.sex === "M")).toBe(true);
    expect(s.market.some((l) => l.sex === "F")).toBe(true);
  });

  it("購入異性 → 配種扣能量 → 出賽結算 → 存檔往返", () => {
    const g = new SlimeDerbyGame(null, seeded(7));
    let s = g.getState();
    const starter = s.slimes[0]!;
    const mate = s.market.find((l) => l.sex !== starter.sex)!;
    const bought = g.buySlime({ listingId: mate.id });
    expect(bought.gold).toBe(650 - mate.price);
    s = g.getState();
    expect(s.slimes).toHaveLength(2);
    const father = s.slimes.find((x) => x.sex === "M")!;
    const mother = s.slimes.find((x) => x.sex === "F")!;
    const born = g.breed({ fatherId: father.id, motherId: mother.id });
    expect(born.child.pedigree).toHaveLength(30);
    expect(born.child.pedigree[0]?.id).toBe(father.id);
    expect(born.child.pedigree[1]?.id).toBe(mother.id);
    s = g.getState();
    expect(s.slimes).toHaveLength(3);
    expect(s.slimes.find((x) => x.id === father.id)!.energy).toBe(90);
    expect(s.totalBreeds).toBe(1);

    const entered = g.enterRace({ slimeId: born.child.id, raceType: "local" });
    expect(entered.energy).toBe(95);
    const settled = g.recordRace({
      slimeId: born.child.id, raceType: "local", rank: 1, timeMs: 60000,
    });
    expect(settled.prize).toBe(500);
    expect(settled.moraleAfter).toBe(60);
    s = g.getState();
    expect(s.history[0]?.rank).toBe(1);
    expect(s.marketRefreshCost).toBe(100);

    // JSON 匯出/匯入往返
    const json = JSON.stringify(g.exportSave());
    const g2 = new SlimeDerbyGame(null, seeded(9));
    const restored = g2.importSave(JSON.parse(json));
    expect(restored.slimes).toHaveLength(3);
    expect(restored.gold).toBe(s.gold);
    expect(restored.slimes.find((x) => x.id === born.child.id)?.pedigree[0]?.id)
      .toBe(father.id);
  });

  it("殿堂鎖定：入殿後不可配種/出賽", () => {
    const g = new SlimeDerbyGame(null, seeded(3));
    const s = g.getState();
    const starter = s.slimes[0]!;
    const mate = s.market.find((l) => l.sex !== starter.sex)!;
    g.buySlime({ listingId: mate.id });
    const other = g.getState().slimes.find((x) => x.id !== starter.id)!;
    g.moveToHall({ id: other.id });
    expect(() => g.enterRace({ slimeId: other.id, raceType: "local" })).toThrow();
    const father = other.sex === "M" ? other : starter;
    const mother = other.sex === "F" ? other : starter;
    expect(() => g.breed({ fatherId: father.id, motherId: mother.id })).toThrow();
  });

  it("Canvas 比賽模擬可跑完並排名", () => {
    const g = new SlimeDerbyGame(null, seeded(5));
    const mine = g.getState().slimes[0]!;
    const race = createRace(
      [{
        name: mine.name, c: mine.c, m: mine.m, y: mine.y,
        intel: mine.intel, style: mine.style, morale: mine.morale,
        glassFoot: mine.glassFoot, isPlayer: true,
      }, ...makeOpponents("local")],
      RACE_CONFIGS.local,
    );
    rollMoraleConditions(race);
    let guard = 0;
    while (!race.done && guard++ < 10000) stepRace(race, 1 / 30);
    expect(race.done).toBe(true);
    expect(standings(race)).toHaveLength(6);
  });
});
