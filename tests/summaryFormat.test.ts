import { expect, test } from "bun:test";
import { currentSummary, formatSummary, summarySchema } from "../src/services/summaryFormat";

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
