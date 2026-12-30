import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth/session";
import Shell from "@/components/layout/Shell";
import Button from "@/components/ui/Button";
import ProfileSetupForm from "@/components/account/ProfileSetupForm";
import {
    SIGNUP_CONFIRM_COOKIE,
    readSignupCredential,
} from "@/lib/auth/signup-confirm-state";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function Page() {
    if (
        !readSignupCredential(
            (await cookies()).get(SIGNUP_CONFIRM_COOKIE)?.value,
        )
    ) {
        if (await getUser()) redirect("/sign-up/profile");
        return (
            <Shell title="確認リンクが無効です">
                <Button
                    href="/sign-up"
                    navigation="pop"
                    variant="primary"
                    className="w-full"
                >
                    サインアップ
                </Button>
                <Button
                    href="/sign-in"
                    navigation="pop"
                    navigationScope="root"
                    variant="text"
                >
                    サインイン
                </Button>
            </Shell>
        );
    }
    return <ProfileSetupForm signup />;
}
