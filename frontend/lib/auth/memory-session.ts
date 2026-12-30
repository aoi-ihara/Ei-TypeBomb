import { isUnexpectedAuthFailure } from "@/lib/auth/incident-policy";
import { serverError } from "@/lib/server-console";
import "server-only";

import type { createClient } from "@/lib/db/server";

// Reuse the authenticated client for the following RLS-protected query.
export async function getMemoryAuthStatus(
    supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<{
    userId: string | null;
    error: { message: string; retryable: boolean } | null;
}> {
    try {
        const { data, error } = await supabase.auth.getUser();
        if (error?.name === "AuthSessionMissingError")
            return { userId: null, error: null };
        if (error || !data.user) {
            if (!error || isUnexpectedAuthFailure(error))
                serverError(
                    "Learning identity unavailable",
                    error,
                    "AUTH",
                    "learning.auth",
                    { outcome: "failed", retryable: true },
                );
            return {
                userId: null,
                error: {
                    message:
                        error?.message ?? "Could not verify authenticated user",
                    retryable:
                        !error?.status ||
                        error.status === 429 ||
                        error.status >= 500,
                },
            };
        }
        return { userId: data.user.id, error: null };
    } catch (error) {
        serverError(
            "Learning identity unavailable",
            error,
            "AUTH",
            "learning.auth",
            { outcome: "failed", retryable: true },
        );
        return {
            userId: null,
            error: {
                message: "Authentication is temporarily unavailable",
                retryable: true,
            },
        };
    }
}
