/**
 * One visual language for the landing page, the sign-in page and both widgets. Widgets map host
 * theme variables onto these tokens when the host provides them.
 */
export const TOKENS_CSS = `
:root {
  color-scheme: light dark;
  --bg: #f6f4ef; --surface: #ffffff; --surface-2: #efebe3; --ink: #1f1d1a; --muted: #6a645b;
  --line: #e2ddd3; --accent: #2e5b4f; --accent-ink: #ffffff; --warn: #9a5b13; --bad: #a23b2c; --ok: #2e6b3f;
  --radius: 10px; --radius-sm: 6px;
  --font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --font-display: ui-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #151412; --surface: #1d1b18; --surface-2: #26231f; --ink: #ece7df; --muted: #a59e93;
    --line: #34302a; --accent: #8fc3b1; --accent-ink: #10211c; --warn: #e0a85a; --bad: #e98b7c; --ok: #8fd19e;
  }
}
:root[data-theme="dark"] {
  --bg: #151412; --surface: #1d1b18; --surface-2: #26231f; --ink: #ece7df; --muted: #a59e93;
  --line: #34302a; --accent: #8fc3b1; --accent-ink: #10211c; --warn: #e0a85a; --bad: #e98b7c; --ok: #8fd19e;
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.55 var(--font); }
h1, h2, h3 { font-family: var(--font-display); font-weight: 600; letter-spacing: -0.01em; line-height: 1.2; }
a { color: var(--accent); text-underline-offset: 2px; }
code, .mono { font-family: var(--font-mono); font-size: 0.88em; }
button, input, select { font: inherit; color: inherit; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 0 14px;
  border-radius: var(--radius-sm); border: 1px solid var(--line); background: var(--surface); cursor: pointer; }
.btn:hover { border-color: var(--muted); }
.btn.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
.btn:disabled { opacity: 0.5; cursor: default; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.muted { color: var(--muted); }
`;
