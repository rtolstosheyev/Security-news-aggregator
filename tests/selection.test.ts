import { expect, test } from "bun:test";
import { newsFactory } from "../src/dao/db";
import { selectFeed } from "../src/workers/selection";

const window = { start: new Date(2026, 0, 1), end: new Date(2026, 0, 8) };
const story = (day: number) =>
    newsFactory({
        title: `Story ${day}`,
        url: `https://example.org/${day}`,
        keywords: [],
        published: new Date(2026, 0, day),
    });
const unavailable = async () => {
    throw new Error("provider unavailable");
};

test("provider failure leaves the existing hash alone and limits cold starts", async () => {
    const fresh = [story(2), story(4), story(3)];
    expect(await selectFeed(fresh, [story(1)], window, 2, unavailable)).toEqual({
        outcome: "cached",
        selection: [],
    });
    expect(await selectFeed(fresh, [], window, 2, unavailable)).toEqual({
        outcome: "recent",
        selection: [story(4), story(3)],
    });
    expect(await selectFeed([], [story(1)], window, 2, unavailable)).toEqual({
        outcome: "no_candidates",
        selection: [],
    });
});

test("refresh preserves cached summaries, filters the date boundary and honors ranking order", async () => {
    const saved = { ...story(3), summary: "Available" };
    const feedDescription = "A publisher description";
    const result = await selectFeed(
        [story(3), { ...story(3), feedDescription }, story(4)],
        [saved, story(8)],
        window,
        2,
        async (items) => items.reverse(),
    );
    expect(result.selection).toEqual([{ ...saved, feedDescription }, story(4)]);
    expect(result.outcome).toBe("ranked");
});
