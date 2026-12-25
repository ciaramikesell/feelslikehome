# Home Discovery VNext: the engine

The rules, drafts and saving behind Quick and Full Discovery. **There are no screens yet, nothing in the app calls it, and it needs no new migration.** The live Discovery, rentals, investment searches and Match are unchanged.

| File | What it does |
| --- | --- |
| `src/lib/homeDiscoveryVNextDraft.js` | Paths, stages, every choice, the board, the confirmation plan. Pure functions |
| `src/lib/homeDiscoveryVNextPersonality.js` | Home Personality rules. **Provisional: the archetypes are not approved** |
| `src/lib/supabase/homeDiscoveryVNext.js` | Opens, saves and confirms, using the functions already in `foundations.md` |

## Paths

| Path | Stages | Then |
| --- | --- | --- |
| Quick | The Basics, Selections, Rank Priorities | My Homes |
| Full | The Basics, Your Life, Selections, Rank Priorities | Home Personality |
| Explore First | None: no draft, no priorities, so no personal Match | My Homes |

No path is chosen for anyone. Switching between Quick and Full keeps every answer. Every question is optional. Explore First is only for an invited co-buyer with no priorities of their own on a Home to Buy search; the database checks this too.

## Rules

- **Levels.** A new choice starts at Important. A confirmed one keeps its level until the person moves it.
- **Uncounted numbers.** A number confirmed earlier but not counted in Match stays uncounted, and is listed beside the board until it is moved.
- **Your Life only suggests.** A suggestion is a mark on a card, with its reason, and only on Full. No answer selects, ranks or scores anything, or enters the priorities document.
- **Contradictions are asked about.** Fenced Yard or Privacy Fence against Unfenced Yard, and None against another basement preference, are refused until the person says which to keep. Inside one Basics control the last answer stands, so choosing None for garage clears the capacity and type (specification 3.1).
- **Add your own** finds an existing feature by exact name first. Anything else is kept as typed.
- **The board** has Must Have, Important and Nice to Have. One operation, `moveChip`, serves drag, tap and keyboard, and `restoreChip` undoes it.
- **Kept but not shown:** the older Commute rating, property types and retired criteria stay exactly as confirmed.

## Drafts

- One private draft per person per search, as today, with version **4**. (Version 3 was an unmerged experiment; one still in progress is refused and left alone.)
- A draft holds only what the person changed, and what was confirmed when they changed it. Everything else follows the confirmed preferences.
- Opening writes nothing. An unfinished live Discovery carries over with every choice at the first change made here; from then on the older version can't write over it.
- Two devices: changes are applied on top of the latest draft. A tab left open can't restart a finished Discovery.
- Switching a search to rental or investment leaves the buying draft stored and untouched, and it resumes on switching back. Rentals have no draft here. When Rental Discovery is built it needs its own row, which means a migration.

## Confirming and editing

Priorities, places, lifestyle answers, path and personality save together or not at all. If the same preference was changed elsewhere, or a change elsewhere contradicts a choice made here, nothing is saved until the person decides. Other changes made meanwhile are kept.

Afterwards, preferences can be edited directly (`saveVNextPreferences`), as can lifestyle answers (`saveLifestyleAnswers`). Places keep their existing save. A saved personality changes only when the person asks for a new one and keeps it.

## For the screens

- `createVNextServices` has the shape `useDiscoveryDraft` and `runDiscoveryConfirmation` already use.
- For a co-buyer, pass `organizerHomeToBuy`, worked out on the server. Never send the organizer's preferences to a co-buyer's browser.
- `open()` returns `available: false` when the private storage migration is missing. Show the live Discovery then.
- `CONFLICTING_CHOICE` carries `details.conflicts`. Ask, then repeat with `replace: true`.

## Needs founder approval

1. **Home Personality:** the 12 archetypes from specification 9.1, their one-line descriptions, eight themes, and the rules at the top of the file.
2. **More options:** only Unfenced Yard and Privacy Fence are offered now, because only those are approved. The rest of the list in specification section 7, and the names for returning features such as natural light, need approval.
