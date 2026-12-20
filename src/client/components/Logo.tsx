import { APP_NAME } from "../../shared/app-info";

/**
 * The Institute seal. The artwork lives once in public/seal.svg and is applied as a CSS mask
 * (.seal in lambert-theme.css), so it takes the surrounding text colour on paper and on obsidian.
 * public/favicon.svg is a simplified seal for browser tabs.
 */
export function LogoMark({ size = 28, title = APP_NAME }: { size?: number; title?: string }) {
  return (
    <span className="seal" role="img" aria-label={title} style={{ width: size, height: size }} />
  );
}

/** Seal, hairline and name: the lockup from the Institute masthead. */
export function Logo({ size = 28, light = false }: { size?: number; light?: boolean }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        color: light ? "var(--on-dark)" : "var(--ink)",
      }}
    >
      <LogoMark size={size} />
      <span
        style={{
          fontFamily: "var(--serif)",
          fontWeight: 400,
          fontSize: Math.round(size * 0.62),
          letterSpacing: "0.005em",
        }}
      >
        {APP_NAME}
      </span>
    </span>
  );
}
