import type { ConsoleActivity } from "./activity";

type Peer = {
    role: string;
    url: string;
    local: boolean;
    connected: boolean;
    rttMs?: number;
    lastContactAt?: number;
    contactFailed?: boolean;
    lastReplication?: { at: number; ok: boolean };
};
export type DashboardSnapshot = {
    role: string;
    draining: boolean;
    connections: number;
    playing: number;
    waiting: number;
    spectators: number;
    other: number;
    peers: Peer[];
};
type DashboardInput = {
    width: number;
    height: number;
    now: number;
    uptime: number;
    port: number;
    rooms: { id: string; players: unknown[]; isStart: boolean }[];
    events: ConsoleActivity[];
    latencySamples: { at: number; value: number }[];
    roomIssues: ReadonlyMap<string, number>;
    snapshot?: DashboardSnapshot;
    color: boolean;
};
type Tone = "muted" | "normal" | "bold" | "good" | "warn" | "bad";
const ansi: Record<Tone, string> = {
    muted: "\x1b[2m",
    normal: "\x1b[0m",
    bold: "\x1b[1m",
    good: "\x1b[32m",
    warn: "\x1b[33m",
    bad: "\x1b[31m",
};
type Part = { text: string; tone?: Tone };
const part = (text: string, tone?: Tone): Part => ({ text, tone });
const spaceDots = (dots: Part[]): Part[] =>
    dots.flatMap((dot, index) => (index ? [part(" "), dot] : [dot]));
// User-controlled strings cannot inject terminal commands or bidi overrides.
// Non-ASCII text uses a conservative two-column budget to avoid wrapping.
const safe = (value: string) =>
    value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
const glyphWidth = (char: string) =>
    /^[\x20-\x7e●○─▁▂▃▄▅▆▇█…]$/u.test(char) ? 1 : 2;
const age = (now: number, at: number) =>
    Math.max(0, Math.floor((now - at) / 1000));
const elapsed = (seconds: number) => {
    const s = Math.max(0, Math.floor(seconds));
    return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
};
const STALE_SECONDS = 5;

