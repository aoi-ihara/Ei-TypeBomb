# Tag-based multiple choice distractors

Online and offline use the same choice generator. The question item's tags act as the query for the existing room-search `matchScore` (tag floor 15, active category cutoff 0.3, overlap epsilon 0.01). Room search keeps its original scoring. Distractor selection uses unit category weights and divides the log score by the sum of the active query weights, which is the number of active query categories. The resulting similarity is `clamp(exp(meanLogScore) - 0.01, 0, 1)`. This is the geometric mean of the smoothed overlaps with the smoothing offset removed. Zero means no overlap and one means full overlap.

First, the shared generator groups numeric answers and answers written in Latin, kana (including kanji), Hangul (including Hanja), or Han alone. Han-only text is shared by several languages. Classification uses NFKC for matching and preserves the displayed text. When same-kind answers exist, they take priority even without tags. Missing slots are filled uniformly from the remaining room answers. Unknown answer kinds and rooms without a matching candidate use the full pool.

Each distinct wrong answer from the same room gets one draw. Duplicate answers use the highest similarity among their items. Candidates with missing or inactive tags get similarity 0. Rank by `similarity * similarityStrength + Gumbel(0, 1)` and take up to three, which samples without replacement with exponential weights. Shuffle the selected wrong answers into the available slots. An untagged question, a pool with no tagged candidates, or strength 0 uses the original uniform choice path.

## Feature flag

Use `{"similarityStrength":5}` for `etb-distractor-selection`. The field accepts finite nonnegative numbers. Zero gives uniform selection, and larger values favor closer answers. The default is 5 if the flag is disabled, unavailable or invalid. The old `minimumScore` field is ignored because a log threshold has no unique equivalent as a sampling strength. Threshold-only payloads and snapshots fall back to 5. An existing `similarityStrength` field is read directly as a sampling strength.

Flag assignment uses a hashed room ID and the evaluated strength is stored with the online room. Flag changes take effect when the room or play session loads again. Tag enrichment uses the authorized room lookup across all visibility settings, skips rooms with multiple choice disabled, and shares a three-second deadline across tag and flag requests. Item IDs use `source_item_id` when present. Missing or stale tags fall back to uniform sampling as described above. The draw uses stored tags and requires no relation-table access or Jev requests.

Deploy frontend, Node and Workers together for consistent wrong answers. The legacy online seed and correct-answer position are preserved across versions, even when the wrong answers differ. Snapshots without a distractor config use uniform draws within the applicable pool.
