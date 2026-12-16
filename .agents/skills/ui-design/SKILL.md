---
name: ui-design
description: >-
  Improves UI/UX design for the apps/web Next.js and Tailwind CSS frontend,
  enforcing modern responsive layouts, clean typography, smooth animations,
  accessible color contrast, and full mobile compatibility. Use this skill when
  creating, redesigning, or polishing pages, components, or styles in apps/web.
---

# UI/UX Design Guide (`apps/web`)

Apply these standards whenever building or refining Next.js + Tailwind CSS interfaces in `apps/web/`. Reuse existing UI primitives in `apps/web/components/ui/` and brand tokens from `apps/web/tailwind.config.js` and `apps/web/app/globals.css`.

## 1. Visual System & Brand Consistency

Stay consistent with the SweetMarket palette and elevation tokens:
- **Core colors**: Primary `#E85D8E` (`sweet-pink`), hover/active `#C83F72` (`sweet-pink-dark`), soft highlight `#FFF0F5` (`sweet-pink-light`), cream `#FFF8EF` (`sweet-cream`), page background `#FAF8F6` (`sweet-bg`), surface `#FFFFFF`, border `#EEE6E9` (`sweet-border`).
- **Text colors**: Primary `#29252A` (`sweet-text`), secondary `#817781` (`sweet-muted`).
- **Surfaces & depth**: Prefer `rounded-2xl` / `rounded-3xl`, crisp `1px` borders (`border-[#EEE6E9]`), and soft shadows (`shadow-soft`, `shadow-card`) over heavy drop shadows.

## 2. Responsive Layout & Full Mobile Compatibility

Design mobile-first (`360px` up to `1920px+`), respecting custom Tailwind breakpoints (`watch: 180px`, `xs: 360px`, `3xl: 1920px`):
- **Zero horizontal overflow**: Always pair `min-w-0` with `flex` / `grid` children containing text or images, and use `truncate` or `break-words` where needed.
- **Touch targets & spacing**: Interactive controls (buttons, icon links, tabs, close icons) must have at least `44x44px` (`min-h-[44px] min-w-[44px]` or adequate padding) on mobile.
- **Safe areas & Telegram Mini App**: Respect `env(safe-area-inset-top/bottom)` on sticky headers, bottom bars, and modals so content never sits behind notches or Telegram WebApp controls.
- **Form inputs**: Keep input text at `>= 16px` (`text-base sm:text-sm`) on mobile viewports to prevent iOS Safari auto-zoom.
- **Adaptive grids & tables**: Stack multi-column forms (`grid-cols-1 md:grid-cols-2`), wrap dense action rows (`flex-wrap`), and convert wide admin/seller tables into card layouts or horizontally scrollable containers (`overflow-x-auto`) on mobile.

## 3. Clean Typography & Hierarchy

- **Font pairing**: Use `font-sans` (`--font-inter`) for UI controls, body copy, and data; use `font-display` (`--font-playfair`) or `.font-candy` intentionally for hero headlines and brand moments.
- **Clear scale**: Separate page titles (`text-2xl sm:text-3xl font-black tracking-tight`), section headings (`text-lg sm:text-xl font-bold`), card titles (`text-base font-bold`), and metadata (`text-xs text-[#817781]`).
- **Numbers & readability**: Apply `tabular-nums` to prices, counters, order numbers, and analytics metrics. Keep paragraph widths comfortable (`max-w-prose`) with `leading-relaxed`.

## 4. Contrast & Accessibility (WCAG AA)

- **Contrast ratios**: Maintain at least `4.5:1` contrast for normal text and `3:1` for large text/icons. On `#FFF0F5` or `#FFF8EF` tinted surfaces, avoid light muted grays or low-opacity pinks for small text—darken to `#5E545E` or `#C83F72` where needed.
- **Button & badge legibility**: White text on `#E85D8E` should be `font-semibold` or `font-bold` (or use `#C83F72` for small text) for clear readability.
- **Keyboard & focus**: Preserve visible focus indicators (`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D8E]/50 focus-visible:ring-offset-2`).
- **Semantics**: Use native `<button>` for actions and `<Link>` for navigation; provide `aria-label` for icon-only buttons and `alt` text for product/store images.

## 5. Smooth Animations & Micro-Interactions

- **GPU-friendly properties**: Animate `transform` and `opacity` (and subtle `box-shadow` / `border-color`) rather than `width`, `height`, or `margin`.
- **Snappy timing**: Use `transition-all duration-200 ease-out` for hover/press states (`active:scale-[0.98]`), and `200ms–300ms` transitions for modals, drawers, and dropdowns (`framer-motion` or Tailwind transitions).
- **Perceived performance**: Show skeleton placeholders matching the final card/list dimensions instead of layout-shifting spinners, and reserve aspect ratios (`aspect-[4/3]`, `aspect-square`) on image containers.
- **Reduced motion**: Include `motion-reduce:transition-none motion-reduce:animate-none` on animated elements.

## 6. Verification Checklist

After modifying any UI in `apps/web`:
1. Run `npx tsc -p apps/web/tsconfig.json --noEmit`.
2. Run `npm run lint --workspace=apps/web`.
3. Verify visual layout, spacing, contrast, and zero horizontal scroll across mobile (`360px`), tablet (`768px`), and desktop (`1280px+`) breakpoints.
