// The memory queue persists entries before sending; only acknowledged entries
// are removed. Do not cancel a slow send or discard its outbox on navigation.
export async function waitForExitFlush(
    flush: () => Promise<void>,
    timeoutMs = 1_500,
): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            Promise.resolve().then(flush),
            new Promise<void>((resolve) => {
                timer = setTimeout(resolve, timeoutMs);
            }),
        ]);
    } catch {
        // A failed flush must not trap the player on this page.
    } finally {
        clearTimeout(timer);
    }
}
