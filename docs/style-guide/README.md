# Style guide: current tokens

As built on `feat/hig-direction`: `public/styles/base.css`, `board.css`, `settings.css`, `output.css` and the TV rules in `layout.css`. Operator chrome is dark only (`color-scheme: dark`).

## Colour

Operator chrome (base.css:39-46)

| Token | Value | Use |
| --- | --- | --- |
| `--chrome-bg` | `#1e1e1e` | Panels, top bar |
| `--chrome-bg-elevated` | `#262626` | Rows inside a panel, dialog surface |
| `--chrome-bg-control` | `#323234` | Controls at rest |
| `--chrome-bg-control-hover` | `#3a3a3c` | Controls on hover |
| `--chrome-separator` | `rgba(255,255,255,0.08)` | Hairlines, borders |
| `--chrome-text` | `rgba(255,255,255,0.92)` | Primary text |
| `--chrome-text-secondary` | `rgba(255,255,255,0.55)` | Secondary text |
| `--chrome-accent` | `#0a84ff` | Rings, tints, slider fills, focus ring, links |
| `--chrome-accent-fill` | `#0071e3` | Any fill that carries white text: Send, Send now, the Settings selected row, switches that are on, `button.primary`, the rail mode fill. White on it is 4.70:1; white on `#0a84ff` is 3.65:1 |

Board scale (board.css:860-866, scoped to `#root.is-board`)

| Token | Value |
| --- | --- |
| `--board-text-secondary` | `rgba(255,255,255,0.6)` |
| `--board-text-tertiary` | `rgba(255,255,255,0.4)` |
| `--board-divider` | `rgba(255,255,255,0.08)` |
| `--board-ok` | `#30d158` |
| `--board-problem` | `#ff453a` |

Warning and status

| Name | Value | Where |
| --- | --- | --- |
| `--warning-bg` | `rgba(128,78,18,0.38)` | Base token |
| `--warning-border` | `rgba(243,201,105,0.46)` | Base token |
| Warning text | `#ffd27a` | Edit-open panel border, other-controller notice, site error |
| Destructive text | `#ff9f95` | Discard buttons on the board |
| Rail status dots | listening `#34c759`, paused `#ffc15c`, problem `#ff453a`, silence `#ffd60a`, dropped `#ff9f0a`, behind `#5ac8fa` | controls.css:215-268 |
| Ready check dots | ready `#34c759`, not ready `#ff453a` (board: `#30d158` and `#ff453a`) | settings.css:465-481 |
| Active mode tint | `rgba(10,132,255,0.22)` fill with a 1px `rgba(10,132,255,0.55)` ring, white text (the segmented mode control, Show now) | board.css |
| Amber banner | fill `rgba(128,78,18,0.38)`, 1px `rgba(255,210,122,0.55)` border, title `#ffd27a`, button `#ffd27a` with text `#2a1d08` | board.css, one row, one reason at a time |
| Clear armed | `rgba(255,69,58,0.2)` fill, `rgba(255,69,58,0.65)` border, text `#ffb4a8`, label "Clear all?" for 3s | board.css |
| Status capsule | listening green `rgba(48,209,88,0.14)`, paused and "No speech heard" gold `rgba(255,210,122,0.14)`, problem red `rgba(255,69,58,0.16)` | board.css, follows the rail level |

Page background (base.css:76-79): `--bg #0a0b10`, `--bg-soft #14161d`, a radial blue glow at the top, a faint gold glow at the bottom right.

TV and reading surface (base.css:23-36)

| Token | Value |
| --- | --- |
| `--text` | `#f5f7fb` |
| `--muted` | `#b8bfcd` |
| `--accent` | `#78b7ff` |
| `--panel` | `rgba(22,25,33,0.92)` |
| Card edge per mode (layout.css:318-359) | speaker `rgba(255,138,105,0.78)`, speaker-alt `rgba(255,178,158,0.78)`, information `rgba(120,183,255,0.75)`, song `rgba(120,220,190,0.72)`, prayer `rgba(243,201,105,0.78)`, manual `rgba(220,227,242,0.7)` |

## Type

Font families

| Use | Stack |
| --- | --- |
| Operator chrome | `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif` |
| Reading line (TV card text) | `'Atkinson Hyperlegible Next'` (vendored variable font, weights 300-800), then the system stack |

