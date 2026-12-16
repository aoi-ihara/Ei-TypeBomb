import { reportClientIncident } from "../analytics/client-incidents";

// The memory queue persists entries before sending; only acknowledged entries
// are removed. Do not cancel a slow send or discard its outbox on navigation.
export async function waitForExitFlush(
    flush: () => Promise<void>,
    timeoutMs = 1_500,
): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            Promise.resolve()
                .then(flush)
                .catch((error: unknown) => {
                    reportClientIncident("learning.exit_flush", error);
                }),
            new Promise<void>((resolve) => {
                timer = setTimeout(resolve, timeoutMs);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}
