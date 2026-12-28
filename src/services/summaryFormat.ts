import { Output } from "ai";
import { summarySystem } from "../templates/aiTemplates";
import { z } from "zod";

const point = z
    .string()
    .trim()
    .max(140)
    .transform((text) => text.replace(/\s+/g, " "));

export const summarySchema = z.object({
    issue: point.describe("Affected product or organization and the reported issue"),
    impact: point.describe("Reported consequence or exposure, or an empty string"),
    action: point.describe("Specific fix or mitigation stated in the article, or an empty string"),
});

export function summaryOptions(article: string) {
    return {
        prompt: article,
        system: summarySystem,
        output: Output.object({ schema: summarySchema }),
        maxOutputTokens: 384,
    };
}
export function formatSummary({ issue, impact, action }: z.infer<typeof summarySchema>) {
    if (!issue) return undefined;
    return [`• Issue — ${issue}`, impact && `• Impact — ${impact}`, action && `• Action — ${action}`]
        .filter(Boolean)
        .join("\n");
}

export function currentSummary(value?: string) {
    const text = value?.trim();
    if (!text || text.startsWith("•")) return text || undefined;
    // Keep previously generated prose usable without another model request.
    const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
    return Array.from(sentences.segment(text), (part) => `• ${part.segment.trim()}`).join("\n");
}
