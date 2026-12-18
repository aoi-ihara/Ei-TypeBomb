"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    listAuthorizedApps,
    revokeAuthorizedApp,
} from "@/lib/auth/oauth-grants";
import Button from "@/components/ui/Button";
import { useRouter } from "next/navigation";

type AuthorizedApp = { clientId: string; name: string; url: string | null };

export default function Integrations() {
    const [apps, setApps] = useState<AuthorizedApp[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [revokingId, setRevokingId] = useState<string | null>(null);
    const revokingRef = useRef(false);

    const router = useRouter();

    const loadApps = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const result = await listAuthorizedApps();
            if (result.error) setError(result.error);
            else setApps(result.apps);
        } catch (error) {
            reportClientIncident("oauth.list_request", error);
            setError("連携済みアプリを取得できませんでした。");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        let active = true;
        const fetchApps = async () => {
            try {
                const result = await listAuthorizedApps();
                if (!active) return;
                if (result.error) setError(result.error);
                else setApps(result.apps);
            } catch (error) {
                if (active) reportClientIncident("oauth.list_request", error);
                if (active) setError("連携済みアプリを取得できませんでした。");
            } finally {
                if (active) setLoading(false);
            }
        };

        void fetchApps();
        return () => {
            active = false;
        };
    }, []);

    const revoke = async (clientId: string) => {
        if (revokingRef.current) return;
        revokingRef.current = true;
        setRevokingId(clientId);
        setError(null);
        try {
            const result = await revokeAuthorizedApp(clientId);
            if (result.error) setError(result.error);
            else
                setApps((current) =>
                    current.filter((app) => app.clientId !== clientId),
                );
        } catch (error) {
            reportClientIncident("oauth.revoke_request", error);
            setError("連携の解除に失敗しました。");
        } finally {
            revokingRef.current = false;
            setRevokingId(null);
        }
    };

    return (
        <section
            className="flex w-full flex-col items-center gap-4"
            aria-label="連携済みアプリ"
        >
            {error && (
                <>
                    <div role="alert">{error}</div>
                    <Button
                        className="w-full"
                        iconName="rotateCcw"
                        onClick={() => void loadApps()}
                    >
                        再試行
                    </Button>
                </>
            )}
            {loading ? (
                <div className="w-full flex justify-center">
                    <p
                        className="font-bold gradient-text"
                        data-cursor="text"
                        role="status"
                    >
                        読み込み中…
                    </p>
                </div>
            ) : apps.length === 0 && !error ? (
                <div className="w-full flex justify-center">
                    <p
                        className="opacity-50 italic"
                        data-cursor="text"
                        role="status"
                    >
                        連携済みアプリはありません。
                    </p>
                </div>
            ) : (
                <ul className="flex w-full flex-col gap-4">
                    {apps.map((app) => (
                        <li
                            key={app.clientId}
                            className="flex w-full min-w-0 items-center gap-3"
                        >
                            {app.url !== null ? (
                                <Button
                                    onClick={() => router.push(app.url ?? "")}
                                    className="w-full"
                                    alignment="left"
                                >
                                    <span className="truncate font-extrabold">
                                        {app.name}
                                    </span>
                                </Button>
                            ) : (
                                <Button
                                    className="w-full"
                                    alignment="left"
                                    disabled={true}
                                >
                                    <span className="truncate font-extrabold">
                                        {app.name}
                                    </span>
                                </Button>
                            )}
                            <Button
                                variant="danger"
                                iconName="trash"
                                loading={revokingId === app.clientId}
                                onClick={() => void revoke(app.clientId)}
                            />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
