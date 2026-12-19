![德比果凍封面](./og-image.png)
# 果凍德比 Slime Derby

點開網址就能直接玩的純網頁小遊戲：CMY 混色即血統，配種培育、榮譽殿堂、市集、Canvas 德比賽跑。全部在瀏覽器端結算，不需要伺服器或資料庫。

## 遊玩 / 部署

- 本機開發：`npm install && npm run dev`
- 建置：`npm install && npm run build`，產物在 `dist/`，丟到任何靜態主機（GitHub Pages、Netlify、Vercel…）即可。`base: "./"` 已設定，子路徑部署也能開。
- GitHub Pages：`npm run build` 後把 `dist/` 發佈到 Pages 即可（或自行新增 Actions workflow；目前 Muse 的 GitHub App 無 workflow 寫入權限，未能代推）。

## 存檔

- 自動存 `localStorage`（key：`slime-derby.save.v1`）。
- 牧場頁底部可 **匯出存檔 JSON** / **匯入存檔 JSON**，換裝置或備份用。

## 架構

標準 Vite + React + TypeScript 純前端專案，無 `@hatch/space-sdk`、無 SQLite、無伺服器。

```
src/
  core/            # 純邏輯，無 React/DOM 依賴（未來接 MCP / AI 遊玩由此匯入）
    engine.ts      # SlimeDerbyGame：配種/榮譽/市集/出賽結算、存檔匯出匯入
    breeding.ts    # 雙軌遺傳、近親濃度 F、玻璃腳曲線
    honor.ts       # 五階榮譽殿堂、max 制淨加成
    raceSim.ts     # 比賽物理模擬（Canvas 只負責畫）
    index.ts       # 核心入口
  ui/              # React 元件與顯示用 helper（模糊等級、血統樹等）
  App.tsx          # 牧場 / 德比 / 市集三頁
  storage.ts       # localStorage 存檔層 + UI 用的本地 api
tests/core.test.ts # 核心邏輯與遊玩流程測試（npm test）
```

### 讓 AI / MCP 直接呼叫核心

```ts
import { SlimeDerbyGame } from "./src/core";

const game = new SlimeDerbyGame();        // 或傳入既有 GameSave
const state = game.getState();            // 牧場/市集/金幣
game.buySlime({ listingId: state.market[0].id });
game.breed({ fatherId, motherId });       // 雙軌遺傳結算
game.enterRace({ slimeId, raceType: "local" });
game.recordRace({ slimeId, raceType: "local", rank: 1, timeMs: 60000 });
const save = game.exportSave();           // 可 JSON 序列化
```

亂數可注入重現：`new SlimeDerbyGame(null, seededRng)`，比賽模擬另有 `setRaceRng()`。

## 規則摘要（正式版）

- 生命能量 100：出賽 -5、配種父母各 -10、不回復；牧場上限 12、殿堂保存上限 20（入殿不可配種/出賽）。
- 雙軌遺傳：肌肉 C/M/Y = 父30% + 母10% + 母父(BMS)30% + triangular(-15, +30, mode)；INT = 父20% + 母40% + BMS30% + uniform(-10, +9)，不吃榮譽/近親。
- 榮譽 max 制：單隻只取最高頭銜（神話 +15 / 無敗 +8 / 三冠王 +6 / 距離王者 +4 / G1 制霸最高 +3），玻璃腳 -5，血統總加成夾 [-15, +20]。
- 近親濃度 F = Σ 0.5^(n1+n2+1)（近 5 代共同祖先）；純化位移封頂 +8，玻璃腳機率綁 F 曲線（6.25%→10%、12.5%→60%、25% 必中）。
- 血統出生快照：30 祖先節點凍結進子代，祖先送養/入殿不影響 BMS 傳承。
- 畫面只顯示 S/A/B/C/D 模糊等級與必要訊息，機制細節讓玩家發掘。

## 授權與轉載說明

本專案採 MIT License 開源。
**歡迎自由取用、修改或二次創作**，只要保留原始作者與本倉庫出處即可！

- 原始作者：jgggyy && 妮娜
- 原始倉庫：https://github.com/jgggyy/SlimeDerby
