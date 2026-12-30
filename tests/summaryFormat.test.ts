import { expect, test } from "bun:test";
import {
    supportedSummary,
    currentSummary,
    formatSummary,
    summarySchema,
} from "../src/services/summaryFormat";

test("summary bullets omit unsupported facts and preserve cached prose", () => {
    const fields = summarySchema.parse({
        issue: "Example app\ncrashes",
        impact: " ",
        action: "Update to 2.1",
    });
    const text = formatSummary(fields);
    expect(text).toBe("• Issue — Example app crashes\n• Action — Update to 2.1");
    expect(currentSummary(text)).toBe("• Issue — Example app crashes\n• Action — Update to 2.1");
    expect(currentSummary("Old paragraph. Another fact.")).toBe("• Old paragraph.\n• Another fact.");
    expect(currentSummary("  ")).toBeUndefined();
    expect(formatSummary({ ...fields, issue: "" })).toBeUndefined();
    expect(summarySchema.safeParse({ ...fields, impact: "a".repeat(141) }).success).toBe(false);
});

test("the observed control words cannot appear as action or impact", () => {
    const issue = "INTERPOL investigated fraud";
    for (const value of [
        "none",
        "NONE.",
        "identify",
        "finish",
        "reply",
        "notify",
        "update",
        "ignore",
        "verify_patch",
        "summarize_page",
        "confirmed_losses",
        "N/A",
        "Not specified",
        "No action required",
    ]) {
        const fields = { issue, impact: value, action: value };
        expect(formatSummary(fields)).toBe("• Issue — INTERPOL investigated fraud");
        expect(currentSummary(`• Issue — ${issue}\n• Impact — ${value}\n• Action — ${value}`)).toBe(
            "• Issue — INTERPOL investigated fraud",
        );
    }
    expect(
        currentSummary(
            "• Issue — cyber_fraud_scams_money_laundering\n• Impact — confirmed_losses\n• Action — identify",
        ),
    ).toBeUndefined();
    expect(currentSummary("finish")).toBeUndefined();
});

test("numeric claims must match their own evidence, including scale and versions", () => {
    const issue = "Scanners targeted 351,000 sites.";
    const impact = "The incident may expose 300,000 records.";
    const action = "Update Orchid to 2.4.10.";
    const article = [issue, impact, action, "Separate scan of 416,000 sites."].join("\n");
    const output = { issue, impact, action, evidence: { issue, impact, action } };
    expect(supportedSummary(output, article)).toBe(formatSummary(output));
    const clipped = "Update Orchid to 2.4.1";
    expect(
        supportedSummary(
            { ...output, action: clipped, evidence: { ...output.evidence, action: clipped } },
            article,
        ),
    ).toBe(formatSummary({ ...output, action: "" }));
    expect(
        supportedSummary({ ...output, issue: "Scanners targeted 416,000 sites." }, article),
    ).toBeUndefined();
    expect(
        supportedSummary(
            { ...output, impact: "The incident exposed 300,000 records.", action: "Update Orchid to 2.4.1." },
            article,
        ),
    ).toBe(`• Issue — ${issue}`);
    expect(
        supportedSummary(
            {
                ...output,
                evidence: { ...output.evidence, issue: "Scanners targeted 351,000 sites in Japan." },
            },
            article,
        ),
    ).toBeUndefined();
    expect(
        supportedSummary(
            {
                ...output,
                issue: "Authorities seized $142 billion.",
                evidence: { ...output.evidence, issue: "Authorities seized $142 million." },
            },
            "Authorities seized $142 million.",
        ),
    ).toBeUndefined();
});
