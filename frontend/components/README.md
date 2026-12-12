# Component ownership

The `frontend/components` directory is organized by responsibility.

| Directory | Responsibility |
| --- | --- |
| `ui/` | Reusable controls without knowledge of ETB rooms, game rules, or learning models |
| `layout/` | Shared page shells, header/footer, and navigation progress |
| `account/` | Sign-in, sign-up, and account details |
| `rooms/` | Room cards and room navigation |
| `game/` | Game presentation, players, bombs, reconnection, and real-time overlays |
| `recall/` | Answer input, typed recall, and kana composition shared by online play and Playground |
| `settings/` | Game and offline voice settings |
| `docs/` | Documentation presentation |
| `analytics/` | Analytics integration |

## Dependencies

- `app/` orchestrates pages and can import feature and shared components.
- Feature components (`game`, `rooms`, `recall`, etc.) may use `ui/` and `layout/`.
- `ui/` must not import feature components or implement game-specific behavior.
- Components used by only one route should remain in that route's `_components/` directory until they need reuse.
- Keep algorithms, persistence, and networking in `lib/` (or React-specific hooks), not in reusable controls.

This change deliberately preserves the internal behavior of `TypingView` and `EditorClient`. Extracting their hooks and smaller components should be done separately, with dedicated tests.

## Naming and shared contracts

- Use domain terms consistently: `prompt` is the question, `answer` is the displayed answer, and `typingAnswer` is the accepted input.
- Prefer `is`, `has`, or `can` for boolean state and predicates; use action verbs for commands. Preserve standard DOM and third-party prop names such as `disabled`.
- Use `onX` for callback props and `handleX` for local event handlers.
- Include units in duration and timestamp names (for example, `responseMs` and `nowMs`); never rename a persisted or wire field without a compatibility plan.
- Keep shared callback contracts in `lib/recall-types.ts`, shared elapsed-time logic in `lib/response-clock.ts`, and React lifecycle logic in `lib/use-response-clock.ts`.
- Use PascalCase for component files and kebab-case for new utility and hook files; hook filenames start with `use-`.
- Extract genuinely identical behavior into shared utilities or hooks. Preserve mode-specific rules and test observable behavior rather than removing necessary distinctions.
