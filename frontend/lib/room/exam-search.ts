import {
    createKeywordScorer,
    createLexicalRoomScorer,
    normalizeSearchText,
    ROOM_KEYWORD_WEIGHTS,
    type KeywordRoom,
} from "./keyword-search";

export { normalizeSearchText } from "./keyword-search";

type ExamRoom = KeywordRoom;

const examName =
    /実用英語技能検定|日本漢字能力検定|実用数学技能検定|日本語能力試験|英検|漢検|数検|数学検定|\b(?:toeic|toefl|ielts|jlpt|eiken)\b/;
const examAliases: Record<string, string> = {
    実用英語技能検定: "英検",
    eiken: "英検",
    日本漢字能力検定: "漢検",
    実用数学技能検定: "数検",
    数学検定: "数検",
    日本語能力試験: "jlpt",
};
const examIntent =
    /検定\s*(?:の\s*)?(?:対策|試験|向け)|資格\s*(?:試験|対策)|^検定$/;
const examGrade = /^\s*(?:の\s*)?((?:準\s*)?\d+\s*級|n[1-5](?![a-z0-9]))/;

function parseExam(text: string, match: RegExpExecArray | RegExpMatchArray) {
    const name = examAliases[match[0]] ?? match[0];
    const afterName = text.slice((match.index ?? 0) + match[0].length);
    const gradeMatch = examGrade.exec(afterName);
    const grade = gradeMatch?.[1].replace(/\s+/g, "");
    return {
        name,
        grade,
        remainder: `${text.slice(0, match.index ?? 0)} ${afterName.slice(gradeMatch?.[0].length ?? 0)}`,
    };
}

function findExam(text: string) {
    const match = examName.exec(text);
    return match ? parseExam(text, match) : null;
}

function findExams(text: string) {
    return Array.from(
        text.matchAll(new RegExp(examName.source, "g")),
        (match) => parseExam(text, match),
    );
}

export function createExamSearchScorer(query: string) {
    const text = normalizeSearchText(query);
    const requestedExam = findExam(text);
    if (!requestedExam && !examIntent.test(text)) return null;
    const remainder = (requestedExam?.remainder ?? text)
        .replace(examIntent, " ")
        .replace(/^\s*対策/u, "");
    const scoreRemainder = createKeywordScorer(remainder, ROOM_KEYWORD_WEIGHTS);
    const scoreIdentifier = createKeywordScorer(query, [0.3, 0.1]);

    return (room: ExamRoom) => {
        const fields = [room.title, room.explanation].map((value) =>
            normalizeSearchText(value ?? ""),
        );
        const exams = fields.flatMap(findExams);
        const coverage = Math.max(
            scoreRemainder(fields),
            scoreIdentifier([room.link, room.id]),
        );

        if (!requestedExam) {
            const preparesForExam =
                exams.some(Boolean) ||
                fields.some((field) => examIntent.test(field));
            return {
                priority: 0,
                keyword: 0.75 * Number(preparesForExam) + 0.25 * coverage,
            };
        }

        const sameExam = exams.filter(
            (exam) => exam?.name === requestedExam.name,
        );
        const exact = sameExam.some(
            (exam) =>
                !requestedExam.grade || exam?.grade === requestedExam.grade,
        );
        const unspecifiedGrade =
            sameExam.length > 0 && sameExam.every((exam) => !exam?.grade);
        return {
            priority: exact ? 2 : Number(unspecifiedGrade),
            keyword: coverage,
        };
    };
}

/** The same lexical and exam ranking rules are used by hybrid and local search. */
export function createRoomKeywordScorer(query: string) {
    const exam = createExamSearchScorer(query);
    if (exam) return exam;
    const keyword = createLexicalRoomScorer(query);
    return (room: KeywordRoom) => ({ priority: 0, keyword: keyword(room) });
}

export function rankKeywordRooms<T extends KeywordRoom>(
    query: string,
    rooms: readonly T[],
): T[] {
    if (!normalizeSearchText(query)) return [...rooms];
    const score = createRoomKeywordScorer(query);
    return rooms
        .map((room) => ({ room, ...score(room) }))
        .filter(({ priority, keyword }) => priority > 0 || keyword > 0)
        .sort((a, b) => b.priority - a.priority || b.keyword - a.keyword)
        .map(({ room }) => room);
}
