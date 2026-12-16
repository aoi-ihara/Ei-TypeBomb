// Kana in the spelling anchor the surrounding kanji to the stored reading.
// If two boundaries fit, keep the word together instead of guessing.
export function kanaSurfaceSegments(surface: string, reading: string) {
    const parts = surface.trim().match(/[\p{Script=Han}々]+|./gu) ?? [];
    const whole = [{ start: 0, end: reading.length, text: surface.trim() }];
    if (!parts.length || surface === reading) return [];
    const paths = new Map<number, number>([[reading.length, 1]]);
    const boundaries: Map<number, number>[] = [];
    for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i];
        const kana = part.replace(/[ァ-ヶ]/gu, (c) =>
            String.fromCharCode(c.charCodeAt(0) - 96),
        );
        const kanji = /^[\p{Script=Han}々]/u.test(part);
        const next = new Map<number, number>();
        const ends = new Map<number, number>();
        let suffixCount = 0;
        let suffixEnd = reading.length;
        for (let start = reading.length - 1; start >= 0; start--) {
            const count = paths.get(start + 1) ?? 0;
            if (count) suffixEnd = start + 1;
            suffixCount = Math.min(2, suffixCount + count);
            const ways = kanji
                ? suffixCount
                : reading[start] === kana
                  ? count
                  : 0;
            if (ways) {
                next.set(start, ways);
                ends.set(start, kanji ? suffixEnd : start + 1);
            }
        }
        boundaries[i] = ends;
        paths.clear();
        for (const [start, count] of next) paths.set(start, count);
    }
    if (paths.get(0) !== 1) return whole;
    let offset = 0;
    return parts.map((text, i) => {
        const start = offset;
        offset = boundaries[i].get(start)!;
        return { start, end: offset, text };
    });
}
