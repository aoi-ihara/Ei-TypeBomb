/** Position a morphing menu within the visual viewport. */
export function syncMorphMenuPosition(
    anchor: HTMLElement,
    menu: HTMLElement | null,
    dock: HTMLElement | null,
    open: boolean,
) {
    if (!menu || !dock) return;
    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 16;
    const top = (viewport?.offsetTop ?? 0) + 16;
    const width = Math.max(
        0,
        (viewport?.width ?? window.innerWidth) - 32,
    );
    const height = Math.max(
        0,
        (viewport?.height ?? window.innerHeight) - 32,
    );
    menu.style.maxWidth = `${width}px`;
    menu.style.maxHeight = `${height}px`;
    const menuStyle = getComputedStyle(menu);
    const menuWidth = parseFloat(menuStyle.width);
    const menuHeight = parseFloat(menuStyle.height);
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const x = Math.min(
        Math.max(centerX, left + menuWidth / 2),
        left + width - menuWidth / 2,
    );
    const y = Math.min(
        Math.max(centerY, top + menuHeight / 2),
        top + height - menuHeight / 2,
    );

    dock.dataset.morphCursorX = String(open ? x : centerX);
    dock.dataset.morphCursorY = String(open ? y : centerY);
    dock.style.transform = open
        ? `translate(${x - centerX}px, ${y - centerY}px)`
        : "translate(0px, 0px)";
    window.dispatchEvent(new Event("morphcursorchange"));
}

/** Keep the position current as either element or the viewport moves. */
export function observeMorphMenuLayout(
    anchor: HTMLElement,
    menu: HTMLElement | null,
    syncLayout: () => void,
) {
    syncLayout();
    const observer = new ResizeObserver(syncLayout);
    observer.observe(anchor);
    if (menu) observer.observe(menu);
    window.addEventListener("resize", syncLayout);
    window.addEventListener("scroll", syncLayout, true);
    window.visualViewport?.addEventListener("resize", syncLayout);
    window.visualViewport?.addEventListener("scroll", syncLayout);
    return () => {
        observer.disconnect();
        window.removeEventListener("resize", syncLayout);
        window.removeEventListener("scroll", syncLayout, true);
        window.visualViewport?.removeEventListener("resize", syncLayout);
        window.visualViewport?.removeEventListener("scroll", syncLayout);
    };
}
