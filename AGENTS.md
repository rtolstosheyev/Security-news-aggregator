# Working on the aggregator

Use Bun 1.5.0 from the repository root. Install dependencies with `bun install --frozen-lockfile`. Install the test browser with `bunx playwright install --only-shell chromium` or set `CHROMIUM_CHANNEL=chrome` for an installed Chrome.

## Verify a change

- Reproduce the behavior in a focused test under `tests/`. Run `bun run check` and `bun run coverage` before submitting. These checks use fixtures and require no production credentials.
- Run `bun run styles` before direct browser tests or after updating Tailwind classes. Keep the browser entry point in `src/resources/script.ts`. Bun transpiles it at startup. Use type-only imports there because the transpiler does not bundle runtime dependencies.
- For HTTP changes, update the schemas and OpenAPI paths in `src/api.ts` and exercise the real handler in `tests/http.test.ts`.
- For AI changes, review the [evaluation guide](docs/evaluations.md). Use synthetic data. Live evaluation spends quota and is a separate opt-in step.
- Keep provider credentials, local environment files and raw provider errors out of fixtures and PRs. Verify the destination key before starting the app because startup can publish to Redis.
- Keep editable Draw.io files alongside their SVG previews. Leave local Word and PowerPoint materials out of commits.
