import "server-only";
import { revalidatePath } from "next/cache";

/** Refresh only the server data paths affected by room collections. */
export const revalidateRoomLists = () => {
    revalidatePath("/");
    revalidatePath("/latest");
    revalidatePath("/mine");
    revalidatePath("/saved");
};

/**
 * Content, aliases and room permissions may have changed. Invalidate all
 * canonical/legacy slugs within room routes without purging the root layout's
 * unrelated paths (account, OAuth, documentation, etc.).
 *
 * Next 16 Server Actions still refresh visited Router Cache entries broadly;
 * these targeted paths are scoped server-data invalidation, not a promise of
 * fine-grained client Router Cache retention.
 */
export const revalidateRoomContent = () => {
    revalidateRoomLists();
    // Pattern tags use the App Router file path, including route groups.
    const profile = "/(room-navigation)/~profiles/[username]";
    revalidatePath(profile, "page");
    for (const room of [
        "/(room-navigation)/(legacy-room)/[link]",
        profile + "/[link]",
    ]) {
        revalidatePath(room, "page");
        revalidatePath(room + "/(editor)/edit", "page");
        revalidatePath(room + "/(game)/online", "page");
        revalidatePath(room + "/(game)/offline", "page");
    }
};
