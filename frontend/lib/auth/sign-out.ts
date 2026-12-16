"use server";

import { createClient } from "@/lib/db/server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { captureAccountEvent } from "@/lib/analytics/server";

export const signOut = async () => {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();
    const { error } = await supabase.auth.signOut();
    if (error)
        throw new Error("サインアウトに失敗しました。再度お試しください。");
    if (user) after(() => captureAccountEvent("signed_out", user.id));
    redirect("/");
};
