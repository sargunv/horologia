# Horologia

A self-hosted household task manager with a deterministic recurrence engine,
embedded Starlark automation, a React web UI, and native iOS/Android apps.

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
- `packages/api-client/` — Generated TypeScript OpenAPI client for web
- `web/` — React 19 + Vite (`vite-plus`) + Tailwind v4 + unstyled Radix UI SPA
- `mobile/` — Kotlin Multiplatform shared core & ViewModels (`:shared`), pure
  Jetpack Compose Material 3 Expressive + Navigation 3 + Glance Android app
  (`:androidApp`), and `ComposeSwiftUI` + WidgetKit iOS app (`iosApp/`)
- `docs/vision.md` — Architecture and product design spec

## Dev tool commands

Run `mise tasks ls --all` for the full list. Key commands:

- `mise deps api-gen` — Compile `api/main.tsp` to OpenAPI and regenerate
  `@horologia/api-client`. Runs automatically before `mise run` and `mise exec`
  when the client is missing or the TypeSpec changed; pass `--force` to rerun.
  mise only finds this provider from the repo root, so run mise commands there
  (e.g. `mise exec -- pnpm --dir web exec tsc --noEmit`), not from `web/`.
- `mise run check` — Run all linters and formatters (`hk check --all`)
- `mise run fix` — Auto-fix formatting and lint issues (`hk fix --all`)
- `mise run test` — Run the Rust workspace test suite (`cargo test --workspace`)

## API evolution & v0 epoch

**During the `v0` epoch, it is explicitly okay to make breaking API changes
whenever they make the design cleaner.** Do **not** pile on
backwards-compatibility shims, deprecated aliases, dual-field parsers, or legacy
fallbacks when adding features right now.

The `/api/v1` route prefix, `HealthResponse` handshake (`apiVersion`,
`minClientVersion`, `capabilities`), and `X-Horologia-Client` request header are
lightweight scaffolding put in place now to prepare for a future `v1.0` App
Store / Play Store release (when self-hosted servers and store-distributed
clients will skew in both directions and `/api/v1` will switch to additive-only
evolution with automated OpenAPI breaking-change checks).

Release tags are decoupled: `v*` for the server/web service and `android-v*` for
Android APK / F-Droid releases (`nightly` tracks `main`).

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

## Pull requests

- For UI changes, put screenshots in the PR description. Reference each file in
  the body and attach it with `gh pr edit`. `gh` uploads it and rewrites the
  reference to the hosted URL:
  `gh pr edit <n> --body-file body.md --attach './shot.png#Alt text'`, where
  `body.md` contains `![Alt text](./shot.png)`. Run it from the screenshots'
  directory.
