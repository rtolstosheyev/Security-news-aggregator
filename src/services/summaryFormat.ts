import { Output } from "ai";
import { summarySystem } from "../templates/aiTemplates";
import { z } from "zod";

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
const point = z.string().trim().max(140).transform(normalize);
export const summarySchema = z.object({
    issue: point.describe("Affected product or organization and the reported issue"),
    impact: point.describe("Reported consequence or exposure, or an empty string"),
    action: point.describe("Specific fix or mitigation stated in the article, or an empty string"),
});
type Fields = z.infer<typeof summarySchema>;
const quote = z
    .string()
    .max(320)
    .describe("Exact supporting passage from the article, or empty when omitted");
export const supportedSchema = summarySchema.extend({
    evidence: z.object({ issue: quote, impact: quote, action: quote }),
});

export function summaryOptions(article: string) {
    return {
        prompt: article,
        system: summarySystem,
        output: Output.object({ schema: supportedSchema }),
        maxOutputTokens: 900,
    };
}

const placeholder =
    /^(?:n\s*\/\s*a|not (?:applicable|available|provided|specified|mentioned|reported)|none (?:reported|provided)|update now|take action)[.!]?$/i;
const absent =
    /^no (?:action|impact|issue|mitigation|fix|details?|information|recommendations?)(?: (?:is )?(?:required|needed|reported|provided|available|specified|mentioned|given|recommended|stated))?[.!]?$/i;

function meaningful(text: string) {
    const words = text.split(/\s+/).filter((word) => /[\p{L}\d]/u.test(word));
    return words.length >= 2 && /\p{L}/u.test(text) && !placeholder.test(text) && !absent.test(text);
}

// Keep decimals, versions, CVE identifiers, units and scale intact. Never sum counts.
function quantities(text: string) {
    return (
        text
            .toLowerCase()
            .replace(/(\d),(?=\d{3}\b)/g, "$1")
            .match(
                /cve-\d{4}-\d{4,}|[$€£]?\d+(?:\.\d+)*(?:%|\s*(?:million|billion|trillion|thousand|[kmgt]b|[kmb])\b)?/g,
            ) ?? []
    );
}
// Include token boundaries so an excerpt cannot clip a version or a count.
function containsExcerpt(source: string, excerpt: string) {
    let offset = source.indexOf(excerpt);
    while (offset !== -1) {
        const before = source.slice(Math.max(0, offset - 2), offset);
        const after = source.slice(offset + excerpt.length, offset + excerpt.length + 2);
        const clippedStart = /^[\p{L}\d]/u.test(excerpt) && /[\p{L}\d]$/u.test(before);
        const clippedEnd = /[\p{L}\d]$/u.test(excerpt) && /^[\p{L}\d]/u.test(after);
        const clippedNumber =
            (/^\d/.test(excerpt) && /(?:\d[.,]|[$£€])$/.test(before)) ||
            (/\d$/.test(excerpt) && /^(?:[.,]\d|%)/.test(after));
        if (!clippedStart && !clippedEnd && !clippedNumber) return true;
        offset = source.indexOf(excerpt, offset + 1);
    }
    return false;
}
function grounded(text: string, evidence: string, source: string) {
    const excerpt = normalize(evidence);
    if (!meaningful(excerpt) || !containsExcerpt(source, excerpt)) return false;
    const numbers = new Set(quantities(excerpt));
    if (!quantities(text).every((n) => numbers.has(n))) return false;
    // Do not turn a reported possibility or a denial into a confirmed incident.
    const uncertain = /\b(?:may|might|could|possible|potential|potentially|possibly|suspected)\b/i;
    const negated = /\b(?:no|never|not|without|unconfirmed)\b/i;
    if (uncertain.test(excerpt) && !uncertain.test(text)) return false;
    if (negated.test(excerpt) && !negated.test(text)) return false;
    if (
        /\d/.test(text) &&
        /\b(?:fix(?:ed)?|upgrade|update|patch(?:ed)?)\b/i.test(excerpt) &&
        /^(?:upgrade|update|patch)\b/i.test(text)
    )
        return true;
    const words = new Set(excerpt.toLowerCase().match(/[\p{L}\d]+/gu) ?? []);
    return (
        text
            .toLowerCase()
            .match(/[\p{L}\d]+/gu)
            ?.some(
                (word) =>
                    word.length >= 3 &&
                    !/^(the|and|for|was|are|has|with|from|that|this|can|may)$/.test(word) &&
                    words.has(word),
            ) || false
    );
}

export function supportedSummary(output: z.infer<typeof supportedSchema>, article: string) {
    const source = normalize(article);
    const field = (key: keyof Fields) =>
        grounded(output[key], output.evidence[key], source) ? output[key] : "";
    return formatSummary({ issue: field("issue"), impact: field("impact"), action: field("action") });
}
export function formatSummary(fields: Fields) {
    const issue = normalize(fields.issue);
    if (!meaningful(issue)) return undefined;
    const lines = [`• Issue — ${issue}`];
    const seen = new Set([issue.toLowerCase()]);
    for (const key of ["impact", "action"] as const) {
        const text = normalize(fields[key]);
        if (!meaningful(text) || seen.has(text.toLowerCase())) continue;
        seen.add(text.toLowerCase());
        lines.push(`• ${key === "impact" ? "Impact" : "Action"} — ${text}`);
    }
    return lines.join("\n");
}

export function currentSummary(value?: string) {
    const text = value?.trim();
    if (!text) return undefined;
    if (/^• (Issue|Impact|Action) —/.test(text)) {
        const fields = { issue: "", impact: "", action: "" };
        for (const line of text.split("\n")) {
            const match = /^• (Issue|Impact|Action) — (.*)$/.exec(line.trim());
            if (!match?.[1]) return undefined;
            fields[match[1].toLowerCase() as keyof Fields] = match[2] ?? "";
        }
        return formatSummary(fields);
    }
    const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
    const lines = text.startsWith("•")
        ? text.split("\n").map((line) => line.replace(/^•\s*/, ""))
        : Array.from(sentences.segment(text), (part) => part.segment.trim());
    return (
        lines
            .filter(meaningful)
            .map((line) => `• ${line}`)
            .join("\n") || undefined
    );
}
