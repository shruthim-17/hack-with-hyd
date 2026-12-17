# Phoenix AI: "Ember Console" design system

Source of truth for UI. Spec: `PHOENIX_AI_MASTER_PROMPT.md` section 15. Tokens: `frontend/src/design/tokens.css`
(Tailwind v4 `@theme inline`). Motion presets: `frontend/src/design/motion.ts`. Chart theme: `frontend/src/design/chartTheme.ts`.

**Direction:** a mission-control console crossed with an editorial broadsheet. Calm, dense, precise. Everything is
warm graphite until something breaks; then ember appears. When recovery is verified, ember turns to gold and settles
into sage. **The colour story is the incident lifecycle.** Not navy, not purple, no glassmorphism, no gradients on chrome.

## 1. Rules that never bend

1. **No raw hex in components.** Use Tailwind token utilities (`bg-surface`, `text-muted`, `border-line`) or `var(--x)`.
   Hex lives only in `tokens.css`.
2. **One accent per view: ember.** Ember means "active incident" or "the primary action". Never decorative.
3. **Status = colour + text label + icon.** Never colour alone (WCAG 1.4.1).
4. **Body text ≥ 4.5:1**, large text / UI glyphs ≥ 3:1. Visible focus ring on every interactive element.
5. **Numbers are tabular.** IDs, timestamps, metrics, logs: JetBrains Mono + `tabular-nums`.
6. **Motion explains state.** It never decorates. Everything respects `prefers-reduced-motion`.

## 2. Colour

Theme switch: `data-theme="light"` on `<html>` (dark is default on `:root`). Put the attribute on `<html>` so derived
tokens (`--*-soft`, `--ring`) resolve against the active theme.

| Token (`--x` / Tailwind) | Dark                    | Light "paper"   | Role                                                           |
| ------------------------ | ----------------------- | --------------- | -------------------------------------------------------------- |
| `bg`                     | `#0D0C0B` warm graphite | `#F6F2EA` paper | canvas                                                         |
| `surface`                | `#161412`               | `#FFFFFF`       | panels, cards                                                  |
| `surface-2`              | `#1F1C19`               | `#EFE9DF`       | raised, hover, tooltips                                        |
| `line`                   | `#2C2824`               | `#DDD5C8`       | 1px hairlines                                                  |
| `line-strong`            | `#3A352F`               | `#C9BFB0`       | input borders, dividers that must read                         |
| `text`                   | `#EDE7DD` bone          | `#1A1714`       | primary text                                                   |
| `muted`                  | `#9A9187`               | `#6B635A`       | secondary text, axis labels                                    |
| `ember`                  | `#FF5B1F`               | `#E5480F`       | signature accent: active incident, primary CTA                 |
| `ember-ink`              | = ember                 | `#BF3B0A`       | ember **as text** or CTA fill under white text (light mode AA) |
| `gold`                   | `#FFB547`               | `#C98A12`       | recovery in progress, rebirth                                  |
| `sage`                   | `#5FD3A2`               | `#1F9E6E`       | healthy, verified                                              |
| `amber`                  | `#F2A93B`               | `#B7791F`       | warning                                                        |
| `crimson`                | `#FF4D5E`               | `#D12B3F`       | P0 / critical / failed                                         |
| `signal`                 | `#5EC8F2`               | `#1E84B8`       | live data, streaming, links                                    |
| `on-accent`              | `#0D0C0B`               | `#FFFFFF`       | text on ember/gold/sage fills                                  |
| `*-soft`                 | 14% tint                | 14% tint        | chip and row backgrounds (`bg-crimson-soft`)                   |

Measured contrast: text/bg 15.9 (dark) / 16.0 (light); muted/bg 6.3 / 5.3; muted/surface-2 5.5 / 4.9.
Dark ember on bg 6.3. **Light mode caveat:** gold (2.95), sage (3.4), amber (3.6) and ember (4.0) on white fail
4.5:1 for small text. In light mode use those colours for icons, dots, borders, fills and bars, and keep the
label text in `text`. For ember text or a filled ember button with white text, use `ember-ink`.

### Status semantics (always icon + label + colour)

| State                  | Colour  | Icon (lucide)       | Label                         |
| ---------------------- | ------- | ------------------- | ----------------------------- |
| Healthy / Verified     | sage    | `CircleCheck`       | "Healthy", "Verified"         |
| Warning / Degraded     | amber   | `TriangleAlert`     | "Degraded"                    |
| Critical / P0 / Failed | crimson | `OctagonX`          | "Critical", "Recovery failed" |
| Active incident        | ember   | `Flame`             | "Active"                      |
| Recovering             | gold    | `RefreshCw` (spins) | "Recovering"                  |
| Live / streaming       | signal  | `Radio` + pulse dot | "Live"                        |
| Unknown / offline      | muted   | `CircleDashed`      | "Unknown"                     |

Severity: P0 crimson, P1 ember, P2 amber, P3 signal, P4 muted. Chip = `bg-*-soft` + `border-*` 1px + icon + mono label.

## 3. Typography

