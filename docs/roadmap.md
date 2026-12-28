# Engineering roadmap

[Home](../README.md) · [Architecture](architecture.md) · [Operations](operations.md)

## Implemented

- The responsive feed includes persistent dark mode and [keyboard and accessibility checks](operations.md#build-and-verify-the-interface).
- [AI evaluations](evaluations.md) replay synthetic responses offline and provide an opt-in model comparison.
- Strict TypeScript checks now include the browser, indexed access and optional properties. [Handler tests](../tests/http.test.ts) exercise the schemas behind the OpenAPI responses.
- [Contributor instructions](../AGENTS.md) and a [PR template](../.github/pull_request_template.md) describe verification and review.

## Proposed improvements

Expand the evaluation set as real review errors emerge. Keep synthetic fixtures separate from private publisher data. Track model quality across more topics before drawing conclusions from precision at five.

| Priority | Improvement | Acceptance check |
| --- | --- | --- |
| Reliability | Exercise Redis publication and recovery with a disposable Redis service in CI. | Interrupt staging and verify the previous feed remains readable. Restart a worker and verify saved summaries are skipped. |
| Testing | Generate date windows and candidate lists for property-based tests. | Across daylight saving boundaries and duplicates, selection respects the window, unique IDs and configured limit. |
| Accessibility | Test reading order and announcements with a screen reader. | Apply, Reset, AI Top 5 and retries work by keyboard. A screen reader announces loading and failure states. |
| Delivery | Verify the rollout after the Render hook with a bounded wait. | Report the expected release ID, readiness and article age separately. An old instance returning HTTP 200 must not pass as the new release. |
| Supply chain | Verify the published digest and provenance in the promotion workflow. | Reject artifacts from a different repository or workflow before invoking the deployment hook. |

## When to add infrastructure

Keep one writer per Redis key. Revisit distributed coordination if multiple workers need to publish concurrently. Consider semantic search only when readers need to search an archive beyond the published feed. Track failed searches first so retrieval quality can be measured. Neither change is required for the proposed PRs.
