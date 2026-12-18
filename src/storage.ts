import { SlimeDerbyGame, type GameSave } from "./core/engine";

export const SAVE_KEY = "slime-derby.save.v1";

function load(): GameSave | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as GameSave) : null;
  } catch {
    return null;
  }
}

export const game = new SlimeDerbyGame(load());

export function persist() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.exportSave()));
  } catch {
    // localStorage 滿/被封鎖時不擋遊玩，JSON 匯出仍可用。
  }
}
persist();

/** UI 用的本地 api：介面與原 server actions 相同，全部瀏覽器端結算。 */
function wrap<T extends (...args: never[]) => unknown>(fn: T) {
  return async (...args: Parameters<T>): Promise<ReturnType<T>> => {
    const result = fn(...args) as ReturnType<T>;
    persist();
    return result;
  };
}

export const api = {
  getState: wrap((_a?: Record<string, never>) => game.getState()),
  breed: wrap((a: { fatherId: number; motherId: number }) => game.breed(a)),
  renameSlime: wrap((a: { id: number; name: string }) => game.renameSlime(a)),
  retireSlime: wrap((a: { id: number }) => game.retireSlime(a)),
  moveToHall: wrap((a: { id: number }) => game.moveToHall(a)),
  buySlime: wrap((a: { listingId: number }) => game.buySlime(a)),
  refreshMarket: wrap((_a?: Record<string, never>) => game.refreshMarket()),
  enterRace: wrap((a: { slimeId: number; raceType: "local" | "satsuki" | "derby" | "kiku" }) =>
    game.enterRace(a)),
  abandonRace: wrap((a: { slimeId: number }) => game.abandonRace(a)),
  recordRace: wrap((a: { slimeId: number; raceType: "local" | "satsuki" | "derby" | "kiku"; rank: number; timeMs: number }) =>
    game.recordRace(a)),
  resetGame: wrap((_a?: Record<string, never>) => game.resetGame()),
};

export function exportSaveJson(): string {
  return JSON.stringify(game.exportSave(), null, 2);
}

export function importSaveJson(text: string) {
  const state = game.importSave(JSON.parse(text));
  persist();
  return state;
}
