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
| 5 | **Clean Smooth Glossy Body (NO Mesh / Diamond Pattern)** | **OMITTED per user preference**: Keep the button surface silky smooth with ZERO diamond/harlequin/mesh grid patterns. |
| 6 | **Softened Upper Gloss Pillow (`Rectangle 2`)** (Upper ~55% rounded sheen, subtle opacity, feathered/blurred edges) | Subtle top-half translucent dome `linear-gradient(180deg, rgba(255,255,248,0.22) 0%, rgba(255,255,242,0.11) 26%, rgba(255,255,242,0.05) 44%, rgba(255,255,255,0) 56%)` — never overly bright or washed-out, never a hard horizontal cut line |
| 7 | **Upper-Left Tilted Specular Oval + Companion Dot + Bottom-Right Bounce (`Ellipse 1`, `copy`, `copy 2`)** | `::before` dual-anchored vector SVGs: `url('assets/ui/cl_candy_gloss_left.svg') left top / auto 94% no-repeat`, `url('assets/ui/cl_candy_gloss_right.svg') right bottom / auto 74% no-repeat` (and `cl_candy_orb.svg` for circular buttons) |
| 8 | **Crisp Horizontal Top & Bottom Rim Light Streaks (`Highlights` & `Highlights copy`)** | Two razor-soft horizontal elliptical radial-gradient gleams centered along the top border (`50% 0%`) and bottom border (`50% 100%`) in the CSS `background` stack |
| 9 | **4-Point Star Sparkles (`Layer 2` & `copy`) + Colored-Outline White Text** | Subtle glowing 4-point star glint integrated into `cl_candy_gloss_left.svg` (top-left shoulder) and smaller secondary glint in `cl_candy_gloss_right.svg` (bottom-right rim); text is pure `#ffffff` with thick saturated analogous outline (`paint-order: stroke fill; -webkit-text-stroke: ... var(--cl-txt-stroke-*)`) and warm colored text-shadow |

Note: Keep `::after` reserved for the game's existing 120fps touch-point liquid paint bloom (`--cl-lx`, `--cl-ly`) so tactile press physics remain intact.

---

## 3. Analogous Color Palette Table (All 9 Game Pigment Families)

Every color family uses **harmonious analogous hues** (never muddy black):

| Family | Body Gradient (Top -> Mid -> Bot) | Radial Inner Core | Luminous Rim / Top Edge | Analogous Crease (`Inner Shadow #2`) | 3D Lip & Outer Glow | Text Stroke |
|---|---|---|---|---|---|---|
| **Gold / Orange** (`--cl-*-gold`, tutorial hero) | `#f5c31e` -> `#ed9e05` -> `#e07600` -> `#c45200` | `rgba(255,224,96,0.26)` | `#f0be2e` / `#ffe37a` | `#9e3f28` | lip `#b04400`, glow `rgba(240,152,12,0.30)` | `#9e3c00` |
| **Sky Blue** (`--cl-*-sky`) | `#2ca9f5` -> `#1084e8` -> `#0763d1` -> `#0448ad` | `rgba(118,220,255,0.24)` | `#54bfff` / `#96deff` | `#083c94` | lip `#053ba3`, glow `rgba(24,156,240,0.30)` | `#07358a` |
| **Emerald Green** (`--cl-*-green`) | `#32d168` -> `#16b04b` -> `#0b9139` -> `#06702b` | `rgba(128,245,166,0.24)` | `#52d97e` / `#94f5b4` | `#065c29` | lip `#045c24`, glow `rgba(24,196,86,0.30)` | `#055222` |
| **Orchid Purple** (`--cl-*-purple`) | `#b858f2` -> `#9232e3` -> `#741bc4` -> `#570fa3` | `rgba(218,152,255,0.24)` | `#c778f5` / `#e2b0ff` | `#461087` | lip `#430c8c`, glow `rgba(154,68,232,0.30)` | `#3e0b7d` |
| **Crimson Red** (`--cl-*-red`) | `#ee455f` -> `#d91f3b` -> `#bd102b` -> `#990820` | `rgba(255,148,164,0.24)` | `#f27285` / `#ffa8b5` | `#7a0e20` | lip `#780819`, glow `rgba(228,48,76,0.30)` | `#730a1a` |
| **Blaze Orange-Red** (`--cl-*-blaze`) | `#f27a2e` -> `#e34a17` -> `#c9250d` -> `#a61308` | `rgba(255,182,108,0.24)` | `#f5974c` / `#ffc482` | `#85180e` | lip `#851008`, glow `rgba(235,78,28,0.32)` | `#80150b` |
| **Mint Teal** (`--cl-*-teal`) | `#26cfb9` -> `#0ead9b` -> `#078c81` -> `#046b65` | `rgba(128,245,230,0.24)` | `#54d9c8` / `#98f5e8` | `#045452` | lip `#035250`, glow `rgba(24,196,178,0.30)` | `#044a48` |
| **Royal Navy** (`--cl-*-navy`, secondary/inactive) | `#3c68c2` -> `#274ba1` -> `#1a357a` -> `#102359` | `rgba(104,152,240,0.22)` | `#5d8be0` / `#8fb8ff` | `#0a1a47` | lip `#091740`, glow `rgba(52,102,208,0.24)` | `#091842` |
| **Pearl Ice** (`--cl-*-ice`, light buttons) | `#eef6ff` -> `#d8e9fc` -> `#bdd7f5` -> `#9dc0eb` | `rgba(255,255,255,0.42)` | `#d9ebff` / `#f2f8ff` | `#6b94c7` | lip `#5c86ba`, glow `rgba(150,194,242,0.28)` | `#eef6ff` (dark text `#143670`) |

---

## 4. Sizing, Small Buttons & Layout Guardrails

- **Tiny / compact buttons (`<= 34px` height, header pills, small badges, close `X` buttons)**:
  - Automatically soften rim thickness (`border-width: 1.5px`) and dial down sparkle/gloss intensity slightly so icons and small labels stay crisp and legible.
- **Disabled / locked buttons**:
  - Desaturate slightly (`filter: saturate(0.35) brightness(0.84)`) while keeping the smooth candy silhouette (never fall back to ugly flat gray boxes).
- **Preserve Functional Systems & Explicit Exclusions**:
  - **Bottom Dynamic Menu Bar (`#bottom-nav .dyn-nav-thumb`)**: Keep its original `hd317` sky-blue Color-Liquid jelly orb (`linear-gradient(180deg, #28c4fd 0%, #169afd 38%, #0b74fd 66%, #045bfb 100%)` + `cl_jelly_gloss_orb.svg` + `#010e32` outline) — do NOT override it with Candy-Gloss tokens!
  - Keep `#home-comp-mode-toggle` (`1대1 / 2대2`) 120fps physics intact while keeping its candy-gloss thumb surface.
  - Keep all `.hidden { display: none !important }` rules and `#rank-scroll-body > * { flex: 0 0 auto !important }` rules intact.
  - Never add Unicode emojis anywhere.
  - Keep button saturation rich and grounded (avoid overly bright/pastel whitewashed highlights or glare).
