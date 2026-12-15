with updated_master as (
    update public.tags
    set tags = tags || '["exam preparation"]'::jsonb,
        question_template = question_template ||
            ' For exam preparation, look for a named exam or explicit preparation for a qualification or proficiency test. Ordinary classroom quizzes and general practice do not count.'
    where category = 'learning_goal' and not (tags ? 'exam preparation')
    returning category
)
update public.rooms
set tags_version = null
where visibility = 'public'
  and tags_version is not null
  and exists (select 1 from updated_master);
