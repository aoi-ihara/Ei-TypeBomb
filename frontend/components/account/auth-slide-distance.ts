/** Match question slides: full viewport on mobile, content width on desktop. */
export function getAuthSlideDistance(element: HTMLElement): number {
    const available = element.offsetWidth;
    if (!window.matchMedia("(min-width: 40rem)").matches) return available;
    const content = element.querySelector<HTMLElement>(
        "[data-navigation-shell-width]",
    );
    return Math.min(available, content?.offsetWidth || available);
}
