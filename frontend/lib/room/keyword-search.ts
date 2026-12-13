// Browser-safe lexical search: no network, model, or server-only imports.
export function normalizeSearchText(value: string): string {
    return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
}

const stopWords = new Set([
    "の",
    "を",
    "に",
    "が",
    "は",
    "で",
    "と",
    "へ",
    "も",
    "や",
    "から",
    "まで",
    "より",
    "向け",
    "ため",
    "たい",
    "する",
    "です",
    "ます",
    "こと",
    "もの",
    "など",
    "そして",
    "について",
    "the",
    "of",
    "to",
    "for",
    "and",
]);

const segmenter =
    typeof Intl.Segmenter === "function"
        ? new Intl.Segmenter("ja", { granularity: "word" })
        : null;

type Token = { text: string; index: number };

function tokenize(text: string): Token[] {
    const tokens: Token[] = [];
    const appendWords = (value: string, offset: number) => {
        if (segmenter) {
            for (const part of segmenter.segment(value)) {
                if (part.isWordLike) {
                    tokens.push({
                        text: part.segment,
                        index: offset + part.index,
                    });
                }
            }
        } else {
            // Older browsers still get a local, script-aware lexical fallback.
            for (const part of value.matchAll(
                /\p{Script=Han}+|\p{Script=Hiragana}+|\p{Script=Katakana}+|[\p{L}\p{N}\p{M}]+/gu,
            )) {
                tokens.push({
                    text: part[0],
                    index: offset + (part.index ?? 0),
                });
            }
        }
    };

    // Segment ordinary text in its original context (including non-ASCII words),
    // but keep technical names and URL slugs such as C++, C#, node.js and
    // etb-test intact even when they are followed immediately by Japanese text.
    const technical =
        /[a-z0-9]+(?:[._-][a-z0-9]+)+(?:\+\+|#)?|[a-z0-9]+(?:\+\+|#)/gu;
    let offset = 0;
    for (const match of text.matchAll(technical)) {
        const index = match.index ?? 0;
        appendWords(text.slice(offset, index), offset);
        tokens.push({ text: match[0], index });
        offset = index + match[0].length;
    }
    appendWords(text.slice(offset), offset);
    return tokens;
}

function queryParts(query: string) {
    const phrase = normalizeSearchText(query);
    const tokens = tokenize(phrase);
    const meaningful = tokens.filter((token) => !stopWords.has(token.text));
    // A query consisting solely of stop words or punctuation must remain searchable.
    const selected = meaningful.length ? meaningful : tokens;
    const terms = [...new Set(selected.map((token) => token.text))];
    if (!terms.length && phrase) terms.push(phrase);

    // Preserve adjacent compounds as bonus evidence, without double-counting
    // their constituent words in the coverage denominator.
    const compounds = new Set<string>();
    for (let i = 1; i < selected.length; i++) {
        const previous = selected[i - 1];
        const current = selected[i];
        if (previous.index + previous.text.length === current.index) {
            compounds.add(previous.text + current.text);
        }
    }
    return { phrase, terms, compounds: [...compounds] };
}

export function splitSearchKeywords(query: string): string[] {
    return queryParts(query).terms;
}

export function createKeywordScorer(
    query: string,
    weights?: readonly number[],
) {
    const { phrase, terms, compounds } = queryParts(query);

    return (fields: readonly (string | null | undefined)[]): number => {
        if (!terms.length) return 0;
        const normalized = fields.map((field) =>
            normalizeSearchText(field ?? ""),
        );
        const matchWeight = (term: string) =>
            normalized.reduce(
                (best, field, i) =>
                    field.includes(term)
                        ? Math.max(best, weights?.[i] ?? 1)
                        : best,
                0,
            );
        const coverage =
            terms.reduce((sum, term) => sum + matchWeight(term), 0) /
            terms.length;
        if (terms.length === 1) return coverage;

        const compoundCoverage = compounds.length
            ? compounds.reduce((sum, term) => sum + matchWeight(term), 0) /
              compounds.length
            : 0;
        const phraseScore = Math.max(matchWeight(phrase), compoundCoverage);
        return 0.85 * coverage + 0.15 * phraseScore;
    };
}

export type KeywordRoom = {
    id?: string | null;
    link?: string | null;
    title?: string | null;
    explanation?: string | null;
};

export const ROOM_KEYWORD_WEIGHTS = [1, 0.6, 0.3, 0.1] as const;

export function createLexicalRoomScorer(query: string) {
    const score = createKeywordScorer(query, ROOM_KEYWORD_WEIGHTS);
    return (room: KeywordRoom) =>
        score([room.title, room.explanation, room.link, room.id]);
}
