/**
 * Shared SVG icons for dashboard widgets (4-zone layout).
 * All icons: 96x96 rendered, viewBox 0 0 56 56, className="text-illu", currentColor.
 *
 * Each icon uses useId() to generate unique gradient IDs, avoiding
 * cross-instance bleeding when multiple SVGs share the same page.
 */
import { useId } from "react";
import { WashingMachine } from "lucide-react";

// ============================================================
// Light bulb icon — on/off state with filament + rays
// ============================================================

export function LightBulbIcon({ on }: { on: boolean }) {
  const id = useId();
  const glassGrad = `bulb-glass-${id}`;
  const baseGrad = `bulb-base-${id}`;

  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      <defs>
        <linearGradient id={glassGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={on ? 0.4 : 0.08} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={on ? 0.2 : 0.04} />
        </linearGradient>
        <linearGradient id={baseGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.2" />
        </linearGradient>
      </defs>

      {on && <circle cx="28" cy="20" r="18" fill="currentColor" opacity="0.08" />}

      <path
        d="M28 4C21.4 4 16 9.4 16 16c0 4.2 2.1 7.9 5.3 10.1L22 28.5v4a2 2 0 002 2h8a2 2 0 002-2v-4l.7-2.4C37.9 23.9 40 20.2 40 16c0-6.6-5.4-12-12-12z"
        fill={`url(#${glassGrad})`}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity={on ? 0.6 : 0.3}
      />

      <path
        d="M22 11c1.5-2.5 3.8-4.5 6-4.5.8 0 .6.4-.2.8-2 1.2-4 3.5-5 6.5-.3.8-.8.5-.8-2.8z"
        fill="currentColor"
        opacity={on ? 0.2 : 0.08}
      />

      {on && (
        <>
          <path
            d="M25 18c0-1.8 1.5-3.2 3-3.2s3 1.4 3 3.2"
            stroke="currentColor"
            strokeWidth="0.8"
            strokeOpacity="0.45"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M25.5 20.5c0-1.2 1.2-2.2 2.5-2.2s2.5 1 2.5 2.2"
            stroke="currentColor"
            strokeWidth="0.7"
            strokeOpacity="0.3"
            fill="none"
            strokeLinecap="round"
          />
        </>
      )}

      <rect x="22" y="34.5" width="12" height="2.5" rx="1" fill={`url(#${baseGrad})`} />
      <rect x="23" y="38" width="10" height="2" rx="0.8" fill={`url(#${baseGrad})`} opacity="0.8" />
      <rect x="24" y="41" width="8" height="2" rx="1" fill={`url(#${baseGrad})`} opacity="0.6" />

      {on && (
        <g stroke="currentColor" strokeLinecap="round" strokeOpacity="0.3">
          <line x1="28" y1="0" x2="28" y2="2.5" strokeWidth="1.2" />
          <line x1="7" y1="16" x2="9.5" y2="16" strokeWidth="1.2" />
          <line x1="46.5" y1="16" x2="49" y2="16" strokeWidth="1.2" />
          <line x1="12.5" y1="6" x2="14.5" y2="8" strokeWidth="1" strokeOpacity="0.2" />
          <line x1="43.5" y1="6" x2="41.5" y2="8" strokeWidth="1" strokeOpacity="0.2" />
        </g>
      )}
    </svg>
  );
}

// ============================================================
// Shutter icon — 5 levels (0%, 25%, 50%, 75%, 100%)
// ============================================================

/**
 * Spec 135 — water heater (chauffe-eau / cumulus). A wall tank with cold-in /
 * hot-out pipes and a water gauge. `on` (heating): amber (`text-active`) with a
 * warm glow and rising heat waves; off: neutral primary stroke.
 */
export function WaterHeaterIcon({ on }: { on: boolean }) {
  const id = useId();
  const bodyGrad = `wh-body-${id}`;
  const waterGrad = `wh-water-${id}`;

  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      <defs>
        <linearGradient id={bodyGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={on ? 0.22 : 0.1} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={on ? 0.12 : 0.05} />
        </linearGradient>
        <linearGradient id={waterGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={on ? 0.45 : 0.22} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={on ? 0.28 : 0.12} />
        </linearGradient>
      </defs>

      {on && <ellipse cx="28" cy="29" rx="20" ry="22" fill="currentColor" opacity="0.07" />}

      {/* Cold-in / hot-out pipes */}
      <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.55">
        <path d="M22 9V5.5a2 2 0 012-2h1" fill="none" />
        <path d="M34 9V5.5a2 2 0 00-2-2h-1" fill="none" />
      </g>

      {/* Tank body */}
      <rect
        x="16"
        y="9"
        width="24"
        height="39"
        rx="10"
        fill={`url(#${bodyGrad})`}
        stroke="currentColor"
        strokeWidth="1.4"
        strokeOpacity={on ? 0.65 : 0.4}
      />

      {/* Water fill (lower ~55%) */}
      <path d="M16 27v11a10 10 0 0010 10h4a10 10 0 0010-10V27z" fill={`url(#${waterGrad})`} />

      {/* Heat waves (on) or gauge marks (off) */}
      {on ? (
        <g
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeOpacity="0.6"
          fill="none"
        >
          <path d="M24 36c0-2 2-2 2-4s-2-2-2-4" />
          <path d="M28 37c0-2 2-2 2-4s-2-2-2-4" />
          <path d="M32 36c0-2 2-2 2-4s-2-2-2-4" />
        </g>
      ) : (
        <g stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeOpacity="0.3">
          <line x1="34.5" y1="16" x2="34.5" y2="18" />
          <line x1="34.5" y1="21" x2="34.5" y2="23" />
        </g>
      )}

      {/* Thermostat / status dot */}
      <circle cx="28" cy="20" r="2" fill="currentColor" opacity={on ? 0.8 : 0.4} />
    </svg>
  );
}

export function ShutterWidgetIcon({ level }: { level: number | null }) {
  const id = useId();
  const slatGradId = `shutter-slat-${id}`;
  const glassId = `shutter-glass-${id}`;

  const slatCount =
    level === null
      ? 7
      : level === 0
        ? 7
        : level === 25
          ? 5
          : level === 50
            ? 4
            : level === 75
              ? 2
              : 1;

  const winX = 4;
  const winY = 10;
  const winW = 48;
  const winH = 42;
  const slatX = winX + 2;
  const slatW = winW - 4;
  const slatH = 4.5;
  const slatGap = 1;
  const slatStartY = winY + 2;
  const slatTotalH = slatCount * (slatH + slatGap);

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={slatGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.65" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.45" />
        </linearGradient>
        <linearGradient id={glassId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.04" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.08" />
        </linearGradient>
      </defs>

      <rect
        x={winX}
        y={winY - 5}
        width={winW}
        height="6"
        rx="3"
        fill="currentColor"
        opacity="0.2"
      />

      <rect
        x={winX}
        y={winY}
        width={winW}
        height={winH}
        rx="2"
        stroke="currentColor"
        strokeWidth="1.2"
        fill={`url(#${glassId})`}
      />

      <line
        x1="28"
        y1={winY + 1}
        x2="28"
        y2={winY + winH - 1}
        stroke="currentColor"
        strokeWidth="0.6"
        opacity="0.1"
      />
      <line
        x1={winX + 1}
        y1={winY + winH / 2}
        x2={winX + winW - 1}
        y2={winY + winH / 2}
        stroke="currentColor"
        strokeWidth="0.6"
        opacity="0.1"
      />

      {Array.from({ length: slatCount }).map((_, i) => (
        <rect
          key={i}
          x={slatX}
          y={slatStartY + i * (slatH + slatGap)}
          width={slatW}
          height={slatH}
          rx="1"
          fill={`url(#${slatGradId})`}
        />
      ))}

      {slatCount > 0 && (
        <rect
          x={slatX}
          y={slatStartY + slatTotalH - slatH - slatGap}
          width={slatW}
          height={slatH + 1}
          rx="1.5"
          fill="currentColor"
          opacity="0.55"
        />
      )}
    </svg>
  );
}

// ============================================================
// Awning icon — open/closed states with the Sowel V3 visual
// (window + cassette + striped trapezoidal canopy with scallops).
// Mirrors ShutterWidgetIcon dimensions (viewBox 56, 120px display).
// Uses fixed Sowel palette colors (primary + primary-light) — does not
// inherit currentColor; the shape itself conveys deployed vs retracted.
// ============================================================

export function AwningWidgetIcon({ deployed }: { deployed: boolean }) {
  const id = useId();
  const darkGradId = `awning-dark-${id}`;
  const lightGradId = `awning-light-${id}`;
  const cassetteGradId = `awning-cass-${id}`;
  const glassId = `awning-glass-${id}`;

  const winX = 4,
    winY = 10,
    winW = 48,
    winH = 42;

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none">
      <defs>
        <linearGradient id={darkGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--illu-ink)" stopOpacity="1" />
          <stop offset="100%" stopColor="var(--illu-ink)" stopOpacity="0.82" />
        </linearGradient>
        <linearGradient id={lightGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--illu-fill)" stopOpacity="1" />
          <stop offset="100%" stopColor="var(--illu-fill-2)" stopOpacity="1" />
        </linearGradient>
        <linearGradient id={cassetteGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--illu-ink)" stopOpacity="1" />
          <stop offset="100%" stopColor="var(--illu-ink-2)" stopOpacity="1" />
        </linearGradient>
        <linearGradient id={glassId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--illu-ink)" stopOpacity="0.04" />
          <stop offset="100%" stopColor="var(--illu-ink)" stopOpacity="0.1" />
        </linearGradient>
      </defs>

      {/* Window — backdrop, drawn first so cassette + canopy overlay it */}
      <rect
        x={winX}
        y={winY}
        width={winW}
        height={winH}
        rx="2"
        stroke="var(--illu-ink)"
        strokeWidth="1.2"
        fill={`url(#${glassId})`}
      />

      {deployed ? (
        <>
          {/*
            10 trapezoidal stripes — perspective: top edge x=4..52 (narrower),
            bottom edge x=1..55 (wider). Scalloped bottom (arc r=2.7).
            Alternating dark blue / primary-light fills.
          */}
          <g stroke="none">
            <path
              d="M 4    9 L 8.8  9 L 6.4  22 A 2.7 2.7 0 0 1 1    22 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 8.8  9 L 13.6 9 L 11.8 22 A 2.7 2.7 0 0 1 6.4  22 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 13.6 9 L 18.4 9 L 17.2 22 A 2.7 2.7 0 0 1 11.8 22 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 18.4 9 L 23.2 9 L 22.6 22 A 2.7 2.7 0 0 1 17.2 22 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 23.2 9 L 28   9 L 28   22 A 2.7 2.7 0 0 1 22.6 22 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 28   9 L 32.8 9 L 33.4 22 A 2.7 2.7 0 0 1 28   22 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 32.8 9 L 37.6 9 L 38.8 22 A 2.7 2.7 0 0 1 33.4 22 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 37.6 9 L 42.4 9 L 44.2 22 A 2.7 2.7 0 0 1 38.8 22 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 42.4 9 L 47.2 9 L 49.6 22 A 2.7 2.7 0 0 1 44.2 22 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 47.2 9 L 52   9 L 55   22 A 2.7 2.7 0 0 1 49.6 22 Z"
              fill={`url(#${lightGradId})`}
            />
          </g>

          {/* Cassette — mounting bar above the canopy */}
          <rect x="3" y="4" width="50" height="5" rx="1.2" fill={`url(#${cassetteGradId})`} />
        </>
      ) : (
        <>
          {/* Small retracted fringe — 8 alternating scallops just below the cassette */}
          <g stroke="none">
            <path
              d="M 4  13 L 10 13 L 10 13.5 A 3 3 0 0 1 4  13.5 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 10 13 L 16 13 L 16 13.5 A 3 3 0 0 1 10 13.5 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 16 13 L 22 13 L 22 13.5 A 3 3 0 0 1 16 13.5 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 22 13 L 28 13 L 28 13.5 A 3 3 0 0 1 22 13.5 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 28 13 L 34 13 L 34 13.5 A 3 3 0 0 1 28 13.5 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 34 13 L 40 13 L 40 13.5 A 3 3 0 0 1 34 13.5 Z"
              fill={`url(#${lightGradId})`}
            />
            <path
              d="M 40 13 L 46 13 L 46 13.5 A 3 3 0 0 1 40 13.5 Z"
              fill={`url(#${darkGradId})`}
            />
            <path
              d="M 46 13 L 52 13 L 52 13.5 A 3 3 0 0 1 46 13.5 Z"
              fill={`url(#${lightGradId})`}
            />
          </g>

          {/* Cassette — rolled-up box covering the top of the window */}
          <rect x="3" y="7" width="50" height="6" rx="1.5" fill={`url(#${cassetteGradId})`} />
        </>
      )}
    </svg>
  );
}

// ============================================================
// Thermometer icon — for thermostat / heating widgets
// ============================================================

export function ThermometerIcon({ warm, level }: { warm: boolean; level?: number }) {
  const id = useId();
  const tubeGrad = `thermo-tube-${id}`;
  const fillGrad = `thermo-fill-${id}`;
  const clipId = `thermo-clip-${id}`;

  // Geometry: narrow tube + bulb with explicit center
  const cx = 28;
  const tubeHW = 3.5; // tube half-width
  const tubeTop = 6;
  const bulbCy = 42; // explicit bulb center
  const bulbR = 9;

  // Junction Y: where tube sides meet the bulb circle
  const junctionY = (hw: number, r: number) => bulbCy - Math.sqrt(r * r - hw * hw);

  // Outer path
  const oL = cx - tubeHW;
  const oR = cx + tubeHW;
  const oJy = junctionY(tubeHW, bulbR);
  const outlinePath = [
    `M${oL} ${tubeTop + tubeHW}`,
    `A${tubeHW} ${tubeHW} 0 0 1 ${oR} ${tubeTop + tubeHW}`,
    `L${oR} ${oJy}`,
    `A${bulbR} ${bulbR} 0 1 1 ${oL} ${oJy}`,
    `Z`,
  ].join(" ");

  // Inner path (inset) — concentric with same bulb center
  const inset = 1.5;
  const iHW = tubeHW - inset;
  const iR2 = bulbR - inset;
  const iL = cx - iHW;
  const iR = cx + iHW;
  const iTop = tubeTop + inset;
  const iJy = junctionY(iHW, iR2);
  const innerPath = [
    `M${iL} ${iTop + iHW}`,
    `A${iHW} ${iHW} 0 0 1 ${iR} ${iTop + iHW}`,
    `L${iR} ${iJy}`,
    `A${iR2} ${iR2} 0 1 1 ${iL} ${iJy}`,
    `Z`,
  ].join(" ");

  // Mercury level
  const clampedLevel = level != null ? Math.max(0, Math.min(1, level)) : warm ? 0.6 : 0.3;
  const fillTop = iJy - clampedLevel * (iJy - iTop - 2);

  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={warm ? "text-heat" : "text-illu"}
    >
      <defs>
        <linearGradient id={tubeGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.06" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.12" />
        </linearGradient>
        <linearGradient id={fillGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={warm ? 0.45 : 0.2} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={warm ? 0.7 : 0.4} />
        </linearGradient>
        {/* Clip mercury to the inset interior — gap between fill and outline */}
        <clipPath id={clipId}>
          <path d={innerPath} />
        </clipPath>
      </defs>

      {/* Glass outline */}
      <path
        d={outlinePath}
        fill={`url(#${tubeGrad})`}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.3"
      />

      {/* Mercury: a full-width rect clipped to the outline — fills tube + bulb cleanly */}
      <rect
        x="0"
        y={fillTop}
        width="56"
        height={56 - fillTop}
        fill={`url(#${fillGrad})`}
        clipPath={`url(#${clipId})`}
      />

      {/* Tick marks */}
      <g stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.15">
        <line x1={oR + 2} y1="14" x2={oR + 5} y2="14" />
        <line x1={oR + 2} y1="20" x2={oR + 5} y2="20" />
        <line x1={oR + 2} y1="26" x2={oR + 5} y2="26" />
        <line x1={oR + 2} y1="32" x2={oR + 5} y2="32" />
      </g>
    </svg>
  );
}

// ============================================================
// Multi-sensor icon — boîtier capteur avec ondes (default sensor)
// ============================================================

export function MultiSensorIcon() {
  const id = useId();
  const bodyGrad = `msensor-body-${id}`;

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={bodyGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      {/* Sensor box body */}
      <rect
        x="14"
        y="14"
        width="28"
        height="28"
        rx="6"
        fill={`url(#${bodyGrad})`}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.25"
      />

      {/* Sensor eye / lens */}
      <circle
        cx="28"
        cy="28"
        r="6"
        fill="currentColor"
        opacity="0.08"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.2"
      />
      <circle cx="28" cy="28" r="2.5" fill="currentColor" opacity="0.25" />

      {/* Signal waves (top-right) */}
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          d={`M${38 + i * 4} ${8 - i * 2} Q${42 + i * 4} ${14 - i} ${38 + i * 4} ${20 - i * 2}`}
          stroke="currentColor"
          strokeWidth="1"
          strokeOpacity={0.25 - i * 0.06}
          fill="none"
          strokeLinecap="round"
        />
      ))}

      {/* LED indicator dot */}
      <circle cx="20" cy="20" r="1.5" fill="currentColor" opacity="0.3" />
    </svg>
  );
}

