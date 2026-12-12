alter table public.ei_typebomb_tags
    add column weight numeric not null default 1
    check (weight >= 0 and weight < 'Infinity'::numeric);

update public.ei_typebomb_tags
set weight = case category
    when 'age' then 0.8
    when 'format' then 0.5
    when 'topic' then 1.5
end
where category in ('age', 'format', 'topic');

update public.ei_typebomb_tags
set tags = tags || '[
    "idioms", "phrasal verbs", "collocations", "everyday conversation",
    "travel conversation", "classical japanese", "kanbun", "honorific language",
    "equations and inequalities", "functions and graphs", "sequences", "vectors",
    "trigonometry", "combinatorics", "chemical reactions", "acids and bases",
    "oxidation and reduction", "chemical bonding", "solutions and concentrations",
    "magnetism", "human physiology", "metabolism", "evolution",
    "reproduction and development", "weather and climate", "plate tectonics",
    "natural hazards", "countries and capitals", "japanese prefectures",
    "physical geography", "human geography", "historical figures", "historical events",
    "international relations", "algorithms", "data structures", "databases",
    "information security", "data representation", "information ethics", "public health",
    "disease prevention", "mental health", "sports rules", "music theory",
    "art history", "nutrition"
]'::jsonb
where category = 'topic';

-- The existing "subject terminology" topic already covers terminology.
insert into public.ei_typebomb_tags (category, tags, question_template)
values ('learning_goal', '[
    "definitions", "reading pronunciation", "spelling", "translation",
    "formula recall", "date recall", "concept explanation"
]', 'Is practicing {{tag}} an intended learning goal of this room?');

-- Keep the last scores available until the scheduled analyzer replaces them.
update public.ei_typebomb_rooms
set tags_version = null
where visibility = 'public' and tags_version is not null;
