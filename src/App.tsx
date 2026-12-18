import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, exportSaveJson, importSaveJson } from "./storage";
import { SlimeFigure } from "./ui/SlimeFigure";
import { RaceCanvas } from "./ui/RaceCanvas";
import {
BREED_ENERGY_COST,
FARM_LIMIT,
HALL_LIMIT,
cmyColor,
formatTime,
grade,
honorBadges,
isBlack,
isWhite,
moraleTier,
parseCmy,
predictBreed,
RACE_ENERGY_COST,
sellValue,
sexSymbol,
styleIcon,
styleLabel,
type HonorBreakdown,
type MarketListing,
type Slime,
} from "./ui/slimeLib";
import {
createRace,
makeOpponents,
RACE_CONFIGS,
standings,
stepRace,
type RaceState,
type RaceType,
type Racer,
} from "./core/raceSim";

type Tab = "ranch" | "derby" | "market";
type BreedEvent = "normal" | "white" | "black" | "collapse" | "glass";

interface Newborn {
  child: Slime;
  event: BreedEvent;
  message: string;
  mutationRate: number;
  shift: number;
  inbreedF: number;
  glassLegChance: number;
  bmsName: string;
}

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("ranch");
  const [notice, setNotice] = useState("");

  const state = useQuery({
    queryKey: ["derby-state"],
    queryFn: () => api.getState({}),
  });
  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["derby-state"] }),
    [queryClient],
  );
  const onErr = (e: unknown) =>
    setNotice(e instanceof Error ? e.message : "操作失敗，請再試一次。");

  const slimes = useMemo(() => state.data?.slimes ?? [], [state.data]);
  // 農場現役 (上限 12) vs 殿堂保存 (上限 20, 入殿後無法配種、出賽).
  const farmSlimes = useMemo(
    () => slimes.filter((s) => s.location === "farm"),
    [slimes],
  );
  const hallSlimes = useMemo(
    () => slimes.filter((s) => s.location === "hall"),
    [slimes],
  );
  const gold = state.data?.gold ?? 0;

  return (
    <div className="min-h-dvh bg-gradient-to-b from-[#aee3ff] via-[#dff3ff] to-[#e9f9e4] text-[var(--text)]">
      <main className="mx-auto w-full max-w-2xl px-3 pb-28 pt-2">
        {/* status strip */}
        <div className="flex items-center gap-2 py-1 text-sm font-bold">
          <span className="rounded-full bg-white/85 px-3 py-1 shadow-sm">
            🪙 {gold.toLocaleString()} 金
          </span>
          <span
            className={`rounded-full px-3 py-1 shadow-sm ${
              farmSlimes.length >= FARM_LIMIT
                ? "bg-[#ffe1e1] text-[#b02a2a]"
                : "bg-white/85"
            }`}
            aria-label={`農場果凍 ${farmSlimes.length} 隻，上限 ${FARM_LIMIT} 隻`}
          >
            🌿 農場 {farmSlimes.length}/{FARM_LIMIT}
          </span>
          <span
            className={`rounded-full px-3 py-1 shadow-sm ${
              hallSlimes.length >= HALL_LIMIT
                ? "bg-[#ffe1e1] text-[#b02a2a]"
                : "bg-white/85"
            }`}
            aria-label={`殿堂保存 ${hallSlimes.length} 隻，上限 ${HALL_LIMIT} 隻`}
          >
            🏛️ 殿堂 {hallSlimes.length}/{HALL_LIMIT}
          </span>
          <span className="ml-auto rounded-full bg-white/85 px-3 py-1 text-xs shadow-sm">
            🏆 正式版
          </span>
        </div>

        {notice && (
          <div
            role="status"
            className="mb-2 flex items-center justify-between gap-2 rounded-2xl bg-[#fff3cd] px-3 py-2 text-sm font-semibold text-[#7a5b00] shadow-sm"
          >
            <span>{notice}</span>
            <button
              type="button"
              aria-label="關閉提示"
              className="px-2 text-base"
              onClick={() => setNotice("")}
            >
              ✕
            </button>
          </div>
        )}

        {state.isPending && (
          <p className="py-16 text-center font-bold text-[var(--dim)]">
            正在打開牧場柵欄…
          </p>
        )}
        {state.error && (
          <div className="py-16 text-center">
            <p className="font-bold">牧場載入失敗</p>
            <button
              type="button"
              className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-white"
              onClick={() => state.refetch()}
            >
              重新載入
            </button>
          </div>
        )}

        {state.data && tab === "ranch" && (
          <Ranch
            slimes={farmSlimes}
            hallSlimes={hallSlimes}
            totalBreeds={state.data.totalBreeds}
            invalidate={invalidate}
            onErr={onErr}
            onNotice={setNotice}
            goDerby={(id) => {
              setTab("derby");
              derbyPickRef.current?.(id);
            }}
            registerPick={(fn) => {
              derbyPickRef.current = fn;
            }}
          />
        )}
        {state.data && (
          <div className={tab === "derby" ? "" : "hidden"}>
            <Derby
              slimes={farmSlimes}
              history={state.data.history}
              invalidate={invalidate}
              onErr={onErr}
              registerPick={(fn) => {
                derbyPickRef.current = fn;
              }}
              goRanch={() => setTab("ranch")}
            />
          </div>
        )}
        {state.data && tab === "market" && (
          <Market
            farmCount={farmSlimes.length}
            listings={state.data.market}
            gold={gold}
            refreshCost={state.data.marketRefreshCost}
            invalidate={invalidate}
            onErr={onErr}
            onNotice={setNotice}
            goRanch={() => setTab("ranch")}
            goDerby={() => setTab("derby")}
          />
        )}
      </main>

      {/* bottom tab bar */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t-2 border-[#bfe3c8] bg-[#fffdf4]/95 backdrop-blur">
        <div className="mx-auto grid max-w-2xl grid-cols-3">
          <button
            type="button"
            aria-label="牧場融合分頁"
            aria-pressed={tab === "ranch"}
            onClick={() => setTab("ranch")}
            className={`py-2.5 text-base font-extrabold ${
              tab === "ranch" ? "text-[#1e7a43]" : "text-[var(--dim)]"
            }`}
          >
            🌿 牧場融合
            {tab === "ranch" && <span className="mx-auto mt-0.5 block h-1 w-14 rounded-full bg-[#2e9e5b]" />}
          </button>
          <button
            type="button"
            aria-label="德比大賽分頁"
            aria-pressed={tab === "derby"}
            onClick={() => setTab("derby")}
            className={`py-2.5 text-base font-extrabold ${
              tab === "derby" ? "text-[#c2185b]" : "text-[var(--dim)]"
            }`}
          >
            🏁 德比大賽
            {tab === "derby" && <span className="mx-auto mt-0.5 block h-1 w-14 rounded-full bg-[#e84393]" />}
          </button>
          <button
            type="button"
            aria-label="果凍市集分頁"
            aria-pressed={tab === "market"}
            onClick={() => setTab("market")}
            className={`py-2.5 text-base font-extrabold ${
              tab === "market" ? "text-[#b8860b]" : "text-[var(--dim)]"
            }`}
          >
            🛒 果凍市集
            {tab === "market" && <span className="mx-auto mt-0.5 block h-1 w-14 rounded-full bg-[#f5b301]" />}
          </button>
        </div>
      </nav>
    </div>
  );
}

// Lets the ranch "出賽" button preselect a racer in the derby tab.
const derbyPickRef: { current: ((id: number) => void) | null } = { current: null };

/* ------------------------------ Ranch tab ------------------------------ */

function Ranch({
  slimes,
  hallSlimes,
  totalBreeds,
  invalidate,
  onErr,
  onNotice,
  goDerby,
}: {
  slimes: Slime[];
  hallSlimes: Slime[];
  totalBreeds: number;
  invalidate: () => void;
  onErr: (e: unknown) => void;
  onNotice: (msg: string) => void;
  goDerby: (id: number) => void;
  registerPick: (fn: (id: number) => void) => void;
}) {
  const [slotA, setSlotA] = useState<number | null>(null);
  const [slotB, setSlotB] = useState<number | null>(null);
  const [newborn, setNewborn] = useState<Newborn | null>(null);
  const [bounceId, setBounceId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const byId = (id: number | null) =>
    slimes.find((s) => s.id === id) ??
    hallSlimes.find((s) => s.id === id) ??
    null;
  const farmFull = slimes.length >= FARM_LIMIT;
  const hallFull = hallSlimes.length >= HALL_LIMIT;
  const parentA = byId(slotA);
  const parentB = byId(slotB);

  const breed = useMutation({
    mutationFn: () =>
      api.breed({ fatherId: slotA ?? 0, motherId: slotB ?? 0 }),
    onSuccess: (res) => {
      setNewborn(res);
      invalidate();
    },
    onError: onErr,
  });
  const reset = useMutation({
    mutationFn: () => api.resetGame({}),
    onSuccess: () => {
      setSlotA(null);
      setSlotB(null);
      setConfirmReset(false);
      invalidate();
    },
    onError: onErr,
  });

  // slotA = ♂ 父方槽, slotB = ♀ 母方槽 (dual-track BMS formula needs sexes).
  const pickForSlot = (id: number) => {
    if (slotA === id) return setSlotA(null);
    if (slotB === id) return setSlotB(null);
    const slime = byId(id);
    if (!slime) return;
    if (slime.energy < BREED_ENERGY_COST) {
      onNotice(`${slime.name} 生命能量不足，無法配種（需 ⚡ ${BREED_ENERGY_COST}）。`);
      return;
    }
    if (slime.sex === "M") setSlotA(id);
    else setSlotB(id);
  };

  // A parent who dropped below the breeding energy cost (or left the ranch)
  // vacates its slot automatically.
  useEffect(() => {
    if (slotA !== null) {
      const s = slimes.find((x) => x.id === slotA);
      if (!s || s.energy < BREED_ENERGY_COST || s.sex !== "M") setSlotA(null);
    }
    if (slotB !== null) {
      const s = slimes.find((x) => x.id === slotB);
      if (!s || s.energy < BREED_ENERGY_COST || s.sex !== "F") setSlotB(null);
    }
  }, [slimes, slotA, slotB]);

  const prediction =
    parentA && parentB ? predictBreed(parentA, parentB) : null;

  return (
    <div>
      {/* pasture */}
      <section
        aria-label="牧場草地"
        className={`relative mt-1 overflow-hidden rounded-3xl border-2 border-[#a8dba8] shadow-sm ${
          slimes.length > 14 ? "h-80" : "h-60"
        }`}
        style={{
          background:
            "linear-gradient(180deg,#aee3ff 0%,#d8f4ff 34%,#b9e7a8 35%,#7cc96f 72%,#5cb85c 100%)",
        }}
      >
        <div
          className="absolute left-4 top-3 text-3xl"
          style={{ animation: "cloud-drift 7s ease-in-out infinite alternate" }}
          aria-hidden="true"
        >
          ☁️
        </div>
        <div
          className="absolute right-8 top-6 text-2xl"
          style={{ animation: "cloud-drift 9s ease-in-out infinite alternate-reverse" }}
          aria-hidden="true"
        >
          ☁️
        </div>
        <div className="absolute right-3 top-2 text-3xl" aria-hidden="true">🌞</div>
        {/* fence */}
        <div className="absolute inset-x-0 top-[33%] flex justify-between px-1" aria-hidden="true">
          {Array.from({ length: 14 }).map((_, i) => (
            <span key={i} className="block h-7 w-2 rounded-t bg-[#b07a45]" />
          ))}
        </div>
        <div className="absolute inset-x-0 top-[36%] h-1.5 bg-[#c98d54]" aria-hidden="true" />
        <div className="absolute inset-x-0 top-[42%] h-1.5 bg-[#c98d54]" aria-hidden="true" />
        <span className="absolute bottom-1 left-2 text-lg" aria-hidden="true">🌼🌷</span>
        <span className="absolute bottom-1 right-2 text-lg" aria-hidden="true">🍄🌻</span>

        {slimes.map((s, i) => {
          const pos = pasturePos(s.id, i, slimes.length);
          const size =
            slimes.length > 24 ? 38 : slimes.length > 14 ? 44 : slimes.length > 8 ? 54 : 66;
          return (
            <button
              key={s.id}
              type="button"
              aria-label={`戳戳${s.name}`}
              onClick={() => {
                setBounceId(s.id);
                window.setTimeout(() => setBounceId(null), 650);
              }}
              className="absolute -translate-x-1/2"
              style={{ left: `${pos.left}%`, top: `${pos.top}%`, zIndex: Math.round(pos.top) }}
            >
              {bounceId === s.id && (
                <span
                  className="pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 text-lg"
                  style={{ animation: "heart-float 0.65s ease-out forwards" }}
                  aria-hidden="true"
                >
                  💗
                </span>
              )}
              <span
                className="block"
                style={{
                  animation:
                    bounceId === s.id
                      ? "slime-bounce-big 0.65s ease-out"
                      : `slime-hop ${1.5 + (s.id % 5) * 0.22}s ease-in-out ${(s.id % 7) * 0.18}s infinite`,
                }}
              >
                <SlimeFigure c={s.c} m={s.m} y={s.y} size={size} glassFoot={s.glassFoot} mood={moraleTier(s.morale).key} />
              </span>
              <span className="block text-center text-[11px] font-extrabold text-[#1e4d2b] drop-shadow-[0_1px_0_rgba(255,255,255,0.8)]">
                {s.name}
                {slimes.length <= 8 && (
                  <span className="block text-[10px]">
                    {sexSymbol(s.sex)} {moraleTier(s.morale).icon} {s.energy > 0 ? `⚡${s.energy}` : "⚡0 現役結束"}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </section>

      {/* fusion room */}
      <section
        aria-label="配種融合室"
        className="mt-3 rounded-3xl border-2 border-[#f3d9e8] bg-[var(--surface)] p-3 shadow-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold">🧬 配種融合室</h2>
          <span className="rounded-full bg-[#23233a] px-3 py-1 text-xs font-extrabold text-[#ffe9a8]">
            🏆 正式版
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
          選 ♂ 父方與 ♀ 母方即可融合；雙方各扣 ⚡ {BREED_ENERGY_COST}，生命能量不會恢復。農場上限 {FARM_LIMIT} 隻。
        </p>

        <div className="mt-3 flex items-stretch justify-center gap-2">
          <FusionSlot
            label="♂ 父方槽"
            slime={parentA}
            onClear={() => setSlotA(null)}
          />
          <div className="flex flex-col items-center justify-center text-xl font-extrabold text-[#e84393]">
            <span aria-hidden="true">＋</span>
            <span aria-hidden="true">➜</span>
          </div>
          <FusionSlot
            label="♀ 母方槽"
            slime={parentB}
            onClear={() => setSlotB(null)}
          />
          <div className="flex flex-col items-center justify-center text-xl" aria-hidden="true">
            ＝
          </div>
          <div className="flex w-[31%] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#f0b8d4] bg-[#fff5fa] px-1 py-2 text-center">
            {prediction ? (
              <>
                <span className="opacity-80" style={{ animation: "slime-hop 1.6s ease-in-out infinite" }}>
                  <SlimeFigure
                    c={prediction.c}
                    m={prediction.m}
                    y={prediction.y}
                    size={52}
                  />
                </span>
                <span className="text-[11px] font-bold text-[var(--dim)]">預估體色</span>
              </>
            ) : (
              <>
                <span className="text-4xl" aria-hidden="true">🥚</span>
                <span className="mt-1 text-[11px] font-bold text-[var(--dim)]">
                  從下方選 ♂ 父方與 ♀ 母方
                </span>
              </>
            )}
          </div>
        </div>

        {farmFull && (
          <p
            role="status"
            className="mt-3 rounded-2xl bg-[#ffe1e1] px-3 py-2 text-center text-sm font-extrabold text-[#b02a2a]"
          >
            🌿 農場已滿（{slimes.length}/{FARM_LIMIT} 隻），先騰出位置才能配種。
          </p>
        )}
        <button
          type="button"
          aria-label="一鍵融合誕生新史萊姆"
          disabled={!parentA || !parentB || breed.isPending || farmFull}
          onClick={() => breed.mutate()}
          className="mt-3 w-full rounded-full bg-gradient-to-r from-[#00b7d4] via-[#e84393] to-[#f5b301] py-3 text-lg font-extrabold text-white shadow-md transition disabled:opacity-40"
        >
          {breed.isPending
            ? "融合中…果凍攪拌中 🌀"
            : farmFull
              ? `🌿 農場已滿 ${slimes.length}/${FARM_LIMIT}，先騰出位置`
              : "✨ 一鍵融合誕生新史萊姆"}
        </button>
        <p className="mt-1.5 text-center text-xs text-[var(--dim)]">
          已配種 {totalBreeds} 次 · 每次雙方各扣 ⚡ {BREED_ENERGY_COST} 生命能量
          {parentA && parentB
            ? `（${parentA.name} ⚡ ${parentA.energy}→${parentA.energy - BREED_ENERGY_COST}、${parentB.name} ⚡ ${parentB.energy}→${parentB.energy - BREED_ENERGY_COST}）`
            : ""}
        </p>
      </section>

      {/* slime cards */}
      <h2 className="mb-2 mt-4 text-lg font-extrabold">
        🌿 農場果凍 {slimes.length}/{FARM_LIMIT}{" "}
        <span className="text-sm text-[var(--dim)]">（點卡片依性別放入父／母槽）</span>
      </h2>
      <div className="grid grid-cols-2 gap-2.5">
        {slimes.map((s) => (
          <SlimeCard
            key={s.id}
            slime={s}
            inSlot={slotA === s.id ? "♂父方" : slotB === s.id ? "♀母方" : null}
            expanded={expandedId === s.id}
            onPick={() => pickForSlot(s.id)}
            onToggleExpand={() =>
              setExpandedId(expandedId === s.id ? null : s.id)
            }
            onRace={() => goDerby(s.id)}
            onDetail={() => setDetailId(s.id)}
            hallFull={hallFull}
            hallCount={hallSlimes.length}
            onNotice={onNotice}
            invalidate={invalidate}
            onErr={onErr}
          />
        ))}
      </div>

      {/* hall storage */}
      <section aria-label="殿堂保存" className="mt-5">
        <h2 className="mb-1 text-lg font-extrabold">
          🏛️ 殿堂保存 {hallSlimes.length}/{HALL_LIMIT}
        </h2>
        <p className="mb-2 text-xs font-bold leading-relaxed text-[var(--dim)]">入殿後無法配種、出賽，也不能回農場。</p>
        {hallSlimes.length === 0 ? (
          <p className="rounded-3xl border-2 border-dashed border-[#e8d9a8] bg-[#fff8e6]/70 px-3 py-4 text-center text-sm font-bold text-[var(--dim)]">
            殿堂還空著，可在農場果凍卡片的「管理」裡送入保存。
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {hallSlimes.map((s) => (
              <HallCard
                key={s.id}
                slime={s}
                onDetail={() => setDetailId(s.id)}
                invalidate={invalidate}
                onErr={onErr}
              />
            ))}
          </div>
        )}
      </section>

      <div className="mt-5 text-center">
        {confirmReset ? (
          <span className="inline-flex flex-wrap items-center justify-center gap-2 text-sm font-bold">
            確定重新開局？所有果凍與金幣都會消失，回到 650 金＋1 隻隨機基礎彩色果凍。
            <button
              type="button"
              aria-label="確定重新開局"
              onClick={() => reset.mutate()}
              className="rounded-full bg-[#d64545] px-4 py-1.5 text-white"
            >
              確定重置
            </button>
            <button
              type="button"
              aria-label="取消重新開局"
              onClick={() => setConfirmReset(false)}
              className="rounded-full bg-white px-4 py-1.5 shadow-sm"
            >
              取消
            </button>
          </span>
        ) : (
          <>
          <span className="mb-2 flex flex-wrap items-center justify-center gap-2">
            <button type="button" aria-label="匯出存檔 JSON"
              onClick={() => {
                const blob = new Blob([exportSaveJson()], { type: "application/json" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = "slime-derby-save.json";
                a.click();
                URL.revokeObjectURL(a.href);
              }}
              className="rounded-full bg-white px-4 py-1.5 text-sm font-bold shadow-sm">⬇️ 匯出存檔</button>
            <label className="cursor-pointer rounded-full bg-white px-4 py-1.5 text-sm font-bold shadow-sm">
              ⬆️ 匯入存檔
              <input type="file" accept="application/json,.json" className="hidden" aria-label="匯入存檔 JSON"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  try { importSaveJson(await f.text()); invalidate(); onNotice("存檔已匯入。"); }
                  catch (err) { onErr(err); }
                }} />
            </label>
          </span>
          <button
            type="button"
            aria-label="重新開局"
            onClick={() => setConfirmReset(true)}
            className="text-sm font-bold text-[var(--dim)] underline"
          >
            重新開局（650 金＋1 隻隨機彩色果凍）
          </button>
          </>
        )}
      </div>

      {newborn && (
        <NewbornModal newborn={newborn} onClose={() => setNewborn(null)} />
      )}
      {detailId !== null && byId(detailId) && (
        <DetailModal slime={byId(detailId)!} onClose={() => setDetailId(null)} />
      )}
    </div>
  );
}

function pasturePos(id: number, index: number, total: number) {
  const cols = total <= 8 ? 4 : total <= 15 ? 5 : total <= 24 ? 6 : 8;
  const col = index % cols;
  const row = Math.floor(index / cols);
  const rows = Math.ceil(total / cols);
  const jitter = ((id * 37) % 9) - 4;
  return {
    left: 10 + (col * 80) / Math.max(1, cols - 1 || 1) + jitter * 0.6,
    top: rows <= 1 ? 52 : 40 + (row * 38) / Math.max(1, rows - 1) + jitter * 0.4,
  };
}

function FusionSlot({
  label,
  slime,
  onClear,
}: {
  label: string;
  slime: Slime | null;
  onClear: () => void;
}) {
  return (
    <div className="flex w-[31%] flex-col items-center justify-center rounded-2xl border-2 border-[#cfe6d2] bg-[#f4fbf2] px-1 py-2 text-center">
      <span className="text-[11px] font-extrabold text-[var(--dim)]">{label}</span>
      {slime ? (
        <>
          <SlimeFigure c={slime.c} m={slime.m} y={slime.y} size={52} glassFoot={slime.glassFoot} mood={moraleTier(slime.morale).key} />
          <span className="text-sm font-extrabold leading-tight">{slime.name}</span>
          <span className="text-[11px] font-bold text-[var(--dim)]">
            {sexSymbol(slime.sex)} G{slime.generation} · {isBlack(slime) ? "黑體" : isWhite(slime) ? "白體" : "彩體"}
            {" · "}{styleIcon(slime.style)}{styleLabel(slime.style)}
            {" · "}⚡ {slime.energy}/100
          </span>
          <MoraleBadge morale={slime.morale} />
          {slime.honorTotal > 0 && <HonorBadges honor={slime.honor} small />}
          <button
            type="button"
            aria-label={`把${slime.name}移出${label}`}
            onClick={onClear}
            className="mt-1 rounded-full bg-white px-3 py-0.5 text-xs font-bold shadow-sm"
          >
            移出
          </button>
        </>
      ) : (
        <>
          <span className="py-3 text-4xl opacity-40" aria-hidden="true">🫧</span>
          <span className="text-[11px] font-bold text-[var(--dim)]">空槽</span>
        </>
      )}
    </div>
  );
}

/** 士氣狀態徽章: 只顯示五段狀態 (正式版不顯示士氣分數). */
function MoraleBadge({ morale }: { morale: number }) {
  const tier = moraleTier(morale);
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-extrabold ${tier.cls}`}
      aria-label={`士氣狀態${tier.label}`}
    >
      {tier.icon} {tier.label}
    </span>
  );
}

/** 士氣條: 寬度依五段狀態量化, 不洩漏實際分數. */
function MoraleBar({ morale }: { morale: number }) {
  const tier = moraleTier(morale);
  const width =
    tier.key === "peak" ? 100 :
    tier.key === "good" ? 80 :
    tier.key === "normal" ? 60 :
    tier.key === "poor" ? 40 : 20;
  const color =
    tier.key === "peak" ? "#f5b301" :
    tier.key === "good" ? "#37d67a" :
    tier.key === "normal" ? "#90a4ae" :
    tier.key === "poor" ? "#42a5f5" : "#455a64";
  return (
    <span className="block" aria-label={`士氣狀態${tier.label}`}>
      <span className="flex items-center gap-1 text-[11px] font-extrabold">
        <span>{tier.icon}</span>
        <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#e4efe4]">
          <span
            className="block h-full rounded-full"
            style={{ width: `${width}%`, background: color }}
          />
        </span>
        <span className="text-[var(--dim)]">{tier.label}</span>
      </span>
    </span>
  );
}

/* ------------------------- 五階榮譽殿堂 UI ------------------------- */

/** 稱號徽章列: 🏅G1制霸 / ⚡🐎🏔️距離王者 / 🏆三冠王×n / 🛡️無敗 / 👑神話 */
function HonorBadges({ honor, small }: { honor: HonorBreakdown; small?: boolean }) {
  const badges = honorBadges(honor);
  if (badges.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center justify-center gap-1">
      {badges.map((b) => (
        <span
          key={b.label}
          className={`rounded-full px-1.5 py-0.5 font-extrabold ${small ? "text-[9px]" : "text-[10px]"} ${b.cls}`}
          aria-label={b.label}
        >
          {b.icon}{b.label}
        </span>
      ))}
    </span>
  );
}

/** 資質等級晶片: 正式版只顯示 S/A/B/C/D 模糊等級. */
function GradeChip({ label, value }: { label: string; value: number }) {
  const g = grade(value);
  return (
    <span
      className="flex flex-col items-center rounded-xl bg-[#f4fbf2] px-1 py-0.5"
      aria-label={`${label} ${g.letter} 級`}
    >
      <span className="text-[10px] font-bold text-[var(--dim)]">{label}</span>
      <span className="text-lg font-extrabold leading-none" style={{ color: g.color }}>
        {g.letter}
      </span>
    </span>
  );
}

/** 資質條: 寬度依等級量化 (S 滿格 … D 一格), 不洩漏實際數值. */
function GeneBar({ label, value, color }: { label: string; value: number; color: string }) {
  const g = grade(value);
  const width =
    g.letter === "S" ? 100 :
    g.letter === "A" ? 80 :
    g.letter === "B" ? 60 :
    g.letter === "C" ? 40 : 20;
  return (
    <div className="flex items-center gap-1 text-[10px] font-extrabold" aria-label={`${label} ${g.letter} 級`}>
      <span className="w-3" style={{ color }}>{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#e4efe4]">
        <div className="h-full rounded-full" style={{ width: `${width}%`, background: color }} />
      </div>
      <span className="w-4 text-right" style={{ color: g.color }}>{g.letter}</span>
    </div>
  );
}

function SlimeCard({
  slime: s,
  inSlot,
  expanded,
  onPick,
  onToggleExpand,
  onRace,
  onDetail,
  hallFull,
  hallCount,
  onNotice,
  invalidate,
  onErr,
}: {
  slime: Slime;
  inSlot: "♂父方" | "♀母方" | null;
  expanded: boolean;
  onPick: () => void;
  onToggleExpand: () => void;
  onRace: () => void;
  onDetail: () => void;
  hallFull: boolean;
  hallCount: number;
  onNotice: (msg: string) => void;
  invalidate: () => void;
  onErr: (e: unknown) => void;
}) {
  const [rename, setRename] = useState(s.name);
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [confirmHall, setConfirmHall] = useState(false);
  useEffect(() => setRename(s.name), [s.name]);

  const renameMut = useMutation({
    mutationFn: () => api.renameSlime({ id: s.id, name: rename.trim() }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const retireMut = useMutation({
    mutationFn: () => api.retireSlime({ id: s.id }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const hallMut = useMutation({
    mutationFn: () => api.moveToHall({ id: s.id }),
    onSuccess: (res) => {
      setConfirmHall(false);
      onNotice(
        `🏛️ ${s.name} 已保存進殿堂（${res.hallCount}/${HALL_LIMIT}），無法再配種、出賽；農場騰出一個位置（${res.farmCount}/${FARM_LIMIT}）。`,
      );
      invalidate();
    },
    onError: onErr,
  });

  const parentA = s.pedigree[0] ?? parseCmy(s.parentACmy);
  const parentB = s.pedigree[1] ?? parseCmy(s.parentBCmy);
  const black = isBlack(s);
  const white = isWhite(s);
  const retired = s.energy <= 0;
  const canBreed = s.energy >= BREED_ENERGY_COST;
  const canRace = s.energy >= RACE_ENERGY_COST;

  return (
    <article
      className={`rounded-3xl border-2 bg-[var(--surface)] p-2.5 shadow-sm ${
        inSlot ? "border-[#e84393]" : black ? "border-[#4a3aff]" : "border-[#e2efe2]"
      }`}
    >
      <button
        type="button"
        aria-label={
          canBreed
            ? `把${s.name}放入或移出${s.sex === "M" ? "父方" : "母方"}槽`
            : `${s.name}生命能量不足，不能配種`
        }
        aria-pressed={!!inSlot}
        onClick={onPick}
        className="block w-full text-left"
      >
        <span className={`relative flex justify-center ${retired ? "opacity-75 saturate-50" : ""}`}>
          <SlimeFigure c={s.c} m={s.m} y={s.y} size={74} glassFoot={s.glassFoot} mood={moraleTier(s.morale).key} />
          {inSlot && (
            <span className="absolute right-0 top-0 rounded-full bg-[#e84393] px-2 py-0.5 text-[11px] font-extrabold text-white">
              {inSlot}槽
            </span>
          )}
        </span>
        <span className="mt-0.5 flex items-center justify-center gap-1.5">
          <span className="text-base font-extrabold">
            {s.name}
            <span className={s.sex === "M" ? "text-[#1565c0]" : "text-[#c2185b]"}>
              {" "}{sexSymbol(s.sex)}
            </span>
          </span>
          <span className="rounded-full bg-[#eef6ee] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2e7d4f]">
            G{s.generation}
          </span>
          {black && (
            <span className="rounded-full bg-[#23233a] px-1.5 py-0.5 text-[10px] font-extrabold text-[#ffe9a8]">
              ✨黑體
            </span>
          )}
          {white && (
            <span className="rounded-full bg-[#f2f2f7] px-1.5 py-0.5 text-[10px] font-extrabold text-[#7a7a99] ring-1 ring-[#d8d8e8]">
              🤍白體
            </span>
          )}
          {s.glassFoot && (
            <span className="rounded-full bg-[#e1f2f8] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2a7a9e]">
              🩼玻璃腳
            </span>
          )}
          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${s.style === "front" ? "bg-[#ffe3e3] text-[#b02a2a]" : "bg-[#e3f2fd] text-[#1565c0]"}`}>
            {styleIcon(s.style)}{styleLabel(s.style)}
          </span>
          {retired && (
            <span className="rounded-full bg-[#eceff1] px-1.5 py-0.5 text-[10px] font-extrabold text-[#607d8b]">
              ⚡現役結束
            </span>
          )}
        </span>
        {s.honorTotal > 0 && (
          <span className="mt-1 block">
            <HonorBadges honor={s.honor} />
          </span>
        )}
        <span className="mt-1 block" aria-label={`生命能量 ${s.energy} / 100`}>
          <span className="flex items-center gap-1 text-[11px] font-extrabold">
            <span>⚡</span>
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#e4efe4]">
              <span
                className="block h-full rounded-full"
                style={{
                  width: `${s.energy}%`,
                  background:
                    s.energy > 50 ? "#37d67a" : s.energy >= 20 ? "#ffb020" : "#ff5252",
                }}
              />
            </span>
            <span className="text-[var(--dim)]">{s.energy}/100</span>
          </span>
          <span className="block text-center text-[10px] font-bold text-[var(--dim)]">
            {retired
              ? "現役結束"
              : !canBreed
                ? "能量不足配種（需 ⚡10）"
                : ""}
          </span>
        </span>
        <span className="mt-1 block">
          <MoraleBar morale={s.morale} />
        </span>
        {/* lineage dots: parents -> self */}
        <span className="mt-1 flex items-center justify-center gap-1" aria-label="血統">
          {parentA && parentB ? (
            <>
              <Dot cmy={parentA} />
              <Dot cmy={parentB} />
              <span className="text-[10px] text-[var(--dim)]">➜</span>
            </>
          ) : (
            <span className="text-[10px] font-bold text-[var(--dim)]">基礎種</span>
          )}
          <Dot cmy={s} ring />
        </span>
      </button>

      <div className="mt-2 grid grid-cols-4 gap-1">
        <GradeChip label="速度 C" value={s.c} />
        <GradeChip label="力量 M" value={s.m} />
        <GradeChip label="體力 Y" value={s.y} />
        <GradeChip label="智力" value={s.intel} />
      </div>
      <div className="mt-2 space-y-1">
        <GeneBar label="C" value={s.c} color="#00a8c5" />
        <GeneBar label="M" value={s.m} color="#e84393" />
        <GeneBar label="Y" value={s.y} color="#e0a100" />
      </div>
      <p className="mt-1.5 text-center text-[11px] font-bold text-[var(--dim)]">
        {s.races > 0
          ? `出賽 ${s.races} 場 · 冠軍 ${s.wins} 次${s.losses > 0 ? ` · ${s.losses} 敗` : " · 無敗"}${s.bestTimeMs ? ` · 地方最佳 ${formatTime(s.bestTimeMs)}` : ""}`
          : "尚未出賽"}
      </p>

      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          aria-label={canRace ? `派${s.name}出賽` : `${s.name}生命能量不足不能出賽`}
          disabled={!canRace}
          onClick={onRace}
          className="flex-1 rounded-full bg-[#e84393] py-1.5 text-sm font-extrabold text-white shadow-sm disabled:opacity-40"
        >
          🏁 出賽 -5⚡
        </button>
        <button
          type="button"
          aria-label={`查看${s.name}的血統與榮譽詳情`}
          onClick={onDetail}
          className="rounded-full bg-[#fff3cd] px-3 py-1.5 text-sm font-extrabold text-[#7a5b00]"
        >
          🌳 血統
        </button>
        <button
          type="button"
          aria-label={`${expanded ? "收起" : "展開"}${s.name}的管理選項`}
          aria-expanded={expanded}
          onClick={onToggleExpand}
          className="rounded-full bg-[#eef6ee] px-3 py-1.5 text-sm font-extrabold text-[#2e7d4f]"
        >
          {expanded ? "收起" : "管理"}
        </button>
      </div>

      {expanded && (
        <div className="mt-2 space-y-2 rounded-2xl bg-[#f7fbf4] p-2">
          <label className="block text-xs font-bold" htmlFor={`rename-${s.id}`}>
            改名
          </label>
          <div className="flex gap-1.5">
            <input
              id={`rename-${s.id}`}
              aria-label={`${s.name}的新名字`}
              value={rename}
              maxLength={12}
              onChange={(e) => setRename(e.target.value)}
              className="min-w-0 flex-1 rounded-full border border-[#cfe6d2] bg-white px-3 py-1.5 text-sm font-bold"
            />
            <button
              type="button"
              aria-label={`儲存${s.name}的新名字`}
              disabled={!rename.trim() || renameMut.isPending}
              onClick={() => renameMut.mutate()}
              className="rounded-full bg-[#2e9e5b] px-3 py-1.5 text-sm font-extrabold text-white disabled:opacity-40"
            >
              儲存
            </button>
          </div>
          {confirmHall ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
              <span>
                把{s.name}保存進殿堂（{hallCount}/{HALL_LIMIT}）？入殿後無法配種、出賽，也不能回農場。
              </span>
              <button
                type="button"
                aria-label={`確定把${s.name}保存進殿堂`}
                disabled={hallMut.isPending}
                onClick={() => hallMut.mutate()}
                className="rounded-full bg-[#b8860b] px-3 py-1 text-white disabled:opacity-40"
              >
                🏛️ 確定入殿保存
              </button>
              <button
                type="button"
                aria-label="取消送入殿堂"
                onClick={() => setConfirmHall(false)}
                className="rounded-full bg-white px-3 py-1 shadow-sm"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label={
                hallFull
                  ? `殿堂已滿，無法把${s.name}保存進殿堂`
                  : `把${s.name}保存進殿堂`
              }
              disabled={hallFull}
              onClick={() => setConfirmHall(true)}
              className="block text-xs font-extrabold text-[#b8860b] underline disabled:opacity-40 disabled:no-underline"
            >
              {hallFull
                ? `🏛️ 殿堂已滿 ${hallCount}/${HALL_LIMIT}，無法再保存`
                : `🏛️ 送入殿堂保存（${hallCount}/${HALL_LIMIT}）`}
            </button>
          )}
          {confirmRetire ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
              <span>
                退役送養{s.name}？可換 🪙 {sellValue(s)} 金，送養後無法復原。
              </span>
              <button
                type="button"
                aria-label={`確定退役送養${s.name}`}
                disabled={retireMut.isPending}
                onClick={() => retireMut.mutate()}
                className="rounded-full bg-[#d64545] px-3 py-1 text-white disabled:opacity-40"
              >
                送養換 {sellValue(s)} 金
              </button>
              <button
                type="button"
                aria-label="取消退役送養"
                onClick={() => setConfirmRetire(false)}
                className="rounded-full bg-white px-3 py-1 shadow-sm"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label={`退役送養${s.name}換金幣`}
              onClick={() => setConfirmRetire(true)}
              className="text-xs font-bold text-[#b02a2a] underline"
            >
              🏖️ 退役送養（換 🪙 {sellValue(s)} 金）
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/** 殿堂保存卡: 只供觀賞血統/榮譽與退役送養, 無配種/出賽入口. */
function HallCard({
  slime: s,
  onDetail,
  invalidate,
  onErr,
}: {
  slime: Slime;
  onDetail: () => void;
  invalidate: () => void;
  onErr: (e: unknown) => void;
}) {
  const [confirmRetire, setConfirmRetire] = useState(false);
  const retireMut = useMutation({
    mutationFn: () => api.retireSlime({ id: s.id }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const black = isBlack(s);
  const white = isWhite(s);
  return (
    <article className="rounded-3xl border-2 border-[#e8d9a8] bg-[#fff8e6] p-2.5 shadow-sm">
      <span className="relative flex justify-center">
        <SlimeFigure c={s.c} m={s.m} y={s.y} size={74} glassFoot={s.glassFoot} mood={moraleTier(s.morale).key} />
        <span className="absolute right-0 top-0 rounded-full bg-[#b8860b] px-2 py-0.5 text-[11px] font-extrabold text-white">
          🏛️ 殿堂
        </span>
      </span>
      <span className="mt-0.5 flex flex-wrap items-center justify-center gap-1.5">
        <span className="text-base font-extrabold">
          {s.name}
          <span className={s.sex === "M" ? "text-[#1565c0]" : "text-[#c2185b]"}>
            {" "}{sexSymbol(s.sex)}
          </span>
        </span>
        <span className="rounded-full bg-[#eef6ee] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2e7d4f]">
          G{s.generation}
        </span>
        {black && (
          <span className="rounded-full bg-[#23233a] px-1.5 py-0.5 text-[10px] font-extrabold text-[#ffe9a8]">
            ✨黑體
          </span>
        )}
        {white && (
          <span className="rounded-full bg-[#f2f2f7] px-1.5 py-0.5 text-[10px] font-extrabold text-[#7a7a99] ring-1 ring-[#d8d8e8]">
            🤍白體
          </span>
        )}
        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${s.style === "front" ? "bg-[#ffe3e3] text-[#b02a2a]" : "bg-[#e3f2fd] text-[#1565c0]"}`}>
          {styleIcon(s.style)}{styleLabel(s.style)}
        </span>
      </span>
      {s.honorTotal > 0 && (
        <span className="mt-1 block">
          <HonorBadges honor={s.honor} />
        </span>
      )}
      <div className="mt-2 grid grid-cols-4 gap-1">
        <GradeChip label="速度 C" value={s.c} />
        <GradeChip label="力量 M" value={s.m} />
        <GradeChip label="體力 Y" value={s.y} />
        <GradeChip label="智力" value={s.intel} />
      </div>
      <p className="mt-1.5 text-center text-[11px] font-bold text-[var(--dim)]">
        {s.races > 0
          ? `生涯出賽 ${s.races} 場 · 冠軍 ${s.wins} 次${s.losses > 0 ? ` · ${s.losses} 敗` : " · 無敗"}`
          : "生涯未出賽"}
        {" · "}⚡ {s.energy}/100
      </p>
      <p className="text-center text-[10px] font-bold text-[var(--dim)]">
        🔒 已保存進殿堂 · 無法配種、出賽
        {s.hallAt
          ? ` · 入殿 ${new Date(s.hallAt).toLocaleDateString("zh-TW")}`
          : ""}
      </p>
      {confirmRetire && (
        <p className="mt-1.5 text-center text-[10px] font-bold text-[#b02a2a]">
          送養{s.name}？可換 🪙 {sellValue(s)} 金，送養後無法復原。
        </p>
      )}
      <div className="mt-2 flex gap-1.5">
        <button
          type="button"
          aria-label={`查看殿堂果凍${s.name}的血統與榮譽詳情`}
          onClick={onDetail}
          className="flex-1 rounded-full bg-[#fff3cd] px-3 py-1.5 text-sm font-extrabold text-[#7a5b00]"
        >
          🌳 血統
        </button>
        {confirmRetire ? (
          <>
            <button
              type="button"
              aria-label={`確定退役送養殿堂果凍${s.name}`}
              disabled={retireMut.isPending}
              onClick={() => retireMut.mutate()}
              className="flex-1 rounded-full bg-[#d64545] px-2 py-1.5 text-xs font-extrabold text-white disabled:opacity-40"
            >
              送養換 {sellValue(s)} 金
            </button>
            <button
              type="button"
              aria-label="取消退役送養殿堂果凍"
              onClick={() => setConfirmRetire(false)}
              className="rounded-full bg-white px-3 py-1.5 text-sm font-extrabold shadow-sm"
            >
              取消
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label={`退役送養殿堂果凍${s.name}騰出殿堂位置`}
            onClick={() => setConfirmRetire(true)}
            className="flex-1 rounded-full bg-white px-3 py-1.5 text-sm font-extrabold text-[#b02a2a] shadow-sm"
          >
            🏖️ 送養騰位
          </button>
        )}
      </div>
    </article>
  );
}

function Dot({ cmy, ring }: { cmy: { c: number; m: number; y: number }; ring?: boolean }) {
  return (
    <span
      className={`inline-block h-3.5 w-3.5 rounded-full border border-black/15 ${ring ? "ring-2 ring-[#2e9e5b]/50" : ""}`}
      style={{ background: isBlack(cmy) ? "#23233a" : cmyColor(cmy.c, cmy.m, cmy.y) }}
      aria-hidden="true"
    />
  );
}


/* ------------------------- Pedigree detail modal ------------------------- */

function DetailModal({ slime: s, onClose }: { slime: Slime; onClose: () => void }) {
  // 4 generations, 30 nodes snapshotted at birth: gen1 父母 / gen2 祖父母
  // [父父, 父母, 母父 BMS, 母母] (BMS = index 4) / gen3 / gen4. Ancestors
  // retired or hall-stored afterwards remain as frozen snapshot nodes.
  const gens: Array<{ label: string; nodes: Slime["pedigree"] }> = [
    { label: "父母", nodes: s.pedigree.slice(0, 2) },
    { label: "祖父母", nodes: s.pedigree.slice(2, 6) },
    { label: "曾祖父母", nodes: s.pedigree.slice(6, 14) },
    { label: "高祖父母", nodes: s.pedigree.slice(14, 30) },
  ];
  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/45 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${s.name}的血統與榮譽詳情`}
    >
      <div className="max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-[2rem] bg-[#fffdf4] p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlimeFigure c={s.c} m={s.m} y={s.y} size={64} glassFoot={s.glassFoot} mood={moraleTier(s.morale).key} />
            <div>
              <h2 className="text-xl font-extrabold leading-tight">
                {s.name}
                <span className={s.sex === "M" ? "text-[#1565c0]" : "text-[#c2185b]"}>
                  {" "}{sexSymbol(s.sex)}
                </span>
                <span className="ml-2 rounded-full bg-[#eef6ee] px-2 py-0.5 text-xs font-extrabold text-[#2e7d4f]">
                  G{s.generation}
                </span>
              </h2>
              <p className="text-xs font-bold text-[var(--dim)]">
                ⚡ 生命能量 {s.energy}/100
                {s.location === "hall"
                  ? " · 🏛️ 已保存進殿堂（無法配種、出賽）"
                  : s.energy <= 0
                    ? " · 現役結束，可送入殿堂保存"
                    : ""}
                {s.glassFoot ? " · 🩼 玻璃腳" : ""}
              </p>
              <p className="text-xs font-bold text-[var(--dim)]">
                {styleIcon(s.style)} {styleLabel(s.style)}
              </p>
              <p className="text-xs font-bold text-[var(--dim)]">
                士氣狀態：<MoraleBadge morale={s.morale} />
              </p>
              <p className="text-xs font-bold text-[var(--dim)]">
                出賽 {s.races} 場 · 冠軍 {s.wins} · {s.losses} 敗
                {s.undefeated && s.races > 0 ? " · 無敗中" : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="關閉血統詳情"
            onClick={onClose}
            className="rounded-full bg-[#eef6ee] px-3 py-1 font-extrabold"
          >
            ✕
          </button>
        </div>

        <div className="mt-3 grid grid-cols-4 gap-1">
          <GradeChip label="速度 C" value={s.c} />
          <GradeChip label="力量 M" value={s.m} />
          <GradeChip label="體力 Y" value={s.y} />
          <GradeChip label="智力" value={s.intel} />
        </div>
        <section aria-label="榮譽稱號" className="mt-3 rounded-2xl bg-[#fff8e6] p-3">
          <h3 className="font-extrabold">🏛️ 榮譽稱號</h3>
          {s.honorTotal > 0 ? (
            <div className="mt-1">
              <HonorBadges honor={s.honor} />
            </div>
          ) : (
            <p className="mt-1 text-xs font-bold text-[var(--dim)]">尚未獲得稱號</p>
          )}
        </section>


        {/* 4-generation pedigree tree */}
        <section aria-label="四代血統樹" className="mt-3">
          <h3 className="font-extrabold">🌳 血統樹</h3>
          <p className="text-xs font-bold text-[var(--dim)]">灰點：無紀錄</p>
          <div className="mt-2 flex gap-1">
            <div className="flex w-14 shrink-0 flex-col">
              <span className="pb-1 text-center text-[10px] font-extrabold text-[var(--dim)]">本人</span>
              <div className="flex flex-1 items-center justify-center">
                <span className="flex flex-col items-center">
                  <Dot cmy={s} ring />
                  <span className="mt-0.5 max-w-14 truncate text-[10px] font-extrabold">{s.name}</span>
                </span>
              </div>
            </div>
            {gens.map((gen) => (
              <div key={gen.label} className="flex min-w-0 flex-1 flex-col">
                <span className="pb-1 text-center text-[10px] font-extrabold text-[var(--dim)]">
                  {gen.label}
                </span>
                <div className="flex flex-1 flex-col justify-around">
                  {gen.nodes.map((n, i) => (
                    <span
                      key={i}
                      className="flex h-[30px] flex-col items-center justify-center"
                      title={n ? `${n.name}${sexSymbol(n.sex)} 速${grade(n.c).letter} 力${grade(n.m).letter} 體${grade(n.y).letter} 智${grade(n.intel).letter}${n.style ? ` ${styleLabel(n.style)}` : ""}${n.glassFoot ? " · 🩼玻璃腳" : ""}` : "無紀錄"}
                    >
                      {n ? (
                        <>
                          <span
                            className="inline-block h-3 w-3 rounded-full border border-black/15"
                            style={{ background: isBlack(n) ? "#23233a" : cmyColor(n.c, n.m, n.y) }}
                            aria-hidden="true"
                          />
                          <span className="max-w-full truncate text-[8px] font-bold leading-none">
                            {n.name}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="inline-block h-3 w-3 rounded-full border border-dashed border-[#c9d6c9] bg-[#eef3ee]" aria-hidden="true" />
                          <span className="text-[8px] font-bold leading-none text-[var(--dim)]">—</span>
                        </>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {(() => {
            const seen = new Set<number>();
            const honored = s.pedigree.filter((n) => {
              if (!n || n.honor <= 0 || seen.has(n.id)) return false;
              seen.add(n.id);
              return true;
            });
            return honored.length > 0 ? (
              <div className="mt-2 rounded-2xl bg-[#fff8e6] p-2.5" aria-label="祖先榮譽明細">
                <p className="text-xs font-extrabold text-[#7a5b00]">
                  🏛️ 祖先稱號
                </p>
                <ul className="mt-1 space-y-1.5">
                  {honored.map((n) => (
                    <li key={n!.id} className="text-xs font-semibold">
                      <span className="font-extrabold">
                        {n!.name}{sexSymbol(n!.sex)}
                      </span>
                      {n!.honors && <HonorBadges honor={n!.honors} small />}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="mt-2 text-xs font-bold text-[var(--dim)]">
                祖先尚無稱號。
              </p>
            );
          })()}
        </section>

        <button
          type="button"
          aria-label="關閉詳情"
          onClick={onClose}
          className="mt-4 w-full rounded-full bg-[#2e9e5b] py-3 text-lg font-extrabold text-white shadow-md"
        >
          關閉
        </button>
      </div>
    </div>
  );
}

function NewbornModal({ newborn, onClose }: { newborn: Newborn; onClose: () => void }) {
  const { child, event, message } = newborn;
  const black = event === "black";
  return (
    <div
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/45 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="新史萊姆誕生"
    >
      <div
        className={`w-full max-w-sm rounded-[2rem] p-5 text-center shadow-2xl ${
          black ? "bg-[#17172b] text-[#f5f0ff]" : "bg-[#fffdf4]"
        }`}
        style={{ animation: "newborn-in 0.45s ease-out" }}
      >
        {black && (
          <div className="mb-1 flex justify-center gap-3 text-xl" aria-hidden="true">
            <span style={{ animation: "sparkle-pop 1s ease-in-out infinite" }}>✨</span>
            <span style={{ animation: "sparkle-pop 1s ease-in-out 0.3s infinite" }}>🌟</span>
            <span style={{ animation: "sparkle-pop 1s ease-in-out 0.6s infinite" }}>✨</span>
          </div>
        )}
        <h2 className="text-xl font-extrabold">
          {black
            ? "傳說黑體誕生！"
            : event === "white"
              ? "珍珠白體誕生！"
              : event === "collapse"
                ? "基因崩解…"
                : "新果凍誕生！"}
        </h2>
        <div
          className="my-2 flex justify-center"
          style={{ animation: "slime-hop 1.4s ease-in-out infinite" }}
        >
          <SlimeFigure c={child.c} m={child.m} y={child.y} size={130} glassFoot={child.glassFoot} mood={moraleTier(child.morale).key} />
        </div>
        <p className="text-lg font-extrabold">
          {child.name}
          <span className="ml-2 rounded-full bg-[#eef6ee] px-2 py-0.5 text-xs font-extrabold text-[#2e7d4f]">
            G{child.generation}
          </span>
          {child.glassFoot && (
            <span className="ml-1 rounded-full bg-[#e1f2f8] px-2 py-0.5 text-xs font-extrabold text-[#2a7a9e]">
              🩼玻璃腳
            </span>
          )}
          <span className={child.sex === "M" ? "ml-1 text-[#1565c0]" : "ml-1 text-[#c2185b]"}>
            {sexSymbol(child.sex)}
          </span>
          <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-extrabold ${child.style === "front" ? "bg-[#ffe3e3] text-[#b02a2a]" : "bg-[#e3f2fd] text-[#1565c0]"}`}>
            {styleIcon(child.style)}{styleLabel(child.style)}
          </span>
          <span className="ml-1 text-sm">⚡ 100/100</span>
          <span className="ml-1"><MoraleBadge morale={child.morale} /></span>
        </p>
        <div className="mx-auto mt-3 grid max-w-[260px] grid-cols-4 gap-1">
          <GradeChip label="速度 C" value={child.c} />
          <GradeChip label="力量 M" value={child.m} />
          <GradeChip label="體力 Y" value={child.y} />
          <GradeChip label="智力" value={child.intel} />
        </div>
        <p className={`mt-3 text-sm leading-relaxed ${black ? "text-[#cfc8ff]" : "text-[var(--dim)]"}`}>
          {message}
        </p>
        <button
          type="button"
          aria-label="收下新史萊姆"
          onClick={onClose}
          className="mt-4 w-full rounded-full bg-[#2e9e5b] py-3 text-lg font-extrabold text-white shadow-md"
        >
          收下{child.name} 💗
        </button>
      </div>
    </div>
  );
}

/* ------------------------------ Market tab ------------------------------ */

const KIND_LABEL: Record<MarketListing["kind"], { label: string; cls: string }> = {
  specialist: { label: "偏科", cls: "bg-[#e3f2fd] text-[#1565c0]" },
  mixed: { label: "混色", cls: "bg-[#f3e5f5] text-[#7b1fa2]" },
  white: { label: "🤍 白體", cls: "bg-[#23233a] text-[#ffe9a8]" },
};

function Market({
  farmCount,
  listings,
  gold,
  refreshCost,
  invalidate,
  onErr,
  onNotice,
  goRanch,
  goDerby,
}: {
  farmCount: number;
  listings: MarketListing[];
  gold: number;
  refreshCost: number;
  invalidate: () => void;
  onErr: (e: unknown) => void;
  onNotice: (msg: string) => void;
  goRanch: () => void;
  goDerby: () => void;
}) {
  const buy = useMutation({
    mutationFn: (listingId: number) => api.buySlime({ listingId }),
    onSuccess: (res) => {
      onNotice(
        `🎉 ${res.slime.name}${sexSymbol(res.slime.sex)} 加入農場！`,
      );
      invalidate();
    },
    onError: onErr,
  });
  const farmFull = farmCount >= FARM_LIMIT;
  const refresh = useMutation({
    mutationFn: () => api.refreshMarket({}),
    onSuccess: () => {
      onNotice("市集換了新攤位！");
      invalidate();
    },
    onError: onErr,
  });

  return (
    <div>
      <section
        aria-label="果凍市集"
        className="mt-1 rounded-3xl border-2 border-[#f5d98b] bg-[var(--surface)] p-3 shadow-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold">🛒 果凍市集</h2>
          <span className="rounded-full bg-[#fff8e6] px-3 py-1 text-sm font-extrabold text-[#b8860b]">
            🪙 {gold.toLocaleString()} 金
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
          購入與刷新價格標示於按鈕；農場上限 {FARM_LIMIT} 隻（目前 {farmCount}/{FARM_LIMIT}）。
        </p>
        <button
          type="button"
          aria-label={`刷新市集攤位，花費 ${refreshCost} 金`}
          disabled={refresh.isPending || gold < refreshCost}
          onClick={() => refresh.mutate()}
          className="mt-2 w-full rounded-full bg-[#f5b301] py-2.5 font-extrabold text-[#5a4200] shadow-sm disabled:opacity-40"
        >
          {refresh.isPending
            ? "攤主換貨中…"
            : gold < refreshCost
              ? `🔄 刷新攤位要 ${refreshCost} 金（金幣不足）`
              : `🔄 刷新攤位（${refreshCost} 金，下次 ${refreshCost + 50} 金）`}
        </button>

        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {listings.map((l) => {
            const kind = KIND_LABEL[l.kind];
            const afford = gold >= l.price;
            return (
              <article
                key={l.id}
                className={`rounded-3xl border-2 bg-white p-2.5 shadow-sm ${
                  l.kind === "white" ? "border-[#4a3aff]" : "border-[#f0e2b6]"
                }`}
              >
                <span className="relative flex justify-center" style={{ animation: "slime-hop 1.8s ease-in-out infinite" }}>
                  <SlimeFigure c={l.c} m={l.m} y={l.y} size={74} />
                </span>
                <span className="mt-0.5 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="text-base font-extrabold">
                    {l.name}
                    <span className={l.sex === "M" ? "text-[#1565c0]" : "text-[#c2185b]"}>
                      {" "}{sexSymbol(l.sex)}
                    </span>
                  </span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${kind.cls}`}>
                    {kind.label}
                  </span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${l.style === "front" ? "bg-[#ffe3e3] text-[#b02a2a]" : "bg-[#e3f2fd] text-[#1565c0]"}`}>
                    {styleIcon(l.style)}{styleLabel(l.style)}
                  </span>
                </span>
                <span className="block text-center text-xs font-extrabold">
                  ⚡ <span className="text-[11px] text-[var(--dim)]">100/100 生命能量</span>
                  <span className="block"><MoraleBadge morale={50} /></span>
                </span>
                <div className="mt-2 grid grid-cols-4 gap-1">
                  <GradeChip label="速度 C" value={l.c} />
                  <GradeChip label="力量 M" value={l.m} />
                  <GradeChip label="體力 Y" value={l.y} />
                  <GradeChip label="智力" value={l.intel} />
                </div>
                <div className="mt-2 space-y-1">
                  <GeneBar label="C" value={l.c} color="#00a8c5" />
                  <GeneBar label="M" value={l.m} color="#e84393" />
                  <GeneBar label="Y" value={l.y} color="#e0a100" />
                </div>
                <button
                  type="button"
                  aria-label={
                    farmFull
                      ? `農場已滿，無法購入${l.name}`
                      : `購入${l.name}，花費 ${l.price} 金`
                  }
                  disabled={!afford || buy.isPending || farmFull}
                  onClick={() => buy.mutate(l.id)}
                  className="mt-2.5 w-full rounded-full bg-gradient-to-r from-[#f5b301] to-[#f07818] py-2 font-extrabold text-white shadow-sm disabled:opacity-40"
                >
                  {farmFull
                    ? `🌿 農場已滿 ${farmCount}/${FARM_LIMIT}`
                    : afford
                      ? `🪙 ${l.price} 金購入`
                      : `🪙 ${l.price} 金 · 金幣不足`}
                </button>
              </article>
            );
          })}
        </div>
        {listings.length === 0 && (
          <p className="py-8 text-center font-bold text-[var(--dim)]">
            攤位空空的，刷新一下看看新貨吧。
          </p>
        )}

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            aria-label="去德比大賽賺獎金"
            onClick={goDerby}
            className="flex-1 rounded-full bg-[#e84393] py-2.5 font-extrabold text-white shadow-sm"
          >
            🏁 去德比賺獎金
          </button>
          <button
            type="button"
            aria-label="回牧場融合"
            onClick={goRanch}
            className="flex-1 rounded-full bg-[#2e9e5b] py-2.5 font-extrabold text-white shadow-sm"
          >
            🌿 回牧場融合
          </button>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------ Derby tab ------------------------------ */

type RacePhase = "idle" | "countdown" | "running" | "finished";

function Derby({
  slimes,
  history,
  invalidate,
  onErr,
  registerPick,
  goRanch,
}: {
  slimes: Slime[];
  history: Array<{ id: number; slimeName: string; rank: number; prize: number; timeMs: number; raceName: string }>;
  invalidate: () => void;
  onErr: (e: unknown) => void;
  registerPick: (fn: (id: number) => void) => void;
  goRanch: () => void;
}) {
  const [racerId, setRacerId] = useState<number | null>(null);
  const [raceType, setRaceType] = useState<RaceType>("local");
  const [track, setTrack] = useState<"local" | "g1">("local");
  const [honorNote, setHonorNote] = useState("");
  const [entering, setEntering] = useState(false);
  const [phase, setPhase] = useState<RacePhase>("idle");
  const [countdown, setCountdown] = useState(3);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [hud, setHud] = useState({
    time: 0, rank: 0, dist: 0, staminaPct: 100, awakened: false,
    conditionIcon: "😐", conditionLabel: "普通",
  });
  const [results, setResults] = useState<Racer[] | null>(null);
  const [prize, setPrize] = useState<number | null>(null);
  // 亮相圈 lineup snapshot (condition icon/label/expression only).
  const [lineup, setLineup] = useState<Racer[] | null>(null);

  const raceRef = useRef<RaceState | null>(null);
  const slowmoRef = useRef(false);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const settledRef = useRef(false);
  const playerDoneAtRef = useRef<number | null>(null);
  const firstDoneAtRef = useRef<number | null>(null);
  const lastHudRef = useRef(0);

  useEffect(() => {
    registerPick((id) => setRacerId(id));
  }, [registerPick]);

  const racer = slimes.find((s) => s.id === racerId) ?? slimes[0] ?? null;
  const config = RACE_CONFIGS[raceType];
  const raceTypeRef = useRef(raceType);
  raceTypeRef.current = raceType;

  const record = useMutation({
    mutationFn: (args: { slimeId: number; raceType: RaceType; rank: number; timeMs: number }) =>
      api.recordRace(args),
    onSuccess: (res) => {
      setPrize(res.prize);
      setHonorNote(res.honorNote);
      invalidate();
    },
    onError: onErr,
  });
  const recordRef = useRef(record);
  recordRef.current = record;

  const settle = useCallback(() => {
    const state = raceRef.current;
    if (!state || settledRef.current) return;
    settledRef.current = true;
    slowmoRef.current = false;
    // Let 2nd–6th finish instantly in simulation so the results table is
    // complete without making the player watch the tail crawl in.
    let guard = 0;
    while (!state.done && guard++ < 20000) stepRace(state, 1 / 30);
    const table = standings(state).map((r) => ({ ...r }));
    setResults(table);
    setPhase("finished");
    const player = table.find((r) => r.isPlayer);
    const mine = slimes.find((s) => s.id === racerId) ?? racer;
    if (player && mine) {
      recordRef.current.mutate({
        slimeId: mine.id,
        raceType: raceTypeRef.current,
        rank: player.rank,
        timeMs: player.finishTimeMs ?? Math.round(state.timeSec * 1000),
      });
    }
  }, [racer, racerId, slimes]);

  const startRace = async () => {
    if (!racer || entering) return;
    if (racer.energy < RACE_ENERGY_COST) {
      onErr(new Error(`${racer.name} 生命能量只剩 ⚡ ${racer.energy}/100，不足 ${RACE_ENERGY_COST} 點無法報名出賽。`));
      return;
    }
    setEntering(true);
    try {
      await api.enterRace({ slimeId: racer.id, raceType });
      invalidate();
    } catch (e) {
      onErr(e);
      setEntering(false);
      return;
    }
    setEntering(false);
    const opponents = makeOpponents(raceType === "local" ? "local" : "g1");
    const specs = [
      opponents[0]!,
      opponents[1]!,
      {
        name: racer.name,
        c: racer.c,
        m: racer.m,
        y: racer.y,
        intel: racer.intel,
        style: racer.style,
        morale: racer.morale,
        glassFoot: racer.glassFoot,
        isPlayer: true,
      },
      opponents[2]!,
      opponents[3]!,
      opponents[4]!,
    ];
    raceRef.current = createRace(specs, config);
    // 亮相圈: snapshot for the countdown paddock. Hidden condition rolls
    // are NOT cast yet (moraleDelta stays null until the start instant).
    setLineup(raceRef.current.racers.map((r) => ({ ...r })));
    settledRef.current = false;
    playerDoneAtRef.current = null;
    firstDoneAtRef.current = null;
    slowmoRef.current = false;
    setResults(null);
    setPrize(null);
    setHonorNote("");
    const tier = moraleTier(racer.morale);
    setHud({
      time: 0, rank: 0, dist: 0, staminaPct: 100, awakened: false,
      conditionIcon: tier.icon, conditionLabel: tier.label,
    });
    setCountdown(3);
    setPhase("countdown");
  };

  useEffect(() => {
    if (phase !== "countdown") return;
    if (countdown <= 0) {
      const t = window.setTimeout(() => setPhase("running"), 450);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setCountdown(countdown - 1), 650);
    return () => window.clearTimeout(t);
  }, [phase, countdown]);

  const onFrame = useCallback(
    (dt: number) => {
      const state = raceRef.current;
      if (!state || phaseRef.current !== "running") return;
      const leader = Math.max(...state.racers.map((r) => r.dist));
      const player = state.racers.find((r) => r.isPlayer);
      const now = performance.now();
      const anyFinished = state.racers.some((r) => r.finished);
      if (anyFinished && firstDoneAtRef.current === null) {
        firstDoneAtRef.current = now;
      }
      // Slow-motion close-up ONLY for the champion: the leader's final 30m
      // until the first slime crosses. The instant 1st place is decided,
      // time and camera return to normal for 2nd–6th — no repeated slow-mo.
      slowmoRef.current = !anyFinished && leader >= state.config.trackM - 30;
      let scale = slowmoRef.current ? 0.32 : speedRef.current;
      // Anti-drag tail: if the champion finished a while ago and the
      // player's slime is still crawling home, fast-forward the tail.
      if (
        !slowmoRef.current &&
        firstDoneAtRef.current !== null &&
        player &&
        !player.finished &&
        now - firstDoneAtRef.current > 6000
      ) {
        scale = Math.max(scale, 3);
      }
      // Sub-step for stable physics at higher scales.
      const steps = 3;
      for (let i = 0; i < steps; i++) stepRace(state, (dt * scale) / steps);

      if (now - lastHudRef.current > 150 && player) {
        lastHudRef.current = now;
        setHud({
          time: state.timeSec,
          rank: player.rank,
          dist: Math.floor(player.dist),
          staminaPct: Math.round((player.stamina / player.staminaMax) * 100),
          awakened: player.awakened && !player.finished,
          conditionIcon: player.condition.icon,
          conditionLabel: player.condition.label,
        });
      }

      if (player?.finished && playerDoneAtRef.current === null) {
        playerDoneAtRef.current = now;
      }
      const celebrateDone =
        playerDoneAtRef.current !== null && now - playerDoneAtRef.current > 1600;
      if (state.done || celebrateDone) settle();
    },
    [settle],
  );

  const skipToFinish = () => {
    const state = raceRef.current;
    if (!state) return;
    let guard = 0;
    while (!state.done && guard++ < 20000) stepRace(state, 1 / 30);
    settle();
  };

  const abandon = () => {
    if (phaseRef.current === "running" || phaseRef.current === "countdown") {
      const mine = slimes.find((s) => s.id === racerId) ?? racer;
      if (mine) void api.abandonRace({ slimeId: mine.id }).then(invalidate).catch(() => {});
    }
    raceRef.current = null;
    slowmoRef.current = false;
    firstDoneAtRef.current = null;
    playerDoneAtRef.current = null;
    setPhase("idle");
    setResults(null);
    setPrize(null);
    setLineup(null);
  };

  const playerResult = results?.find((r) => r.isPlayer);

  return (
    <div>
      <section
        aria-label="德比大賽"
        className="mt-1 rounded-3xl border-2 border-[#f3d9e8] bg-[var(--surface)] p-3 shadow-sm"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold">
            {raceType === "local" ? "🏁 地方賽事 1000m" : `👑 ${config.name} ${config.trackM}m`}
          </h2>
          <span className="text-xs font-bold text-[var(--dim)]">
            {raceType === "local" ? "🥇500 · 🥈300 · 🥉200 · 4名120 · 5名80 · 6名50 金" : "🥇1500 · 🥈900 · 🥉600 · 4~6名 0 金"}
          </span>
        </div>
        {phase === "idle" && (
          <div className="mt-2 flex overflow-hidden rounded-full border-2 border-[#f3d9e8] text-sm font-extrabold" role="tablist" aria-label="賽制選擇">
            <button
              type="button"
              role="tab"
              aria-selected={track === "local"}
              aria-label="地方賽事分頁"
              onClick={() => { setTrack("local"); setRaceType("local"); }}
              className={`flex-1 py-2 ${track === "local" ? "bg-[#2e9e5b] text-white" : "bg-white text-[var(--dim)]"}`}
            >
              🌿 地方賽事
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={track === "g1"}
              aria-label="G1 三冠王系列分頁"
              onClick={() => { setTrack("g1"); if (raceType === "local") setRaceType("satsuki"); }}
              className={`flex-1 py-2 ${track === "g1" ? "bg-[#23233a] text-[#ffe9a8]" : "bg-white text-[var(--dim)]"}`}
            >
              👑 1 級賽事 G1 三冠
            </button>
          </div>
        )}

        {phase === "idle" && (
          <>
            {track === "g1" && (
              <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="選擇 G1 賽事">
                {([
                  { type: "satsuki" as RaceType, label: "皐月果凍賞", desc: "800m 泥地", won: racer?.g1Satsuki },
                  { type: "derby" as RaceType, label: "果凍德比", desc: "1200m 草地", won: racer?.g1Derby },
                  { type: "kiku" as RaceType, label: "菊花果凍賞", desc: "1800m", won: racer?.g1Kiku },
                ]).map((g) => (
                  <button
                    key={g.type}
                    type="button"
                    role="radio"
                    aria-checked={raceType === g.type}
                    aria-label={`選擇${g.label} G1`}
                    onClick={() => setRaceType(g.type)}
                    className={`rounded-2xl border-2 px-1 py-2 text-center ${
                      raceType === g.type
                        ? "border-[#f5b301] bg-[#23233a] text-[#ffe9a8]"
                        : "border-[#e2efe2] bg-white"
                    }`}
                  >
                    <span className="block text-sm font-extrabold leading-tight">
                      {g.won ? "🏆 " : ""}{g.label}
                    </span>
                    <span className={`block text-[10px] font-bold ${raceType === g.type ? "text-[#cfc8ff]" : "text-[var(--dim)]"}`}>
                      {g.desc}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="選擇出賽史萊姆">
              {slimes.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={racer?.id === s.id}
                  aria-label={s.energy >= RACE_ENERGY_COST ? `選${s.name}出賽` : `${s.name}生命能量不足不能出賽`}
                  disabled={s.energy < RACE_ENERGY_COST}
                  onClick={() => setRacerId(s.id)}
                  className={`rounded-2xl border-2 px-1 py-2 text-center disabled:opacity-45 ${
                    racer?.id === s.id
                      ? "border-[#e84393] bg-[#fff5fa]"
                      : "border-[#e2efe2] bg-white"
                  }`}
                >
                  <span className="flex justify-center">
                    <SlimeFigure c={s.c} m={s.m} y={s.y} size={48} glassFoot={s.glassFoot} mood={moraleTier(s.morale).key} />
                  </span>
                  <span className="block text-sm font-extrabold leading-tight">
                    {s.name}
                    <span className={s.sex === "M" ? "text-[#1565c0]" : "text-[#c2185b]"}> {sexSymbol(s.sex)}</span>
                  </span>
                  <span className="block text-[10px] font-bold text-[var(--dim)]">
                    速{grade(s.c).letter} 力{grade(s.m).letter} 體{grade(s.y).letter} 智{grade(s.intel).letter}
                  </span>
                  <span className="block text-[10px] font-bold text-[var(--dim)]">
                    {styleIcon(s.style)}{styleLabel(s.style)}
                  </span>
                  <span className="block"><MoraleBadge morale={s.morale} /></span>
                  <span className="block text-[10px] font-bold">
                    {s.energy > 0 ? `⚡ ${s.energy}/100` : "⚡0 現役結束"}
                    {s.tripleCrownCount > 0 ? ` · 🏆三冠×${s.tripleCrownCount}` : ""}
                    {s.honor.mythTitle ? " · 👑神話" : s.honor.undefeatedTitle ? " · 🛡️無敗" : ""}
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label={`開始${config.name}`}
              disabled={!racer || entering || racer.energy < RACE_ENERGY_COST}
              onClick={() => void startRace()}
              className="mt-3 w-full rounded-full bg-gradient-to-r from-[#e84393] to-[#f07818] py-3 text-lg font-extrabold text-white shadow-md disabled:opacity-40"
            >
              {entering
                ? "報名中…"
                : racer && racer.energy < RACE_ENERGY_COST
                  ? `⚡ ${racer.name} 能量不足，無法報名`
                  : `🚩 派${racer?.name ?? ""}出賽${config.name}（-5⚡）`}
            </button>
          </>
        )}

        {phase !== "idle" && (
          <>
            <div className="relative mt-2">
              <RaceCanvas
                stateRef={raceRef}
                running={phase === "running"}
                onFrame={onFrame}
                slowmoRef={slowmoRef}
              />
              {phase === "countdown" && (
                <div className="absolute inset-0 flex flex-col items-center justify-between p-2">
                  <span className="rounded-full bg-black/55 px-6 py-1.5 text-3xl font-extrabold text-white">
                    {countdown > 0 ? countdown : "GO!"}
                  </span>
                  {lineup && (
                    <div
                      className="w-full rounded-3xl bg-[#fffdf4]/92 p-2 shadow-lg backdrop-blur-sm"
                      aria-label="亮相圈出賽名單"
                    >
                      <p className="text-center text-xs font-extrabold text-[var(--dim)]">
                        🌟 亮相圈
                      </p>
                      <div className="mt-1 grid grid-cols-3 gap-1.5">
                        {lineup.map((r) => (
                          <div
                            key={r.lane}
                            className={`flex flex-col items-center rounded-2xl px-1 py-1 ${
                              r.isPlayer ? "bg-[#ffe3f0] ring-2 ring-[#e84393]" : "bg-white/85"
                            }`}
                          >
                            <SlimeFigure
                              c={r.c} m={r.m} y={r.y} size={44}
                              glassFoot={r.glassFoot} mood={r.condition.key}
                            />
                            <span className="max-w-full truncate text-xs font-extrabold leading-tight">
                              {r.name}
                              {r.isPlayer && <span className="text-[#c2185b]">（你的）</span>}
                            </span>
                            <span className="text-[11px] font-extrabold leading-tight">
                              {r.condition.icon} {r.condition.label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm font-extrabold">
              <span className="rounded-full bg-[#eef6ee] px-3 py-1">
                ⏱ {hud.time.toFixed(1)}s
              </span>
              <span className="rounded-full bg-[#fff5fa] px-3 py-1 text-[#c2185b]">
                目前第 {hud.rank || "—"} 名
              </span>
              <span className="rounded-full bg-[#eef6ee] px-3 py-1">
                {hud.dist}m / {config.trackM}m
              </span>
              <span className="rounded-full bg-[#eef6ee] px-3 py-1">
                體力 {hud.staminaPct}%
              </span>
              <span className="rounded-full bg-[#fff8e6] px-3 py-1">
                {hud.conditionIcon} {hud.conditionLabel}
              </span>
              {hud.awakened && (
                <span className="rounded-full bg-[#23233a] px-3 py-1 text-[#ffe9a8]">
                  🔥 衝刺中！
                </span>
              )}
              <span className="ml-auto flex overflow-hidden rounded-full border-2 border-[#cfe6d2] text-xs">
                {([1, 2, 4] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-label={`觀賽速度 ${v} 倍`}
                    aria-pressed={speed === v}
                    onClick={() => setSpeed(v)}
                    className={`px-3 py-1.5 font-extrabold ${speed === v ? "bg-[#2e9e5b] text-white" : "bg-white text-[var(--dim)]"}`}
                  >
                    {v}x
                  </button>
                ))}
              </span>
            </div>

            {phase === "running" && (
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  aria-label="快轉到完賽結算"
                  onClick={skipToFinish}
                  className="flex-1 rounded-full bg-[#eef6ee] py-2 text-sm font-extrabold text-[#2e7d4f]"
                >
                  ⏩ 快轉結算
                </button>
                <button
                  type="button"
                  aria-label="棄賽（能量不退還）"
                  onClick={abandon}
                  className="rounded-full bg-white px-4 py-2 text-sm font-extrabold text-[var(--dim)] shadow-sm"
                >
                  棄賽（-5⚡不退）
                </button>
              </div>
            )}

            {phase === "finished" && results && playerResult && (
              <div className="mt-3 rounded-3xl bg-[#fff8e6] p-3">
                <h3 className="text-center text-xl font-extrabold">
                  {playerResult.rank === 1
                    ? `🏆 冠軍！${playerResult.name} 衝線奪冠！`
                    : playerResult.rank <= 3
                      ? `🎉 第 ${playerResult.rank} 名，站上頒獎台！`
                      : `🏁 第 ${playerResult.rank} 名完賽`}
                </h3>
                <p className="mt-0.5 text-center text-sm font-bold text-[var(--dim)]">
                  成績 {playerResult.finishTimeMs ? formatTime(playerResult.finishTimeMs) : "—"}
                  {prize !== null && (
                    <span className="text-[#b8860b]"> · 獎金 +{prize} 金 🪙</span>
                  )}
                </p>
                {honorNote && (
                  <p className="mt-1 rounded-2xl bg-[#23233a] px-3 py-2 text-center text-sm font-extrabold text-[#ffe9a8]">
                    {honorNote}
                  </p>
                )}
                <ol className="mt-1 space-y-1">
                  {results.map((r) => (
                    <li
                      key={r.lane}
                      className={`rounded-2xl px-2.5 py-1.5 text-sm font-bold ${
                        r.isPlayer ? "bg-[#ffe3f0] ring-2 ring-[#e84393]" : "bg-white/80"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="w-8 shrink-0 text-base font-extrabold">
                          {["🥇", "🥈", "🥉", "4", "5", "6"][r.rank - 1]}
                        </span>
                        <SlimeFigure c={r.c} m={r.m} y={r.y} size={34} glassFoot={r.glassFoot} mood={r.condition.key} />
                        <span className="min-w-0 flex-1 truncate">
                          {r.name}
                          {r.isPlayer && <span className="ml-1 text-xs text-[#c2185b]">（你的）</span>}
                        </span>
                        <span className="shrink-0 text-xs text-[var(--dim)]">
                          {styleIcon(r.style)}{styleLabel(r.style)} 速{grade(r.c).letter} 力{grade(r.m).letter} 體{grade(r.y).letter} 智{grade(r.intel).letter}
                        </span>
                        <span className="w-16 shrink-0 text-right tabular-nums">
                          {r.finishTimeMs ? formatTime(r.finishTimeMs) : `${Math.floor(r.dist)}m`}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    aria-label={`再跑一場${config.name}`}
                    disabled={entering}
                    onClick={() => void startRace()}
                    className="flex-1 rounded-full bg-[#e84393] py-2.5 font-extrabold text-white shadow-md"
                  >
                    🔁 再跑一場（-5⚡）
                  </button>
                  <button
                    type="button"
                    aria-label="回牧場配種"
                    onClick={() => {
                      abandon();
                      goRanch();
                    }}
                    className="flex-1 rounded-full bg-[#2e9e5b] py-2.5 font-extrabold text-white shadow-md"
                  >
                    🧬 回牧場配種變強
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {history.length > 0 && phase === "idle" && (
        <section aria-label="最近賽事紀錄" className="mt-3 rounded-3xl border-2 border-[#e2efe2] bg-[var(--surface)] p-3 shadow-sm">
          <h3 className="font-extrabold">📜 最近賽事</h3>
          <ul className="mt-1.5 space-y-1 text-sm font-semibold text-[var(--dim)]">
            {history.map((h) => (
              <li key={h.id} className="flex justify-between">
                <span>
                  {h.raceName} · {h.slimeName} · 第 {h.rank} 名
                </span>
                <span>
                  {formatTime(h.timeMs)} · +{h.prize} 金
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
