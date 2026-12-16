import { redirect } from "next/navigation";
import requireAccountUser from "./require-account-user";

export default async function Page() {
    await requireAccountUser();
    redirect("/account/settings");
}