| Family                         | Token          | Use                                                                      |
| ------------------------------ | -------------- | ------------------------------------------------------------------------ |
| Bricolage Grotesque (Variable) | `font-display` | page titles, KPI numbers, Stage Mode. Tracking `-0.03em`, `tabular-nums` |
| Geist (Variable)               | `font-sans`    | all UI text (default body)                                               |
| JetBrains Mono (Variable)      | `font-mono`    | IDs, timestamps, logs, metric values, code, badges                       |

Self-hosted via `@fontsource-variable/*` (offline at venue). Body default: `font-sans text-base text-text`.

| Tailwind    | Size / line | Use                                                                            |
| ----------- | ----------- | ------------------------------------------------------------------------------ |
| `text-2xs`  | 11 / 16     | mono labels, axis ticks, stage timestamps (uppercase, `tracking-label` 0.08em) |
| `text-xs`   | 12 / 18     | meta, chips, table secondary                                                   |
| `text-sm`   | 13 / 20     | table cells, dense UI                                                          |
| `text-base` | 14 / 22     | body default                                                                   |
| `text-md`   | 16 / 24     | card titles                                                                    |
| `text-lg`   | 20 / 28     | section titles (display)                                                       |
| `text-xl`   | 24 / 32     | page titles (display)                                                          |
| `text-2xl`  | 32 / 36     | KPI values (display)                                                           |
| `text-3xl`  | 44 / 48     | hero numbers                                                                   |
| `text-hero` | 72 / 1      | Stage Mode only                                                                |

Weights: 400 body, 500 UI labels, 600 headings/KPIs. Never 700+ except Stage Mode. Max line length 72ch for prose.

## 4. Spacing, radius, borders, elevation

- **Spacing:** Tailwind 4px base. Use 1, 1.5, 2, 3, 4, 6, 8, 12 (4–48px). Card padding `p-4` (dense) / `p-5`;
  grid gaps `gap-3` (bento) / `gap-4` (page). Layout: rail `w-rail` 64px (open `w-rail-open` 220px), Pulse Bar `h-pulse` 48px.
- **Radius:** sharp and console-like. `rounded-xs` 2px (chips, log highlights), `rounded-sm` 4px (inputs, buttons),
  `rounded-md` 6px (cards), `rounded-lg` 10px (dialogs, palette), `rounded-xl` 14px (Stage Mode cards). No pills except status dots.
- **Borders:** 1px hairlines in `line` define structure. Prefer a border over a shadow. Dashed 1px = uncertain (hypotheses).
- **Elevation:** `shadow-sm` (sticky headers), `shadow-md` (popovers, menus), `shadow-lg` (dialogs, ⌘K palette),
  `shadow-glow-ember` (the active-incident card only). Dark mode lifts with `surface-2` + hairline, not big shadows.

## 5. Motion

| Token                                  | Value                         | Use                            |
| -------------------------------------- | ----------------------------- | ------------------------------ |
| `--duration-fast` / `durations.fast`   | 150ms                         | hover, press, colour changes   |
| `--duration-base` / `durations.base`   | 200ms                         | enter of rows, chips, popovers |
| `--duration-slow` / `durations.slow`   | 250ms                         | stage activation, toasts       |
| `--duration-panel` / `durations.panel` | 400ms (max)                   | drawers, panels                |
| `--ease-out` / `easings.out`           | `cubic-bezier(0.22,1,0.36,1)` | every enter                    |
| `easings.in`                           | `cubic-bezier(0.55,0,1,0.45)` | exits (fast, 150ms)            |

- Lists stagger **30ms** (`listContainer` + `fadeUp`). Cap stagger at ~10 items, the rest appear together.
- Numbers count up over 800ms (`durations.countUp`) on first render only; live updates snap or tween ≤ 200ms.
- Animate only `transform` and `opacity`. No layout-thrashing animations.
- **Reduced motion:** `tokens.css` collapses all CSS animation/transition durations; in React use
  `useReducedMotion()` → `reducedVariants`; elements marked `data-motion="decorative"` are hidden. Count-ups jump to the final value.

## 6. Component states

| State         | Treatment                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------ |
| Rest          | `bg-surface border border-line`                                                            |
| Hover         | `bg-surface-2`, border to `line-strong`; 150ms. No lift/scale on cards                     |
| Focus-visible | 2px `ring-ring` + 2px offset in `bg` colour. Never removed                                 |
| Pressed       | `scale-[0.98]` for 100ms, or `bg-surface-2` darker                                         |
| Selected      | 2px ember left bar (rail, table row) + `text-text`                                         |
| Disabled      | 45% opacity, `cursor-not-allowed`, no hover; reason in tooltip                             |
| Loading       | skeleton with `animate-shimmer` matching final layout; buttons keep width and show spinner |

**Buttons:** Primary = `bg-ember-ink text-on-accent` (one per view). Secondary = `border-line-strong bg-surface`.
Ghost = text only. Danger = `border-crimson text-crimson` (fill only inside confirm dialog). Height 32px (dense) / 36px.
**Empty states:** mono glyph + one calm sentence ("No incidents. Phoenix is watching.") + one action.
**Error states:** crimson icon, plain-language message, request ID in mono, "Retry" button. Every page has both.

