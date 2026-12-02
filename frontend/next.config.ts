import type { NextConfig } from "next";
import { resolve } from "node:path";
import { USERNAME_PATTERN } from "./lib/room/urls";

const profileRoute = `/@:username(${USERNAME_PATTERN})/:path*`;
const encodedProfileRoute = `/%40:username(${USERNAME_PATTERN})/:path*`;
const internalProfileRoute = `/~profiles/:username(${USERNAME_PATTERN})/:path*`;

const nextConfig: NextConfig = {
    // Bound browser RSC reuse, including fully prefetched dynamic rooms.
    experimental: { staleTimes: { dynamic: 30, static: 30 } },
    outputFileTracingIncludes: {
        "/api/mcp": ["./lib/room/ipadic/COPYING"],
        "/*/edit": ["./lib/room/ipadic/COPYING"],
        "/~profiles/*/*/edit": ["./lib/room/ipadic/COPYING"],
    },
    serverExternalPackages: ["oidc-provider", "pg"],
    // Runtime-neutral backend/shared modules are also bundled by the browser.
    turbopack: { root: resolve(__dirname, "..") },
    // Consent must be protected on the React document, not only the OAuth API.
    async headers() {
        return [
            ...(process.env.NEXT_PUBLIC_BETA_ENVIRONMENT === "true"
                ? [
                      {
                          source: "/:path*",
                          headers: [
                              {
                                  key: "X-Robots-Tag",
                                  value: "noindex, nofollow, noarchive",
                              },
                          ],
                      },
                  ]
                : []),
            {
                source: "/oauth/consent",
                headers: [
                    { key: "X-Frame-Options", value: "DENY" },
                    {
                        key: "Content-Security-Policy",
                        value: "frame-ancestors 'none'",
                    },
                ],
            },
        ];
    },
    async rewrites() {
        return {
            // A separate route tree keeps aliases such as "edit" valid as
            // room slugs under a profile and leaves legacy routes in place.
            beforeFiles: [profileRoute, encodedProfileRoute].map((source) => ({
                source,
                destination: "/~profiles/:username/:path*",
            })),
            afterFiles: [
                {
                    source: "/ingest/static/:path*",
                    destination: "https://us-assets.i.posthog.com/static/:path*",
                },
                {
                    source: "/ingest/array/:path*",
                    destination: "https://us-assets.i.posthog.com/array/:path*",
                },
                {
                    source: "/ingest/:path*",
                    destination: "https://us.i.posthog.com/:path*",
                },
            ],
        };
    },
    async redirects() {
        // These legacy query links were previously handled by the dynamic
        // home page. Handle them before resolving the shared ISR page.
        return [
            {
                source: internalProfileRoute,
                destination: "/@:username/:path*",
                permanent: false,
            },
            {
                source: "/",
                has: [{ type: "query", key: "filter", value: "mine" }],
                destination: "/mine",
                permanent: false,
            },
            {
                source: "/",
                has: [{ type: "query", key: "owner", value: "me" }],
                destination: "/mine",
                permanent: false,
            },
            {
                source: "/",
                has: [{ type: "query", key: "filter", value: "saved" }],
                destination: "/saved",
                permanent: false,
            },
        ];
    },
    skipTrailingSlashRedirect: true,
};

export default nextConfig;
