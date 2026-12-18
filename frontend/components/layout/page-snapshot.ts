import type { MorphRect } from "./morph-motion";

// A layout with a sidebar supplies its own viewport inside the content column.
// Standalone routes, including the editor, use the site viewport.
export function getNavigationViewport(root: HTMLElement) {
    return (
        root.querySelector<HTMLElement>("[data-navigation-viewport]") ?? root
    );
}

export function navigationWidth(viewport: HTMLElement) {
    const shell = viewport.querySelector<HTMLElement>(
        "[data-navigation-shell-width]",
    );
    return shell?.offsetWidth || viewport.clientWidth;
}

export function rectOf(element: HTMLElement): MorphRect {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left, y: top, width, height };
}

export function screenRect(): MorphRect {
    const visual = window.visualViewport;
    return visual
        ? {
              x: visual.offsetLeft,
              y: visual.offsetTop,
              width: visual.width,
              height: visual.height,
          }
        : {
              x: 0,
              y: 0,
              width: document.documentElement.clientWidth,
              height: document.documentElement.clientHeight,
          };
}

export function place(element: HTMLElement, rect: MorphRect) {
    Object.assign(element.style, {
        position: "absolute",
        left: rect.x + "px",
        top: rect.y + "px",
        width: rect.width + "px",
        height: rect.height + "px",
        margin: "0",
        transformOrigin: "top left",
        transform: "none",
        transition: "none",
    });
}

export function inertCopy(element: HTMLElement) {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    for (const node of [
        copy,
        ...copy.querySelectorAll(
            "[id], [data-cursor], [data-navigation-viewport], [data-room-browse], [data-navigation-morph-target], [data-room-list-card]",
        ),
    ]) {
        node.removeAttribute("id");
        node.removeAttribute("data-cursor");
        node.removeAttribute("data-navigation-viewport");
        node.removeAttribute("data-room-browse");
        node.removeAttribute("data-navigation-morph-target");
        node.removeAttribute("data-room-list-card");
    }
    // cloneNode preserves input values but not a scroll container's position.
    // Carry it into the mounted copy before the first animation frame.
    const scrollPositions = Array.from(
        element.querySelectorAll<HTMLElement>("*"),
    )
        .map((node, index) => ({
            index,
            left: node.scrollLeft,
            top: node.scrollTop,
        }))
        .filter(({ left, top }) => left || top);
    return {
        copy,
        restoreScroll: () => {
            if (!scrollPositions.length) return;
            const descendants = copy.querySelectorAll<HTMLElement>("*");
            for (const { index, left, top } of scrollPositions) {
                descendants[index].scrollTo({ left, top, behavior: "instant" });
            }
        },
    };
}

export function createPageOverlay(kind: "slide" | "morph") {
    const overlay = document.createElement("div");
    overlay.inert = true;
    overlay.setAttribute("aria-hidden", "true");
    overlay.dataset.roomNavigationOverlay = kind;
    place(overlay, screenRect());
    overlay.style.position = "fixed";
    return overlay;
}

// Retain the suppression on elements already revealed by navigation. New
// elements mounted after the handoff are still free to animate.
function consumeSuppressedAppear(overlay: HTMLElement) {
    const viewport = overlay.parentElement;
    if (!viewport?.matches("[data-navigation-viewport]")) return;
    for (const element of viewport.querySelectorAll<HTMLElement>(
        ".animate-appear",
    )) {
        if (!element.closest("[data-room-navigation-overlay]"))
            element.dataset.navigationAppearConsumed = "";
    }
}

export function removePageOverlay(overlay: HTMLElement) {
    consumeSuppressedAppear(overlay);
    overlay.remove();
}

export function mountPageOverlay(overlay: HTMLElement, viewport: HTMLElement) {
    if (overlay.parentElement !== viewport) consumeSuppressedAppear(overlay);
    const screen = screenRect();
    const rect = rectOf(viewport);
    // Keep the snapshot coordinates fixed while clipping to the live column.
    // On a scrolled page the content can extend to the top of the screen.
    const top = Math.max(0, rect.y - screen.y);
    const left = Math.max(0, rect.x - screen.x);
    const right = Math.max(0, screen.x + screen.width - rect.x - rect.width);
    overlay.style.clipPath = `inset(${top}px ${right}px 0 ${left}px)`;
    viewport.append(overlay);
}
