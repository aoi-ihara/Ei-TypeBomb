import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import ProfileSetupForm from "@/components/account/ProfileSetupForm";
import { SIGNUP_CONFIRM_COOKIE, readSignupCredential } from "@/lib/auth/signup-confirm-state";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function Page() {
    if (!readSignupCredential((await cookies()).get(SIGNUP_CONFIRM_COOKIE)?.value))
        redirect("/sign-up");
    return <ProfileSetupForm signup />;
}
