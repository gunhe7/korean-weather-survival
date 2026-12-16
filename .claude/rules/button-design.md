# Cartoon Jelly Capsule Button Design System (Pixel-Calibrated Spec)

Mandatory button engineering spec pixel-measured directly from the user's official
reference button (`media_1797446230341_4ed11f21.png`, 976x390px capsule, aspect 2.50:1).
Apply this exact multi-layer construction — **including the thick deep-hue text outline** —
to **every button across the game**, preserving each button's semantic color family, layout size,
icons, and 120fps physics.

---

## 1. Exact Pixel-Measured Vertical Anatomy (Sky Blue Reference, y = 0% -> 100%)

Sampled vertically across clean body (`x = 22%`, `h = 390px`):

| Vertical Band | Measured Height % | Exact Sampled Hex (Sky Blue) | CSS / SVG Role |
|---|---|---|---|
| **1. Outer Ink Outline** | `0% .. 4.5%` & `95.5% .. 100%` | `#000116` (deep midnight ink) | Crisp thick `border: 2.8px solid #000116` (hero `3px`, compact `2px`) + subtle grounded contact shadow (`0 3px 0 #000116, 0 6px 12px rgba(0, 1, 22, 0.36)`) — NO blurry neon outer halo |
| **2. Top & Side Luminous Bevel Rim** | `6% .. 11%` (~5.5%) | `#6cf6fb` -> `#a2f9fc` | Bright crisp inset top/side bevel (`inset 0 3.2px 0 #8ef8fc`, `inset 2.2px 0 0 rgba(142,248,252,0.58)`, `inset -2.2px 0 0 rgba(142,248,252,0.58)`) |
| **3. Convex Glossy Pigment Body** | `12% .. 81%` | `12% #57ddfd` -> `30% #32b3fa` -> `50% #006df3` -> `72% #003eeb` -> `80% #014af6` | Smooth, rich, deeply saturated convex vertical gradient with slight lift at `80%` right above the bottom bounce rim. **ZERO mesh/diamond pattern, ZERO harsh flat white sticker bar.** |
| **4. Bottom Inner Bounce Rim** | `82% .. 87%` (~5.5%) | `#0187fc` -> `#16b5fd` | Crisp glowing inner horizontal bounce rim sitting directly above the deep 3D lip (`inset 0 -6.4px 0.8px #14a8fd`) |
| **5. Deep 3D Bottom Lip** | `88% .. 94%` (~6.5%) | `#001cc3` -> `#01139f` | Thick, rich deep-saturated 3D bottom bevel directly inside the `#000116` outer ink border (`inset 0 -3.2px 0 #0018b0`) |
| **6. Upper-Left 3-Piece Crisp White Specular Trio** | Upper-left shoulder | `#ffffff` (pure crisp white) | `cl_candy_gloss_left.svg` (`left top / auto 94% no-repeat`): **(a) large plump tilted white oval**, **(b) tiny crisp circular satellite dot just upper-right of the oval**, **(c) medium tilted white droplet dot below-left along the shoulder curve**. Crisp vector edges, NO cloudy whitewash blob, NO 4-point star sparkles! |
| **7. Bottom-Right Curved Inner-Bevel Crescent Glint** | Bottom-right inner curve | `#b8fbff` -> `#ffffff` | `cl_candy_gloss_right.svg` (`right bottom / auto 76% no-repeat`): Sleek tapered bright cyan-white curved crescent hugging the bottom-right inner bounce rim (NO 4-point star sparkle!). Circular orbs use `cl_candy_orb.svg` with both reflections balanced inside `100x100`. |
| **8. Chunky White Text + Deep Analogous Outline** | Centered label | Fill `#ffffff`, Stroke `#011862` (exact pixel sample!) | Pure white bold rounded text (`color: #ffffff; -webkit-text-fill-color: #ffffff; font-weight: 900; paint-order: stroke fill;`) with **thick, dark, deeply saturated analogous-hue outline** (`-webkit-text-stroke: 3.6px var(--cl-txt-stroke)` standard, `4.4px` hero, `2.6px` compact) + matching crisp downward 3D text shadow (`0 2.2px 0 var(--cl-txt-stroke)`). |

Note: Keep `::after` reserved for the game's 120fps touch-point liquid paint bloom (`--cl-px`, `--cl-py`, `--cl-glow`) so tactile press physics remain intact.

---

## 2. Pixel-Calibrated 9-Family Color Table

