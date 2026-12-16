/** Canonical public origin for this deployment (not a request Host header). */
export function getEtbBaseUrl(): string {
    const configured = process.env.ETB_PUBLIC_URL;
    if (!configured) throw new Error("ETB_PUBLIC_URL is required");
    const url = new URL(configured);
    if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash
    ) {
        throw new Error(
            "ETB_PUBLIC_URL must be an HTTPS origin without a path",
        );
    }
    return url.origin;
}

export function getEtbUrl(path: `/${string}`): string {
    return new URL(path, getEtbBaseUrl()).href;
}

/** Metadata is optional during unconfigured builds; security callers stay strict. */
export function getEtbMetadataOrigin(): string | undefined {
    return process.env.ETB_PUBLIC_URL ? getEtbBaseUrl() : undefined;
}