// ============================================================
// Humidity sensor icon — goutte d'eau
// ============================================================

export function HumiditySensorIcon() {
  const id = useId();
  const dropGrad = `humidity-drop-${id}`;

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={dropGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.1" />
          <stop offset="60%" stopColor="currentColor" stopOpacity="0.25" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.4" />
        </linearGradient>
      </defs>

      {/* Water drop */}
      <path
        d="M28 6 Q28 6 18 26 A12 12 0 0 0 38 26 Q28 6 28 6 Z"
        fill={`url(#${dropGrad})`}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.3"
      />

      {/* Fill level line */}
      <path
        d="M20 30 Q24 28 28 30 Q32 32 36 30"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.2"
        fill="none"
      />

      {/* Shine */}
      <path
        d="M23 20 Q24 16 26 14"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.15"
        fill="none"
        strokeLinecap="round"
      />

      {/* Percentage hint — small drops */}
      <circle cx="22" cy="44" r="2" fill="currentColor" opacity="0.12" />
      <circle cx="28" cy="46" r="1.5" fill="currentColor" opacity="0.1" />
      <circle cx="34" cy="44" r="2" fill="currentColor" opacity="0.12" />
    </svg>
  );
}

// ============================================================
// Luminosity sensor icon — soleil avec rayons
// ============================================================

