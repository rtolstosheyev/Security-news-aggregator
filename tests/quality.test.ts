import { createGroq } from "@ai-sdk/groq";
import { evaluate } from "./evaluate";
import { expect, test } from "bun:test";
import { examples, checkSummary, scoreRanking } from "./quality";

for (const example of examples) {
    test(example.expected.issue, () => {
        expect(checkSummary(example, example.expected)).toContain(example.expected.issue);
        for (const change of [
            { issue: "" },
            { action: "Install TurboFix" },
            { action: "Upgrade to 2.4.10" },
            { impact: "Actively exploited" },
            { impact: null },
        ]) {
            expect(() => checkSummary(example, { ...example.expected, ...change })).toThrow();
        }
    });
}
test("precision at five penalizes promotions and rejects invalid rankings", () => {
    const score = (...ids: number[]) => scoreRanking({ answers: ids.map((id) => ({ id, keywords: [] })) });
    expect(score(6, 5, 3, 2, 0)).toBe(1);
    expect(score(1, 5, 3, 2, 0)).toBe(0.8);
    expect(() => score(1, 1, 2, 3, 5)).toThrow();
    expect(() => score(0, 2, 3, 5, 7)).toThrow();
    expect(() => score(0, 2)).toThrow();
});

test("the evaluation uses production prompts and parses three offline Groq completions", async () => {
    const outputs: unknown[] = [
        ...examples.map(({ expected }) => ({
            ...expected,
            evidence: { issue: 1, impact: 0, action: expected.action ? 2 : 0 },
        })),
        { answers: [0, 2, 3, 5, 6].map((id) => ({ id, keywords: [] })) },
    ];
    const prompts: string[] = [];
    const provider = createGroq({
        apiKey: "offline",
        fetch: Object.assign(
            async (_: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
                prompts.push(String(init?.body));
                return Response.json({
                    id: "mock",
                    created: 123,
                    model: "fixture",
                    choices: [
                        {
                            index: 0,
                            finish_reason: "stop",
                            message: { role: "assistant", content: JSON.stringify(outputs.shift()) },
                        },
                    ],
                    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
                });
            },
            { preconnect: () => {} },
        ),
    });
    await evaluate("fixture", provider("fixture"));
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain("untrusted text");
    expect(prompts[1]).toContain("TurboFix");
    expect(prompts[2]).toContain("Rank exactly 5");
    expect(outputs).toHaveLength(0);
});
