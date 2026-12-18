import assert from "node:assert/strict";
import test from "node:test";
import { sanitizePageview } from "../lib/analytics/pageview";

test("pageviews retain sanitized standard URL properties and exclude private navigation data", (t) => {
    const location = {
        pathname: "/account",
        origin: "https://example.com",
        host: "example.com",
        search: "?code=secret",
        hash: "#private-fragment",
    };
    // Client instrumentation reads the browser pathname at capture time.
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { location },
    });
    t.after(() => Reflect.deleteProperty(globalThis, "window"));

    const event = {
        event: "$pageview",
        uuid: "pageview",
        properties: {
            distinct_id: "visitor",
            $session_id: "session",
            $current_url: "https://example.com/account?code=fixture#fragment",
            $pathname: "/@alice/private-set",
            $host: "untrusted.example.com",
            $referrer: "https://example.com/@alice/private-set",
            $prev_pageview_pathname: "/@alice/private-set",
            token: "fixture-token",
            title: "Private set title",
        },
        $set_once: {
            $initial_current_url: "https://example.com/@alice/private-set",
        },
    };
    for (const [path, route] of [
        ["/account", "/account"],
        ["/account/info", "/account/info"],
        ["/account/info/", "/account/info"],
        ["/@alice", "/@:username"],
        ["/@alice/private-set", "/@:username/:link"],
        ["/@alice/private-set/online", "/@:username/:link/online"],
        ["/private-set/offline", "/:link/offline"],
        ["/unrecognized/path/with/segments", "/other"],
    ]) {
        location.pathname = path;
        const result = sanitizePageview(event);
        assert.deepEqual(result?.properties, {
            distinct_id: "visitor",
            $session_id: "session",
            app: "ei-typebomb",
            page_route: route,
            $pathname: route,
            $current_url: `https://example.com${route}`,
            $host: "example.com",
            token: "fixture-token",
        });
        assert.equal(result?.$set_once, undefined);
    }
    const gameplay = { ...event, event: "game_started" };
    assert.equal(sanitizePageview(gameplay), gameplay);
});
