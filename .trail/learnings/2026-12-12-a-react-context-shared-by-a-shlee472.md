---
title: "A React context shared by a component and a hook stays private to the hook file, handed out as a provide function"
author: Shlee472
date: 2026-12-12
branch: lshwan/hook-exports
cost: { minutes: 10, tokens: 171115 }
id: l-4487416e
scope: repo
status: active
src: agent
touches:
  - app/native/useBackHandler.tsx
  - app/native/BackScope.tsx
  - scripts/review/architecture-rules.ts
---

## Decided
Hook files export only hooks and types (user-approved rule). A React context that a component must provide and a hook must consume therefore has no exportable home: components may import only components, hooks and domain (so not an app module), and hooks may not import components. The context stays private to the hook file; the hooks that own a stack return a provide function `(children) => <Context value>…`, and a static component renders it, so callers keep their JSX shape.

## Tried and ruled out
Moving the context to an app module: component-imports refuses the provider components. A hook returning a component: lint react(static-components) refuses it. Making the provide function stable with useState is unnecessary; it is not a component, so returning a fresh one each render keeps the exact value (null while a layer is closed).

## Watch out
The hook-exports check is regex-based: it reads only the first name of a multi-declarator `export const a = …, b = …`. It judges a default export by its declared or local name, never as `default`.

In the code: app/native/useBackHandler.tsx (backScopeOf, ProvideBackScope), app/native/BackScope.tsx, scripts/review/architecture-rules.ts (hookExportViolations, exportedValues).
