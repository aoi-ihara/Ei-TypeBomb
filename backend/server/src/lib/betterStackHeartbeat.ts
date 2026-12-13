const INTERVAL_MS = 30_000;
const TIMEOUT_MS = 5_000;

function heartbeatUrl(value: string): URL | null {
    try {
        const url = new URL(value.trim());
        if (
            url.protocol !== "https:" ||
            !["incidents.betterstack.com", "uptime.betterstack.com"].includes(
                url.hostname,
            ) ||
            url.port ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            !/^\/api\/v1\/heartbeat\/[A-Za-z0-9_-]+$/.test(url.pathname)
        )
            return null;
        return url;
    } catch {
        return null;
    }
}

export async function sendHeartbeat(
    url: URL,
    signal: AbortSignal,
    fetcher: typeof fetch = fetch,
): Promise<boolean> {
    try {
        const response = await fetcher(url, {
            method: "GET",
            redirect: "error",
            cache: "no-store",
            signal,
        });
        // The response body is not needed. Never log it or the secret URL.
        void response.body?.cancel().catch(() => {});
        return response.ok;
    } catch {
        return false;
    }
}

export function startPrimaryHeartbeat(
    role: "primary" | "replica" | "standalone",
    rawUrl: string | undefined,
    fetcher: typeof fetch = fetch,
    warn: (message: string) => void = (message) => console.warn(message),
): () => void {
    if (role !== "primary" || !rawUrl?.trim()) return () => {};
    const url = heartbeatUrl(rawUrl);
    if (!url) {
        warn("Better Stack heartbeat disabled: invalid endpoint configuration");
        return () => {};
    }

    let stopped = false;
    let active: AbortController | undefined;
    let failed = false;

    const tick = async () => {
        if (stopped || active) return;
        const controller = new AbortController();
        active = controller;
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
        timeout.unref();
        try {
            const ok = await sendHeartbeat(url, controller.signal, fetcher);
            if (stopped) return;
            if (!ok && !failed) warn("Better Stack heartbeat delivery failed");
            failed = !ok;
        } finally {
            clearTimeout(timeout);
            active = undefined;
        }
    };

    const timer = setInterval(() => {
        void tick();
    }, INTERVAL_MS);
    timer.unref();
    void tick();

    return () => {
        stopped = true;
        clearInterval(timer);
        active?.abort();
    };
}
