import ipaddr from "ipaddr.js";
import { webUrl } from "../configs/schema";

export function publicIPv4(address: string) {
    return ipaddr.IPv4.isValid(address) && ipaddr.IPv4.parse(address).range() === "unicast";
}

export class RemoteResponseError extends Error {
    constructor(readonly status: number) {
        super("Remote response unavailable");
    }
}
export async function boundedText(response: Response, maxBytes: number) {
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new RemoteResponseError(response.status);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) return text + decoder.decode();
            size += value.byteLength;
            if (size > maxBytes) throw new Error("Remote response too large");
            text += decoder.decode(value, { stream: true });
        }
    } finally {
        await reader.cancel();
    }
}

// Pin each connection to a checked IPv4 address, retaining the TLS name and Host.
export async function publicText(input: string) {
    const signal = AbortSignal.timeout(15000);
    let url = new URL(webUrl.parse(input));
    for (let hop = 0; hop <= 4; hop++) {
        signal.throwIfAborted();
        const host = url.hostname;
        const addresses = await Promise.race([
            Bun.dns.lookup(host, { family: 4 }),
            new Promise<never>((_, reject) =>
                signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
            ),
        ]);
        if (!addresses[0] || !addresses.every((a) => publicIPv4(a.address))) {
            throw new Error("Destination is not a public IPv4 address");
        }
        const target = new URL(url);
        target.hostname = addresses[0].address;
        const response = await fetch(target, {
            redirect: "manual",
            signal,
            keepalive: false,
            tls: { serverName: host },
            headers: { Host: host, "User-Agent": "Mozilla/5.0 (compatible; SecurityNewsAggregator/1.0)" },
        });
        if (![301, 302, 303, 307, 308].includes(response.status))
            return boundedText(response, 5 * 1024 * 1024);
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location) throw new Error("Missing redirect destination");
        url = new URL(webUrl.parse(new URL(location, url).href));
    }
    throw new Error("Too many redirects");
}
