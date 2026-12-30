import type { SummarySnapshot } from "../api";
export type FailureReason = NonNullable<SummarySnapshot[string]["reason"]>;
export class SummaryError extends Error {
    constructor(readonly reason: FailureReason) {
        super(reason);
    }
}

export async function recoverSummary<Model>(
    primary: Model,
    fallback: Model | undefined,
    generate: (model: Model) => Promise<string | undefined>,
    pause = () => Bun.sleep(1000),
) {
    let model = primary;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const summary = await generate(model);
            if (summary) return summary;
            if (!attempt && fallback && fallback !== primary) {
                model = fallback;
                continue;
            }
            throw new SummaryError("validation");
        } catch (error) {
            if (error instanceof SummaryError) throw error;
            const cause = error as { statusCode?: number; name?: string; isRetryable?: boolean };
            if (cause?.statusCode === 429) throw new SummaryError("quota");
            if (
                !attempt &&
                (cause?.name === "TimeoutError" || cause?.isRetryable || Number(cause?.statusCode) >= 500)
            ) {
                await pause();
                continue;
            }
            throw new SummaryError("provider");
        }
    }
    throw new SummaryError("provider");
}
