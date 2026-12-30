import { generateText } from "ai";
import type { LanguageModel } from "ai";
import { examples, stories, checkSummary, scoreRanking } from "./quality";
import { rankingOptions } from "../src/services/aiService";
import { summaryRequest } from "../src/services/summaryFormat";
import { reducedTemplate } from "../src/templates/aiTemplates";

export async function evaluate(modelId: string, model: LanguageModel) {
    let calls = 0;
    function settings(options: { system: string; prompt: string }) {
        if (++calls > 3) throw new Error("Evaluation budget exceeded");
        const revision = new Bun.CryptoHasher("sha256")
            .update(JSON.stringify([options.system, options.prompt]))
            .digest("hex")
            .slice(0, 12);
        const start = Date.now();
        return {
            model,
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(45000),
            onFinish: ({
                usage,
            }: {
                usage: { inputTokens: number | undefined; outputTokens: number | undefined };
            }) => {
                console.log(
                    JSON.stringify({
                        modelId,
                        revision,
                        ms: Date.now() - start,
                        inputTokens: usage.inputTokens,
                        outputTokens: usage.outputTokens,
                    }),
                );
            },
        };
    }
    for (const example of examples) {
        const { options, resolve } = summaryRequest(example.article);
        const result = await generateText({ ...options, ...settings(options) });
        console.log(checkSummary(example, resolve(result.output)));
    }
    const options = rankingOptions(
        stories,
        "Security vulnerabilities and patches",
        "Promotions and training",
        5,
        reducedTemplate,
    );
    const result = await generateText({ ...options, ...settings(options) });
    const precision = scoreRanking(result.output);
    console.log({ precisionAtFive: precision });
    if (precision < 1) throw new Error("Ranking missed relevant stories");
}