export function LuminositySensorIcon() {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Sun body */}
      <circle
        cx="28"
        cy="28"
        r="10"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.3"
      />
      <circle cx="28" cy="28" r="5" fill="currentColor" opacity="0.2" />

      {/* Rays */}
      {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => {
        const rad = (angle * Math.PI) / 180;
        const x1 = 28 + Math.cos(rad) * 14;
        const y1 = 28 + Math.sin(rad) * 14;
        const x2 = 28 + Math.cos(rad) * 19;
        const y2 = 28 + Math.sin(rad) * 19;
        return (
          <line
            key={angle}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="currentColor"
            strokeWidth={angle % 90 === 0 ? "1.5" : "1"}
            strokeOpacity={angle % 90 === 0 ? 0.3 : 0.18}
            strokeLinecap="round"
          />
        );
      })}

      {/* Lux indicator — small arcs */}
      <path
        d="M10 46 Q14 42 18 46"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.15"
        fill="none"
      />
      <path
        d="M38 46 Q42 42 46 46"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.15"
        fill="none"
      />
    </svg>
  );
}

// ============================================================
// Water leak sensor icon — goutte tombant dans flaque
// ============================================================

export function WaterLeakSensorIcon() {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Falling drop */}
      <path d="M28 4 Q28 4 24 14 A5 5 0 0 0 32 14 Q28 4 28 4 Z" fill="currentColor" opacity="0.3" />

      {/* Splash drop */}
      <path
        d="M28 18 Q28 18 24 28 A5 5 0 0 0 32 28 Q28 18 28 18 Z"
        fill="currentColor"
        opacity="0.2"
      />

      {/* Puddle / water surface */}
      <ellipse
        cx="28"
        cy="40"
        rx="18"
        ry="4"
        fill="currentColor"
        opacity="0.1"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.2"
      />

      {/* Ripples */}
      <ellipse
        cx="28"
        cy="40"
        rx="8"
        ry="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.15"
      />
      <ellipse
        cx="28"
        cy="40"
        rx="14"
        ry="3"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.6"
        strokeOpacity="0.1"
      />

      {/* Warning splash lines */}
      <path
        d="M22 34 L20 30"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.15"
        strokeLinecap="round"
      />
      <path
        d="M34 34 L36 30"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.15"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ============================================================
// Smoke sensor icon — détecteur rond avec fumée
// ============================================================

export function SmokeSensorIcon() {
  const id = useId();
  const bodyGrad = `smoke-body-${id}`;

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={bodyGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.1" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.05" />
        </linearGradient>
      </defs>

      {/* Round detector body */}
      <circle
        cx="28"
        cy="32"
        r="16"
        fill={`url(#${bodyGrad})`}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.25"
      />

      {/* Inner ring */}
      <circle
        cx="28"
        cy="32"
        r="10"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.12"
      />

      {/* Slots/vents */}
      {[-20, -10, 0, 10, 20].map((offset) => (
        <line
          key={offset}
          x1={22 + offset * 0.1}
          y1={32 + offset * 0.3}
          x2={34 + offset * 0.1}
          y2={32 + offset * 0.3}
          stroke="currentColor"
          strokeWidth="0.6"
          strokeOpacity="0.1"
        />
      ))}

      {/* LED */}
      <circle cx="28" cy="38" r="1.5" fill="currentColor" opacity="0.25" />

      {/* Smoke wisps */}
      <path
        d="M20 16 Q22 12 20 8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.2"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M28 14 Q30 10 28 6"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.18"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M36 16 Q38 12 36 8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.15"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ============================================================
// CO2 sensor icon — nuage avec CO₂
// ============================================================

export function Co2SensorIcon() {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Cloud shape */}
      <path
        d="M14 32 A10 10 0 0 1 20 16 A12 12 0 0 1 40 16 A10 10 0 0 1 42 32 Z"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.25"
      />

      {/* CO₂ text */}
      <text
        x="28"
        y="28"
        textAnchor="middle"
        fill="currentColor"
        opacity="0.4"
        fontSize="9"
        fontWeight="600"
        fontFamily="sans-serif"
      >
        CO₂
      </text>

      {/* Measurement waves below */}
      <path
        d="M14 40 Q18 37 22 40 Q26 43 30 40 Q34 37 38 40 Q42 43 46 40"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.15"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M16 45 Q20 42 24 45 Q28 48 32 45 Q36 42 40 45"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.1"
        fill="none"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ============================================================
// Pressure sensor icon — baromètre cadran avec aiguille
// ============================================================

export function PressureSensorIcon() {
  const id = useId();
  const arcGrad = `pressure-arc-${id}`;

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={arcGrad} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.15" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.35" />
        </linearGradient>
      </defs>

      {/* Dial face */}
      <circle
        cx="28"
        cy="28"
        r="22"
        fill="currentColor"
        fillOpacity="0.04"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.2"
      />

      {/* Pressure arc (background) */}
      <path
        d="M10 38 A22 22 0 0 1 46 38"
        stroke="currentColor"
        strokeWidth="3"
        strokeOpacity="0.1"
        fill="none"
        strokeLinecap="round"
      />

      {/* Pressure arc (value — ~70%) */}
      <path
        d="M10 38 A22 22 0 0 1 40 14"
        stroke={`url(#${arcGrad})`}
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />

      {/* Tick marks */}
      {[150, 180, 210, 240, 270, 300, 330, 360, 390].map((angle) => {
        const rad = (angle * Math.PI) / 180;
        const x1 = 28 + Math.cos(rad) * 18;
        const y1 = 28 + Math.sin(rad) * 18;
        const x2 = 28 + Math.cos(rad) * 20;
        const y2 = 28 + Math.sin(rad) * 20;
        return (
          <line
            key={angle}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="currentColor"
            strokeWidth="0.8"
            strokeOpacity="0.15"
          />
        );
      })}

      {/* Needle (pointing ~70% = about 330°) */}
      <line
        x1="28"
        y1="28"
        x2="38"
        y2="16"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.4"
        strokeLinecap="round"
      />

      {/* Center pivot */}
      <circle cx="28" cy="28" r="2.5" fill="currentColor" opacity="0.25" />
      <circle cx="28" cy="28" r="1.2" fill="currentColor" opacity="0.4" />

      {/* hPa label */}
      <text
        x="28"
        y="42"
        textAnchor="middle"
        fill="currentColor"
        opacity="0.2"
        fontSize="6"
        fontFamily="sans-serif"
      >
        hPa
      </text>
    </svg>
  );
}

// ============================================================
// Gate icon — barrier/door for gate widgets
// ============================================================

export function GateWidgetIcon({ open }: { open: boolean }) {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Left pillar */}
      <rect
        x="4"
        y="10"
        width="6"
        height="36"
        rx="3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <circle
        cx="7"
        cy="10"
        r="3.5"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {/* Right pillar */}
      <rect
        x="46"
        y="10"
        width="6"
        height="36"
        rx="3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <circle
        cx="49"
        cy="10"
        r="3.5"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.5"
      />

      {open ? (
        <>
          {/* Left door (open — perspective) */}
          <path
            d="M10 16 L16 20 L16 40 L10 44"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.06"
          />
          <line
            x1="13"
            y1="18"
            x2="13"
            y2="42"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          {/* Right door (open — perspective) */}
          <path
            d="M46 16 L40 20 L40 40 L46 44"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.06"
          />
          <line
            x1="43"
            y1="18"
            x2="43"
            y2="42"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          {/* Left door */}
          <path
            d="M10 16 L27 16 L27 44 L10 44"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.04"
          />
          <line
            x1="15"
            y1="16"
            x2="15"
            y2="44"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.2"
            strokeLinecap="round"
          />
          <line
            x1="21"
            y1="16"
            x2="21"
            y2="44"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.2"
            strokeLinecap="round"
          />
          <line
            x1="10"
            y1="30"
            x2="27"
            y2="30"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          {/* Right door */}
          <path
            d="M29 16 L46 16 L46 44 L29 44"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.04"
          />
          <line
            x1="35"
            y1="16"
            x2="35"
            y2="44"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.2"
            strokeLinecap="round"
          />
          <line
            x1="41"
            y1="16"
            x2="41"
            y2="44"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.2"
            strokeLinecap="round"
          />
          <line
            x1="29"
            y1="30"
            x2="46"
            y2="30"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
        </>
      )}

      {/* Ground */}
      <line
        x1="2"
        y1="48"
        x2="54"
        y2="48"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.1"
      />
    </svg>
  );
}

