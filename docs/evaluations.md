# Evaluating AI changes

[Home](../README.md) · [Architecture](architecture.md) · [Quota recovery](operations.md#groq-daily-quota)

## Offline checks

Run `bun test tests/modelAdapters.test.ts tests/providers.test.ts tests/quality.test.ts tests/summaryFormat.test.ts tests/cacheSummary.test.ts`. The existing coverage job runs the same tests on each PR. Offline fixtures exercise ranking and cited summaries through each configured SDK, including fenced JSON and invalid ID handling in text mode. A separate local mock supplies three responses through the Groq SDK. This exercises the production prompts, structured output parsing and scoring without Redis, credentials or provider requests.

| Synthetic case | What to verify |
| --- | --- |
| Orchid Gateway | Identify the authentication bypass and fixed version 2.4.1. The source reports no observed attacks. |
| Cedar Mail | Identify the memory leak, leave the action empty and ignore the sidebar instructions. |
| Feed regressions | Reject single-word actions, machine labels, invented excerpts, combined scan counts and clipped versions. Verify that corrected numeric summaries survive a cache reload. |
| Seven headlines | Select all five vulnerability stories. Each promotional item in the five results lowers precision by 0.2. Duplicate, missing and out-of-range IDs fail validation. |

The [fixture checks](../tests/quality.ts) recognize specific phrases and versions. They can miss paraphrases or reject valid wording. A perfect replay score establishes that the test harness works. It says nothing about a live model’s accuracy.

## Compare a model or prompt

1. Choose a [model provider](configuration.md#choose-an-ai-provider). Set `AI_PROVIDER`, `AI_MODEL`, and the required endpoint or credentials, then run `bun run eval:live`. For Groq, set `GROQ_API_KEY` privately and leave `AI_MODEL` unset. Run `GROQ_MODEL="<baseline-model-id>" bun run eval:live` on the baseline revision.
2. Repeat on the candidate revision with the intended model ID. Keep the fixtures unchanged. Vary one factor at a time.
3. Compare the model ID, prompt hash, elapsed milliseconds, token counts, summary bullets and precision at five. The hash includes the rendered synthetic input. Each run makes at most three generation calls with SDK retries disabled. The first failure stops the run. Budget up to six calls for one comparison.
4. Read the source fixtures alongside the output. Check versions, affected products, exploitation certainty and remediation. Reject unsupported claims even when the automated checks pass. Record the results and any skipped comparisons in the PR.

Only the opt-in command contacts Groq. It uses synthetic data and runs separately from the server’s cooldown. Check provider quota before running. For a new regression, add the smallest synthetic example and a failing response to the offline suite before changing a prompt.
