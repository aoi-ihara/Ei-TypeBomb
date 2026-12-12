-- Add missing fa / fi regression items to the designated test set.
-- Read normalized items and preserve all existing questions; write_room
-- checks the owner and edit version, so a concurrent edit cannot be lost.
with candidate as (
    select r.id, r.user_id, r.edit_version, public.room_item_data(r) as items
    from public.rooms r
    where r.id = 'c4a4531a-c05f-426f-8ba4-36f32bb80ab7'
      and r.title = 'Supabaseの構造を変えた後のテスト'
), additions as (
    select c.*, (
        select coalesce(jsonb_agg(f.item order by f.ordinality), '[]'::jsonb)
        from jsonb_array_elements('[
  {
    "id": "64a2dd10-03aa-40ea-8a8a-000000000011",
    "type": "typed_recall",
    "prompt": "ファイルの最初の2文字の読み",
    "answer": "ふぁ"
  },
  {
    "id": "64a2dd10-03aa-40ea-8a8a-000000000012",
    "type": "typed_recall",
    "prompt": "フィルムの最初の2文字の読み",
    "answer": "ふぃ"
  }
]'::jsonb) with ordinality as f(item, ordinality)
        where not exists (
            select 1 from jsonb_array_elements(c.items) as existing(item)
            where existing.item ->> 'id' = f.item ->> 'id'
        )
    ) as missing
    from candidate c
)
select public.write_room(id, user_id, edit_version,
    jsonb_build_object('items', items || missing)) as saved
from additions
where jsonb_array_length(missing) > 0;
