import { reportNodeIncident } from "./incidents";
import {
    DISTRACTOR_PAGE_SIZE,
    DISTRACTOR_TAG_COLUMNS,
    DISTRACTOR_TAG_VIEW,
    loadRoomDistractorConfig,
    type DistractorTagRow,
} from "../../../shared/distractors";
import { createClient } from "@supabase/supabase-js";
import {
    ROOM_SELECT_COLUMNS,
    roomFromRow,
    type RoomRow,
} from "../../../shared/room";
import { logEvent, logError } from "./console";

export const getRoomFromId = async (id: string, jwtToken: string) => {
    logEvent("SERVER", `ルーム取得開始: ${id}`);

    try {
        const url = process.env.ETB_API_SUPABASE_URL;
        const apiKey = process.env.ETB_API_SUPABASE_PUBLISHABLE;

        if (!url || !apiKey) {
            throw new Error("Supabase environment variables are missing");
        }

        const supabase = createClient(url, apiKey, {
            global: {
                headers: {
                    Authorization: `Bearer ${jwtToken}`,
                },
                fetch: (input, init) => {
                    const timeout = AbortSignal.timeout(10_000);
                    const signal =
                        init?.signal ??
                        (input instanceof Request ? input.signal : null);
                    return fetch(input, {
                        ...init,
                        signal: signal
                            ? AbortSignal.any([signal, timeout])
                            : timeout,
                    });
                },
            },
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
            },
        });

        const startedAt = performance.now();

        const { data, error, status } = await supabase
            .from("playable_rooms")
            .select(ROOM_SELECT_COLUMNS)
            .eq("id", id)
            .maybeSingle();

        const elapsed = Math.round(performance.now() - startedAt);

        logEvent("SERVER", `Supabase応答: HTTP ${status}, ${elapsed}ms`);

        if (error) {
            logError(
                "SERVER",
                `Supabase取得失敗: ${JSON.stringify({
                    code: error.code,
                    message: error.message,
                    details: error.details,
                    hint: error.hint,
                })}`,
            );
            return;
        }

        if (!data) return;

        logEvent("SERVER", `ルーム取得成功: ${data.id}`);

        const room = roomFromRow(data as RoomRow);
        const distractorConfig = room.disabledFormats?.includes(
            "multiple_choice",
        )
            ? undefined
            : await loadRoomDistractorConfig(
                  id,
                  room.items,
                  async (offset, signal) => {
                      const { data, error } = await supabase
                          .from(DISTRACTOR_TAG_VIEW)
                          .select(DISTRACTOR_TAG_COLUMNS)
                          .eq("room_id", id)
                          .order("id")
                          .range(offset, offset + DISTRACTOR_PAGE_SIZE - 1)
                          .abortSignal(signal);
                      if (error) throw error;
                      return (data ?? []) as unknown as DistractorTagRow[];
                  },
                  process.env,
                  (error) => {
                      void reportNodeIncident("distractor_tags", error, true, {
                          outcome: "degraded",
                          fallback: "random_choices",
                      });
                  },
              );
        return { ...room, distractorConfig };
    } catch (error) {
        logError(
            "SERVER",
            `Supabase通信例外: ${
                error instanceof Error
                    ? `${error.name}: ${error.message}`
                    : String(error)
            }`,
        );
        return;
    }
};
