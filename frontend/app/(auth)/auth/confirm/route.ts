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

const CONFIRM_PATH = "/auth/confirm";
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
        `${CONFIRM_PATH}?result=${flow === "email_change" ? "email-error" : "error"}`,
    );
}

// GET only stages the credential. Email scanners cannot confirm an account.
function stageSignup(input: NonNullable<ReturnType<typeof credentials>>) {
    const response = redirect(SIGNUP_CONFIRM_PATH);
    const value = input.hash ? `hash.${input.hash}` : `code.${input.code}`;
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.append(
        "Set-Cookie",
        `${SIGNUP_CONFIRM_COOKIE}=${value}; Path=${SIGNUP_CONFIRM_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=${SIGNUP_CONFIRM_MAX_AGE}`,
    );
    return response;
}

const copy = {
    recovery: [
        "パスワードをリセット",
        "ボタンを押してパスワードの再設定に進んでください。",
        "続ける",
    ],
    email_change: [
        "メールアドレスの変更",
        "ボタンを押してメールアドレスの変更を確認してください。",
        "変更を確認",
    ],
    email: [
        "メール認証",
        "ボタンを押してメール認証を完了してください。",
        "確認",
    ],
    unknown: [
        "メール認証",
        "ボタンを押してメール認証を続けてください。",
        "続ける",
    ],
} as const;

const results = {
    "signup-error": [
        "アカウント作成の確認に失敗しました",
        "リンクが無効か、有効期限が切れています。新しい確認メールで再試行してください。すでに確認済みの場合はサインインしてください。",
        "/sign-in",
        "サインイン",
    ],
    "email-error": [
        "メールアドレスの変更を確認できませんでした",
        "リンクが無効か、有効期限が切れています。アカウント設定から変更状況を確認し、必要に応じて変更をやり直してください。",
        "/account/security/email",
        "メールアドレス設定",
    ],
    "email-pending": [
        "もう一方のメールをご確認ください",
        "片方のメールアドレスを確認しました。変更を完了するには、もう一方のメールに記載されたリンクから確認してください。",
        "/account/security",
        "アカウント設定",
    ],
    "email-complete": [
        "メールアドレスを変更しました",
        "メールアドレスの変更が完了しました。次回からは新しいメールアドレスでサインインしてください。",
        "/account/security",
        "アカウント設定",
    ],
    error: [
        "メール認証に失敗しました",
        "リンクが無効か、有効期限が切れています。元の操作からやり直してください。",
        "/sign-in",
        "サインイン",
    ],
} as const;

// Standalone document: no application analytics, external resources, or JS
// can read the bearer token from the URL. All interpolated input fields are
// constrained to an HTML-safe alphabet by credentials().
function document(title: string, description: string, action: string) {
    return new NextResponse(
        `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="strict-origin"><title>${title} | ETB</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,-apple-system,sans-serif}
body{margin:0;background:Canvas;color:CanvasText}
main{max-width:28rem;margin:0 auto;padding:5rem 1rem 2rem;text-align:center}
h1{font-size:1.5rem;margin:0 0 2rem}p{text-align:left;line-height:1.65;margin:0 0 1rem}
button,a.action{display:block;box-sizing:border-box;width:100%;padding:.85rem 1rem;border:0;border-radius:.5rem;background:#0088a3;color:#fff;font:inherit;font-weight:700;text-decoration:none;cursor:pointer}
button:focus-visible,a:focus-visible{outline:3px solid Highlight;outline-offset:3px}
.secondary{display:inline-block;margin-top:1rem;color:CanvasText}
</style></head><body><main><h1>${title}</h1><p>${description}</p>${action}</main></body></html>`,
        {
            headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
        },
    );
}

export async function GET(request: NextRequest) {
    const fields = request.nextUrl.searchParams;
    const status = fields.get("result");
    if (status === "signup-error") return redirect(SIGNUP_CONFIRM_PATH);
    if (status && Object.prototype.hasOwnProperty.call(results, status)) {
        const [title, description, href, label] =
            results[status as keyof typeof results];
        return document(
            title,
            description,
            `<a class="action" href="${href}">${label}</a>`,
        );
    }
    const input = credentials(fields);
    if (!input || fields.has("error") || fields.has("error_code"))
        return failure(flowOf(fields));

    if (input.flow === "signup") return stageSignup(input);

    const [title, description, label] = copy[input.flow];
    const tokenField = input.hash
        ? `<input type="hidden" name="token_hash" value="${input.hash}">`
        : `<input type="hidden" name="code" value="${input.code}">`;
    // Never call verifyOtp/exchangeCodeForSession on GET or HEAD.
    return document(
        title,
        description,
        `<form method="post" action="${CONFIRM_PATH}">
        ${tokenField}<input type="hidden" name="type" value="${input.flow === "unknown" ? "" : input.flow}">
        <button type="submit">${label}</button></form>
        <a class="secondary" href="/sign-in">キャンセル</a>`,
    );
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
    const input = credentials(fields);
    if (!input) return failure(flowOf(fields));
    if (input.flow === "signup") return stageSignup(input);
    const { flow, hash, code } = input;

    try {
        const client = await createClient();
        const result = code
            ? await client.auth.exchangeCodeForSession(code)
            : hash
              ? await client.auth.verifyOtp({ token_hash: hash, type: flow })
              : null;
        if (result?.error && isUnexpectedAuthFailure(result.error))
            serverError("Authentication confirmation failed", result.error, "AUTH", "account.confirm");
        if (!result || result.error) return failure(flow);

        // GoTrue's first secure email-change confirmation is HTTP 200 with
        // a message and no newly issued session. Do not use an existing
        // browser session as evidence that the change completed.
        const session = result.data.session;
        if (flow === "email_change") {
            if (!session && hash)
                return redirect(`${CONFIRM_PATH}?result=email-pending`);
            if (!session) return failure(flow);
            return redirect(`${CONFIRM_PATH}?result=email-complete`);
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
        serverError("Authentication confirmation failed", error, "AUTH", "account.confirm");
        // Never include tokens or upstream response bodies in logs/redirects.
        return failure(flow);
    }
}
