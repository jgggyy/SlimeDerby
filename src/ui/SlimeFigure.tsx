import { cmyColor, cmyShade, isBlack, isWhite, type MoraleTierKey } from "./slimeLib";

interface Props {
  c: number;
  m: number;
  y: number;
  size?: number;
  glassFoot?: boolean;
  /** 士氣狀態表情: peak 金光輕快 / good 眼神發亮 / poor 冒汗晃動 /
   *  awful 臉色發暗攤平. Normal/undefined = default face. */
  mood?: MoraleTierKey;
  /** 0..1 squash amount for hop animation handled by parent CSS by default */
  className?: string;
  style?: React.CSSProperties;
}

/** Jelly slime rendered from its CMY genes: translucent body, highlight, face. */
export function SlimeFigure({ c, m, y, size = 72, glassFoot, mood, className, style }: Props) {
  const black = isBlack({ c, m, y });
  const white = isWhite({ c, m, y });
  const body = black ? "#23233a" : cmyColor(c, m, y, 0.92);
  const rim = black ? "#4a3aff" : cmyShade(c, m, y, 0.9);
  const uid = `${c}-${m}-${y}-${size}-${mood ?? "normal"}`;
  const moodClass =
    mood === "peak"
      ? "morale-peak"
      : mood === "good"
        ? "morale-good"
        : mood === "poor"
          ? "morale-poor"
          : mood === "awful"
            ? "morale-awful"
            : undefined;
  return (
    <svg
      width={size}
      height={size * 0.86}
      viewBox="0 0 100 86"
      className={[className, moodClass].filter(Boolean).join(" ") || undefined}
      style={style}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`jelly-${uid}`} cx="35%" cy="28%" r="80%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity={white ? 0.95 : 0.55} />
          <stop offset="38%" stopColor={body} stopOpacity="0.95" />
          <stop offset="100%" stopColor={rim} stopOpacity="1" />
        </radialGradient>
      </defs>
      {/* ground shadow */}
      <ellipse cx="50" cy="80" rx="34" ry="5" fill="#1d4d2b" opacity="0.18" />
      {/* dome body */}
      <path
        d="M14 78 C10 52 22 20 50 16 C78 20 90 52 86 78 C70 84 30 84 14 78 Z"
        fill={`url(#jelly-${uid})`}
        stroke={rim}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {/* inner core */}
      <ellipse cx="50" cy="62" rx="15" ry="10" fill="#ffffff" opacity={black ? 0.14 : 0.35} />
      {/* jelly highlight */}
      <ellipse cx="34" cy="34" rx="11" ry="6.5" fill="#ffffff" opacity="0.85" transform="rotate(-24 34 34)" />
      <circle cx="66" cy="27" r="3" fill="#ffffff" opacity="0.7" />
      {mood === "peak" && (
        <g fill="#f5b301">
          <path d="M16 30 l2 4.6 4.6 2 -4.6 2 -2 4.6 -2 -4.6 -4.6 -2 4.6 -2 Z" />
          <path d="M84 24 l1.6 3.8 3.8 1.6 -3.8 1.6 -1.6 3.8 -1.6 -3.8 -3.8 -1.6 3.8 -1.6 Z" />
          <circle cx="78" cy="44" r="2" />
          <circle cx="22" cy="48" r="1.7" />
        </g>
      )}
      {mood === "poor" && (
        <g fill="#4fc3f7" opacity="0.95">
          <path d="M18 34 q4 6 0 9 q-4 -3 0 -9 Z" />
          <path d="M82 30 q4 6 0 9 q-4 -3 0 -9 Z" />
          <path d="M74 16 q3.4 5 0 7.6 q-3.4 -2.6 0 -7.6 Z" />
        </g>
      )}
      {mood === "awful" && (
        <path
          d="M14 78 C10 52 22 20 50 16 C78 20 90 52 86 78 C70 84 30 84 14 78 Z"
          fill="#263238"
          opacity="0.38"
        />
      )}
      {black && (
        <g fill="#ffe9a8">
          <path d="M28 52 l1.8 4.2 4.2 1.8 -4.2 1.8 -1.8 4.2 -1.8 -4.2 -4.2 -1.8 4.2 -1.8 Z" />
          <path d="M72 46 l1.4 3.4 3.4 1.4 -3.4 1.4 -1.4 3.4 -1.4 -3.4 -3.4 -1.4 3.4 -1.4 Z" />
          <circle cx="58" cy="66" r="1.8" />
          <circle cx="40" cy="70" r="1.4" />
        </g>
      )}
      {/* cheeks */}
      <ellipse cx="31" cy="58" rx="6" ry="3.6" fill="#ff9db4" opacity="0.75" />
      <ellipse cx="69" cy="58" rx="6" ry="3.6" fill="#ff9db4" opacity="0.75" />
      {/* eyes — bright & sparkling when 好調/絕佳, droopy when 不調/絕不佳 */}
      {mood === "awful" || mood === "poor" ? (
        <g stroke={black ? "#ffd166" : "#263238"} strokeWidth="2.4" strokeLinecap="round" fill="none">
          <path d="M36 51 Q40 54 44 51" />
          <path d="M56 51 Q60 54 64 51" />
        </g>
      ) : (
        <>
          <ellipse cx="40" cy="50" rx="3.4" ry={mood === "peak" || mood === "good" ? 5.6 : 5} fill={black ? "#ffd166" : "#263238"} />
          <ellipse cx="60" cy="50" rx="3.4" ry={mood === "peak" || mood === "good" ? 5.6 : 5} fill={black ? "#ffd166" : "#263238"} />
          <circle cx="41.2" cy="48" r={mood === "peak" || mood === "good" ? 1.9 : 1.3} fill="#ffffff" />
          <circle cx="61.2" cy="48" r={mood === "peak" || mood === "good" ? 1.9 : 1.3} fill="#ffffff" />
          {(mood === "peak" || mood === "good") && (
            <>
              <circle cx="38.6" cy="52.4" r="1" fill="#ffffff" />
              <circle cx="58.6" cy="52.4" r="1" fill="#ffffff" />
            </>
          )}
        </>
      )}
      {/* mouth — upturned when 好調/絕佳, flat/down when 不調/絕不佳 */}
      <path
        d={
          mood === "peak"
            ? "M44 58 Q50 66 56 58"
            : mood === "good"
              ? "M45 58.5 Q50 64 55 58.5"
              : mood === "poor"
                ? "M46 61 Q50 58.5 54 61"
                : mood === "awful"
                  ? "M45 62 Q50 58 55 62"
                  : "M46 59 Q50 63 54 59"
        }
        fill="none"
        stroke={black ? "#ffd166" : "#263238"}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {glassFoot && (
        <g stroke="#7fb6c9" strokeWidth="1.6" strokeLinecap="round" opacity="0.95">
          <path d="M74 74 l6 -5 M77 76 l5 -8 M71 72 l8 -2" fill="none" />
        </g>
      )}
    </svg>
  );
}
