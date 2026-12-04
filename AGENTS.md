# Horologia

A calm, self-hosted household task manager with a deterministic recurrence
engine, embedded Starlark automation, and a React web UI.

## Project map

- `api/` — TypeSpec OpenAPI 3.1 contract (`api/main.tsp`)
- `crates/horologia-core/` — Pure domain types, deterministic recurrence &
  projection kernel
- `crates/horologia-store/` — SQLite WAL migrations and repositories
- `crates/horologia-starlark/` — Sandboxed `starlark-rust` automation engine and
  simulator
- `crates/horologiad/` — Axum HTTP server, OIDC/local/token auth, static web
  serving
- `crates/horoctl/` — CLI for health, tasks, rule validation, and offline
  simulation
- `packages/api-client/` — Generated TypeScript OpenAPI client shared by web
  (and future mobile)
- `web/` — React 19 + Vite (`vite-plus`) + Tailwind v4 + unstyled Radix UI SPA
- `docs/vision.md` — Architecture and product design spec

## Dev tool commands

Run `mise tasks ls --all` for the full list. Key commands:

- `mise run api-gen` — Compile `api/main.tsp` to OpenAPI and regenerate
  `@horologia/api-client`
- `mise run check` — Run all linters and formatters (`hk check --all`)
- `mise run fix` — Auto-fix formatting and lint issues (`hk fix --all`)
- `mise run test` — Run the Rust workspace test suite (`cargo test --workspace`)

## Project invariants

- All recurrence, dueness, and schedule preview math lives exclusively in
  `horologia-core` (Rust). Never duplicate date/recurrence calculations in
  TypeScript.
- Keep `api/main.tsp` as the single API contract; regenerate
  `@horologia/api-client` after any API change.
- Never use `any` or unsafe casts in TypeScript, and keep
  `unsafe_code = "forbid"` in Rust.
- Never add daisyUI or opinionated component theme frameworks; build web UI from
  Tailwind CSS v4 + unstyled Radix UI primitives.