// ============================================================
// Heater icon — radiator for heater/fil pilote widgets
// ============================================================

export function HeaterWidgetIcon({ comfort }: { comfort: boolean }) {
  const id = useId();
  const finGrad = `heater-fin-${id}`;

  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={comfort ? "text-heat" : "text-illu"}
    >
      <defs>
        <linearGradient id={finGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={comfort ? 0.4 : 0.15} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={comfort ? 0.25 : 0.08} />
        </linearGradient>
      </defs>

      <rect x="6" y="12" width="44" height="3" rx="1.5" fill="currentColor" opacity="0.25" />

      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <rect key={i} x={9 + i * 6} y="16" width="4" height="24" rx="1" fill={`url(#${finGrad})`} />
      ))}

      <rect x="6" y="41" width="44" height="3" rx="1.5" fill="currentColor" opacity="0.25" />

      <rect x="10" y="44" width="3" height="4" rx="0.5" fill="currentColor" opacity="0.2" />
      <rect x="43" y="44" width="3" height="4" rx="0.5" fill="currentColor" opacity="0.2" />

      {comfort && (
        <g stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeOpacity="0.25">
          <path d="M16 8 Q18 5 16 2" fill="none" />
          <path d="M28 8 Q30 5 28 2" fill="none" />
          <path d="M40 8 Q42 5 40 2" fill="none" />
        </g>
      )}
    </svg>
  );
}

// ============================================================
// Sliding gate icon — portail coulissant (rail + panel)
// ============================================================

export function SlidingGateIcon({ open }: { open: boolean }) {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Left pillar */}
      <rect
        x="3"
        y="10"
        width="5"
        height="34"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="currentColor"
        fillOpacity="0.08"
      />
      {/* Right pillar */}
      <rect
        x="48"
        y="10"
        width="5"
        height="34"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.8"
        fill="currentColor"
        fillOpacity="0.08"
      />
      {/* Rail */}
      <line
        x1="8"
        y1="44"
        x2="48"
        y2="44"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeOpacity="0.2"
      />

      {open ? (
        <>
          {/* Panel slid left */}
          <rect
            x="8"
            y="14"
            width="16"
            height="29"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.06"
          />
          <line
            x1="13"
            y1="16"
            x2="13"
            y2="41"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.15"
            strokeLinecap="round"
          />
          <line
            x1="18"
            y1="16"
            x2="18"
            y2="41"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.15"
            strokeLinecap="round"
          />
          {/* Arrow hint */}
          <path
            d="M32 28 L27 28 M29 25 L27 28 L29 31"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeOpacity="0.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          {/* Full panel closed */}
          <rect
            x="8"
            y="14"
            width="40"
            height="29"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.04"
          />
          {/* Vertical bars */}
          <line
            x1="14"
            y1="16"
            x2="14"
            y2="41"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="20"
            y1="16"
            x2="20"
            y2="41"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="26"
            y1="16"
            x2="26"
            y2="41"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="32"
            y1="16"
            x2="32"
            y2="41"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="38"
            y1="16"
            x2="38"
            y2="41"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="44"
            y1="16"
            x2="44"
            y2="41"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          {/* Horizontal bar */}
          <line
            x1="8"
            y1="28"
            x2="48"
            y2="28"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeOpacity="0.15"
            strokeLinecap="round"
          />
        </>
      )}

      {/* Ground */}
      <line
        x1="2"
        y1="48"
        x2="54"
        y2="48"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.1"
      />
    </svg>
  );
}

// ============================================================
// Window icon — fenêtre motorisée (spec 257)
// ============================================================

/** A window frame; open, its sash swings out from the top hinge. */
export function WindowIcon({ open }: { open: boolean }) {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Frame */}
      <rect
        x="10"
        y="8"
        width="36"
        height="40"
        rx="2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        fill="currentColor"
        fillOpacity="0.03"
      />
      {open ? (
        <>
          {/* Sash tilted out, hinged at the top */}
          <path
            d="M14 12 L42 12 L46 40 L10 40 Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <line
            x1="28"
            y1="12"
            x2="28"
            y2="40"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.3"
          />
          <line
            x1="12"
            y1="26"
            x2="44"
            y2="26"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.3"
          />
        </>
      ) : (
        <>
          {/* Sash shut in the frame: four panes */}
          <rect
            x="14"
            y="12"
            width="28"
            height="32"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.5"
            fill="currentColor"
            fillOpacity="0.08"
          />
          <line
            x1="28"
            y1="12"
            x2="28"
            y2="44"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeOpacity="0.5"
          />
          <line
            x1="14"
            y1="28"
            x2="42"
            y2="28"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeOpacity="0.5"
          />
        </>
      )}
    </svg>
  );
}

// ============================================================
// Garage door icon — porte de garage sectionnelle
// ============================================================

export function GarageDoorIcon({ open }: { open: boolean }) {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Roof */}
      <path
        d="M6 16 L28 6 L50 16"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* Walls */}
      <path
        d="M8 16 L8 48 L48 48 L48 16"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="currentColor"
        fillOpacity="0.03"
      />

      {open ? (
        <>
          {/* Door rolled up */}
          <rect
            x="13"
            y="19"
            width="30"
            height="7"
            rx="2"
            fill="currentColor"
            fillOpacity="0.1"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <line
            x1="13"
            y1="22.5"
            x2="43"
            y2="22.5"
            stroke="currentColor"
            strokeWidth="0.8"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          {/* Door closed */}
          <rect
            x="13"
            y="20"
            width="30"
            height="26"
            rx="2"
            fill="currentColor"
            fillOpacity="0.08"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Sections */}
          <line
            x1="13"
            y1="26.5"
            x2="43"
            y2="26.5"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="13"
            y1="33"
            x2="43"
            y2="33"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          <line
            x1="13"
            y1="39.5"
            x2="43"
            y2="39.5"
            stroke="currentColor"
            strokeWidth="1"
            strokeOpacity="0.18"
            strokeLinecap="round"
          />
          {/* Handle */}
          <line
            x1="26"
            y1="42"
            x2="30"
            y2="42"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeOpacity="0.3"
          />
        </>
      )}

      {/* Ground */}
      <line
        x1="4"
        y1="48"
        x2="52"
        y2="48"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.12"
      />
    </svg>
  );
}

// ============================================================
// Plug icon — prise connectée / wall socket. Recognizable European outlet:
// rounded-square faceplate + recessed socket ring + 2 pin holes.
// `on` lifts the opacities and adds a soft glow (text-active amber), `off`
// renders a quiet ocean-blue outline.
// ============================================================

export function PlugWidgetIcon({ on }: { on: boolean }) {
  return (
    <svg
      width="108"
      height="108"
      viewBox="0 0 24 24"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      {/* Glow when powered */}
      {on && <circle cx="12" cy="12" r="11" fill="currentColor" opacity="0.08" />}

      {/* Faceplate — rounded-square frame */}
      <path
        d="M2 12C2 7.28595 2 4.92893 3.46447 3.46447C4.92893 2 7.28595 2 12 2C16.714 2 19.0711 2 20.5355 3.46447C22 4.92893 22 7.28595 22 12C22 16.714 22 19.0711 20.5355 20.5355C19.0711 22 16.714 22 12 22C7.28595 22 4.92893 22 3.46447 20.5355C2 19.0711 2 16.714 2 12Z"
        fill="currentColor"
        fillOpacity={on ? 0.12 : 0.06}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity={on ? 0.55 : 0.3}
      />

      {/* Recessed socket ring */}
      <circle
        cx="12"
        cy="12"
        r="6"
        fill="currentColor"
        fillOpacity={on ? 0.1 : 0.04}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity={on ? 0.55 : 0.3}
      />

      {/* Pin holes */}
      <circle cx="10" cy="12" r="1" fill="currentColor" fillOpacity={on ? 0.9 : 0.55} />
      <circle cx="14" cy="12" r="1" fill="currentColor" fillOpacity={on ? 0.9 : 0.55} />
    </svg>
  );
}

