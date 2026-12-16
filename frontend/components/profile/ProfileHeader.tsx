"use client";

import { useActionState, useState, type ReactNode } from "react";
import { unstable_rethrow, usePathname } from "next/navigation";
import { ShellBackButton } from "@/components/layout/Shell";
import { useRoomNavigation } from "@/components/layout/RoomNavigation";
import ApplyChanges from "@/components/ui/ApplyChanges";
import { updateProfile } from "@/lib/profile/update";

type Profile = { username: string; displayName: string; bio: string };

const displayNameClass = "min-w-0 truncate text-2xl font-bold font-mono";
const usernameClass = "mb-4 min-w-0 font-mono text-xl";
const bioClass = "min-h-[1lh] min-w-0 whitespace-pre-wrap break-words";

function ProfileNameRow({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const backHref = useRoomNavigation()?.profileBackPath(pathname);
    return (
        <div className="mb-4 flex min-w-0 items-center gap-2">
            {backHref && (
                <ShellBackButton
                    variant="text"
                    aria-label="戻る"
                    iconName="chevronLeft"
                    padding="small"
                    className="w-fit shrink-0"
                    href={backHref}
                    navigation="pop"
                    navigationScope="root"
                    navigationTransition="morph"
                />
            )}
            {children}
        </div>
    );
}

export default function ProfileHeader({
    profile,
    ownerId,
}: {
    profile: Profile;
    ownerId?: string;
}) {
    if (ownerId) {
        return (
            <ProfileForm
                key={JSON.stringify([
                    profile.username,
                    profile.displayName,
                    profile.bio,
                ])}
                profile={profile}
                ownerId={ownerId}
            />
        );
    }

    return (
        <div className="flex w-full min-w-0 flex-col">
            <ProfileNameRow>
                <h1 className={displayNameClass}>{profile.displayName}</h1>
            </ProfileNameRow>
            <p
                className={`${usernameClass} truncate`}
            >{`@${profile.username}`}</p>
            <p className={bioClass}>{profile.bio}</p>
        </div>
    );
}

function ProfileForm({
    profile,
    ownerId,
}: {
    profile: Profile;
    ownerId: string;
}) {
    const [username, setUsername] = useState(profile.username);
    const [displayName, setDisplayName] = useState(profile.displayName);
    const [bio, setBio] = useState(profile.bio);

    const changes = {
        username: username === profile.username ? undefined : username,
        displayName:
            displayName.trim() === profile.displayName
                ? undefined
                : displayName,
        bio: bio === profile.bio ? undefined : bio,
    };
    const showApplyButton = Object.values(changes).some(
        (value) => value !== undefined,
    );
    const [error, setError] = useState<string | null>(null);
    const [, submit, pending] = useActionState(async () => {
        if (!showApplyButton) return null;

        setError(null);
        try {
            setError(await updateProfile(ownerId, profile.username, changes));
        } catch (error) {
            unstable_rethrow(error);
            setError(
                "プロフィールを保存できませんでした。もう一度お試しください。",
            );
        }
        return null;
    }, null);

    return (
        <form action={submit} className="flex w-full mb-12 flex-col">
            <fieldset
                disabled={pending}
                className="flex min-w-0 flex-col"
                onChange={() => setError(null)}
            >
                <ProfileNameRow>
                    <input
                        className={`${displayNameClass} w-full flex-1 outline-none`}
                        value={displayName}
                        onChange={(event) => setDisplayName(event.target.value)}
                        placeholder="表示名"
                        aria-label="表示名"
                        autoComplete="nickname"
                        data-cursor="text"
                    />
                </ProfileNameRow>
                <div className={`${usernameClass} flex items-center`}>
                    @
                    <input
                        className="min-w-0 flex-1 truncate outline-none"
                        value={username}
                        onChange={(event) => setUsername(event.target.value)}
                        placeholder="ユーザー名"
                        aria-label="ユーザー名"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        data-cursor="text"
                    />
                </div>
                <textarea
                    className={`${bioClass} resize-none field-sizing-content outline-none`}
                    value={bio}
                    onChange={(event) => setBio(event.target.value)}
                    placeholder="自己紹介"
                    aria-label="自己紹介"
                    data-cursor="text"
                />
            </fieldset>
            {error && (
                <p role="alert" className="mt-4 text-red-500">
                    {error}
                </p>
            )}
            <ApplyChanges open={showApplyButton} pending={pending} />
        </form>
    );
}
