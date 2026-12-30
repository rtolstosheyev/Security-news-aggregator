import type { Publication } from "./persistence";

export interface Storage {
    root(key: string): Promise<Record<string, unknown> | null>;
    members(key: string, revision: string, keys: string[]): Promise<unknown[] | number>;
    publish(
        key: string,
        previous: string,
        meta: Publication,
        records: ArticleRecord[],
        retired: string[],
    ): Promise<number>;
    save(key: string, revision: string, summary: string, value: string, retry: string): Promise<number>;
    get(key: string): Promise<unknown>;
    mget(...keys: string[]): Promise<unknown[]>;
    set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
    defer(key: string, deadline: number): Promise<void>;
}
export type ArticleRecord = { articleKey: string; summaryKey: string; article: string; summary: string };
