import Shell from "@/components/layout/Shell";
import AuthForm from "@/components/account/AuthForm";
export default function Page() {
    return (
        <Shell title="アカウント作成">
            <AuthForm mode="sign-up" />
        </Shell>
    );
}
