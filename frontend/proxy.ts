import { createServerClient } from "@supabase/ssr";
import { cookieOptions } from "@/lib/db/cookie-options";
import { NextRequest, NextResponse } from "next/server";

// Only the public guest feed is served from shared ISR. Supabase SSR auth
// cookies may be chunked (sb-...-auth-token.0), so match the cookie prefix.
const hasAuthCookie = (request: NextRequest) =>
    request.cookies
        .getAll()
        .some(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name));

/** Refresh ETB's local Supabase Auth session before route handlers and pages. */
export async function proxy(request: NextRequest) {
    const pathname = request.nextUrl.pathname;
    const feed = pathname === "/" || pathname === "/latest";
    if (!hasAuthCookie(request)) return NextResponse.next();

    const destination = request.nextUrl.clone();
    if (feed) {
        destination.pathname =
            request.nextUrl.pathname === "/"
                ? "/viewer-feed-internal"
                : "/viewer-feed-internal/latest";
    }
    const createResponse = () =>
        feed
            ? NextResponse.rewrite(destination, { request })
            : NextResponse.next({ request });

    let response = createResponse();
    const refreshHeaders: Record<string, string> = {};
    const client = createServerClient(
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE!,
        {
            cookieOptions,
            cookies: {
                getAll: () => request.cookies.getAll(),
                setAll(values, headers) {
                    values.forEach(({ name, value }) =>
                        request.cookies.set(name, value),
                    );
                    const refreshed = createResponse();
                    response.cookies
                        .getAll()
                        .forEach((cookie) => refreshed.cookies.set(cookie));
                    values.forEach(({ name, value, options }) =>
                        refreshed.cookies.set(name, value, options),
                    );
                    Object.assign(refreshHeaders, headers);
                    Object.entries(refreshHeaders).forEach(([name, value]) =>
                        refreshed.headers.set(name, value),
                    );
                    response = refreshed;
                },
            },
        },
    );

    // Verify and refresh SSR sessions even on navigations to public pages.
    await client.auth.getClaims();
    return response;
}

export const config = {
    // Exclude the analytics collector rewrite and known static assets.
    matcher: [
        "/((?!_next/(?:static|image)(?:/|$)|ingest(?:/|$)|(?:favicon(?:-dark)?\\.ico|apple-touch-icon\\.png|icon-(?:dark|light)\\.png|hero\\.png|Blip_select_(?:8|36)\\.wav|Explosion_7\\.wav|MT-RD_17_for_Loop\\.wav|Powerup_1\\.wav)$).*)",
    ],
};