// ============================================================
// Motion sensor icon — capteur de mouvement
// ============================================================

export function MotionSensorIcon({ active }: { active: boolean }) {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Person silhouette; motion is activity, not "on": primary in both states (spec 196) */}
      <circle cx="22" cy="14" r="4" fill="currentColor" opacity="0.25" />
      <path
        d="M22 18 L22 30 M16 23 L28 23 M22 30 L16 40 M22 30 L28 40"
        stroke="currentColor"
        strokeWidth="2"
        strokeOpacity="0.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Detection waves */}
      {[0, 1, 2].map((i) => (
        <path
          key={i}
          d={`M${34 + i * 5} ${16 + i * 2} Q${38 + i * 5} 28 ${34 + i * 5} ${40 - i * 2}`}
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity={active ? 0.35 - i * 0.08 : 0.12 - i * 0.03}
          fill="none"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

// ============================================================
// Contact sensor icon — capteur d'ouverture porte/fenêtre
// ============================================================

export function EnergyMeterIcon() {
  const id = useId();
  const bodyGrad = `energy-body-${id}`;
  const screenGrad = `energy-screen-${id}`;

  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={bodyGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id={screenGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.2" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.1" />
        </linearGradient>
      </defs>

      {/* Meter body */}
      <rect
        x="10"
        y="8"
        width="36"
        height="40"
        rx="4"
        fill={`url(#${bodyGrad})`}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.25"
      />

      {/* Display screen */}
      <rect
        x="14"
        y="13"
        width="28"
        height="14"
        rx="2"
        fill={`url(#${screenGrad})`}
        stroke="currentColor"
        strokeWidth="0.8"
        strokeOpacity="0.15"
      />

      {/* kWh digits hint */}
      <text
        x="28"
        y="24"
        textAnchor="middle"
        fill="currentColor"
        opacity="0.45"
        fontSize="8"
        fontWeight="700"
        fontFamily="monospace"
      >
        kWh
      </text>

      {/* Lightning bolt */}
      <path
        d="M25 32 L29 32 L27 37 L31 37 L24 46 L26 40 L23 40 Z"
        fill="currentColor"
        opacity="0.35"
      />
    </svg>
  );
}

// ============================================================
// Pool filter pump (Design F) — tank + manometer + junction box
// ============================================================

export function PoolPumpIcon({ on }: { on: boolean }) {
  // Single static SVG — same geometry in both states. Stroke reflects state
  // (blue ON, muted grey OFF). Filled shapes use low-alpha currentColor tints
  // so the icon reads cleanly on both light and dark cards; the dial, the
  // filter and the junction box sit on a card-coloured underlay so the pipes
  // drawn before them stop at their edge instead of showing through (#1434).
  // Water inside the pipes and the tank is rendered only when ON, via the
  // same currentColor, so it stays on-theme.
  const pipeWaterOpacity = on ? 0.35 : 0;
  const tankWaterExtra = on ? 0.08 : 0;
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-illu" : "text-text-tertiary"}
    >
      {/* PIPES — single continuous outline with smoothed joints. Inner
       * "water" core uses the same currentColor at higher opacity when ON,
       * invisible when OFF (hollow-pipe look). */}
      {(() => {
        const d = "M14 16 L14 11 L42 11 L42 20 " + "M42 36 L42 49 L3 49 " + "M14 45 L14 49";
        return (
          <>
            <path
              d={d}
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <path
              d={d}
              stroke="currentColor"
              strokeOpacity={pipeWaterOpacity}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </>
        );
      })()}

      {/* MANOMETER — a dial sitting on the pipe. Its card-coloured face hides the
       * pipe behind it; read through, the pipe and the needle made a « no
       * entry » sign (#1434). Short needle and three ticks read as a gauge. */}
      <circle
        cx="28"
        cy="11"
        r="5.5"
        stroke="currentColor"
        strokeWidth="1.6"
        style={{ fill: "var(--color-surface)" }}
      />
      <circle cx="28" cy="11" r="5.5" fill="currentColor" fillOpacity="0.04" />
      <line
        x1="24.8"
        y1="13.6"
        x2="25.6"
        y2="12.9"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.6"
      />
      <line
        x1="28"
        y1="7.3"
        x2="28"
        y2="8.3"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.6"
      />
      <line
        x1="31.2"
        y1="13.6"
        x2="30.4"
        y2="12.9"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.6"
      />
      <line
        x1="28"
        y1="11"
        x2="30"
        y2="8.6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="28" cy="11" r="0.9" fill="currentColor" />

      {/* TANK (3-stages) — subtle currentColor tints throughout; the lower
       * body gets extra opacity when ON to hint at a filled reservoir. */}
      <path
        d="M8 16 Q8 14 10 14 L18 14 Q20 14 20 16 L20 18 L8 18 Z"
        style={{ fill: "var(--color-surface)" }}
      />
      <path
        d="M8 16 Q8 14 10 14 L18 14 Q20 14 20 16 L20 18 L8 18 Z"
        stroke="currentColor"
        strokeWidth="1.5"
        fill="currentColor"
        fillOpacity="0.04"
        strokeLinejoin="round"
      />
      <path
        d="M8 18 Q5 21 5 25 L5 28 L23 28 L23 25 Q23 21 20 18 Z"
        style={{ fill: "var(--color-surface)" }}
      />
      <path
        d="M8 18 Q5 21 5 25 L5 28 L23 28 L23 25 Q23 21 20 18 Z"
        stroke="currentColor"
        strokeWidth="1.5"
        fill="currentColor"
        fillOpacity="0.04"
        strokeLinejoin="round"
      />
      <rect x="4" y="28" width="20" height="3" rx="0.5" style={{ fill: "var(--color-surface)" }} />
      <rect
        x="4"
        y="28"
        width="20"
        height="3"
        rx="0.5"
        stroke="currentColor"
        strokeWidth="1.5"
        fill="currentColor"
        fillOpacity="0.06"
      />
      <path
        d="M5 31 L5 41 Q5 45 10 45 L18 45 Q23 45 23 41 L23 31 Z"
        style={{ fill: "var(--color-surface)" }}
      />
      <path
        d="M5 31 L5 41 Q5 45 10 45 L18 45 Q23 45 23 41 L23 31 Z"
        stroke="currentColor"
        strokeWidth="1.5"
        fill="currentColor"
        fillOpacity={0.04 + tankWaterExtra}
        strokeLinejoin="round"
      />
      <path
        d="M9 21 L9 25"
        stroke="currentColor"
        strokeWidth="0.6"
        strokeLinecap="round"
        opacity="0.5"
      />

      {/* JUNCTION BOX — transparent body + 4 screws */}
      <rect x="34" y="20" width="16" height="16" rx="1" style={{ fill: "var(--color-surface)" }} />
      <rect
        x="34"
        y="20"
        width="16"
        height="16"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.6"
        fill="currentColor"
        fillOpacity="0.04"
      />
      <circle cx="37" cy="23" r="0.9" fill="currentColor" />
      <circle cx="47" cy="23" r="0.9" fill="currentColor" />
      <circle cx="37" cy="33" r="0.9" fill="currentColor" />
      <circle cx="47" cy="33" r="0.9" fill="currentColor" />
    </svg>
  );
}

// ============================================================
// Pool cover (Design G) — landscape pool + roller + vertical slats
// ============================================================

export function PoolCoverIcon({ position }: { position: number | null }) {
  // position 0..100 (% open). null = unknown.
  // Bucketing mirrors the shutter widget: 0/25/50/75/100.
  const bucket =
    position === null
      ? 50
      : position <= 12
        ? 0
        : position <= 37
          ? 25
          : position <= 62
            ? 50
            : position <= 87
              ? 75
              : 100;

  // Layout — pool basin spans almost the whole 56×56 viewBox (immersed cover,
  // no visible roller). Landscape ratio ~1.6:1. Shifted up a few units so
  // the picto sits visually centered (the dashboard layout was reading too
  // low otherwise).
  const POOL_X = 3;
  const POOL_W = 50;
  const POOL_Y = 12;
  const POOL_H = 32;
  const SLAT_Y = POOL_Y + 2;
  const SLAT_H = POOL_H - 4;
  const SLAT_X_START = POOL_X + 0.5;
  const SLAT_X_END = POOL_X + POOL_W - 0.5;
  const SLAT_PITCH = 3.5;
  const SLAT_W = 3;
  const MAX_SLATS = Math.floor((SLAT_X_END - SLAT_X_START - SLAT_W) / SLAT_PITCH) + 1;
  // OPEN (100%) → no slat ; CLOSED (0%) → enough slats to cover the basin edge
  // to edge (so no water peeks out past the last slat).
  const slatCount =
    bucket === 100
      ? 0
      : bucket === 75
        ? Math.max(1, Math.round(MAX_SLATS * 0.25))
        : bucket === 50
          ? Math.round(MAX_SLATS * 0.5)
          : bucket === 25
            ? Math.round(MAX_SLATS * 0.75)
            : MAX_SLATS;

  const id = useId();
  const waterGrad = `pool-water-${id}`;
  const slatGrad = `pool-slat-${id}`;

  // Water waves only on the uncovered area (right of the last slat)
  const lastSlatRight = SLAT_X_START + (slatCount > 0 ? slatCount * SLAT_PITCH : 0);
  const waveStartX = Math.max(POOL_X + 2, lastSlatRight + 1);

  return (
    <svg width="138" height="138" viewBox="0 0 56 56" fill="none" className="text-illu">
      <defs>
        <linearGradient id={waterGrad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.04" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.08" />
        </linearGradient>
        <linearGradient id={slatGrad} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.45" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.65" />
        </linearGradient>
      </defs>

      {/* Pool basin */}
      <rect
        x={POOL_X}
        y={POOL_Y}
        width={POOL_W}
        height={POOL_H}
        rx="2"
        stroke="currentColor"
        strokeWidth="1.2"
        fill={`url(#${waterGrad})`}
      />
      <line
        x1={POOL_X}
        y1={POOL_Y + POOL_H / 2}
        x2={POOL_X + POOL_W}
        y2={POOL_Y + POOL_H / 2}
        stroke="currentColor"
        strokeWidth="0.6"
        opacity="0.1"
      />

      {/* Water waves on the uncovered area — extend across the full width
       * and height of the pool when slats don't cover. */}
      {slatCount < MAX_SLATS &&
        (() => {
          const waveEndX = POOL_X + POOL_W - 1.5;
          const waveAvail = waveEndX - waveStartX;
          if (waveAvail < 4) return null;
          const WAVE_PITCH_X = 4; // crest period
          const WAVE_ROW_PITCH = 5; // vertical spacing
          const wavesTopY = POOL_Y + 4;
          // Push the bottom row closer to the basin floor so a wave sits at the
          // very bottom of the water area.
          const wavesBottomY = POOL_Y + POOL_H - 2;
          const rows: number[] = [];
          for (let y = wavesTopY; y <= wavesBottomY; y += WAVE_ROW_PITCH) rows.push(y);
          const crestCount = Math.floor(waveAvail / WAVE_PITCH_X);
          return rows.map((y, rowIdx) => {
            // Phase shift per row for a more natural look
            const phase = rowIdx * 2;
            let d = `M${waveStartX} ${y}`;
            for (let i = 1; i <= crestCount; i++) {
              const cx = waveStartX + (i - 0.5) * WAVE_PITCH_X;
              const ex = waveStartX + i * WAVE_PITCH_X;
              const cy = y + (i % 2 === 0 ? -1 : 1) * (1 - (phase % 2));
              d += ` Q${cx} ${cy} ${ex} ${y}`;
            }
            return (
              <path
                key={rowIdx}
                d={d}
                stroke="currentColor"
                strokeWidth="0.7"
                strokeOpacity="0.35"
                fill="none"
                strokeLinecap="round"
              />
            );
          });
        })()}

      {/* Cover slats — vertical, rolling out from the roller. */}
      {Array.from({ length: slatCount }).map((_, i) => (
        <rect
          key={i}
          x={SLAT_X_START + i * SLAT_PITCH}
          y={SLAT_Y}
          width={SLAT_W}
          height={SLAT_H}
          rx="0.8"
          fill={`url(#${slatGrad})`}
        />
      ))}
    </svg>
  );
}

// ============================================================
// Water valve (widget) — gate valve with handle position + flow
// ============================================================

export function WaterValveWidgetIcon({ open }: { open: boolean }) {
  // Pipe horizontal across the bottom; valve body in the center; handle
  // horizontal when OPEN, vertical when CLOSED. Water flow visible only
  // when OPEN.
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={open ? "text-active" : "text-illu"}
    >
      {/* Pipe (horizontal) */}
      <rect
        x="4"
        y="32"
        width="48"
        height="10"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.6"
        fill="var(--color-surface)"
      />
      {/* Flanges */}
      <line
        x1="9"
        y1="32"
        x2="9"
        y2="42"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1="47"
        y1="32"
        x2="47"
        y2="42"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Water flow inside the pipe (only when open) */}
      {open && (
        <>
          <path
            d="M12 37 Q16 35 20 37 T28 37 T36 37 T44 37"
            stroke="var(--illu-water)"
            strokeWidth="1.4"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M12 39.5 Q16 37.5 20 39.5 T28 39.5 T36 39.5 T44 39.5"
            stroke="var(--illu-water)"
            strokeWidth="1.0"
            fill="none"
            strokeLinecap="round"
            strokeOpacity="0.5"
          />
        </>
      )}

      {/* Valve body (vertical extension) */}
      <rect
        x="22"
        y="20"
        width="12"
        height="14"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.6"
        fill="var(--color-surface)"
      />

      {/* Stem */}
      <line
        x1="28"
        y1="10"
        x2="28"
        y2="22"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Handle: horizontal (open) / vertical (closed) */}
      {open ? (
        <rect
          x="14"
          y="8"
          width="28"
          height="4"
          rx="2"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="currentColor"
          fillOpacity="0.18"
        />
      ) : (
        <rect
          x="26"
          y="2"
          width="4"
          height="16"
          rx="2"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="currentColor"
          fillOpacity="0.18"
        />
      )}
    </svg>
  );
}

// ============================================================
// Contact sensor icon — capteur d'ouverture porte/fenêtre
// ============================================================

export function ContactSensorIcon({ open }: { open: boolean }) {
  return (
    <svg width="120" height="120" viewBox="0 0 56 56" fill="none" className="text-illu">
      {/* Door frame; open/closed is neutral, the drawing says it (spec 196) */}
      <rect
        x="8"
        y="6"
        width="18"
        height="44"
        rx="2"
        fill="currentColor"
        fillOpacity="0.06"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.2"
      />
      {/* Door */}
      <rect
        x={open ? "32" : "26"}
        y="6"
        width="18"
        height="44"
        rx="2"
        fill="currentColor"
        fillOpacity={open ? 0.08 : 0.1}
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.25"
      />
      {/* Handle */}
      <circle cx={open ? 35 : 29} cy="28" r="1.5" fill="currentColor" opacity="0.3" />
      {/* Sensor dots */}
      <circle cx="24" cy="18" r="2" fill="currentColor" opacity={open ? 0.15 : 0.3} />
      <circle cx={open ? 32 : 28} cy="18" r="2" fill="currentColor" opacity={open ? 0.15 : 0.3} />
      {/* Gap indicator when open */}
      {open && (
        <line
          x1="28"
          y1="10"
          x2="28"
          y2="46"
          stroke="currentColor"
          strokeWidth="0.8"
          strokeOpacity="0.1"
          strokeDasharray="2 2"
        />
      )}
    </svg>
  );
}

// ============================================================
// Air compressor icon — horizontal tank, finned motor + compression head,
// pressure gauge (the same dial as the pool pump). `on` (running) turns the
// icon amber and puffs air out of the outlet.
// ============================================================

export function AirCompressorIcon({ on }: { on: boolean }) {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      {on && <ellipse cx="28" cy="31" rx="25" ry="22" fill="currentColor" opacity="0.07" />}

      {/* Motor housing with cooling fins */}
      <rect
        x="7"
        y="17"
        width="16"
        height="13"
        rx="2.5"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.55"
      />
      <g stroke="currentColor" strokeWidth="1" strokeOpacity="0.32" strokeLinecap="round">
        <path d="M11 20v7" />
        <path d="M15 20v7" />
        <path d="M19 20v7" />
      </g>

      {/* Finned compression head, with its transfer tube down to the tank */}
      <rect
        x="25"
        y="15"
        width="9"
        height="12"
        rx="1.5"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.55"
      />
      <g stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.3" strokeLinecap="round">
        <path d="M25.8 18.5h7.4" />
        <path d="M25.8 21.5h7.4" />
        <path d="M25.8 24.5h7.4" />
      </g>
      <path
        d="M29.5 27v3"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeOpacity="0.5"
        strokeLinecap="round"
      />

      {/* Pressure gauge */}
      <circle
        cx="42"
        cy="21"
        r="5"
        stroke="currentColor"
        strokeWidth="1.5"
        fill="currentColor"
        fillOpacity="0.05"
      />
      <line
        x1="42"
        y1="21"
        x2="44.6"
        y2="18.4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="42" cy="21" r="0.9" fill="currentColor" />
      <path
        d="M42 26v4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeOpacity="0.45"
        strokeLinecap="round"
      />

      {/* Horizontal tank + welded end cap */}
      <rect
        x="5"
        y="30"
        width="40"
        height="16"
        rx="8"
        fill="currentColor"
        fillOpacity="0.07"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeOpacity="0.55"
      />
      <path
        d="M37 30a8 8 0 010 16"
        stroke="currentColor"
        strokeWidth="1"
        strokeOpacity="0.3"
        fill="none"
      />

      {/* Feet */}
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.5">
        <path d="M13 46v3" />
        <path d="M10 49h6" />
        <path d="M37 46v3" />
        <path d="M34 49h6" />
      </g>

      {/* Outlet — air only when running */}
      <path
        d="M45 39h4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.5"
      />
      {on && (
        <g stroke="currentColor" strokeLinecap="round" fill="none">
          <path d="M50 36q3 3 0 6" strokeWidth="1.3" strokeOpacity="0.55" />
          <path d="M52.5 33.5q4.5 5.5 0 11" strokeWidth="1.1" strokeOpacity="0.3" />
        </g>
      )}
    </svg>
  );
}

