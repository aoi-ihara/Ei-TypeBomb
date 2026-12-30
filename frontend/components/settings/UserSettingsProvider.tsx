"use client";

import { reportClientIncident } from "@/lib/analytics/client-incidents";
import {
    createContext,
    useContext,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";
import posthog from "posthog-js";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/db/client";
import {
    DEFAULT_USER_SETTINGS,
    USER_SETTINGS_COLUMNS,
    USER_SETTINGS_TABLE,
    resolveUserSettings,
    type UserSettingKey,
    type UserSettings,
} from "@/lib/user-settings";

type SettingsContextValue = {
    settings: UserSettings;
    authStatus: "loading" | "guest" | "signed-in";
    ready: boolean;
    saving: boolean;
    error: string | null;
    setSetting: (key: UserSettingKey, value: boolean) => Promise<void>;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);
const guestKey = (key: UserSettingKey) => `etb:guest-settings:${key}`;

function loadGuestSettings(): UserSettings {
    const result = { ...DEFAULT_USER_SETTINGS };
    try {
        const legacy: Partial<
            Record<UserSettingKey, string | null | undefined>
        > = {
            background_musics: document.cookie
                .split("; ")
                .find((v) => v.startsWith("background-music="))
                ?.split("=")[1],
            sound_effects: document.cookie
                .split("; ")
                .find((v) => v.startsWith("sound-effects="))
                ?.split("=")[1],
            read_question_aloud: localStorage.getItem("offline-voice-question"),
            read_answer_aloud: localStorage.getItem("offline-voice-answer"),
        };
        for (const key of Object.keys(result) as UserSettingKey[]) {
            const value = localStorage.getItem(guestKey(key)) ?? legacy[key];
            if (value === "true" || value === "false")
                result[key] = value === "true";
        }
    } catch {
        // Storage may be disabled.
    }
    return result;
}

export function UserSettingsProvider({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const [settings, setSettings] = useState<UserSettings>(
        DEFAULT_USER_SETTINGS,
    );
    const [authStatus, setAuthStatus] =
        useState<SettingsContextValue["authStatus"]>("loading");
    const [ready, setReady] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const identity = useRef<string | null | undefined>(undefined);
    const generation = useRef(0);
    const pending = useRef(false);
    const reconcileIdentity = useRef<((userId: string | null) => void) | null>(
        null,
    );
    const authRevision = useRef(0);

    useEffect(() => {
        const supabase = createClient();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const reconcile = (userId: string | null) => {
            if (identity.current === userId) return;
            identity.current = userId;
            setAuthStatus(userId ? "signed-in" : "guest");
            const current = generation.current + 1;
            generation.current = current;
            pending.current = false;
            clearTimeout(timer);
            setSettings(DEFAULT_USER_SETTINGS);
            setReady(false);
            setSaving(false);
            setError(null);

            // Run Supabase queries outside the auth callback.
            timer = setTimeout(async () => {
                try {
                    let next = loadGuestSettings();
                    if (userId) {
                        const { data, error } = await supabase
                            .from(USER_SETTINGS_TABLE)
                            .select(USER_SETTINGS_COLUMNS)
                            .eq("user_id", userId)
                            .maybeSingle();
                        if (error) throw error;
                        next = resolveUserSettings(data);
                    }
                    if (generation.current !== current) return;
                    setSettings(next);
                    setReady(true);
                } catch (error) {
                    if (generation.current !== current) return;
                    reportClientIncident("settings.read", error, true, {
                        outcome: "failed",
                    });
                    setError(
                        "設定を読み込めませんでした。ページを再読み込みしてください。",
                    );
                }
            }, 0);
        };
        reconcileIdentity.current = reconcile;
        const {
            data: { subscription },
        } = supabase.auth.onAuthStateChange((_event, session) => {
            authRevision.current = authRevision.current + 1;
            reconcile(session?.user.id ?? null);
        });

        return () => {
            clearTimeout(timer);
            subscription.unsubscribe();
            reconcileIdentity.current = null;
            authRevision.current = authRevision.current + 1;
            identity.current = undefined;
            generation.current = generation.current + 1;
            pending.current = false;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        const revision = authRevision.current;
        // Server-side sign-in/sign-out updates cookies during navigation.
        // A browser auth event that arrives meanwhile takes precedence.
        void createClient()
            .auth.getSession()
            .then(({ data, error }) => {
                if (cancelled || error || revision !== authRevision.current)
                    return;
                reconcileIdentity.current?.(data.session?.user.id ?? null);
            })
            .catch(() => {
                // The auth subscription remains the primary source of state.
            });
        return () => {
            cancelled = true;
        };
    }, [pathname]);

    const setSetting = async (key: UserSettingKey, value: boolean) => {
        if (!ready || pending.current || identity.current === undefined) return;
        const userId = identity.current;
        const current = generation.current;
        const previous = settings[key];
        if (previous === value) return;

        pending.current = true;
        setSaving(true);
        setError(null);
        setSettings((old) => ({ ...old, [key]: value }));

        try {
            if (userId) {
                // Update only this field; other devices' changes to different fields survive.
                const { error } = await createClient()
                    .from(USER_SETTINGS_TABLE)
                    .upsert(
                        { user_id: userId, [key]: value },
                        { onConflict: "user_id", defaultToNull: false },
                    );
                if (error) throw error;
            } else {
                localStorage.setItem(guestKey(key), String(value));
            }

            if (generation.current !== current) return;
            const eventName =
                key === "read_question_aloud"
                    ? "offline_voice_question"
                    : key === "read_answer_aloud"
                      ? "offline_voice_answer"
                      : key === "background_musics"
                        ? "background_music"
                        : key;
            posthog.capture("settings_changed", { setting: eventName, value });
        } catch (error) {
            if (generation.current !== current) return;
            reportClientIncident("settings.write", error, true, {
                outcome: "failed",
            });
            setSettings((old) => ({ ...old, [key]: previous }));
            setError("設定を保存できませんでした。もう一度お試しください。");
        } finally {
            if (generation.current === current) {
                pending.current = false;
                setSaving(false);
            }
        }
    };

    return (
        <SettingsContext.Provider
            value={{ settings, authStatus, ready, saving, error, setSetting }}
        >
            {children}
        </SettingsContext.Provider>
    );
}

export function useUserSettings() {
    const value = useContext(SettingsContext);
    if (!value) throw new Error("UserSettingsProvider is missing");
    return value;
}
