import { log } from "../telemetry";

// Ranking and summaries share the same provider account and quota.
export class ProviderQuota {
    private until = 0;
    persist?: (deadline: number) => Promise<void>;

    deferUntil(deadline: number) {
        this.until = Math.max(this.until, deadline);
    }

    remaining(now = Date.now()) {
        return Math.max(0, Math.ceil((this.until - now) / 1000));
    }

    async run<T>(call: () => Promise<T>, waitForShortReset = false): Promise<T> {
        for (let attempt = 0; ; attempt++) {
            const wait = this.remaining();
            if (wait) {
                if (!waitForShortReset || wait > 90) throw new Error("AI quota cooldown");
                await Bun.sleep(wait * 1000);
                if (this.remaining()) throw new Error("AI quota cooldown extended");
            }
            try {
                return await call();
            } catch (error) {
                type Failure = { statusCode?: number; responseHeaders?: Record<string, string> };
                const failure = error as Failure & { lastError?: Failure };
                const cause = failure?.lastError ?? failure;
                if (cause?.statusCode !== 429) throw error;
                const header = cause.responseHeaders?.["retry-after"];
                const seconds = Number(header);
                const deadline =
                    header && !Number.isFinite(seconds) ? Date.parse(header) : Date.now() + seconds * 1000;
                this.deferUntil(deadline > Date.now() ? deadline + 1000 : Date.now() + 60000);
                try {
                    await this.persist?.(this.until);
                } catch {
                    log("quota.persistence_failed");
                }
                log("ai.limited", { retryAfterSeconds: this.remaining() });
                if (!waitForShortReset || attempt > 0 || this.remaining() > 90) throw error;
            }
        }
    }
}

export const quota = new ProviderQuota();
