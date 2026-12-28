# Engineering roadmap

[Home](../README.md) · [Architecture](architecture.md) · [Operations](operations.md)

These are proposals. Each can run in the existing Bun app, on a developer machine or in GitHub Actions. Start with the first item because a well-formatted security summary can still report the wrong affected version.

## Next three pull requests

1. **Measure AI quality.** Create a small set of synthetic articles with reviewed facts and relevance labels. Include a patch with no evidence of active exploitation, an article with no mitigation, duplicate stories and instructions embedded in publisher text. Record the expected issue, allowed claims and unsupported claims for each example.
   - On every PR, replay saved responses offline. Fail on malformed output, unknown or duplicate IDs and known false claims in the fixtures. This checks the application logic only.
   - Before changing a prompt or model, run an opt-in comparison on the same inputs. Record model ID, prompt revision, tokens, latency and how many of the five selected stories reviewers marked relevant. Review each new claim against the source. Block the change if it introduces unsupported exploitation or remediation advice.
   - Cap live requests per run and stop on a provider limit. Keep credentials out of fork PRs. Publish only synthetic inputs and redacted results.
2. **Check the browser and API together.** Enable TypeScript checking for the browser script or migrate it to TypeScript. Enable `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` incrementally. Derive API types and OpenAPI responses from shared Zod schemas. Exercise the real HTTP handler with fake storage and model responses. Fail CI if a response drifts from its schema, including the 409 and 429 paths.
3. **Make AI-assisted contributions repeatable.** Add a root `AGENTS.md` with setup commands, architecture boundaries, secret handling and the offline test procedure. Add a PR template asking for the behavior change, a reproducing test and any prompt comparison. Verify that a clean checkout can run the documented checks without production credentials. Keep human review for security, prompt and deployment changes.

## After the baseline

| Priority | Improvement | Acceptance check |
| --- | --- | --- |
| Reliability | Exercise Redis publication and recovery with a disposable Redis service in CI. | Interrupt staging and verify the previous feed remains readable. Restart a worker and verify saved summaries are skipped. |
| Testing | Generate date windows and candidate lists for property-based tests. | Across daylight saving boundaries and duplicates, selection respects the window, unique IDs and configured limit. |
| Accessibility | Add keyboard and automated accessibility checks to Playwright. | Apply, Reset, AI Top 5 and retries work by keyboard. A screen reader announces loading and failure states. |
| Delivery | Verify the rollout after the Render hook with a bounded wait. | Report the expected release ID, readiness and article age separately. An old instance returning HTTP 200 must not pass as the new release. |
| Supply chain | Verify the published digest and provenance in the promotion workflow. | Reject artifacts from a different repository or workflow before invoking the deployment hook. |

## When to add infrastructure

Keep one writer per Redis key. Revisit distributed coordination if multiple workers need to publish concurrently. Consider semantic search only when readers need to search an archive beyond the published feed. Track failed searches first so retrieval quality can be measured. Neither change is required for the proposed PRs.
