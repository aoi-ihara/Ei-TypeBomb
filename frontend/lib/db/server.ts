"use server";

import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { cookieOptions } from "./cookie-options";

export const createClient = async (
    cacheOptions?: Pick<RequestInit, "next">,
) => {
    const cookieStore = await cookies();
    return createServerClient(
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE!,
        {
            cookieOptions,
            cookies: {
                getAll() {
                    return cookieStore.getAll();
                },
                setAll(cookiesToSet) {
                    try {
                        cookiesToSet.forEach(({ name, value, options }) =>
                            cookieStore.set(name, value, options),
                        );
                    } catch {}
                },
            },
            global: {
                fetch: (url, options) => {
                    return fetch(url, {
                        ...options,
                        ...cacheOptions,
                    });
                },
            },
        },
    );
};

export const createAdminClient = async () => {
    if (typeof window !== "undefined")
        throw new Error("Admin action on client");

    return createSupabaseClient(
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL!,
        process.env.ETB_API_SUPABASE_SECRET!,
        {
            auth: {
                autoRefreshToken: false,
                persistSession: false,
            },
        },
    );
};