Board scale (design comment at board.css:852-860)

| Size | Weight | Use |
| --- | --- | --- |
| 11px, caps | 600 | Section labels, `.eyebrow` |
| 12px | 400 | Secondary text, notes, tags |
| 13px | 500 | Controls, body, Send now is 600 |
| 15px | 600 | Panel titles, Send, Edit and Reject (44px tall) |
| 36px | 600 | The held card, in Atkinson Hyperlegible Next (line height 1.1), so line breaks match a 1920 wide TV |
| 10.5px | 600 | The TV thumbnail: the TV's 84px type at 240 of 1920 pixels |

Settings follows the same scale: 11px caps for a group label, 13px / 600 for a field label, 12px for its note, 17px / 600 for the dialog title. The "Meeting Companion" eyebrow over the Settings title is gone; the rail keeps its own `.eyebrow` at 11px.

TV card text (layout.css:529-540, base.css:13-20): `--font-size 84px`, weight 600, `line-height 1.08`, `letter-spacing 0.01em`, `text-wrap: balance`, `--line-gap 0.28em`, `--display-margin 4.5%`.

## Radii

| Token | Value |
| --- | --- |
| `--chrome-radius-sm` | 6px (controls) |
| `--chrome-radius-md` | 10px (panels, cards on the board) |
| `--chrome-radius-lg` | 12px (dialogs) |
| TV card | 24px |
| TV display panel | 28px |
| Base button and input | 14px (base.css:83-89, overridden to 6px in the board) |

## Spacing and size

| Token | Value |
| --- | --- |
| `--chrome-space-1` | 4px |
| `--chrome-space-2` | 8px |
| `--chrome-space-3` | 12px |
| `--chrome-space-4` | 16px |
| `--chrome-space-5` | 24px |
| `--chrome-focus-ring-width` / `-offset` | 2px / 1px, colour `--chrome-accent` |

Heights on the board: top bar 52px, toolbar buttons 36px, Send, Edit and Reject 44px, panel controls and inputs 32px, smallest hit area 24px. The top bar is five fixed-width groups that never wrap: status capsule 176px, Start listening or Stop 144px with Pause and Undo 104px each, Send now 112px, the segmented mode control, the TV capsule 196px; then icons, a gap, a divider and Clear (116px). These are the 1496px sizes; below that the bar compacts in three steps (key caps go; buttons keep only their icons; the TV capsule keeps only its dot and chevron), measured to fit with Clear armed from 901px up. Board grid gap and padding 8px, default side columns 300px left and 340px right, TV thumbnail 240 by 135px. Settings dialog: fixed `min(960px, 100vw - 2rem)` by `min(720px, 100dvh - 2rem)`, nav column 180px, every nav row 36px with a 16px symbol, selected row a `--chrome-accent-fill` fill with white text, on and off settings as 40 by 24px switches.

Reading pace preview card: 210px tall, reader typeface at weight 600, mode edge on the left. Status popover 340px wide. Shortcuts sheet `min(844px, 100vw - 2rem)`, rows 44px, keys as 12px monospace caps. Board-off rail at 1496 by 840: Mode tiles 52px, Stop and Pause 36px, inset list rows 38px, Clear 40px, labels 13px sentence case, group labels 12px (not 11px caps), Send now (28px pill) and the selected mode on `--chrome-accent-fill`; Clear in red text. Collapsed rail 64px, its buttons 51px wide. Display docks inside the 220px rail.

Increased contrast (`prefers-contrast: more`, in `contrast.css` only, imported last by `style.css` and never by the TV page): separators `#8e8e93`, secondary text `#d1d1d6`, 2px solid borders on buttons, inputs, capsules, panels and dialogs, no translucent fill and no card gradient or shadow, selected segment, Send now and the primary buttons get a 2px white ring, focus is a 3px white outline, checked switches keep the solid accent, and the Speakers remove minus stays red (`#d70015`). The rules are `!important` on purpose, since the board styles key off ids. The TV canvas shown inside the controller (`.display-panel`) is the TV's own surface and is left as it is.

## Motion and focus

Buttons transition transform, background, border and shadow over 120 to 160ms. `prefers-reduced-motion: reduce` removes all transitions and animations (base.css:167-175). Focus is a 2px `--chrome-accent` outline.
