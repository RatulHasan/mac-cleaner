import type { CSSProperties, ReactNode } from "react";
import { KIND_NAME, type Kind, type Risk } from "../lib/api";
import { size, sizeText } from "../lib/format";
import { useApp } from "../lib/store";
import { swatch } from "../lib/tokens";

/** A size: the number large, the unit small beside it. */
export function Amount({ bytes, className = "", approx = false }: { bytes: number; className?: string; approx?: boolean }) {
  const s = size(bytes);
  return (
    <span className={`amount ${className}`}>
      <span className="num">
        {approx ? "≥ " : ""}
        {s.num}
      </span>
      <span className="unit">{s.unit}</span>
    </span>
  );
}

export function KindDot({ kind }: { kind: Kind }) {
  const theme = useApp((s) => s.theme);
  return <span className="dot" style={{ background: swatch(kind, theme) }} aria-hidden />;
}

export function KindTag({ kind }: { kind: Kind }) {
  return (
    <span className="kind-tag">
      <KindDot kind={kind} />
      {KIND_NAME[kind]}
    </span>
  );
}

const RISK: Record<Risk, { label: string; hint: string }> = {
  safe: { label: "Safe", hint: "Rebuilt or downloaded again when needed" },
  check: { label: "Check first", hint: "Look at what this is before removing it" },
  yours: { label: "Yours", hint: "Your own files. Never ticked for you" },
};

export function RiskMark({ risk }: { risk: Risk }) {
  return (
    <span className={`risk risk-${risk}`} title={RISK[risk].hint}>
      <i aria-hidden />
      {RISK[risk].label}
    </span>
  );
}

const ICONS: Record<string, ReactNode> = {
  sparkle: <path d="M8 1.5l1.6 4.2 4.4 1.3-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.3z" />,
  map: (
    <>
      <rect x="1.75" y="2.5" width="7" height="11" rx="1.5" />
      <rect x="10.25" y="2.5" width="4" height="5" rx="1.2" />
      <rect x="10.25" y="9" width="4" height="4.5" rx="1.2" />
    </>
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.5" r="1.75" />
      <circle cx="4.5" cy="12.5" r="1.75" />
      <circle cx="11.5" cy="5.5" r="1.75" />
      <path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-7 1.5-7 3.5" />
    </>
  ),
  gear: (
    <>
      <circle cx="8" cy="8" r="2.25" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </>
  ),
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2l3.3 3.3" />
    </>
  ),
  refresh: <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />,
  folder: <path d="M1.75 4.5c0-.7.55-1.25 1.25-1.25h3l1.5 1.5H13c.7 0 1.25.55 1.25 1.25v5.5c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z" />,
  chevron: <path d="M6 3.5L10.5 8 6 12.5" />,
  back: <path d="M10 3.5L5.5 8l4.5 4.5" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  check: <path d="M3 8.5l3.2 3.2L13 4.8" />,
  dash: <path d="M4 8h8" />,
  lock: (
    <>
      <rect x="3.25" y="7" width="9.5" height="6.75" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  layers: <path d="M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" />,
  trash: <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.3c0 .4.4.7.8.7h5.2c.4 0 .8-.3.8-.7l.6-8.3M6.75 7v4M9.25 7v4" />,
  warn: <path d="M8 2.25l6 10.5H2zM8 6.5v3M8 11.2v.1" />,
  stop: <rect x="4" y="4" width="8" height="8" rx="1.5" />,
  arrow: <path d="M3 8h10M9 4l4 4-4 4" />,
  shield: <path d="M8 1.75l5 1.9v4.1c0 3-2.1 5.3-5 6.5-2.9-1.2-5-3.5-5-6.5v-4.1zM5.8 8.1l1.6 1.6 2.9-3.1" />,
  box: <path d="M2.25 5L8 2.25 13.75 5v6L8 13.75 2.25 11zM2.25 5L8 7.75 13.75 5M8 7.75v6" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.25 8h11.5M8 2.25c1.8 1.6 2.6 3.5 2.6 5.75S9.8 12.15 8 13.75C6.2 12.15 5.4 10.25 5.4 8S6.2 3.85 8 2.25z" />
    </>
  ),
  lines: <path d="M3 4h10M3 8h10M3 12h6" />,
  hammer: <path d="M9.2 3.2l3.6 3.6-1.5 1.5-1.2-1.2-5.9 5.9a1 1 0 0 1-1.4-1.4l5.9-5.9L7.5 4.5z" />,
  chip: (
    <>
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
      <path d="M6.5 1.75v2.25M9.5 1.75v2.25M6.5 12v2.25M9.5 12v2.25M1.75 6.5h2.25M1.75 9.5h2.25M12 6.5h2.25M12 9.5h2.25" />
    </>
  ),
  down: <path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10" />,
  phone: (
    <>
      <rect x="4.25" y="1.75" width="7.5" height="12.5" rx="1.75" />
      <path d="M7 12h2" />
    </>
  ),
};

