---
name: "Inspekcja AI — Google Workspace"
description: "Calm, airy three-pane workspace design system inspired by Google Workspace and NotebookLM for technical building inspections."
---

## Overview

**Inspekcja AI** is a technical workspace for building inspectors preparing annual statutory building inspection protocols (*Roczne przeglądy budowlane*). The visual language draws directly from Google-family web applications: a calm, softly tinted canvas holds crisp white modular sheets separated by generous breathing room rather than heavy borders or drop shadows. Every control, tab, and badge is restrained so the inspector's focus stays on the inspection report, video evidence, and AI-extracted findings.

## Colors

The palette pairs neutral, cool-tinted paper surfaces with a single authoritative **Google Blue** primary accent for active states, primary actions, and AI triggers. Functional status colors (success green, warning amber, error red) are reserved strictly for protocol readiness, urgency tags, and validation states.

- **Primary (`#005BBF` / `#1A73E8`):** Primary calls to action, active navigation pills, focus rings, and AI assistant triggers.
- **Surfaces (`#F4F6FA` canvas, `#FFFFFF` sheets):** Tonal layering separates the three workspace panes without visual noise.
- **Status:** Green (`#137333`) for verified protocol items, amber (`#B06000`) for pending steps, and red (`#BA1A1A`) for urgent structural defects (*Pilne*).

```yaml
colors:
  primary: "#005BBF"
  on-primary: "#FFFFFF"
  primary-container: "#E8F0FE"
  on-primary-container: "#003A75"
  secondary: "#475E8C"
  on-secondary: "#FFFFFF"
  secondary-container: "#EDF0FF"
  on-secondary-container: "#1D3562"
  tertiary: "#9E4300"
  on-tertiary: "#FFFFFF"
  tertiary-container: "#FFEDE6"
  on-tertiary-container: "#552100"
  error: "#BA1A1A"
  on-error: "#FFFFFF"
  error-container: "#FCE8E6"
  on-error-container: "#8C1D18"
  success: "#137333"
  on-success: "#FFFFFF"
  success-container: "#E6F4EA"
  on-success-container: "#0D652D"
  warning: "#B06000"
  on-warning: "#FFFFFF"
  warning-container: "#FEF7E0"
  on-warning-container: "#7A4100"
  background: "#F4F6FA"
  on-background: "#191C23"
  surface: "#F4F6FA"
  surface-container-lowest: "#FFFFFF"
  surface-container-low: "#F8F9FD"
  surface-container: "#ECEDF7"
  surface-container-high: "#E4E7F2"
  on-surface: "#191C23"
  on-surface-variant: "#44474F"
  outline: "#747780"
  outline-variant: "#DADCE0"
```

## Typography

A three-role Google Fonts system balances editorial clarity with technical precision: **Red Hat Display** for document titles and section headings, **Commissioner** for UI controls and long-form inspection notes, and **Source Code Pro** for protocol numbers, timestamps, and file identifiers.

```yaml
typography:
  headline-lg:
    fontFamily: "Red Hat Display"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Red Hat Display"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.15px
  headline-sm:
    fontFamily: "Red Hat Display"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  title-md:
    fontFamily: "Commissioner"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Commissioner"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Commissioner"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Commissioner"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Commissioner"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Commissioner"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.25px
  label-sm:
    fontFamily: "Commissioner"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.3px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

The desktop workspace uses a **3-pane Fluid Grid** beneath a sticky 64px top bar: a 300px left panel (AI sources & protocol metadata), a spacious fluid center reading/editing sheet (max-width reading column inside a generous white card), and a 340px right panel (video evidence & AI photo findings). A strict 4px/8px spacing scale keeps gutters airy (`16px`–`24px`) so dense forms and transcripts never feel cramped.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
```

## Elevation & Depth

Hierarchy relies on **tonal surface separation** rather than heavy drop shadows. The outer workspace sits on `#F4F6FA`, primary panes sit as crisp `#FFFFFF` rounded sheets (`24px` radius) with subtle `1px` `#DADCE0` hairlines only where structure requires it, and nested cards or inputs use `#F8F9FD` (`surface-container-low`) with soft contrast.

## Shapes

Generous, friendly Google Material 3 geometry: `24px` (`lg`) for the three main workspace panes, `16px` (`md`) for media cards and finding items, `12px` (`DEFAULT`) for form inputs, and `9999px` (`full`) capsule pills for all buttons, tabs, and status chips.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 24px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and understated. Hover and focus states respond in `120ms`, while tab switches and collapsible drawers ease smoothly over `220ms` without layout-jarring bounces.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

Interface copy is written in clear, professional Polish using sentence case for headings, buttons, and labels. Action buttons use direct verbs (*Dodaj pliki*, *Importuj z Dysku*, *Zapytaj AI*, *Ponów wyszukiwanie*). Dates follow `DD.MM.YYYY` or `DD grudnia HH:MM`, and technical legal citations (*art. 62 ust. 1 pkt 1 lit. a–b*) remain compact and scannable.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
