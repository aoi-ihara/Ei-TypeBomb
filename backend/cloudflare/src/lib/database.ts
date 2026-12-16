import { reportWorkerIncident } from "./incidents";
import {
    DISTRACTOR_PAGE_SIZE,
    DISTRACTOR_TAG_COLUMNS,
    DISTRACTOR_TAG_VIEW,
    loadRoomDistractorConfig,
    type DistractorTagRow,
} from "../../../shared/distractors";
import {
    ROOM_SELECT_COLUMNS,
    roomFromRow,
    type RoomRow,
} from "../../../shared/room";
import type { Room } from "../../../shared/types";
import type { Env } from "../types";

/** RLS-scoped PostgREST fetch, using the user's verified room JWT. No role key. */
export async function loadRoom(
    id: string,
    jwtToken: string,
    env: Env,
    waitUntil?: (task: Promise<unknown>) => void,
): Promise<Room | null> {
    if (!env.ETB_API_SUPABASE_URL || !env.ETB_API_SUPABASE_PUBLISHABLE) {
        throw new Error("Supabase environment variables are missing");
    }
    const url = new URL(
        "/rest/v1/playable_rooms",
        env.ETB_API_SUPABASE_URL.replace(/\/$/, "") + "/",
    );
    url.searchParams.set("id", "eq." + id);
    url.searchParams.set("select", ROOM_SELECT_COLUMNS.replace(/\s/g, ""));
    url.searchParams.set("limit", "1");
    const response = await fetch(url, {
        headers: {
            apikey: env.ETB_API_SUPABASE_PUBLISHABLE,
            Authorization: `Bearer ${jwtToken}`,
            Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("Room lookup failed");
    const rows: unknown = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const room = roomFromRow(rows[0] as RoomRow);
    const distractorConfig = room.disabledFormats?.includes("multiple_choice")
        ? undefined
        : await loadRoomDistractorConfig(
              id,
              room.items,
              async (offset, signal) => {
                  const tagsUrl = new URL(
                      `/rest/v1/${DISTRACTOR_TAG_VIEW}`,
                      url.origin,
                  );
                  tagsUrl.searchParams.set("room_id", "eq." + id);
                  tagsUrl.searchParams.set("select", DISTRACTOR_TAG_COLUMNS);
                  tagsUrl.searchParams.set("order", "id");
                  tagsUrl.searchParams.set("offset", String(offset));
                  tagsUrl.searchParams.set(
                      "limit",
                      String(DISTRACTOR_PAGE_SIZE),
                  );
                  const tagsResponse = await fetch(tagsUrl, {
                      headers: {
                          apikey: env.ETB_API_SUPABASE_PUBLISHABLE,
                          Authorization: `Bearer ${jwtToken}`,
                          Accept: "application/json",
                      },
                      signal,
                  });
                  if (!tagsResponse.ok)
                      throw new Error("Item tag lookup failed");
                  return (await tagsResponse.json()) as DistractorTagRow[];
              },
              env,
              (error) => {
                  const report = reportWorkerIncident(
                      env,
                      "distractor_tags",
                      error,
                      { outcome: "degraded", fallback: "random_choices" },
                  );
                  if (waitUntil) waitUntil(report);
                  else void report;
              },
          );
    return { ...room, distractorConfig };
}