export function Icon({ name, size: px = 16 }: { name: keyof typeof ICONS | string; size?: number }) {
  return (
    <svg
      className="icon"
      width={px}
      height={px}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {ICONS[name]}
    </svg>
  );
}

export function Check({
  checked,
  onChange,
  label,
  disabled,
}: {
  /** "mixed" is a group with some of its rows ticked: a dash, as in any Mac list. */
  checked: boolean | "mixed";
  onChange: (on: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`check ${checked ? "on" : ""}`}
      onClick={() => onChange(checked === false)}
    >
      {checked && <Icon name={checked === "mixed" ? "dash" : "check"} size={12} />}
    </button>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`switch ${on ? "on" : ""}`}
      onClick={() => onChange(!on)}
    >
      <i />
    </button>
  );
}

/** The disk as a ring: used space, then the part of it that can be freed. The gap is free space. */
export function Ring({ used, can, total, px = 64, stroke = 7 }: { used: number; can: number; total: number; px?: number; stroke?: number }) {
  const r = (px - stroke) / 2;
  const whole = Math.max(1, total);
  const usedPct = Math.min(100, (used / whole) * 100);
  const canPct = Math.min(usedPct, (can / whole) * 100);
  const circle = { cx: px / 2, cy: px / 2, r, pathLength: 100, strokeWidth: stroke };
  return (
    <svg className="ring" width={px} height={px} viewBox={`0 0 ${px} ${px}`} role="img" aria-label={`${Math.round(usedPct)}% used`}>
      <circle className="track" {...circle} />
      <circle className="used" {...circle} strokeDasharray={`${Math.max(0, usedPct - canPct)} 100`} />
      {canPct > 0 && <circle className="can" {...circle} strokeDasharray={`${Math.max(0.8, canPct)} 100`} strokeDashoffset={-(usedPct - canPct)} />}
    </svg>
  );
}

/** Used, can be freed, free: the three figures that are always on screen. */
export function DiskGauge({ used, free, total, can, px }: { used: number; free: number; total: number; can: number | null; px?: number }) {
  return (
    <>
      <div className="disk-main">
        <Ring used={used} can={Math.min(can ?? 0, used)} total={total} px={px} />
        <div className="disk-free">
          <Amount bytes={free} />
          <small>free of {sizeText(total)}</small>
        </div>
      </div>
      <div className="disk-rows">
        <div>
          <i style={{ background: "color-mix(in srgb, var(--text) 38%, transparent)" }} />
          <span>Used</span>
          <Amount bytes={used} />
        </div>
        <div title={can == null ? "Scan to find out" : "What the Clean screen can remove"}>
          <i style={{ background: "var(--accent)" }} />
          <span>Can be freed</span>
          {can == null ? <span className="amount"><span className="num">–</span></span> : <Amount bytes={can} />}
        </div>
      </div>
    </>
  );
}

/** One horizontal bar split into parts. */
export function Meter({ parts, total, height = 6 }: { parts: { value: number; color: string; label: string }[]; total: number; height?: number }) {
  const style: CSSProperties = { height };
  return (
    <div className="meter" style={style} role="img" aria-label={parts.map((p) => p.label).join(", ")}>
      {parts.map((p, i) => (
        <span key={i} style={{ width: `${total > 0 ? Math.max(0, (p.value / total) * 100) : 0}%`, background: p.color }} />
      ))}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={22} />
      </div>
      <h2>{title}</h2>
      {children}
    </div>
  );
}
