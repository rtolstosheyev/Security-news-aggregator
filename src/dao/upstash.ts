import type { Redis } from "@upstash/redis";
import type { Storage, ArticleRecord } from "./storage";
import type { Publication } from "./persistence";

// Keep the configured root hash (news-prd or news-test). KEYS contains the root,
// a temporary rollback copy, then live and retiring article/summary pairs.
const publish = `
local revision=redis.call('HGET',KEYS[1],'revision') or ''
if revision==ARGV[2] then return 1 end
if revision~=ARGV[1] then return 0 end
local count=tonumber(ARGV[4])
for i=1,count do
 redis.call('SET',KEYS[2*i+1],ARGV[3+2*i])
 local summary=ARGV[4+2*i]
 if summary~='' then redis.call('SET',KEYS[2*i+2],summary)
 else redis.call('PERSIST',KEYS[2*i+2]) end
end
if revision=='' and redis.call('EXISTS',KEYS[1])==1 then
 redis.call('RENAME',KEYS[1],KEYS[2])
 redis.call('EXPIRE',KEYS[2],2592000)
end
redis.call('HSET',KEYS[1],'revision',ARGV[2],'feed',ARGV[3])
for i=2*count+3,#KEYS do redis.call('EXPIRE',KEYS[i],2592000) end
return 1`;

const save = `
if redis.call('HGET',KEYS[1],'revision')~=ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[2])
redis.call('DEL',KEYS[3])
return 1`;

// Guard the gap between fetching the index and reading its members.
const readMembers = `
if redis.call('HGET',KEYS[1],'revision')~=ARGV[1] then return 0 end
return redis.call('MGET',unpack(KEYS,2))`;

export class UpstashStore implements Storage {
    constructor(private kv: Redis) {}
    root(key: string) {
        return this.kv.hgetall<Record<string, unknown>>(key);
    }
    members(key: string, revision: string, keys: string[]) {
        return this.kv.eval<string[], unknown[] | number>(readMembers, [key, ...keys], [revision]);
    }
    publish(key: string, previous: string, meta: Publication, records: ArticleRecord[], retired: string[]) {
        return this.kv.eval<(string | number)[], number>(
            publish,
            [key, `${key}:v2:legacy`, ...records.flatMap((r) => [r.articleKey, r.summaryKey]), ...retired],
            [
                previous,
                meta.revision,
                JSON.stringify(meta),
                records.length,
                ...records.flatMap((r) => [r.article, r.summary]),
            ],
        );
    }
    save(key: string, revision: string, summary: string, value: string, retry: string) {
        return this.kv.eval<string[], number>(save, [key, summary, retry], [revision, value]);
    }
    get(key: string) {
        return this.kv.get(key);
    }
    mget(...keys: string[]) {
        return this.kv.mget(...keys);
    }
    async set(key: string, value: unknown, ttlSeconds: number) {
        await this.kv.set(key, value, { ex: ttlSeconds });
    }
    async defer(key: string, deadline: number) {
        await this.kv.eval(
            `local old = tonumber(redis.call('GET',KEYS[1]) or '0')
 if tonumber(ARGV[1]) > old then redis.call('SET',KEYS[1],ARGV[1],'PXAT',ARGV[1]) end
 return 1`,
            [key],
            [deadline],
        );
    }
}
