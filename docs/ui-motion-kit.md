# Meeting Buddy — UI & Motion Pattern Kit

Curated copy-paste patterns inspired by **Kokonut UI**, **Cult UI**, **Smooth UI**, **Skiper UI**, **Animata**, **Eldora UI**, **Hover.dev**, and the **Woday** Today-view reference — adapted for Meeting Buddy's Otter design tokens (`@fontsource-variable/inter`, `#105FD9` / `#3A81F6` accent, `#FFFFFF` / `#EDEDF0` / `#F7F7F8` light, `#121213` / `#09090A` / `#1B1B1C` dark) and `motion` (`prefers-reduced-motion` aware).

## 1. Luminous Day Summary Pill (Woday + Kokonut UI)
- Single rounded pill (`border-radius: 14px`, 1px hairline border, subtle surface tint) containing inline semantic chips:
  - Events chip (soft blue/coral tint)
  - Open tasks chip (soft amber/neutral tint)
  - Completed chip (soft green tint)
- Natural-language sentence: `"On <Weekday> you have [N meetings] and [M open tasks]"`

## 2. Spring-Animated Segmented / Date Strip (Smooth UI + Skiper UI)
- Use `motion.div` with `layoutId="today-active-day"` and `transition={{ type: 'spring', stiffness: 520, damping: 36 }}` (disabled when `reducedMotion`).
- Horizontal 7-to-14-day strip with crisp weekday micro-label + tabular day number.

## 3. Animated Task Checkbox (Smooth UI)
- Circular 18px checkbox (`border: 1.5px solid`) that draws an SVG checkmark (`pathLength: 0 -> 1`, `duration: 0.18s`) on toggle and softly dims/strikes completed text.

## 4. Floating Bottom Action Dock (Cult UI `toolbar-expandable` + Woday)
- Centered floating glass pill anchored at the bottom of Today / Timeline views (`backdrop-filter: blur(14px)`, 1px hairline border, soft elevation shadow) with quick triggers:
  - Quick Add Task
  - Jump to Today
  - Start Instant Recording
  - Filter (All / Open / Reminders / Follow-ups)

## 5. Action Dropdown per Task Row (Cult UI + Hover.dev)
- Each task row reveals a crisp `···` / action pill on hover/focus with one-click actions:
  - **Create Apple Reminder** (native macOS Reminders.app via `window.yogurt.tasks.createReminder`)
  - **Draft Follow-up Email** (opens Otter / Mail draft via `window.yogurt.tasks.draftEmail` + `window.yogurt.otter.openDraft`)
  - **Copy Email** (copies generated follow-up subject & body to clipboard)
  - **Send to Agent / Bot** (dispatches to Hermes / OpenClaw / Grok / custom webhook via `window.yogurt.tasks.sendToAgent`)
  - **Open Meeting** (navigates to `/note/<meetingId>`)

## 6. Notion-Style Vertical Timeline (Smooth UI + Eldora UI)
- Crisp 1.5px vertical rail (`border-l`) with semantic status dots (blue = decision, amber = follow-up, green = milestone, purple = action), meeting badge pill, and staggered subtle entrance (`opacity: 0 -> 1, y: 6 -> 0`, `delay: index * 0.03`).
