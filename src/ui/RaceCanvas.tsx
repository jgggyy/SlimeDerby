import { useEffect, useRef } from "react";
import type { RaceState, Racer } from "../core/raceSim";
import { cmyColor, cmyShade, isBlack } from "./slimeLib";

interface Props {
  stateRef: React.RefObject<RaceState | null>;
  running: boolean;
  /** called every animation frame with real dt seconds; parent steps sim */
  onFrame: (dtSec: number) => void;
  slowmoRef: React.RefObject<boolean>;
}

const LANE_H = 52;
const SKY_H = 74;

interface Confetti {
  x: number; y: number; vx: number; vy: number;
  color: string; rot: number; vr: number; life: number;
}
interface FxState {
  /** confetti already fired for this race's first finisher */
  fired: boolean;
  parts: Confetti[];
  lastNow: number;
}

export function RaceCanvas({ stateRef, running, onFrame, slowmoRef }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef(0);
  const fxRef = useRef<FxState>({ fired: false, parts: [], lastNow: 0 });
  const frameRef = useRef(onFrame);
  frameRef.current = onFrame;

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (running) frameRef.current(dt);
      const canvas = canvasRef.current;
      const state = stateRef.current;
      if (canvas && state) {
        draw(canvas, state, camRef, fxRef.current, slowmoRef.current ?? false, now / 1000);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [running, stateRef, slowmoRef]);

  return (
    <canvas
      ref={canvasRef}
      className="block w-full rounded-3xl shadow-inner"
      style={{ height: SKY_H + LANE_H * 6 + 26 }}
      aria-label="德比賽道"
      role="img"
    />
  );
}