// ============================================================
// 3D printer icon — open cartesian frame (Ender/Prusa shape): uprights and
// top beam, X gantry carrying the hotend, bed on the base, and the part being
// printed with its layer lines.
//
// Four states rather than the usual on/off, because a printer has four the
// user cares about: `off` at rest, `on` powered and idle, `printing` (amber,
// glowing, filament threading from the spool to the head) and `error` (red,
// with a badge). Hence a `state` prop where every other icon takes a boolean —
// no boolean carries four values, and folding "printing" into "on" would lose
// the one state a workshop plug is watched for.
// ============================================================

export type Printer3DState = "off" | "on" | "printing" | "error";

export function Printer3DIcon({ state = "off" }: { state?: Printer3DState }) {
  const printing = state === "printing";
  const error = state === "error";
  const running = printing || state === "on";
  const tone = error ? "text-error" : running ? "text-active" : "text-illu";

  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={tone}
      data-state={state}
    >
      {printing && <ellipse cx="28" cy="28" rx="25" ry="25" fill="currentColor" opacity="0.07" />}

      {/* The frame is drawn 3 units low so the spool does not touch the top
          edge: the icon then sits optically centred beside its siblings. */}
      <g transform="translate(0 3)">
        {/* Filament spool */}
        <circle
          cx="38"
          cy="5.5"
          r="4.5"
          fill="currentColor"
          fillOpacity="0.1"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeOpacity="0.45"
        />
        <circle cx="38" cy="5.5" r="1.4" fill="currentColor" fillOpacity="0.45" />
        {printing && (
          <path
            d="M34 7q-6 6 -4 18"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeOpacity="0.45"
            fill="none"
            strokeLinecap="round"
            data-part="filament"
          />
        )}

        {/* Frame — uprights + top beam */}
        <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.55">
          <path d="M13 42V10" />
          <path d="M43 42V10" />
          <path d="M13 10h30" />
        </g>

        {/* Base */}
        <rect
          x="6"
          y="42"
          width="44"
          height="6"
          rx="2"
          fill="currentColor"
          fillOpacity="0.08"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeOpacity="0.45"
        />

        {/* X gantry */}
        <rect
          x="9"
          y="21"
          width="38"
          height="4"
          rx="1.6"
          fill="currentColor"
          fillOpacity="0.12"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity="0.5"
        />

        {/* Hotend + nozzle. The nozzle fills in once the machine is powered:
            that, and not the colour alone, is what separates `on` from `off`
            for anyone who cannot tell the two tones apart. */}
        <rect
          x="24"
          y="25"
          width="8"
          height="4.5"
          rx="1"
          fill="currentColor"
          fillOpacity={running ? 0.3 : 0.14}
          stroke="currentColor"
          strokeWidth="1.1"
          strokeOpacity="0.5"
        />
        <path d="M26.6 29.5h2.8l-1 3h-.8z" fill="currentColor" fillOpacity={running ? 0.9 : 0.55} />

        {/* Part being printed, layer by layer */}
        <path
          d="M23 38.5v-5.5h10v5.5z"
          fill="currentColor"
          fillOpacity="0.16"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeOpacity="0.45"
        />
        <g stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.35">
          <path d="M23 35h10" />
          <path d="M23 36.8h10" />
        </g>

        {/* Bed */}
        <rect
          x="15"
          y="38.5"
          width="26"
          height="3.5"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.14"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeOpacity="0.5"
        />
      </g>

      {/* Fault badge — the state a workshop plug is watched for, so it reads
          as a shape and not only as a colour. */}
      {error && (
        <g data-part="error-badge">
          <circle
            cx="49"
            cy="33"
            r="5.5"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M49 30v3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="49" cy="36" r="0.95" fill="currentColor" />
        </g>
      )}
    </svg>
  );
}