## 7. Signature components

- **Icon rail (64px):** icons only, labels on hover/pin (expands to 220px over 200ms). Active item: ember 2px left bar +
  `text-text`; others `text-muted`. ⌘K / Ctrl+K opens the command palette (`scaleIn`, `rounded-lg`, `shadow-lg`).
  Mobile: becomes a bottom bar of 5 items.
- **Pulse Bar (48px, top, sticky):** fleet heartbeat line (2px `signal` stroke, turns ember during an active incident),
  socket state chip (`Live` signal + pulse dot / `Reconnecting…` amber), AI mode badge in mono (`GEMINI` / `OPENAI` /
  `FALLBACK`; fallback is muted with a label, never an error colour), active-incident count (ember if > 0), bell, user menu.
- **Flight Path (11 stages):** horizontal rail of nodes connected by 1px `line`. Node states: pending (hollow, `line-strong`),
  active (ember fill + `stagePulse`, `aria-current="step"`), done (sage check), failed (crimson X), skipped (dashed).
  Under each node: stage name (`text-2xs` uppercase mono), timestamp and duration (mono, tabular). Connector fills ember→sage
  as stages complete. Nodes are buttons (keyboard reachable); click shows that stage's data. Scrolls horizontally on mobile.
- **Evidence Board:** **facts** = solid 1px `line-strong` border, citation link in mono (log line / metric), sage check icon.
  **Hypotheses** = dashed 1px border, likelihood bar (`gold` fill on `surface-2` track, 4px tall) + percentage + label.
  Confidence meter: segmented 5-step bar + plain-English label ("Likely", "Very likely"). Never a lone number.
- **Log Stream:** terminal-style virtualised list, `font-mono text-xs`, `bg-bg`, 20px rows. Columns: time (muted),
  level chip, source, message. Lines the AI cited: `bg-ember-soft` + 2px ember left bar + link chip to the fact.
  Suspicious lines (possible injection): amber `TriangleAlert` chip "Untrusted". New lines slide in at 150ms; auto-scroll
  pauses on hover with a "Jump to live" button.
- **KPI tile:** label (`text-2xs` uppercase muted), value (`font-display text-2xl`), delta chip, sparkline (1.5px, no axes).
- **Rebirth moment:** on `recovery:verified`, 14 small particles rise ~48px from the incident card while the card border
  goes ember → gold → sage (`rebirth` in motion.ts, < 900ms total, transform/opacity only). Ends on a sage "Verified" chip.
  Disabled under reduced motion (the chip simply appears). `aria-live="polite"` announces "Recovery verified".
- **Login lattice:** Deccan four-arch line-art at 4% opacity, 60s slow drift, `data-motion="decorative"`.

## 8. Charts

Use `chartTheme.ts` (Recharts). Validated with the dataviz palette validator on `surface` in both modes.

- **Categorical (fixed order, max 6, never cycled):** `chart-1` blue, `chart-2` orange, `chart-3` aqua, `chart-4` yellow,
  `chart-5` magenta, `chart-6` violet. Dark: all checks PASS (worst adjacent CVD ΔE 11.1, normal-vision ΔE 20.1, all ≥ 3:1).
  Light: PASS with contrast WARN on slots 2–5 → **always ship direct labels or a table view** in light mode.
  Scatter/bubble: max 3 series. Series 7+ fold into "Other" (`otherColor` = muted).
- **Colour follows the entity, not its rank.** Metric colours are fixed (`metricColors`: cpu, memory, latency, errorRate, throughput).
- **Sequential (one hue, blue):** `chart-seq-1..5`, low → high magnitude (heatmaps).
- **Status colours are reserved** for health/severity charts (`statusColors`, `severityColors`), never as "series 4".
- Marks: 2px lines, 4px rounded bar ends at the data end, 2px gaps between bars/segments, ≥ 8px markers.
  Grid: horizontal only, `chart-grid`. Axes: no axis line, mono 11px muted ticks. **One y-axis per chart.**
- Every chart has a hover tooltip (`surface-2`, `line` border, mono values in `text`), a legend for ≥ 2 series, and a
  table view toggle or `aria-label` summary. Text uses text tokens, never the series colour.

## 9. Accessibility checklist

- Contrast: body ≥ 4.5:1, large text and icons ≥ 3:1 (see section 2 light-mode caveat).
- Keyboard: everything reachable; rail, palette, Flight Path nodes, table rows, dialogs (focus trap, Esc closes).
- `focus-visible` ring always visible; never `outline: none` without replacement.
- `aria-live="polite"` for incident and recovery updates; `assertive` only for new P0.
- Icons that carry meaning have `aria-label`; decorative icons `aria-hidden`.
- Hit targets ≥ 32px dense desktop, ≥ 44px on touch.
- Forced colours / print: status still readable via icon + label; dashed vs solid borders survive greyscale.
