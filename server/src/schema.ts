import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const slimes = sqliteTable("slimes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  c: integer("c").notNull(),
  m: integer("m").notNull(),
  y: integer("y").notNull(),
  intel: integer("intel").notNull(),
  generation: integer("generation").notNull().default(1),
  parentAId: integer("parent_a_id"),
  parentBId: integer("parent_b_id"),
  // "c,m,y" of each parent at breeding time, for lineage dots even after release
  parentACmy: text("parent_a_cmy"),
  parentBCmy: text("parent_b_cmy"),
  // is_glass_leg: 玻璃腳狀態, 預設 false. 出生時依近親濃度 F 的機率
  // 曲線擲定 (breeding.ts glassLegChance); 比賽體力消耗較高, 配種時
  // 單隻淨加成 -5 拖累下一代肌肉 mode 重心.
  glassFoot: integer("glass_foot").notNull().default(0),
  // Legacy 育種能量 hearts (superseded by the unified life-energy pool).
  breedEnergy: integer("breed_energy").notNull().default(3),
  // --- 完整遺傳血統與生命能量版 ---
  sex: text("sex", { enum: ["M", "F"] }).notNull().default("F"),
  // 統一生命能量池: born/bought at 100, race -5, breeding -10, never regens.
  energy: integer("energy").notNull().default(100),
  fatherId: integer("father_id"),
  motherId: integer("mother_id"),
  // JSON snapshot of the 30 ancestor nodes (4 generations: name/sex/CMY/
  // INT/style/honor incl. BMS at index 4), taken at birth and kept in sync
  // while ancestors are still in the ranch, so the pedigree and BMS
  // inheritance survive ancestors being retired （送養） or hall-stored.
  // Foundation/market stock stores an explicit empty snapshot (30 nulls);
  // null only on legacy rows not yet backfilled (ensureState backfills).
  pedigree: text("pedigree"),
  // --- 五階榮譽殿堂 (see server/src/honor.ts) ---
  // 🏅 G1 制霸基礎分: first title at each G1 distance (each 0/1, max +3).
  g1Satsuki: integer("g1_satsuki").notNull().default(0),
  g1Derby: integer("g1_derby").notNull().default(0),
  g1Kiku: integer("g1_kiku").notNull().default(0),
  // Legacy ordered-triple flag/stage, kept in sync (count > 0 / progress
  // length) for old snapshots; the honor hall reads the fields below.
  tripleCrown: integer("triple_crown").notNull().default(0),
  crownStage: integer("crown_stage").notNull().default(0),
  // 🏆 三冠王 completions (any distance order; honor counts +6 once only,
  // repeats are history + 無敗/神話 qualification, never stacked).
  tripleCrownCount: integer("triple_crown_count").notNull().default(0),
  // ⚡ 短跑王 / 🐎 千里馬 / 🏔️ 馬拉松 (+4 each, permanent, coexisting).
  sprintKing: integer("sprint_king").notNull().default(0),
  milerKing: integer("miler_king").notNull().default(0),
  marathonKing: integer("marathon_king").notNull().default(0),
  // Same-distance G1 win streak (distance-king progress).
  g1StreakType: text("g1_streak_type", { enum: ["satsuki", "derby", "kiku"] }),
  g1StreakCount: integer("g1_streak_count").notNull().default(0),
  // Triple-crown window: comma-joined last up-to-2 G1 win types since the
  // last triple completion / G1 non-win (e.g. "satsuki,derby").
  tripleProgress: text("triple_progress").notNull().default(""),
  // 🛡️ 無敗 / 👑 神話 inputs: G1 wins + undefeated flag (any loss ends it).
  g1Wins: integer("g1_wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  undefeated: integer("undefeated").notNull().default(1),
  // Race the slime has entered (energy already paid) awaiting settlement.
  pendingRace: text("pending_race"),
  // 農場 (farm, max 12) vs 殿堂保存 (hall, max 20): hall slimes are kept
  // for pedigree/honor viewing only — they can never breed or race again.
  location: text("location", { enum: ["farm", "hall"] })
    .notNull()
    .default("farm"),
  hallAt: integer("hall_at", { mode: "timestamp_ms" }),
  // 腳質: front = 領頭型 (sprints from the gate), closer = 後上型 (sprints home).
  style: text("style", { enum: ["front", "closer"] }).notNull().default("closer"),
  // 動態士氣狀態分數 0~100: newborn/bought start at 50 (😐 普通), race rank
  // moves it +10/+5/+2/-2/-5/-10 (clamped 0~100); breeding never touches it.
  morale: integer("morale").notNull().default(50),
  races: integer("races").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  bestTimeMs: integer("best_time_ms"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const gameState = sqliteTable("game_state", {
  id: integer("id").primaryKey(),
  gold: integer("gold").notNull().default(0),
  // Legacy column: official version locks this to "official" in ensureState
  // (old test-mode saves are converted, contents preserved; no toggle UI).
  mode: text("mode", { enum: ["test", "official"] }).notNull().default("official"),
  totalRaces: integer("total_races").notNull().default(0),
  totalBreeds: integer("total_breeds").notNull().default(0),
  seeded: integer("seeded").notNull().default(0),
  // Dynamic market refresh fee: starts 100, +50 per manual refresh,
  // resets to 100 after the player completes a race.
  marketRefreshCost: integer("market_refresh_cost").notNull().default(100),
  // One-time backfill flag: replay recorded G1 history into the five-tier
  // honor hall fields for saves created before that system existed.
  honorHallV2: integer("honor_hall_v2").notNull().default(0),
});

export const marketListings = sqliteTable("market_listings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  c: integer("c").notNull(),
  m: integer("m").notNull(),
  y: integer("y").notNull(),
  intel: integer("intel").notNull(),
  // specialist = 偏科純色種, mixed = 混色種, white = 稀有高智力白化種
  kind: text("kind", { enum: ["specialist", "mixed", "white"] }).notNull(),
  price: integer("price").notNull(),
  sex: text("sex", { enum: ["M", "F"] }).notNull().default("F"),
  style: text("style", { enum: ["front", "closer"] }).notNull().default("closer"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const raceResults = sqliteTable("race_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slimeId: integer("slime_id").notNull(),
  slimeName: text("slime_name").notNull(),
  rank: integer("rank").notNull(),
  prize: integer("prize").notNull(),
  timeMs: integer("time_ms").notNull(),
  // local = 地方賽事, satsuki/derby/kiku = G1 三冠系列
  raceType: text("race_type").notNull().default("local"),
  raceName: text("race_name").notNull().default("地方賽事"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
