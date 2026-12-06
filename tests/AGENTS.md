# Tests (`tests/`)

Both suites run against a live local deployment: bring it up with `task up`.
The test tasks refuse any kube context other than `opendefence-kind`.

## Setup

`task test:api` and `task test:ui` run `task test:setup` first. It writes
gitignored credentials from the cluster into `tests/api/testcas/`,
`tests/api/testjwts/` and `tests/ui/testcerts/` (leave these folders to it),
and seeds two admins: `pytestadmin` (API) and `PLAYWRIGHTADMIN` (UI). The
callsigns are hard-coded in `taskfile.yaml` and in each suite
(`tests/api/conftest.py`, `tests/ui/helpers/deployment.ts`); rename them in
all three at once.

## API (`tests/api/`)

- uv project, Python 3.14. `libpvarki` resolves from the private Nexus index declared in `pyproject.toml`.
- pytest-asyncio runs in `auto` mode. Shared fixtures and URL helpers live in `conftest.py`.
- `RM_API_BASE` points the suite at another deployment; `TEST_PRODUCTS` limits the product tests to a comma-separated list of integrations.
- Lint: ruff (line length 120), mypy `--strict`, bandit.
- Pass pytest arguments after `--`: `task test:api -- -k invite_code -v`.

## UI (`tests/ui/`)

- Playwright in TypeScript, run in a Docker image built from `tests/ui/Dockerfile`. The Dockerfile's `mcr.microsoft.com/playwright` tag and `@playwright/test` in `package.json` move together, on the same version.
- `globalSetup.ts` mints a reusable invite code and reads the registered products through the admin certificate, then passes them to workers through env (`RM_INVITE_CODE`, `RM_PRODUCTS`).
- Specs import `test` from `@fixtures/admin` for an authenticated admin page, or from `@playwright/test` for unauthenticated ones, and sit in `tests/authed/` or `tests/unauthed/` to match. Locate elements by `getByTestId`.
- Two projects run every spec: `chromium` (desktop) and `android` (Pixel 7).
- `tests/screenshots/` runs only with `SCREENSHOTS=1`.
- `RM_BASE_URL` points the suite at another deployment.
- Lint: prettier, eslint (`--max-warnings 0`), `tsc --noEmit`, all through pnpm.
- Pass Playwright arguments after `--`: `task test:ui -- --project chromium`. Results land in `tests/ui/results/`.
