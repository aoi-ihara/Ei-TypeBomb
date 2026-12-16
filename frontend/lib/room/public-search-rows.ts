import "server-only";
import type { createAdminClient } from "@/lib/db/server";

type PublicRoomSearchRow = {
    id: string;
    tags: unknown;
    title: string | null;
    link: string | null;
    explanation: string | null;
};

/** Shared public-only keyset scan; never includes private or unlisted rows. */
export async function* iteratePublicRoomSearchRows(
    supabase: Awaited<ReturnType<typeof createAdminClient>>,
) {
    const pageSize = 500;
    const fetchPage = async (
        cursor: string | null,
    ): Promise<PublicRoomSearchRow[]> => {
        const page = supabase
            .from("rooms")
            .select("id,tags,title,link,explanation")
            .eq("visibility", "public")
            .order("id")
            .limit(pageSize);
        const result = await (cursor === null ? page : page.gt("id", cursor));
        if (result.error) throw result.error;
        if (!result.data) throw new Error("Missing public room search rows");
        return result.data;
    };
    let lastId: string | null = null;
    for (;;) {
        const data = await fetchPage(lastId);
        yield* data;
        if (data.length < pageSize) break;
        lastId = data[data.length - 1].id;
    }
}