Every color family follows the **exact same luminance & contrast ratios** measured from the Sky Blue reference (`#000116` outer ink + bright luminous top rim + rich saturated convex body dipping at 72% + bright bottom bounce rim + deep 3D bottom lip + very dark saturated analogous text stroke):

| Family | Body Gradient (`0% -> 28% -> 52% -> 76% -> 100%`) | Top Rim (`inset 0 3.2px`) | Bottom Bounce (`inset 0 -6.4px`) | Deep 3D Lip (`inset 0 -3.2px`) | Deep Text Stroke (`-webkit-text-stroke`) |
|---|---|---|---|---|---|
| **Sky Blue** (`sky`, exact ref) | `#57ddfd 0% -> #32b3fa 26% -> #006df3 54% -> #003eeb 78% -> #014af6 100%` | `#8ef8fc` | `#14a8fd` | `#0018b0` | `#011862` |
| **Sunny Gold** (`gold`) | `#ffe54a 0% -> #ffc114 26% -> #f59000 54% -> #de6900 78% -> #eb7a00 100%` | `#fff79c` | `#ffba24` | `#9c3c00` | `#541c00` |
| **Emerald Green** (`green`) | `#5ef78d 0% -> #26db63 26% -> #0cb844 54% -> #048f31 78% -> #08a33a 100%` | `#a8ffc4` | `#32e06b` | `#025e21` | `#023d18` |
| **Orchid Purple** (`purple`) | `#dc82ff 0% -> #b24ef7 26% -> #8824e6 54% -> #630ec4 78% -> #7316d6 100%` | `#f0c4ff` | `#be66ff` | `#3d0685` | `#28045e` |
| **Crimson Red** (`red`) | `#ff7086 0% -> #f53653 26% -> #db1432 54% -> #b50721 78% -> #c70c29 100%` | `#ffc2cc` | `#ff5972` | `#750415` | `#4f0410` |
| **Blaze Orange-Red** (`blaze`) | `#ff9d42 0% -> #fa5c22 26% -> #e02812 54% -> #b81108 78% -> #cc190d 100%` | `#ffde9e` | `#ff7a3b` | `#780904` | `#520a04` |
| **Mint Teal** (`teal`) | `#54f5df 0% -> #1ed1bc 26% -> #08a89a 54% -> #037f78 78% -> #06948c 100%` | `#b2fff5` | `#2ee0cb` | `#02524f` | `#023838` |
| **Royal Navy** (`navy`, inactive/secondary) | `#4c7be0 0% -> #2e58ba 26% -> #1b3d91 54% -> #10286b 78% -> #163380 100%` | `#8ab8ff` | `#3f6fd4` | `#09184a` | `#040e38` |
| **Pearl Ice** (`ice`, light buttons) | `#ffffff 0% -> #eaf4ff 28% -> #cce2fc 58% -> #b0cef5 82% -> #c2dcf9 100%` | `#ffffff` | `#e4f2ff` | `#6c94c7` | `#ffffff` (fill `#0a245e`) |

---

## 3. Guardrails & Preserved Systems

- **NO Mesh / Diamond Pattern**: Button bodies are silky smooth convex jelly with zero grid/diamond textures.
- **NO 4-Point Star Sparkles**: Use ONLY the crisp 3-piece upper-left pure-white specular trio + sleek bottom-right curved inner-bevel crescent glint.
- **Compact Buttons (`<= 34px` height, header `+`, small `X`, micro pills)**: Scale border to `2px`, inset rims proportionally (`top 2.2px`, `lip -2.2px`, `bounce -4.4px`), and `-webkit-text-stroke` to `2.4px` so small labels stay razor-sharp.
- **Sub-chips inside buttons (`.rmt-sub` etc.)**: Exempt from inherited `-webkit-text-stroke` so tiny dark pills stay legible.
- **Disabled Buttons**: Desaturate smoothly (`filter: saturate(0.35) brightness(0.84)`) while keeping the crisp `#000116` jelly silhouette.
- **Bottom Dynamic Menu Bar (`#bottom-nav .dyn-nav-thumb`)**: Preserve Section 33 (`hd317` sky-blue jelly orb + 120fps drag/spring physics) untouched.
- **Preserve**: `.home-mode-pick-btn` illustrated PNG cards, `.hidden { display: none !important }`, `#rank-scroll-body > * { flex: 0 0 auto !important }`, `.vault-modal` `openOverlayChewy` animation, and zero Unicode emojis anywhere.
