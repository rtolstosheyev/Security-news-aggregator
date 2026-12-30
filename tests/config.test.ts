import { expect, test } from "bun:test";
import { parse } from "yaml";
import { dateWindow, validateEnvironment, yamlSchema } from "../src/configs/schema";
import { parseArticles } from "../src/services/feedService";
import { boundedText, publicIPv4 } from "../src/services/publicWeb";

test("the feed defaults to ten articles and accepts an explicit limit", async () => {
    const config = parse(await Bun.file("config.yaml").text());
    expect(config.max_articles).toBe(10);
    expect(yamlSchema.parse({ ...config, max_articles: undefined }).max_articles).toBe(10);
    expect(yamlSchema.parse({ ...config, max_articles: 20 }).max_articles).toBe(20);
});

test("checked-in exclusions are active and typos fail validation", async () => {
    const config = yamlSchema.parse(parse(await Bun.file("config.yaml").text()));
    expect(config.exclude_topics.length).toBeGreaterThan(0);
    expect(yamlSchema.safeParse({ ...config, excluded_topics: [] }).success).toBe(false);
    expect(
        yamlSchema.safeParse({
            ...config,
            data_period: { range: { startDate: "2026-02-01", endDate: "2026-01-31" } },
        }).success,
    ).toBe(false);
    expect(yamlSchema.safeParse({ ...config, max_articles: 0 }).success).toBe(false);
    expect(yamlSchema.safeParse({ ...config, feeds: ["file:///tmp/news"] }).success).toBe(false);
});

test("environment validates credentials without echoing their contents", () => {
    const env = {
        GROQ_API_KEY: "test",
        UPSTASH_REDIS_REST_TOKEN: "test",
        UPSTASH_REDIS_REST_URL: "https://example.org",
    };
    expect(validateEnvironment(env, false).PORT).toBe(3000);
    expect(validateEnvironment(env, false).UPSTASH_REDIS_REST_KEY).toBe("news-prd");
    expect(validateEnvironment(env, false).USE_CACHED_FEED).toBe("1");
    for (const key of ["news", "news-prd", "news-test", "news-local"]) {
        expect(
            validateEnvironment({ ...env, UPSTASH_REDIS_REST_KEY: key }, false).UPSTASH_REDIS_REST_KEY,
        ).toBe(key === "news" ? "news-prd" : key);
    }
    expect(() => validateEnvironment(env, true)).toThrow(/MAIL_PASSWORD/);
    expect(() => validateEnvironment({ ...env, UPSTASH_REDIS_REST_URL: "secret-value" }, false)).toThrow(
        /^Missing or invalid environment settings: UPSTASH_REDIS_REST_URL$/,
    );
});

test("whole local days, Saturday evenings and year boundaries", () => {
    const now = new Date(2026, 0, 4, 18);
    expect(dateWindow("today", now)).toEqual({ start: new Date(2026, 0, 4), end: new Date(2026, 0, 5) });
    expect(dateWindow("this_week", now)).toEqual({ start: new Date(2026, 0, 4), end: new Date(2026, 0, 11) });
    expect(dateWindow("previous_week", now)).toEqual({
        start: new Date(2025, 11, 28),
        end: new Date(2026, 0, 4),
    });
    expect(dateWindow({ range: { startDate: "2026-03-29", endDate: "2026-03-29" } })).toEqual({
        start: new Date(2026, 2, 29),
        end: new Date(2026, 2, 30),
    });
});

test("RSS keeps both ends of a calendar day but excludes the next midnight", () => {
    const { start, end } = dateWindow("today");
    const xml = `<rss version="2.0"><channel><title>Example</title>${[+start, +end - 1000, +end]
        .map(
            (t, i) =>
                `<item><title>Article ${i}</title><description><![CDATA[<p>A publisher supplied this description for an article behind a restricted page.</p>]]></description><link>https://example.org/${i}</link><pubDate>${new Date(t).toUTCString()}</pubDate></item>`,
        )
        .join("")}</channel></rss>`;
    expect(parseArticles(xml, start, end)[0]?.feedDescription).toBe(
        "A publisher supplied this description for an article behind a restricted page.",
    );
    expect(parseArticles(xml, start, end).map((item) => item.title)).toEqual(["Article 0", "Article 1"]);
});

test("outbound address policy and response size limits", async () => {
    for (const address of ["127.0.0.1", "169.254.169.254", "10.0.0.1", "192.168.1.1", "::1", "100.64.1.1"])
        expect(publicIPv4(address)).toBe(false);
    expect(publicIPv4("1.1.1.1")).toBe(true);
    expect(await boundedText(new Response("abc"), 3)).toBe("abc");
    await expect(boundedText(new Response("abcd"), 3)).rejects.toThrow("too large");
    await expect(boundedText(new Response(null, { status: 503 }), 3)).rejects.toThrow("unavailable");
});
