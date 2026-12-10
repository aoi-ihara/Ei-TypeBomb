import assert from "node:assert/strict";
import test from "node:test";
import { sanitizePageview } from "../lib/analytics/pageview";

test("pageviews retain route templates and exclude navigation data", (t) => {
    const location = { pathname: "/account" };
    // Client instrumentation reads the browser pathname at capture time.
    Object.defineProperty(globalThis, "window", { configurable: true, value: { location } });
    t.after(() => Reflect.deleteProperty(globalThis, "window"));

    const event = {
        event: "$pageview",
        uuid: "pageview",
        properties: {
            distinct_id: "visitor",
            "$session_id": "session",
            "$current_url": "https://example.com/account?code=fixture#fragment",
            "$prev_pageview_pathname": "/@alice/private-set",
            title: "Private set title",
        },
        $set_once: { "$initial_current_url": "https://example.com/@alice/private-set" },
    };
    for (const [path, route] of [
        ["/account", "/account"],
        ["/account/info", "/account/info"],
        ["/account/info/", "/account/info"],
        ["/@alice", "/@:username"],
        ["/@alice/private-set/online", "/@:username/:link/online"],
        ["/private-set/offline", "/:link/offline"],
        ["/unrecognized/path/with/segments", "/other"],
    ]) {
        location.pathname = path;
        const result = sanitizePageview(event);
        assert.deepEqual(result?.properties, {
            distinct_id: "visitor",
            "$session_id": "session",
            app: "ei-typebomb",
            page_route: route,
        });
        assert.equal(result?.$set_once, undefined);
    }
    const gameplay = { ...event, event: "game_started" };
    assert.equal(sanitizePageview(gameplay), gameplay);
});
