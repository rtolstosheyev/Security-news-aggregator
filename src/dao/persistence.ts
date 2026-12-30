import { z } from "zod";
import type { Redis } from "@upstash/redis";
import { articleId } from "../articleId";
import { failureReason } from "../api";
import { log } from "../telemetry";

export function digest(value: unknown) {
    return new Bun.SHA256().update(JSON.stringify(value)).digest("hex");
}
export function canonicalUrl(input: string) {
    const url = new URL(input);
    url.hash = "";
    const tracking = [...url.searchParams.keys()].filter((name) =>
        /^(utm_.*|fbclid|gclid|msclkid|mc_eid|mc_cid)$/i.test(name),
    );
    for (const name of tracking) url.searchParams.delete(name);
    return url.href;
}

export const publication = z.object({
    revision: z.string().uuid(),
    ids: z.array(articleId).min(1).max(100),
    publishedAt: z.number().int().nonnegative(),
    fingerprint: z.string(),
});
export type Publication = z.infer<typeof publication>;

export function fresh(meta: Publication | null, fingerprint: string, interval: number, now = Date.now()) {
    return (
        !!meta &&
        meta.fingerprint === fingerprint &&
        now >= meta.publishedAt &&
        now - meta.publishedAt < interval
    );
}

const retry = z.object({
    reason: failureReason,
    attempts: z.int().positive(),
    nextAt: z.int().positive(),
    version: z.string(),
});
export type Retry = z.infer<typeof retry>;

export class WorkerStore {
    constructor(
        private kv: Redis,
        private prefix: string,
    ) {}
    private retryKey(id: string) {
        return `${this.prefix}:retry:${id}`;
    }
    async retries(ids: string[]) {
        const result = new Map<string, Retry>();
        if (!ids.length) return result;
        const values = await this.kv.mget(...ids.map((id) => this.retryKey(id)));
        ids.forEach((id, i) => {
            const parsed = retry.safeParse(values[i]);
            if (parsed.success) result.set(id, parsed.data);
        });
        return result;
    }
    async failed(id: string, value: Retry) {
        await this.kv.set(this.retryKey(id), value, { ex: 7 * 86400 });
    }
    async cooldown() {
        const value = await this.kv.get<number>(`${this.prefix}:cooldown`);
        return typeof value === "number" && Number.isFinite(value) ? value : 0;
    }
    async defer(deadline: number) {
        await this.kv.eval(
            `local old = tonumber(redis.call('GET',KEYS[1]) or '0')
 if tonumber(ARGV[1]) > old then redis.call('SET',KEYS[1],ARGV[1],'PXAT',ARGV[1]) end
 return 1`,
            [`${this.prefix}:cooldown`],
            [deadline],
        );
    }
    async ranking<T>(fingerprint: string, schema: z.ZodType<T>, generate: () => Promise<T>) {
        const key = `${this.prefix}:ranking:${fingerprint}`;
        try {
            const hit = schema.safeParse(await this.kv.get(key));
            if (hit.success) return hit.data;
        } catch {
            log("ranking.cache_read_failed");
        }
        const value = schema.parse(await generate());
        try {
            await this.kv.set(key, value, { ex: 86400 });
        } catch {
            log("ranking.cache_write_failed");
        }
        return value;
    }
}