// Washing machine (spec 246). The type's own drawing, so that a machine behind
// a plain plug can be given it too.
export function WashingMachineWidgetIcon({
  on,
  idle = false,
  size = 120,
}: {
  on: boolean;
  /** Switched on, no cycle running. */
  idle?: boolean;
  size?: number;
}) {
  return (
    <WashingMachine
      size={size}
      strokeWidth={0.8}
      className={
        on ? "text-active animate-pulse" : idle ? "text-text-secondary" : "text-text-tertiary"
      }
    />
  );
}

// ============================================================
// Spec 260 — audio and home energy drawings
// ============================================================

// AV receiver — a wide home cinema amplifier seen from the front: front
// display, large volume knob, a row of buttons. `on` turns it amber and lights
// the display.
export function AvReceiverIcon({ on }: { on: boolean }) {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      {on && <ellipse cx="28" cy="29" rx="25" ry="20" fill="currentColor" opacity="0.07" />}

      {/* Chassis + top vent line */}
      <rect
        x="4"
        y="18"
        width="48"
        height="20"
        rx="2.5"
        fill="currentColor"
        fillOpacity="0.07"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeOpacity="0.55"
      />
      <path d="M8 21h40" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.25" />

      {/* Front display — lit, with its text, once the receiver is on */}
      <rect
        x="8.5"
        y="24"
        width="19"
        height="6.5"
        rx="1"
        fill="currentColor"
        fillOpacity={on ? 0.3 : 0.1}
        stroke="currentColor"
        strokeWidth="1.1"
        strokeOpacity="0.5"
        data-part={on ? "display" : undefined}
      />
      {on && (
        <g stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" strokeOpacity="0.8">
          <path d="M11 27.2h8" />
          <path d="M21.5 27.2h3.5" />
        </g>
      )}

      {/* Buttons under the display */}
      <g fill="currentColor" fillOpacity="0.45">
        <circle cx="10.5" cy="34" r="0.9" />
        <circle cx="14.5" cy="34" r="0.9" />
        <circle cx="18.5" cy="34" r="0.9" />
        <circle cx="22.5" cy="34" r="0.9" />
      </g>

      {/* Volume knob */}
      <circle
        cx="39"
        cy="28"
        r="6.5"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.6"
      />
      <circle cx="39" cy="28" r="4" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.3" />
      <path
        d="M39 28l-2.6 -2.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeOpacity="0.8"
      />

      {/* Standby light */}
      <circle cx="48.5" cy="34" r="1" fill="currentColor" fillOpacity={on ? 0.9 : 0.3} />

      {/* Feet */}
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.5">
        <path d="M9 38v2.5" />
        <path d="M47 38v2.5" />
      </g>
    </svg>
  );
}

