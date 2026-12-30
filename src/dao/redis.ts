import type { Storage, ArticleRecord } from "./storage";
import type { Publication } from "./persistence";

// KEYS contains the root, active article/summary pairs, then retiring pairs.
// ARGV contains the expected revision, next revision, feed, count and article JSON.
const publish = `
local revision=redis.call('HGET',KEYS[1],'revision') or ''
if revision==ARGV[2] then return 1 end
if revision~=ARGV[1] then return 0 end
local count=tonumber(ARGV[4])
for i=1,count do
 redis.call('SET',KEYS[2*i],ARGV[4+i])
 redis.call('PERSIST',KEYS[2*i+1])
end
redis.call('HSET',KEYS[1],'revision',ARGV[2],'feed',ARGV[3])
for i=2*count+2,#KEYS do redis.call('EXPIRE',KEYS[i],2592000) end
return 1`;

const save = `
if redis.call('HGET',KEYS[1],'revision')~=ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[2])
redis.call('DEL',KEYS[3])
return 1`;

const readMembers = `
if redis.call('HGET',KEYS[1],'revision')~=ARGV[1] then return 0 end
return redis.call('MGET',unpack(KEYS,2))`;

const defer = `
local old = tonumber(redis.call('GET',KEYS[1]) or '0')
if tonumber(ARGV[1]) > old then redis.call('SET',KEYS[1],ARGV[1],'PXAT',ARGV[1]) end
return 1`;

function decode(raw: string | null): unknown {
    return raw === null ? null : JSON.parse(raw);
}

export class RedisStore implements Storage {
    constructor(private client: Bun.RedisClient) {}
    async root(key: string) {
        return decode(await this.client.hget(key, "feed"));
    }
    members(key: string, revision: string, keys: string[]): Promise<unknown[] | number> {
        return this.client.eval(readMembers, 1 + keys.length, key, ...keys, revision);
    }
    publish(
        key: string,
        previous: string,
        meta: Publication,
        records: ArticleRecord[],
        retired: string[],
    ): Promise<number> {
        const keys = [key, ...records.flatMap((r) => [r.articleKey, r.summaryKey]), ...retired];
        return this.client.eval(
            publish,
            keys.length,
            ...keys,
            previous,
            meta.revision,
            JSON.stringify(meta),
            records.length,
            ...records.map((r) => r.article),
        );
    }
    save(key: string, revision: string, summary: string, value: string, retry: string): Promise<number> {
        return this.client.eval(save, 3, key, summary, retry, revision, value);
    }
    async get(key: string) {
        return decode(await this.client.get(key));
    }
    async mget(...keys: string[]) {
        return (await this.client.mget(...keys)).map(decode);
    }
    async set(key: string, value: unknown, ttlSeconds: number) {
        await this.client.set(key, JSON.stringify(value), "EX", ttlSeconds);
    }
    async defer(key: string, deadline: number) {
        await this.client.eval(defer, 1, key, deadline);
    }
}
