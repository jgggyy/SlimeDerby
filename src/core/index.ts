// 核心邏輯入口（純函數/類別，無 React/DOM 依賴）— 未來接 MCP 或 AI 遊玩由此匯入。
export * from "./engine";
export * from "./breeding";
export * from "./honor";
export {
  createRace, makeOpponents, rollMoraleConditions, standings, stepRace,
  RACE_CONFIGS, setRaceRng, type RaceState, type Racer, type RacerSpec,
  type RaceConfig,
} from "./raceSim";