// Loudspeaker — a floor-standing cabinet with a tweeter and a woofer. `on`
// turns it amber and sends sound arcs out on both sides.
export function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      {on && <ellipse cx="28" cy="28" rx="25" ry="25" fill="currentColor" opacity="0.07" />}

      {/* Cabinet */}
      <rect
        x="17"
        y="5"
        width="22"
        height="44"
        rx="3"
        fill="currentColor"
        fillOpacity="0.07"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeOpacity="0.55"
      />

      {/* Tweeter */}
      <circle
        cx="28"
        cy="14"
        r="3.5"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeOpacity="0.55"
      />
      <circle cx="28" cy="14" r="1.2" fill="currentColor" fillOpacity="0.5" />

      {/* Woofer: surround, cone, dust cap */}
      <circle
        cx="28"
        cy="32"
        r="8.5"
        fill="currentColor"
        fillOpacity="0.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity="0.6"
      />
      <circle cx="28" cy="32" r="5" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.35" />
      <circle cx="28" cy="32" r="1.8" fill="currentColor" fillOpacity={on ? 0.7 : 0.4} />

      {/* Feet */}
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.5">
        <path d="M20 49v2.5" />
        <path d="M36 49v2.5" />
      </g>

      {/* Sound — only while playing */}
      {on && (
        <g stroke="currentColor" strokeLinecap="round" fill="none" data-part="sound">
          <path d="M43 25q3.5 7 0 14" strokeWidth="1.3" strokeOpacity="0.55" />
          <path d="M47 21q6 11 0 22" strokeWidth="1.1" strokeOpacity="0.3" />
          <path d="M13 25q-3.5 7 0 14" strokeWidth="1.3" strokeOpacity="0.55" />
          <path d="M9 21q-6 11 0 22" strokeWidth="1.1" strokeOpacity="0.3" />
        </g>
      )}
    </svg>
  );
}

/** A charge in percent, or null when there is none to draw. */
function batteryLevelOf(chargePct: unknown): number | null {
  if (typeof chargePct !== "number" || !Number.isFinite(chargePct)) return null;
  return Math.min(100, Math.max(0, chargePct));
}

const BATTERY_MODULES_TOP = [35, 22, 9]; // bottom module first: it fills first
const BATTERY_CURRENT_DEADBAND_A = 0.1;

/** Stroke of the flow arrow: 1.2 at rest up to 4 at the rated current. */
function flowStrokeOf(currentA: number, ratedCurrentA: unknown): number {
  const rated =
    typeof ratedCurrentA === "number" && Number.isFinite(ratedCurrentA) && ratedCurrentA > 0
      ? ratedCurrentA
      : 100;
  const ratio = Math.min(1, Math.abs(currentA) / rated);
  return Math.round((1.2 + 2.8 * ratio) * 100) / 100;
}

// House battery — a rack of three stacked modules, the shape of the usual
// 48 V home batteries. The modules fill from the bottom with the charge, also
// written beside the rack; a lightning badge while charging, a down arrow
// badge while discharging, and, when the battery reports its current, a flow
// arrow whose stroke grows with it. The UPS severity wins over the amber, as
// on the tile it sits in; the badges stay, so the shape still says what the
// battery does.
export function HouseBatteryIcon({
  chargePct,
  charging = false,
  discharging = false,
  severity,
  currentA,
  ratedCurrentA,
}: {
  chargePct?: number | null;
  charging?: boolean;
  discharging?: boolean;
  severity?: string;
  currentA?: number | null;
  ratedCurrentA?: number | null;
}) {
  const pct = batteryLevelOf(chargePct);
  const state = discharging ? "discharging" : charging ? "charging" : "idle";
  const working = state !== "idle";
  const tone =
    severity === "error"
      ? "text-error"
      : severity === "warning"
        ? "text-warning-ink"
        : working
          ? "text-active"
          : "text-illu";
  const perModule = 100 / BATTERY_MODULES_TOP.length;
  const innerH = 7;
  const flowing =
    working &&
    typeof currentA === "number" &&
    Number.isFinite(currentA) &&
    Math.abs(currentA) >= BATTERY_CURRENT_DEADBAND_A;
  const flowStroke = flowing ? flowStrokeOf(currentA, ratedCurrentA) : 0;

  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={tone}
      data-state={state}
      data-level={pct === null ? undefined : Math.round(pct)}
    >
      {working && <ellipse cx="28" cy="28" rx="25" ry="25" fill="currentColor" opacity="0.07" />}

      {/* Terminals */}
      <g fill="currentColor" fillOpacity="0.4">
        <rect x="8" y="6" width="4" height="3" rx="0.8" />
        <rect x="21" y="6" width="4" height="3" rx="0.8" />
      </g>

      {BATTERY_MODULES_TOP.map((top, i) => {
        const fraction =
          pct === null ? 0 : Math.min(1, Math.max(0, (pct - i * perModule) / perModule));
        const fillH = innerH * fraction;
        return (
          <g key={top}>
            <rect
              x="4"
              y={top}
              width="27"
              height="11"
              rx="2"
              fill="currentColor"
              fillOpacity="0.07"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeOpacity="0.55"
            />
            {fillH > 0 && (
              <rect
                x="6.5"
                y={top + 2 + innerH - fillH}
                width="17"
                height={fillH}
                rx="0.8"
                fill="currentColor"
                fillOpacity="0.45"
              />
            )}
            <circle
              cx="27"
              cy={top + 5.5}
              r="1.1"
              fill="currentColor"
              fillOpacity={working ? 0.9 : 0.4}
            />
          </g>
        );
      })}

      {/* Feet */}
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.5">
        <path d="M9 46v3" />
        <path d="M26 46v3" />
      </g>

      {state === "charging" && (
        <g data-part="charging">
          <circle
            cx="44"
            cy="11"
            r="6"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M45.2 6.8l-4 5.3h3.2l-1.6 4.2 4.4-5.7h-3.2z" fill="currentColor" />
        </g>
      )}
      {state === "discharging" && !flowing && (
        <g data-part="discharging">
          <circle
            cx="44"
            cy="11"
            r="6"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path
            d="M44 7.4v6.6M41 11.4l3 3 3-3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {/* The charge in figures, the number large and the « % » small: the
          drawing is only about 60 px wide on a phone card */}
      {pct !== null && (
        <text
          x="43.5"
          y="30"
          textAnchor="middle"
          fontWeight="600"
          fill="currentColor"
          data-part="level-text"
          data-value={Math.round(pct)}
        >
          <tspan fontSize="11">{Math.round(pct)}</tspan>
          <tspan fontSize="7">%</tspan>
        </text>
      )}

      {/* Flow arrow: up into the battery while charging, down out of it while
          discharging, its stroke growing with the current */}
      {flowing && (
        <path
          d={
            state === "charging"
              ? "M44 50V35M40.5 38.5L44 35l3.5 3.5"
              : "M44 34v15M40.5 45.5L44 49l3.5-3.5"
          }
          stroke="currentColor"
          strokeWidth={flowStroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          data-part="flow"
          data-direction={state === "charging" ? "up" : "down"}
          data-stroke={flowStroke}
        />
      )}
    </svg>
  );
}

// Inverter/charger — a wall-mounted box with a small display, an AC sine and a
// DC sign, cables out of the bottom. `on` turns it amber.
export function InverterChargerIcon({ on = false }: { on?: boolean }) {
  return (
    <svg
      width="120"
      height="120"
      viewBox="0 0 56 56"
      fill="none"
      className={on ? "text-active" : "text-illu"}
    >
      {on && <ellipse cx="28" cy="27" rx="24" ry="24" fill="currentColor" opacity="0.07" />}

      {/* Housing */}
      <rect
        x="12"
        y="5"
        width="32"
        height="40"
        rx="3"
        fill="currentColor"
        fillOpacity="0.07"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeOpacity="0.55"
      />

      {/* Display + status light */}
      <rect
        x="17"
        y="10"
        width="19"
        height="8"
        rx="1"
        fill="currentColor"
        fillOpacity={on ? 0.3 : 0.1}
        stroke="currentColor"
        strokeWidth="1.1"
        strokeOpacity="0.5"
      />
      <circle cx="39.5" cy="14" r="1.1" fill="currentColor" fillOpacity={on ? 0.9 : 0.3} />

      {/* AC sine ↔ DC */}
      <path
        d="M16.5 30q2.25 -5 4.5 0t4.5 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeOpacity="0.7"
      />
      <path d="M28 25l0 10" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.3" />
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.7">
        <path d="M31 28h8" />
        <path d="M31 32h8" strokeDasharray="2 1.5" />
      </g>

      {/* Cable glands and cables */}
      <g fill="currentColor" fillOpacity="0.4">
        <circle cx="20" cy="40.5" r="1.6" />
        <circle cx="28" cy="40.5" r="1.6" />
        <circle cx="36" cy="40.5" r="1.6" />
      </g>
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.45">
        <path d="M20 45v5" />
        <path d="M28 45v5" />
        <path d="M36 45v5" />
      </g>
    </svg>
  );
}
