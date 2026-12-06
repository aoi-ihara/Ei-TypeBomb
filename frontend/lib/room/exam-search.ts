type ExamRoom = { title?: string | null; explanation?: string | null };

const examName = /実用英語技能検定|日本漢字能力検定|実用数学技能検定|日本語能力試験|英検|漢検|数検|数学検定|\b(?:toeic|toefl|ielts|jlpt|eiken)\b/;
const examAliases: Record<string, string> = {
    実用英語技能検定: "英検",
    eiken: "英検",
    日本漢字能力検定: "漢検",
    実用数学技能検定: "数検",
    数学検定: "数検",
    日本語能力試験: "jlpt",
};
const examIntent = /検定\s*(?:の\s*)?(?:対策|試験|向け)|資格\s*(?:試験|対策)|^検定$/;
const examGrade = /^\s*(?:の\s*)?((?:準\s*)?\d+\s*級|n[1-5](?![a-z0-9]))/;

export function normalizeSearchText(value: string) {
    return value.normalize("NFKC").toLowerCase().trim();
}

function findExam(text: string) {
    const match = examName.exec(text);
    if (!match) return null;
    const name = examAliases[match[0]] ?? match[0];
    const afterName = text.slice(match.index + match[0].length);
    const gradeMatch = examGrade.exec(afterName);
    const grade = gradeMatch?.[1].replace(/\s+/g, "");
    return {
        name,
        grade,
        remainder: `${text.slice(0, match.index)} ${afterName.slice(gradeMatch?.[0].length ?? 0)}`,
    };
}

export function createExamSearchScorer(query: string) {
    const text = normalizeSearchText(query);
    const requestedExam = findExam(text);
    if (!requestedExam && !examIntent.test(text)) return null;
    const terms = [...new Set((requestedExam?.remainder ?? text)
        .replace(examIntent, " ").replace(/^\s*対策/u, "").split(/\s+/).filter(Boolean))];

    return (room: ExamRoom) => {
        const fields = [room.title, room.explanation].map(value => normalizeSearchText(value ?? ""));
        const exams = fields.map(findExam);
        const coverage = terms.length ? terms.filter(term => fields.some(field => field.includes(term))).length / terms.length : 0;

        if (!requestedExam) {
            const preparesForExam = exams.some(Boolean) || fields.some(field => examIntent.test(field));
            return { priority: 0, keyword: 0.75 * Number(preparesForExam) + 0.25 * coverage };
        }

        const sameExam = exams.filter(exam => exam?.name === requestedExam.name);
        const exact = sameExam.some(exam => !requestedExam.grade || exam?.grade === requestedExam.grade);
        const unspecifiedGrade = sameExam.length > 0 && sameExam.every(exam => !exam?.grade);
        return { priority: exact ? 2 : Number(unspecifiedGrade), keyword: coverage };
    };
}