function draw(
  canvas: HTMLCanvasElement,
  state: RaceState,
  camRef: React.MutableRefObject<number>,
  fx: FxState,
  slowmo: boolean,
  nowSec: number,
) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW < 10 || cssH < 10) return;
  if (canvas.width !== Math.round(cssW * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cfg = state.config;
  const TRACK_M = cfg.trackM;
  const MUD_START = cfg.mudStart;
  const MUD_END = cfg.mudEnd;
  const SPRINT_START = cfg.sprintStart;
  const racers = state.racers;
  const leader = Math.max(...racers.map((r) => r.dist));
  const player = racers.find((r) => r.isPlayer);
  const pxPerM = slowmo ? cssW / 130 : cssW / 235;
  const visibleM = cssW / pxPerM;
  // Slow-motion close-up locks onto the leader (the would-be champion);
  // normal play follows the player/leader blend.
  const focus = slowmo
    ? leader
    : player
      ? leader * 0.45 + player.dist * 0.55
      : leader;
  const targetCam = clamp(focus - visibleM * 0.42, -18, TRACK_M + 30 - visibleM);
  camRef.current += (targetCam - camRef.current) * (slowmo ? 0.14 : 0.06);
  const cam = camRef.current;
  const x = (dist: number) => (dist - cam) * pxPerM;

  // Sky
  const sky = ctx.createLinearGradient(0, 0, 0, SKY_H + 30);
  sky.addColorStop(0, "#8fd8ff");
  sky.addColorStop(1, "#e6f8ff");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, cssW, cssH);

  // Sun + clouds (parallax)
  ctx.fillStyle = "#fff3b0";
  ctx.beginPath();
  ctx.arc(cssW - 44, 34, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  for (let i = 0; i < 7; i++) {
    const cx = ((i * 173 - cam * pxPerM * 0.25) % (cssW + 160) + cssW + 160) % (cssW + 160) - 80;
    const cy = 16 + (i % 3) * 15;
    cloud(ctx, cx, cy, 15 + (i % 3) * 4);
  }
  // Hills (parallax)
  ctx.fillStyle = "#9fdc9a";
  for (let i = 0; i < 6; i++) {
    const hx = ((i * 211 - cam * pxPerM * 0.45) % (cssW + 240) + cssW + 240) % (cssW + 240) - 120;
    ctx.beginPath();
    ctx.ellipse(hx, SKY_H + 16, 105, 34, 0, Math.PI, 0);
    ctx.fill();
  }

  const trackTop = SKY_H;
  // Lanes
  for (let lane = 0; lane < 6; lane++) {
    const ly = trackTop + lane * LANE_H;
    ctx.fillStyle =
      cfg.surface === "dirt"
        ? lane % 2 === 0
          ? "#c49a68"
          : "#b98d5c"
        : lane % 2 === 0
          ? "#79c96f"
          : "#6fbf64";
    ctx.fillRect(0, ly, cssW, LANE_H);
    // grass speckles scrolling with world
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    const startM = Math.floor(cam / 6) * 6;
    for (let d = startM; d < cam + visibleM + 6; d += 6) {
      const gx = x(d + ((lane * 37 + d * 13) % 5));
      const gy = ly + 8 + ((d * 29 + lane * 17) % (LANE_H - 16));
      ctx.fillRect(gx, gy, 5, 2.4);
    }
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fillRect(0, ly + LANE_H - 2, cssW, 2);
  }

  // Mud zone
  const mudX = x(MUD_START);
  const mudW = (MUD_END - MUD_START) * pxPerM;
  if (mudX + mudW > 0 && mudX < cssW) {
    ctx.fillStyle = "rgba(122,84,50,0.82)";
    ctx.fillRect(mudX, trackTop, mudW, LANE_H * 6);
    ctx.fillStyle = "rgba(90,60,34,0.9)";
    for (let i = 0; i < 26; i++) {
      const px = mudX + ((i * 67) % Math.max(1, mudW));
      const py = trackTop + ((i * 43) % (LANE_H * 6 - 12)) + 6;
      ctx.beginPath();
      ctx.ellipse(px, py, 13, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    zoneLabel(ctx, mudX + mudW / 2, trackTop + 14, "🟤 泥濘區域");
  }

  // Sprint straight
  const sprintX = x(SPRINT_START);
  if (sprintX < cssW) {
    ctx.fillStyle = "rgba(255,214,90,0.30)";
    ctx.fillRect(Math.max(0, sprintX), trackTop, cssW - Math.max(0, sprintX), LANE_H * 6);
    ctx.fillStyle = "#e8a13a";
    ctx.fillRect(sprintX - 2, trackTop, 4, LANE_H * 6);
    zoneLabel(ctx, sprintX + 64, trackTop + 14, "🏁 衝刺區域");
  }

  // Distance markers
  ctx.font = "700 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  for (let d = 0; d <= TRACK_M; d += TRACK_M > 1200 ? 200 : 100) {
    const mx = x(d);
    if (mx < -30 || mx > cssW + 30) continue;
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillRect(mx - 1, trackTop, 2, LANE_H * 6);
    ctx.fillStyle = "#2e5c3a";
    ctx.fillText(`${d}m`, mx, trackTop + LANE_H * 6 + 17);
  }

  // Finish line (checkered)
  const finX = x(TRACK_M);
  if (finX > -40 && finX < cssW + 40) {
    const sq = 9;
    for (let row = 0; row < Math.ceil((LANE_H * 6) / sq); row++) {
      for (let col = 0; col < 2; col++) {
        ctx.fillStyle = (row + col) % 2 === 0 ? "#263238" : "#ffffff";
        ctx.fillRect(finX + col * sq, trackTop + row * sq, sq, sq);
      }
    }
    ctx.font = "22px system-ui";
    ctx.fillText("🏁", finX + 9, trackTop - 8);
  }
  // Start banner
  const startX = x(0);
  if (startX > -60 && startX < cssW + 60) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(startX - 2, trackTop, 4, LANE_H * 6);
    ctx.font = "20px system-ui";
    ctx.fillText("🚩", startX + 4, trackTop - 8);
  }

  // Racers sorted by lane so lower lanes draw in front
  const ordered = [...racers].sort((a, b) => a.lane - b.lane);
  for (const r of ordered) {
    drawRacer(ctx, r, x(r.dist), trackTop + r.lane * LANE_H + LANE_H - 8, nowSec, state.timeSec, MUD_START, MUD_END);
  }

  // 🎉 Confetti burst the instant the FIRST slime crosses the line.
  const winner = racers.find((r) => r.finished && r.rank === 1);
  if (!winner && state.timeSec < 1) {
    fx.fired = false;
    fx.parts = [];
  }
  if (winner && !fx.fired) {
    fx.fired = true;
    const colors = ["#00b7d4", "#e84393", "#f5b301", "#2e9e5b", "#7c4dff", "#ff7043"];
    const wx = x(TRACK_M);
    const wy = trackTop + winner.lane * LANE_H + LANE_H / 2;
    for (let i = 0; i < 90; i++) {
      fx.parts.push({
        x: wx + (Math.random() - 0.5) * 30,
        y: wy + (Math.random() - 0.5) * 20,
        vx: (Math.random() - 0.35) * 260,
        vy: -Math.random() * 280 - 60,
        color: colors[i % colors.length] ?? "#f5b301",
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 14,
        life: 1.6 + Math.random() * 0.9,
      });
    }
  }
  const fxDt = Math.min(0.05, Math.max(0, nowSec - (fx.lastNow || nowSec)));
  fx.lastNow = nowSec;
  if (fx.parts.length > 0) {
    fx.parts = fx.parts.filter((p) => p.life > 0);
    for (const p of fx.parts) {
      p.life -= fxDt;
      p.vy += 520 * fxDt;
      p.vx *= 0.99;
      p.x += p.vx * fxDt;
      p.y += p.vy * fxDt;
      p.rot += p.vr * fxDt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = Math.min(1, p.life);
      ctx.fillStyle = p.color;
      ctx.fillRect(-4, -2.5, 8, 5);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  if (slowmo) {
    ctx.fillStyle = "rgba(38,50,56,0.55)";
    roundRect(ctx, cssW / 2 - 104, 10, 208, 30, 15);
    ctx.fill();
    ctx.fillStyle = "#ffe9a8";
    ctx.font = "800 15px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("🎬 第一名衝線慢動作特寫", cssW / 2, 30);
  }
}

function drawRacer(
  ctx: CanvasRenderingContext2D,
  r: Racer,
  cx: number,
  groundY: number,
  nowSec: number,
  raceSec: number,
  mudStart: number,
  mudEnd: number,
) {
  if (cx < -70 || cx > ctx.canvas.clientWidth + 70) return;
  const black = isBlack(r);
  const mood = r.condition.key;
  const hop = Math.abs(Math.sin(r.hopPhase));
  // 士氣外觀: 絕佳跳動輕快 (higher hops), 絕不佳整坨攤平 (flattened),
  // 不調微微晃動 (handled by sway below).
  const airY = r.exhausted ? 0 : hop * (mood === "peak" ? 19 : mood === "awful" ? 6 : 15);
  const sway = mood === "poor" && !r.finished ? Math.sin(nowSec * 7 + r.lane * 2) * 2.2 : 0;
  cx += sway;
  const squashX = r.exhausted ? 1.28 : mood === "awful" ? 1.22 : 1 + (1 - hop) * 0.14 - hop * 0.05;
  const squashY = r.exhausted ? 0.55 : mood === "awful" ? 0.62 + hop * 0.08 : 0.86 + hop * 0.22;
  const w = 40 * squashX;
  const h = 34 * squashY;
  const cy = groundY - airY;

  // 🔥 絕佳士氣: persistent golden glow + sparkles (condition, not sprint).
  if (mood === "peak" && !r.finished) {
    const pulse = 0.6 + 0.4 * Math.sin(nowSec * 6 + r.lane);
    ctx.fillStyle = `rgba(255,214,64,${0.16 + 0.12 * pulse})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy - h * 0.45, w * 0.85, h * 0.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f5b301";
    ctx.globalAlpha = pulse;
    star(ctx, cx - w * 0.55, cy - h * 0.95, 4.5);
    star(ctx, cx + w * 0.58, cy - h * 0.7, 3.5);
    ctx.globalAlpha = 1;
  }

  // 戰術覺醒 aura: golden glow + speed streaks while INT×61.8% is active.
  if (r.awakened && !r.finished) {
    const pulse = 0.55 + 0.3 * Math.sin(nowSec * 10 + r.lane);
    ctx.fillStyle = `rgba(255,196,0,${0.28 * pulse + 0.14})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy - h * 0.45, w * 0.78, h * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,150,0,${pulse})`;
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 3; i++) {
      const sy = cy - h * (0.25 + i * 0.28);
      const len = 16 + ((nowSec * 130 + i * 17 + r.lane * 9) % 22);
      ctx.beginPath();
      ctx.moveTo(cx - w / 2 - 4, sy);
      ctx.lineTo(cx - w / 2 - 4 - len, sy);
      ctx.stroke();
    }
  }

  // shadow
  ctx.fillStyle = "rgba(29,77,43,0.25)";
  ctx.beginPath();
  ctx.ellipse(cx, groundY + 3, 17 * (1 - hop * 0.3), 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // mud splashes
  if (r.dist >= mudStart && r.dist < mudEnd && !r.finished) {
    ctx.fillStyle = "rgba(101,67,33,0.8)";
    for (let i = 0; i < 3; i++) {
      const sx = cx - 14 - ((nowSec * 60 + i * 9) % 16);
      const sy = groundY - ((nowSec * 40 + i * 7) % 12);
      ctx.beginPath();
      ctx.arc(sx, sy, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // body
  const grad = ctx.createRadialGradient(cx - w * 0.18, cy - h * 0.75, 4, cx, cy - h * 0.4, w * 0.75);
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(0.35, black ? "#2b2b47" : cmyColor(r.c, r.m, r.y, 0.94));
  grad.addColorStop(1, black ? "#12121f" : cmyShade(r.c, r.m, r.y, 1));
  ctx.fillStyle = grad;
  ctx.strokeStyle = black ? "#6a5cff" : cmyShade(r.c, r.m, r.y, 0.95);
  ctx.lineWidth = r.isPlayer ? 3 : 2;
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, cy);
  ctx.bezierCurveTo(cx - w / 2, cy - h * 0.85, cx - w * 0.22, cy - h, cx, cy - h);
  ctx.bezierCurveTo(cx + w * 0.22, cy - h, cx + w / 2, cy - h * 0.85, cx + w / 2, cy);
  ctx.quadraticCurveTo(cx, cy + 4, cx - w / 2, cy);
  ctx.fill();
  ctx.stroke();

  if (mood === "awful") {
    // 💀 絕不佳: face/body darkened.
    ctx.fillStyle = "rgba(38,50,56,0.34)";
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, cy);
    ctx.bezierCurveTo(cx - w / 2, cy - h * 0.85, cx - w * 0.22, cy - h, cx, cy - h);
    ctx.bezierCurveTo(cx + w * 0.22, cy - h, cx + w / 2, cy - h * 0.85, cx + w / 2, cy);
    ctx.quadraticCurveTo(cx, cy + 4, cx - w / 2, cy);
    ctx.fill();
  }

  if (black) {
    ctx.fillStyle = "#ffe9a8";
    const tw = 0.6 + 0.4 * Math.sin(nowSec * 5 + r.lane);
    ctx.globalAlpha = tw;
    star(ctx, cx - 10, cy - h * 0.45, 4);
    star(ctx, cx + 12, cy - h * 0.62, 3);
    ctx.globalAlpha = 1;
  }

  // highlight
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.ellipse(cx - w * 0.2, cy - h * 0.72, 6, 3.4, -0.5, 0, Math.PI * 2);
  ctx.fill();

  // face (looking right, direction of travel) — expression by 士氣狀態:
  // 好調/絕佳眼神發亮嘴角上揚, 不調冒汗滴, 絕不佳臉色發暗.
  const guts = raceSec < r.gutsUntil;
  const eyeColor = guts ? "#ff2a2a" : black ? "#ffd166" : "#263238";
  ctx.fillStyle = eyeColor;
  const eyeY = cy - h * 0.48;
  if ((mood === "poor" || mood === "awful") && !guts) {
    ctx.strokeStyle = eyeColor;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx + 2, eyeY - 1);
    ctx.quadraticCurveTo(cx + 5, eyeY + 2.4, cx + 8, eyeY - 1);
    ctx.moveTo(cx + 11, eyeY - 1);
    ctx.quadraticCurveTo(cx + 14, eyeY + 2.4, cx + 17, eyeY - 1);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(cx + 5, eyeY, 2.4, 3.6, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 14, eyeY, 2.4, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    if (mood === "good" || mood === "peak") {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cx + 5.8, eyeY - 1.4, 1.25, 0, Math.PI * 2);
      ctx.arc(cx + 14.8, eyeY - 1.4, 1.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (mood === "poor" && !r.finished) {
    // 💧 sweat drops flying off
    ctx.fillStyle = "rgba(79,195,247,0.95)";
    for (let i = 0; i < 3; i++) {
      const dx = cx - 8 - ((nowSec * 46 + i * 13 + r.lane * 7) % 18);
      const dy = cy - h * 0.85 + ((nowSec * 30 + i * 9) % 14);
      ctx.beginPath();
      ctx.ellipse(dx, dy, 2, 3, 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (guts) {
    ctx.strokeStyle = "#ff2a2a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx + 1, eyeY - 7);
    ctx.lineTo(cx + 9, eyeY - 4);
    ctx.moveTo(cx + 18, eyeY - 7);
    ctx.lineTo(cx + 10, eyeY - 4);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(255,157,180,0.8)";
  ctx.beginPath();
  ctx.ellipse(cx + 17, cy - h * 0.32, 4, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = eyeColor;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  if (r.exhausted || mood === "awful" || mood === "poor")
    ctx.arc(cx + 10, cy - h * 0.16, 3, Math.PI * 1.15, Math.PI * 1.85);
  else if (mood === "peak" || mood === "good")
    ctx.arc(cx + 10, cy - h * 0.4, 4.2, Math.PI * 0.1, Math.PI * 0.9);
  else ctx.arc(cx + 10, cy - h * 0.34, 3.4, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();

  // name + stamina bar + emote
  const barW = 44;
  const barX = cx - barW / 2;
  const barY = cy - h - 17;
  ctx.font = `800 11px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillStyle = r.isPlayer ? "#c2185b" : "#23402e";
  const label = `${r.condition.icon} ${r.isPlayer ? "▼ " : ""}${r.name}`;
  ctx.fillText(label, cx, barY - 3);
  ctx.fillStyle = "rgba(38,50,56,0.35)";
  roundRect(ctx, barX, barY, barW, 5, 2.5);
  ctx.fill();
  const ratio = Math.max(0, r.stamina / r.staminaMax);
  ctx.fillStyle = ratio > 0.45 ? "#37d67a" : ratio > 0.18 ? "#ffb020" : "#ff5252";
  if (ratio > 0) {
    roundRect(ctx, barX, barY, Math.max(5, barW * ratio), 5, 2.5);
    ctx.fill();
  }
  if (r.emote) {
    const wide = r.emote.length > 2; // 💡🔥 戰術覺醒
    ctx.font = wide ? "13px system-ui" : "15px system-ui";
    const bob = Math.sin(nowSec * 6 + r.lane * 2) * 2;
    ctx.fillText(r.emote, cx + (wide ? 32 : 26), barY - 2 + bob);
  }
  if (r.finished) {
    ctx.font = "800 13px system-ui, sans-serif";
    ctx.fillStyle = "#b8860b";
    ctx.fillText(`${r.rank} 名`, cx, barY - 18);
  }
}

function cloud(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 1.5, r * 0.62, 0, 0, Math.PI * 2);
  ctx.ellipse(cx - r * 0.7, cy + 3, r * 0.9, r * 0.5, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + r * 0.7, cy + 3, r, r * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();
}

function zoneLabel(ctx: CanvasRenderingContext2D, cx: number, y: number, text: string) {
  ctx.font = "800 12px system-ui, sans-serif";
  const w = ctx.measureText(text).width + 18;
  ctx.fillStyle = "rgba(255,253,244,0.88)";
  roundRect(ctx, cx - w / 2, y - 13, w, 22, 11);
  ctx.fill();
  ctx.fillStyle = "#5a4326";
  ctx.textAlign = "center";
  ctx.fillText(text, cx, y + 2);
}

function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx, cy, cx + r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + r);
  ctx.quadraticCurveTo(cx, cy, cx - r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - r);
  ctx.fill();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
