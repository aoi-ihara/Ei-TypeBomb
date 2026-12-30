import { isUnexpectedAuthFailure } from "@/lib/auth/incident-policy";
import { serverError } from "@/lib/server-console";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/db/server";
import { getEtbBaseUrl } from "@/lib/config/base-url";
import {
    grantPasswordRecovery,
    PASSWORD_RESET_PATH,
} from "@/lib/auth/password-recovery";
import {
    SIGNUP_CONFIRM_PATH,
    SIGNUP_CONFIRM_COOKIE,
    SIGNUP_CONFIRM_MAX_AGE,
} from "@/lib/auth/signup-confirm-state";
import { confirmationCookie, readConfirmation } from "./state";

const CONFIRM_PATH = "/auth/confirm";
const VIEW_PATH = "/auth/confirm/view";
const RECOVERY_NEXT = `${PASSWORD_RESET_PATH}?update=true`;
const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "Referrer-Policy": "strict-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

type Flow = "signup" | "recovery" | "email_change" | "email" | "unknown";
type Fields = { get(name: string): unknown };

function flowOf(fields: Fields): Flow {
    const type = fields.get("type");
    if (
        type === "signup" ||
        type === "recovery" ||
        type === "email_change" ||
        type === "email"
    )
        return type;
    if (!type && fields.get("next") === RECOVERY_NEXT) return "recovery";
    return "unknown";
}

function credentials(fields: Fields) {
    const hash = fields.get("token_hash");
    const code = fields.get("code");
    const flow = flowOf(fields);
    const safe = (value: unknown): value is string =>
        typeof value === "string" && /^[A-Za-z0-9._~-]{1,512}$/.test(value);
    if (safe(hash) && !code && flow !== "unknown")
        return { flow, hash, code: null };
    if (safe(code) && !hash) return { flow, hash: null, code };
    return null;
}

function redirect(path: string) {
    return NextResponse.redirect(new URL(path, getEtbBaseUrl()), {
        status: 303,
        headers,
    });
}

function failure(flow: Flow) {
    if (flow === "recovery")
        return redirect(`${PASSWORD_RESET_PATH}?error=invalid-link`);
    if (flow === "signup") return redirect(SIGNUP_CONFIRM_PATH);
    return redirect(
        `${VIEW_PATH}?result=${flow === "email_change" ? "email-error" : "error"}`,
    );
}

// Stage credentials before rendering the app so the email URL never reaches
// client scripts. Separate references let users open both emails in parallel.
function stage(input: NonNullable<ReturnType<typeof credentials>>) {
    const signup = input.flow === "signup";
    const id = crypto.randomUUID();
    const response = redirect(
        signup ? SIGNUP_CONFIRM_PATH : `${VIEW_PATH}?id=${id}`,
    );
    const path = signup ? SIGNUP_CONFIRM_PATH : CONFIRM_PATH;
    const name = signup ? SIGNUP_CONFIRM_COOKIE : confirmationCookie(id);
    const credential = input.hash ? `hash.${input.hash}` : `code.${input.code}`;
    const value = signup ? credential : `${input.flow}.${credential}`;
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.append(
        "Set-Cookie",
        `${name}=${value}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${SIGNUP_CONFIRM_MAX_AGE}`,
    );
    return response;
}

export async function GET(request: NextRequest) {
    const fields = request.nextUrl.searchParams;
    const status = fields.get("result");
    if (status === "signup-error") return redirect(SIGNUP_CONFIRM_PATH);
    if (
        status &&
        ["email-error", "email-pending", "email-complete", "error"].includes(
            status,
        )
    )
        return redirect(`${VIEW_PATH}?result=${status}`);
    const input = credentials(fields);
    if (!input || fields.has("error") || fields.has("error_code"))
        return failure(flowOf(fields));

    // Email scanners cannot confirm an account on GET or HEAD.
    return stage(input);
}

export async function HEAD() {
    return new NextResponse(null, { headers });
}

export async function POST(request: NextRequest) {
    // The token is a bearer credential. Reject cross-origin form submissions
    // so an attacker cannot silently replace the browser's authenticated user.
    if (
        request.headers.get("origin") !== getEtbBaseUrl() ||
        request.headers.get("sec-fetch-site") === "cross-site"
    ) {
        return new NextResponse(null, { status: 403, headers });
    }
    let fields: FormData;
    try {
        fields = await request.formData();
    } catch {
        return failure("unknown");
    }
    const id = fields.get("id");
    if (id !== null) {
        const name = confirmationCookie(id);
        if (!name) return failure("unknown");
        const staged = readConfirmation(request.cookies.get(name)?.value);
        if (!staged) return failure("unknown");
        const response = await confirm(staged);
        response.headers.append(
            "Set-Cookie",
            `${name}=; Path=${CONFIRM_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        );
        return response;
    }
    // Support forms opened before deployment.
    const input = credentials(fields);
    if (!input) return failure(flowOf(fields));
    if (input.flow === "signup") return stage(input);
    return confirm(input);
}

async function confirm(input: NonNullable<ReturnType<typeof credentials>>) {
    const { flow, hash, code } = input;

    try {
        const client = await createClient();
        const result = code
            ? await client.auth.exchangeCodeForSession(code)
            : hash
              ? await client.auth.verifyOtp({ token_hash: hash, type: flow })
              : null;
        if (result?.error && isUnexpectedAuthFailure(result.error))
            serverError(
                "Authentication confirmation failed",
                result.error,
                "AUTH",
                "account.confirm",
            );
        if (!result || result.error) return failure(flow);

        // GoTrue's first secure email-change confirmation is HTTP 200 with
        // a message and no newly issued session. Do not use an existing
        // browser session as evidence that the change completed.
        const session = result.data.session;
        if (flow === "email_change") {
            if (!session && hash)
                return redirect(`${VIEW_PATH}?result=email-pending`);
            if (!session) return failure(flow);
            return redirect(`${VIEW_PATH}?result=email-complete`);
        }
        if (!session) return failure(flow);
        if (flow === "recovery") {
            if (
                await grantPasswordRecovery(
                    client.auth,
                    session.access_token,
                    code ? "recovery" : "otp",
                )
            )
                return redirect(RECOVERY_NEXT);
            return failure(flow);
        }
        return redirect("/account");
    } catch (error) {
        serverError(
            "Authentication confirmation failed",
            error,
            "AUTH",
            "account.confirm",
        );
        // Never include tokens or upstream response bodies in logs/redirects.
        return failure(flow);
    }
}
