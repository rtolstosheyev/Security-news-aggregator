import { groq } from "@ai-sdk/groq"
import { generateObject } from "ai";
import type { News } from "../dao/db";
import { z } from "zod";

export async function complete(newsItems: News[], topicsJoined: string, excludeTopicsJoined: string, newsItemLimit: number, aiModel: string, templatePrompt: ((arg0: string, arg1: string, arg2: string, arg3: number) => string) ): Promise<News[]> {
    const formattedNews = newsItems
        .map((item, index) => `ID:${index}; Title: ${item.title}`)
        .join("\n\n");

    const { object } = await generateObject({
        model: groq(aiModel),
        maxRetries: 3,
        maxTokens: 900,
        schema: z.object({
            answers: z.array(
                z.object({
                    id: z.string().describe("ID of the news item"),
                    keywords: z.array(z.string()).describe("Keywords of this news item"),
                })
            )
        }),
        prompt: templatePrompt(formattedNews, topicsJoined, excludeTopicsJoined, newsItemLimit),
    })
    // Short, request-local IDs keep the prompt small. Preserve the model's ranking.
    const selected = new Map<string, News>();
    for (const answer of object.answers) {
        const item = newsItems[Number(answer.id)];
        if (!item || !answer.id.trim() || selected.has(item.id)) continue;
        selected.set(item.id, { ...item, keywords: answer.keywords });
        if (selected.size === newsItemLimit) break;
    }
    return [...selected.values()];
}
