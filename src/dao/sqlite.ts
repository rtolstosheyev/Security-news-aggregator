import { Database } from "bun:sqlite";
import type { Storage, ArticleRecord } from "./storage";
import type { Publication } from "./persistence";

export class SQLiteStore implements Storage {
    private db: Database;
    constructor(path: string) {
        this.db = new Database(path, { create: true, strict: true });
        this.db.run("PRAGMA busy_timeout = 5000");
        this.db.run("PRAGMA journal_mode = WAL");
        this.db.run(
            "CREATE TABLE IF NOT EXISTS news_records (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER)",
        );
        this.purge();
    }
    close() {
        this.db.close();
    }
    private purge() {
        this.db.query("DELETE FROM news_records WHERE expires <= ?").run(Date.now());
    }
    private read(key: string): unknown {
        const row = this.db
            .query<{ value: string }, [string, number]>(
                "SELECT value FROM news_records WHERE key=? AND (expires IS NULL OR expires>?)",
            )
            .get(key, Date.now());
        return row ? JSON.parse(row.value) : null;
    }
    private write(key: string, value: string, expires: number | null = null) {
        this.db
            .query("INSERT OR REPLACE INTO news_records(key,value,expires) VALUES (?,?,?)")
            .run(key, value, expires);
    }
    private revision(key: string) {
        return (this.read(key) as Publication | null)?.revision ?? "";
    }
    async root(key: string) {
        const feed = this.read(key) as Publication | null;
        return feed ? { revision: feed.revision, feed } : null;
    }
    async members(key: string, revision: string, keys: string[]) {
        return this.db.transaction(() =>
            this.revision(key) === revision ? keys.map((k) => this.read(k)) : 0,
        )();
    }
    async publish(
        key: string,
        previous: string,
        meta: Publication,
        records: ArticleRecord[],
        retired: string[],
    ) {
        return this.db
            .transaction(() => {
                if (this.revision(key) !== previous) return 0;
                this.purge();
                for (const r of records) {
                    this.write(r.articleKey, r.article);
                    if (r.summary) this.write(r.summaryKey, r.summary);
                    else this.db.query("UPDATE news_records SET expires=NULL WHERE key=?").run(r.summaryKey);
                }
                const expiry = Date.now() + 30 * 86400000;
                for (const id of retired)
                    this.db.query("UPDATE news_records SET expires=? WHERE key=?").run(expiry, id);
                this.write(key, JSON.stringify(meta));
                return 1;
            })
            .immediate();
    }
    async save(key: string, revision: string, summary: string, value: string, retry: string) {
        return this.db
            .transaction(() => {
                if (this.revision(key) !== revision) return 0;
                this.write(summary, value);
                this.db.query("DELETE FROM news_records WHERE key=?").run(retry);
                return 1;
            })
            .immediate();
    }
    async get(key: string) {
        return this.read(key);
    }
    async mget(...keys: string[]) {
        return keys.map((key) => this.read(key));
    }
    async set(key: string, value: unknown, ttlSeconds: number) {
        this.write(key, JSON.stringify(value), Date.now() + ttlSeconds * 1000);
    }
    async defer(key: string, deadline: number) {
        this.db
            .transaction(() => {
                if (Number(this.read(key)) < deadline) this.write(key, JSON.stringify(deadline), deadline);
            })
            .immediate();
    }
}
