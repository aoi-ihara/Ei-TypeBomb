export async function verifyTurnstile(token: string) {
    const response = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                secret: process.env.ETB_API_TURNSTILE_SECRET,
                response: token,
            }),
        },
    );

    const result = await response.json();
    return result.success === true;
}
