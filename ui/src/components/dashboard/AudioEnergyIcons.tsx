// ============================================================
// Spec 260: audio and home energy drawings. Fetched when one is picked or the
// picker opens (`lazyDrawing` in widget-icons.ts), never with the first load.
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
  const full = pct !== null && Math.round(pct) === 100;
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
  const flowing = working && typeof currentA === "number" && Number.isFinite(currentA);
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
          drawing is only about 60 px wide on a phone card. In ink, whatever the
          tone: amber is not a text colour. « 100 % » is set smaller, to stay
          between the rack and the edge. */}
      {pct !== null && (
        <text
          x="44.3"
          y="30"
          textAnchor="middle"
          fontWeight="600"
          className="text-text"
          fill="currentColor"
          data-part="level-text"
          data-value={Math.round(pct)}
        >
          <tspan fontSize={full ? 9.5 : 11}>{Math.round(pct)}</tspan>
          <tspan fontSize={full ? 5.5 : 7}>%</tspan>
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
