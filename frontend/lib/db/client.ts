"use client";

import { createBrowserClient } from "@supabase/ssr";
import { cookieOptions } from "./cookie-options";

export const createClient = () => {
    return createBrowserClient(
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_ETB_API_SUPABASE_PUBLISHABLE!,
        {
            cookieOptions,
        },
    );
};