export function renderDashboard(input: DashboardInput): string {
    // Leave the last column/row free to prevent terminal auto-wrap/scroll.
    const width = Math.max(1, input.width - 1);
    const height = Math.max(1, input.height - 1);
    const lines: string[] = [];
    const line = (...parts: Part[]) => {
        let remaining = width;
        let output = "";
        for (const { text, tone } of parts) {
            let clipped = "";
            for (const char of safe(text)) {
                const n = glyphWidth(char);
                if (n > remaining) {
                    remaining = 0;
                    break;
                }
                clipped += char;
                remaining -= n;
            }
            if (clipped)
                output +=
                    input.color && tone
                        ? ansi[tone] + clipped + "\x1b[0m"
                        : clipped;
            if (!remaining) break;
        }
        lines.push(output);
    };
    const section = (name: string) => {
        line(part(""));
        line(
            part(name + " ", "bold"),
            part("─".repeat(Math.max(0, width - name.length - 1)), "muted"),
        );
    };
    const s = input.snapshot;
    const hasRecentError = input.events.some(
        (event) => event.context === "ERROR",
    );
    // Keep the warning at the top even when the activity panel is clipped.
    if (hasRecentError)
        line(part("! Recent error", "bad"), part(" · see logs", "muted"));
    line(
        part("Ei-TypeBomb", "bold"),
        part("  /  " + (s?.role ?? "server").toUpperCase(), "muted"),
    );
    line(
        part(
            "Port " + input.port + "  ·  Uptime " + elapsed(input.uptime),
            "muted",
        ),
        ...(s?.draining ? [part("  DRAINING", "warn")] : []),
    );
    const players = input.rooms.reduce((n, r) => n + r.players.length, 0);
    const games = input.rooms.filter((r) => r.isStart).length;
    line(
        part("Connections ", "muted"),
        part(String(s?.connections ?? "—"), "bold"),
        part("  Sets ", "muted"),
        part(String(input.rooms.length), "bold"),
        part("  Games ", "muted"),
        part(String(games), "bold"),
    );
    if (s) {
        const groups = [
            { n: s.playing, symbol: "●", tone: "good" as const },
            { n: s.waiting, symbol: "●", tone: "normal" as const },
            { n: s.spectators, symbol: "○", tone: "normal" as const },
            { n: s.other, symbol: "○", tone: "muted" as const },
        ];
        const perRow = Math.max(1, Math.floor((width + 1) / 2));
        const limit = Math.min(64, perRow * 2);
        const dots: Part[] = [];
        for (const group of groups) {
            const count = Math.min(group.n, limit - dots.length);
            for (let j = 0; j < count; j++)
                dots.push(part(group.symbol, group.tone));
        }
        for (let start = 0; start < dots.length; start += perRow) {
            const row = dots.slice(start, start + perRow);
            line(...spaceDots(row));
        }
        if (s.connections > dots.length)
            line(
                part(
                    "+" + (s.connections - dots.length) + " more connections",
                    "muted",
                ),
            );
        if (!dots.length) line(part("No client connections", "muted"));
        line(
            part("● Playing " + s.playing, "good"),
            part("  ● Waiting " + s.waiting),
            part(
                "  ○ Spectating " + s.spectators + "  ○ Other " + s.other,
                "muted",
            ),
        );
    } else line(part("Player seats " + players, "muted"));

    section("CLUSTER · local view");
    if (!s?.peers.length)
        line(part("Standalone / no configured peers", "muted"));
    for (const peer of s?.peers ?? []) {
        if (peer.local) {
            line(
                part("● ", s?.draining ? "warn" : "good"),
                part(peer.role + "  "),
                part(
                    s?.draining ? "Draining" : "Local",
                    s?.draining ? "warn" : "muted",
                ),
            );
        } else {
            const fresh =
                peer.lastContactAt !== undefined &&
                age(input.now, peer.lastContactAt) <= STALE_SECONDS &&
                !peer.contactFailed;
            const healthy = peer.connected && fresh;
            const tone = !peer.connected ? "bad" : healthy ? "good" : "warn";
            line(
                part("● ", tone),
                part(peer.role + "  "),
                part(
                    !peer.connected
                        ? "Not connected"
                        : healthy
                          ? "Connected"
                          : peer.contactFailed
                            ? "RPC failed"
                            : "Awaiting RPC",
                    tone,
                ),
                ...(healthy && peer.rttMs !== undefined
                    ? [part("  " + Math.round(peer.rttMs) + " ms", "muted")]
                    : []),
            );
        }
        // Show the configured endpoint, including the Worker /ws suffix.
        for (
            let start = 0;
            start < peer.url.length;
            start += Math.max(1, width - 2)
        )
            line(
                part(
                    "  " +
                        peer.url.slice(start, start + Math.max(1, width - 2)),
                    "muted",
                ),
            );
        if (!peer.local) {
            const ack = peer.connected ? peer.lastReplication : undefined;
            line(
                part("  Last replication: ", "muted"),
                part(
                    !ack
                        ? "Not observed"
                        : (ack.ok ? "ACK" : "Failed") +
                              " · " +
                              age(input.now, ack.at) +
                              "s ago",
                    !ack ? "muted" : ack.ok ? "normal" : "bad",
                ),
            );
        }
    }

    section("CLIENT LATENCY · 60s");
    const samples = input.latencySamples.filter(
        (v) => age(input.now, v.at) < 60,
    );
    if (!samples.length) line(part("No recent samples", "muted"));
    else {
        const latest = samples[samples.length - 1].value;
        const sorted = samples.map((v) => v.value).sort((a, b) => a - b);
        const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
        const tone = latest <= 100 ? "normal" : latest <= 250 ? "warn" : "bad";
        line(
            part(Math.round(latest) + " ms", tone),
            part("  P95 " + Math.round(p95) + " ms", "muted"),
        );
        const chars = "▁▂▃▄▅▆▇█";
        line(
            part(
                samples
                    .slice(-Math.min(30, width))
                    .map(
                        (v) =>
                            chars[Math.min(7, Math.floor((v.value / 250) * 7))],
                    )
                    .join("") + "  0–250+ ms",
                "muted",
            ),
        );
    }

    section("ACTIVE SETS");
    if (!input.rooms.length) line(part("No active sets", "muted"));
    for (const room of input.rooms.slice(0, 8)) {
        const issue = (input.roomIssues.get(room.id) ?? 0) > input.now;
        const id =
            room.id.length > 14
                ? room.id.slice(0, 8) + "…" + room.id.slice(-4)
                : room.id;
        const count = room.players.length;
        const tone = room.isStart ? "good" : "normal";
        const dots = Array.from({ length: Math.min(count, 16) }, () =>
            part("●", tone),
        );
        line(
            part("● ", tone),
            part(id + "  "),
            ...(issue ? [part("! ", "bad")] : []),
            part(
                room.isStart ? "Playing " : "Waiting ",
                room.isStart ? "good" : "muted",
            ),
            part(String(count) + "  "),
            ...spaceDots(dots),
        );
    }
    if (input.rooms.length > 8)
        line(part("+" + (input.rooms.length - 8) + " more sets", "muted"));

    section("RECENT ACTIVITY");
    if (!input.events.length) line(part("Server ready", "muted"));
    for (const event of input.events.slice(-8).reverse()) {
        const time = new Date(event.at).toLocaleTimeString("en-GB", {
            hour12: false,
        });
        const tone = event.context === "ERROR" ? "bad" : "normal";
        const count = (event.count ?? 1) > 1 ? `x${event.count}  ` : "";
        line(
            part(time + "  ", "muted"),
            part(
                (event.context === "ROOM" ? "SET" : event.context) + "  ",
                event.context === "ERROR" ? "bad" : "muted",
            ),
            part(count, tone),
            part(event.message, tone),
            ...(event.diagnosticId
                ? [part("  · " + event.diagnosticId, "muted")]
                : []),
        );
    }
    if (lines.length > height) {
        // At low heights preserve connection/cluster details first, but explicitly mark truncation.
        if (height === 1 && hasRecentError) return lines[0];
        lines.length = height - 1;
        line(part("… resize terminal for more", "muted"));
    }
    return lines.join("\n");
}
