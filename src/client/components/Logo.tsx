import { APP_NAME } from "../../shared/app-info";

/**
 * Engraved concentric seal mark styled in the archival folio aesthetic
 * (outer/inner rings framing a balanced double-entry ledger emblem).
 * Keep in sync with public/favicon.svg.
 */
export function LogoMark({ size = 28, title = APP_NAME }: { size?: number; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={title}>
      <circle cx="32" cy="32" r="30" fill="#141311" />
      <circle cx="32" cy="32" r="26.5" fill="none" stroke="#d6b87c" strokeWidth="1.6" />
      <circle
        cx="32"
        cy="32"
        r="22.5"
        fill="none"
        stroke="#d6b87c"
        strokeWidth="0.9"
        opacity="0.7"
      />
      <path
        d="M21 20h22v2.4H24.2v8.2H39v2.4H24.2v11H21V20zm12.5 18.8h9.5v2.4h-9.5v-2.4zm0 4.6h9.5V45h-9.5v-1.6z"
        fill="#f5f2ea"
      />
    </svg>
  );
}

export function Logo({ size = 28, light = false }: { size?: number; light?: boolean }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
      <LogoMark size={size} />
      <span
        style={{
          fontFamily: "var(--serif)",
          fontWeight: 400,
          fontSize: Math.round(size * 0.72),
          letterSpacing: "0.01em",
          color: light ? "var(--on-dark)" : "var(--ink)",
        }}
      >
        {APP_NAME}
      </span>
    </span>
  );
}
