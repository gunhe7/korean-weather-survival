# Luminous Candy-Gloss Button Design System (David Raskin Method)

Mandatory button engineering spec learned from the user's reference tutorial
("Easy Button Design for beginners | Photoshop tutorial", David Raskin, `https://youtu.be/qCH-ImjzZzo`).
Apply this exact multi-layer construction to **every button across the game** (preserving each button's semantic color family, layout size, icons, and 120fps physics).

---

## 1. Core Visual Philosophy (Non-Negotiable)

1. **NO Muddy Black Shadows or Harsh Flat Black Borders**:
   - Shadows, inner creases, drop shadows, and text outlines MUST use **saturated analogous dark hues** (e.g., warm reddish-brown `#b24f3c` / burnt orange `#b84a00` on gold/orange buttons — NEVER pure black `#000000` or heavy muddy `#010e32` slabs).
   - Outer edges glow with a **luminous colored bevel rim** (brightest pale-tinted highlight along the top edge, rich mid-hue sides, warm glowing bottom rim) plus a subtle colored outer ambient glow so buttons pop cleanly against dark blue/navy game panels.
   - Where a button sits over a very light background, use only a crisp hairline (`1px`) deep-analogous-hue outer separation shadow — never a heavy black cartoon border.
2. **Plump Tactile "Candy / Inflated Pill" Feel**:
   - Pill buttons use full capsule curvature (`border-radius: 999px`) and icon/orb buttons use `border-radius: 50%`.
   - Avoid rigid flat rectangles, skewed boxes (`skewX`), or harsh sticker-like white bars. Every highlight is softly feathered and integrated into the glossy candy surface.
3. **Zero Aspect-Ratio Distortion**:
   - Never stretch a single full-width SVG horizontally across buttons of varying widths.
   - Anchor corner specular SVGs independently (`left top` and `right bottom`) with `background-size: auto ...` so ovals, droplets, and 4-point star glints stay geometrically crisp on 32px orbs and 320px hero CTA pills alike.

---

## 2. Exact 9-Layer Anatomy (Photoshop -> CSS / SVG Mapping)

Build every button from bottom to top using these exact 9 layers:

| # | Photoshop Tutorial Layer | CSS / SVG Implementation |
|---|---|---|
| 1 | **Base Plump Silhouette + Colored Drop Shadow & Outer Glow** (`880x292`, Inflate ~4%, warm Drop Shadow `6px` + colored under-glow) | `border-radius: 999px` (or `50%` for orbs); `box-shadow` with warm saturated 3D bottom lip (`0 3px 0 var(--cl-lip-*)`), soft colored drop shadow (`0 5px 12px var(--cl-drop-*)`), and soft colored outer glow (`0 0 14px var(--cl-glow-*)`) |
| 2 | **3 Stacked Inside Gradient Strokes + Bevel & Emboss** (`24px` + `23px` + thin `#ffa200` top rim; `Inner Bevel`, `Linear Dodge 47%`) | Bright luminous `border: 2px solid var(--cl-rim-*)` + multi-stop inset shadows: bright pale top rim (`inset 0 2.5px 1px var(--cl-top-rim-*)`), subtle luminous side rim (`inset 2px 0 1px` / `inset -2px 0 1px`), and warm bottom inner bounce rim (`inset 0 -3px 1px var(--cl-bot-rim-*)`) |
| 3 | **Body Tone Linear Gradient + Centered Radial Inner Luminosity** (`#fbc213` base + Linear `90deg` + Radial `150%` inner glow) | Multi-layer `background-image`: centered `radial-gradient(ellipse 74% 68% at 50% 42%, var(--cl-core-*), transparent 76%)` over vibrant multi-stop vertical `linear-gradient(180deg, ...)` |
| 4 | **Dual Analogous Inner Shadows** (Top cream bounce `21%` + Bottom warm reddish-brown `#b24f3c` `100%`, `-90deg`) | Deep saturated colored inner crease just above the bottom luminous rim (`inset 0 -6px 7px -2px var(--cl-crease-*)`) + soft pale upper inner bounce (`inset 0 5px 8px -2px var(--cl-top-bounce-*)`) — NEVER black |
| 5 | **Subtle Diamond / Harlequin Micro-Pattern** (`Soft Light`, `32%` opacity, masked away from upper gloss) | Delicate CSS diagonal repeating diamond facet texture (`repeating-linear-gradient(45deg, ...)` + `repeating-linear-gradient(-45deg, ...)` at subtle low opacity `~0.06–0.09`, faded cleanly under the upper gloss band) |
| 6 | **Softened Upper Gloss Pillow (`Rectangle 2`)** (Upper ~55% rounded sheen, `~32%` opacity, feathered/blurred edges) | Smooth top-half translucent dome `linear-gradient(180deg, rgba(255,255,248,0.38) 0%, rgba(255,255,242,0.16) 44%, rgba(255,255,255,0) 56%)` — softly feathered, never a hard horizontal cut line |
| 7 | **Upper-Left Tilted Specular Oval + Companion Dot + Bottom-Right Bounce (`Ellipse 1`, `copy`, `copy 2`)** | `::before` dual-anchored vector SVGs: `url('assets/ui/cl_candy_gloss_left.svg') left top / auto 94% no-repeat`, `url('assets/ui/cl_candy_gloss_right.svg') right bottom / auto 74% no-repeat` (and `cl_candy_orb.svg` for circular buttons) |
| 8 | **Crisp Horizontal Top & Bottom Rim Light Streaks (`Highlights` & `Highlights copy`)** | Two razor-soft horizontal elliptical radial-gradient gleams centered along the top border (`50% 0%`) and bottom border (`50% 100%`) in the CSS `background` stack |
| 9 | **4-Point Star Sparkles (`Layer 2` & `copy`) + Colored-Outline White Text** | Subtle glowing 4-point star glint integrated into `cl_candy_gloss_left.svg` (top-left shoulder) and smaller secondary glint in `cl_candy_gloss_right.svg` (bottom-right rim); text is pure `#ffffff` with thick saturated analogous outline (`paint-order: stroke fill; -webkit-text-stroke: ... var(--cl-txt-stroke-*)`) and warm colored text-shadow |

Note: Keep `::after` reserved for the game's existing 120fps touch-point liquid paint bloom (`--cl-lx`, `--cl-ly`) so tactile press physics remain intact.

---

## 3. Analogous Color Palette Table (All 9 Game Pigment Families)

Every color family uses **harmonious analogous hues** (never muddy black):

| Family | Body Gradient (Top -> Mid -> Bot) | Radial Inner Core | Luminous Rim / Top Edge | Analogous Crease (`Inner Shadow #2`) | 3D Lip & Outer Glow | Text Stroke |
|---|---|---|---|---|---|---|
| **Gold / Orange** (`--cl-*-gold`, tutorial hero) | `#ffe436` -> `#fbc213` -> `#ff9900` -> `#f06800` | `#fff480` | `#fff46a` / `#fff9b8` | `#b24f3c` | lip `#c95400`, glow `rgba(255,180,20,0.48)` | `#b84a00` |
| **Sky Blue** (`--cl-*-sky`) | `#5ee2ff` -> `#1db8ff` -> `#0d8eff` -> `#0564e8` | `#a6f3ff` | `#9ef4ff` / `#d4fcff` | `#0b47a8` | lip `#0649b8`, glow `rgba(38,188,255,0.46)` | `#0a429e` |
| **Emerald Green** (`--cl-*-green`) | `#7dff9e` -> `#2ee86c` -> `#12c44d` -> `#079938` | `#b8ffc9` | `#b0ffc4` / `#dcffe6` | `#086e33` | lip `#06702d`, glow `rgba(36,224,104,0.46)` | `#07632a` |
| **Orchid Purple** (`--cl-*-purple`) | `#e89cff` -> `#be5cff` -> `#9832f5` -> `#7217d6` | `#f5c7ff` | `#f2b8ff` / `#fae0ff` | `#53149e` | lip `#5110a6`, glow `rgba(182,86,255,0.46)` | `#4c1094` |
| **Crimson Red** (`--cl-*-red`) | `#ff8a9b` -> `#ff4560` -> `#e81e3c` -> `#c20c29` | `#ffb8c2` | `#ffb3be` / `#ffe0e5` | `#8f1328` | lip `#8c0a1e`, glow `rgba(255,66,94,0.46)` | `#870d20` |
| **Blaze Orange-Red** (`--cl-*-blaze`) | `#ffb357` -> `#ff6e2b` -> `#ed3518` -> `#c91810` | `#ffd48a` | `#ffd080` / `#ffebc2` | `#991f14` | lip `#99150c`, glow `rgba(255,96,38,0.48)` | `#941b0e` |
| **Mint Teal** (`--cl-*-teal`) | `#7affeb` -> `#28e0ca` -> `#0cb8a8` -> `#058f87` | `#bdfff5` | `#b3fff3` / `#e0fffa` | `#066664` | lip `#046361`, glow `rgba(36,224,202,0.45)` | `#055c5a` |
| **Royal Navy** (`--cl-*-navy`, secondary/inactive) | `#5788e8` -> `#3662c4` -> `#23479c` -> `#163175` | `#84b2ff` | `#85b5ff` / `#c2dcff` | `#0e2259` | lip `#0d1e4f`, glow `rgba(68,124,235,0.36)` | `#0c1f52` |
| **Pearl Ice** (`--cl-*-ice`, light buttons) | `#ffffff` -> `#eef6ff` -> `#d6e9ff` -> `#b8d7fc` | `#ffffff` | `#ffffff` / `#ffffff` | `#7aa4d6` | lip `#6c96c9`, glow `rgba(180,218,255,0.42)` | `#ffffff` (dark text `#163c7a`) |

---

## 4. Sizing, Small Buttons & Layout Guardrails

- **Tiny / compact buttons (`<= 34px` height, header pills, small badges, close `X` buttons)**:
  - Automatically soften rim thickness (`border-width: 1.5px`) and dial down sparkle/gloss intensity slightly so icons and small labels stay crisp and legible.
- **Disabled / locked buttons**:
  - Desaturate slightly (`filter: saturate(0.35) brightness(0.84)`) while keeping the smooth candy silhouette (never fall back to ugly flat gray boxes).
- **Preserve Functional Systems**:
  - Keep `#bottom-nav` (`.dyn-nav-bar`, `.dyn-nav-thumb`) and `#home-comp-mode-toggle` (`1대1 / 2대2`) 120fps physics intact while upgrading their button orb/capsule surfaces to the candy-gloss tokens.
  - Keep all `.hidden { display: none !important }` rules and `#rank-scroll-body > * { flex: 0 0 auto !important }` rules intact.
  - Never add Unicode emojis anywhere.
