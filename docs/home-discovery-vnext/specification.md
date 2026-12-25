# Feels Like Home
# Home Discovery VNext — Product Specification

**Version:** 1.0 · December 24, 2026  
**Status:** Founder review; product direction consolidated, not implementation authorization  
**Scope:** Home Discovery, Home Personality, Home Profile and the connection to Match

> Help people discover what feels like home to them, then make better decisions about the homes they actually find.

This document supersedes the earlier six-step and three-step onboarding product designs wherever they conflict with the decisions below. It does not approve merging either existing draft PR, changing production settings, applying migrations, or beginning Package 7.

**Reading guide:** “Decision” records the agreed product direction. “Proposed” identifies design or implementation details that still need validation. “Open” identifies unresolved requirements. Previous behavior is described as context, not as a new requirement.

## 1. Product intent

Home Discovery is the foundation of FLH, not a disposable welcome questionnaire. FLH is a decision layer for people who are actively looking at homes and need a better way to decide which of those homes fit their lives. It is not primarily a browsing or listing-discovery service.

The experience must serve both a highly engaged search organizer and a less-involved partner who wants to participate without taking a long quiz. Ciara and Andrew are useful design personas: Ciara may enjoy a thoughtful exploration of her life and priorities; Andrew should be able to contribute meaningful preferences quickly or explore the shared homes first.

**Decisions**

- Home Discovery comes first for a new search organizer. Its value must be apparent before the user is asked to collect and compare homes.
- Quick Discovery and Full Discovery produce equally valid, editable criteria and personal Match results. Quick is not a reduced-quality scoring tier.
- Full Discovery offers a richer, optional lifestyle layer. Its lifestyle prompts are useful because they surface relevant home features and create an engaging personal reflection, not because they secretly change Match.
- Only invited co-buyers may Explore First. No skip-to-app route for new search organizers.
- Minimize repetition, compulsory choices, long explanations, and page changes that do not serve a decision. Most preferences can be left open.
- Preserve an individual's preferences and judgments. Do not combine two people's criteria into a single purported household score.

## 2. End-to-end discovery journeys

| Stage | Quick Discovery | Full Discovery | Explore First |
|---|---|---|---|
| The Basics | Yes | Yes | Deferred |
| Your Life | No | Yes | Deferred |
| Selections | Yes: 36 featured choices | Yes: same 36, plus relevant suggestions | Deferred |
| Rank Priorities | Yes | Yes | Deferred |
| Home Personality reveal | No forced reveal | Yes | Deferred |
| Destination | My Homes | My Homes | Shared My Homes |
| Permanent Home Profile | Created from confirmed preferences | Created with preferences and vision | Created when discovery is completed |

**Proposed entry design:** Make The Basics the first substantive screen. Present the search-type cards and the basic form together, with a compact welcome and persistent FLH identity. At the bottom, offer Quick or Full Discovery using clear descriptions and estimated time. Invited co-buyers also have an Explore First route. Do not add a standalone introduction page that repeats what the first screen already communicates.

| Choice | Proposed customer-facing copy |
|---|---|
| Quick Discovery | **Get straight to what matters.** Choose the home features you want and rank your priorities. About 2–3 minutes.* |
| Full Discovery | **Discover what feels like home to you.** Explore your lifestyle, get tailored feature suggestions and build your Home Personality. About 5–8 minutes.* |
| Explore First (invited co-buyer only) | **Take a look around first.** Explore your shared homes and build your own preferences when you're ready. |

\*Time estimates are placeholders until observed with real users, including mobile and accessibility testing. Do not promise a completion time that has not been tested.

**Sequence rules**

- Quick users go directly into the useful selection experience and then the ranking board. Confirming the board completes discovery; they can add homes without being sent through a personality reveal or compulsory profile page.
- Full users complete Your Life before Selections so lifestyle answers can inform suggestions while they choose concrete property features. The ranking board is the review and confirmation, followed by one Home Personality reveal and a clear path to My Homes.
- Both paths use a shared preference model and the same featured selection catalog. The path changes the experience, not the scoring rules.
- Quick users can add the lifestyle layer from Home Profile later without repeating their confirmed criteria. Users can edit preferences independently of onboarding.
- An Explore First co-buyer has no personal Match score until they establish and confirm their own criteria. Do not synthesize their preferences from the organizer's answers.
- Support Back and resume without losing draft data. Changing the route or editing earlier information must preserve compatible selections, and must not quietly reset ranked preferences.

## 3. The Basics — one page

**Decision:** The Basics includes search type and the form on the same page. It establishes search constraints, context, and team information without creating a long checklist of individual home attributes.

### 3.1 Fields

| Group | Fields and behavior |
|---|---|
| Search type | Home to buy · Home to rent · Apartment to rent |
| Core numbers | Budget, bedrooms, bathrooms, square feet |
| Property essentials | Lot size, garage capacity, garage type, basement |
| Places Important to Me | Optional personal destinations and travel-time context; see §4 |
| Search Team | Informational only; see §5 |

Use monthly rent for rental paths, purchase price for buying, and relevant unit labels and validation. Offer optional fields and neutral unselected/Any states. The simple instruction is enough: “Fill in what you know. Leave anything open if you're still deciding.”

**Detailed controls — agreed direction and proposed presentation**

- Bedrooms, bathrooms and garage capacity must represent legitimate fractional values where appropriate (e.g., 2.5 baths and 1.5-car garage). Bedroom counts should use appropriate whole-number/studio behavior for the search type. Do not round away valid preferences.
- Lot size should support both square feet and acres, with a consistent normalized value when saved. Avoid replacing a buyer's precise input with a rounded display value.
- Garage capacity: Any · None · 1 · 1.5 · 2 · 2.5 · 3+. Use a full-width segmented group, wrapping consistently on narrow screens. Garage type is a separate optional choice (proposed: Either/Any, Attached, Detached); hide/clear incompatible type when capacity is None.
- Basement: Any · None · Full · Finished · Walkout. Full, Finished and Walkout can coexist. Any and None are exclusive. Full describes extent, Finished describes condition, Walkout describes egress/access; they are not interchangeable.
- Any/unset is not a preference and produces no ranking chip. None for garage or basement explicitly means absence, not a missing fact. Absence is scored only with appropriate evidence.
- Keep the selected numeric value with its label and unit when creating the corresponding rankable chip. Do not make the user enter the same fact twice.

**Do not add:** standalone home-type, generic layout or condition questions to the buying Basics; a separate yard or fencing control (Fenced Yard belongs in Selections); standalone HOA question; repeating Firm/Flexible controls; a Home Collection footer that implies it is collecting preferences but does not do so. Property type can be captured when a home is entered. Do not silently apply a single-family constraint to Match.

### 3.2 Layout

Use the approved illustrated/playful Figma visual direction as the design foundation, not the old screen structure. Desktop can use two balanced form columns. Places Important to Me and Search Team sit side by side below them; on mobile they stack. Keep the core form prominent, with optional groups compact or expandable where helpful. Maintain the form on a single screen/route even if scrolling is necessary. No wall of fine print and no redundant headings. Controls must remain reachable at 320 px without horizontal scrolling.

### 3.3 Rental adaptation — open

The product supports all three search types at entry. The existing V9 flow, profile, and Match integrations were previously buyer-specific, with rentals using a separate catalog and setup. Do not assume they support the new data already.

**Proposed:** reuse the house-specific experience for Home to rent where sensible, with rent-specific budget and relevant adaptations. Apartment to rent needs a deliberately curated set of apartment-appropriate fields and features rather than asking about basements, private lots, or detached garages by default. Parking and rental/pet requirements may be relevant on rental paths. Founder approval of the apartment and rental variants, and a code/schema audit, are needed before marking the entire three-search-type experience finished. No legacy rental functionality should be silently removed or forced into an incompatible buying schema.

## 4. Places Important to Me — informational travel context

**Decision:** Personal destinations are context for evaluating a home, not ranking criteria. They are not chips on the priority board and do not contribute to the Match percentage. Travel time belongs on the home cards and related personal home views, not as an implicit must-have or a hidden scoring penalty.

The user can optionally add an address for a place that matters (e.g., work, family, school, or another meaningful destination), with a preferred drive-time limit if desired. A home can display its drive time or a clear Unknown state. If a limit is provided, the display may communicate whether it is met as informational context; a missing result never means a failed preference. Without a limit, the time is for reference. Exact display copy and compact card layout are design details to validate.

**Privacy and routing requirements**

- Places, names, addresses, thresholds, coordinates and corresponding personal route results remain private to the person who entered them. Do not expose them through shared homes, co-buyer perspective, Realtor views, responses, or server logs.
- Do not make paid routing or geocoding calls merely because someone is completing Discovery or viewing a lifestyle suggestion.
- Reuse the existing safe request packing, caching, in-flight deduplication, address validation, routing limits and log allowlists. Editing only a preferred threshold should not trigger a new route call; actual location changes should invalidate the appropriate cached result.
- Keep property/location preferences in Selections (such as walkability, No HOA and nearby lakes) separate from individual destination drive times. The former may be ranked and scored when facts support them.

**Important technical change:** Package 6 presently includes private drive-time criteria at Important in the owner's Match. The new decision is an intentional scoring contract change. Before implementation, audit all owner and shared score calculations, summaries, Compare, Home Detail, My Homes ranking, coverage counts and related explanations. The new behavior must remove only the destination-based scoring contribution, without exposing data or altering unrelated feature scoring. The owner still receives useful private travel information; shared perspectives remain free of it. The former “Leaves out private drive times” label must be reviewed for accuracy under the new informational-only behavior. Do not treat this as already implemented.

## 5. Search Team — informational only

**Decision:** Search Team is for context, not invitations, an account setup dependency, or a ranked preference. Do not ask for another person's email address or require an invitation to complete Discovery. Having a Realtor is not a prerequisite.

**Proposed choices:** searching on my own; with a partner/co-buyer; with family or people I trust; with a Realtor. Allow relevant combinations, or use the existing supported relationship model if that provides a simpler and equally accurate interaction. Exact copy and whether this is one multi-select group or a small set of controls remain design choices.

### 5.1 Co-buyer participation

An invited co-buyer should be able to choose Quick, Full, or Explore First. Shared homes are accessible according to established permissions; personal preferences and Match remain individual. To make an Andrew-style Quick session efficient, consider showing appropriate organizer-provided basics and selections as **suggested starting values**, never as automatically confirmed answers. The recipient can keep, edit, remove or add them. The user explicitly confirms their own selections and rankings. Explore First must not pretend they completed Discovery.

Before designing prefill, audit whether the owner has authorized sharing those criteria and which data are already visible under existing permissions; private destinations are never copied or revealed. Use the established invitation flow after Discovery rather than creating a new one here. Realtor views stay read-only within existing authorized boundaries.

## 6. Full Discovery only — Your Life

**Decision:** 20 lifestyle options in five groups of four, presented in approachable, illustrated/photo-forward groups. Selections are optional and can be combined. Lifestyle is about how someone enjoys or anticipates using a home, not a ranked property-fact checklist.

Your Life answers generate feature suggestions and help describe the Home Personality. They do not appear on the ranking board, generate Match points or automatically create constraints. Even apparently opposite answers can coexist: the same person may want to entertain and retreat to a quiet office.

The following table preserves the founder's chosen options and intended suggestion connections. Parenthetical ideas are suggestion inputs, not necessarily finalized property criteria or confirmed home facts.

| Category | Lifestyle selection | Intended suggestions or context |
|---|---|---|
| Everyday Living | Working from Home | Dedicated Home Office |
| Everyday Living | Life with Pets | Fenced Yard; nearby dog parks |
| Everyday Living | Spending time together at home | Open-concept living |
| Everyday Living | Enjoying time alone | Defined living spaces |
| Interests & Hobbies | Home Improvement | Updates in the home; clarify desired condition or renovation potential |
| Interests & Hobbies | Crafting & Making Things | Flexible Bonus Room |
| Interests & Hobbies | Gardening | Garden Space |
| Interests & Hobbies | Enjoying wildlife & nature | Nearby parks / trails |
| Family & Future | Raising a family | Room to grow, putting down roots (themes); playroom/flex room; mudroom |
| Family & Future | Multigenerational living | Main-floor Bedroom; Accessibility Features |
| Family & Future | Aging in place | Accessibility Features; Main-floor Bedroom |
| Family & Future | Preparing for an empty nest | **Open mapping**; possible examples: flexible room, low-maintenance living, single-floor living, if useful to the person |
| Social Life & Entertaining | Hosting Outdoor Get-Togethers | Outdoor entertaining space, private backyard, large usable lawn; Patio or Deck |
| Social Life & Entertaining | Having guests stay for the weekend | Guest Bedroom / Flexible Bonus Room |
| Social Life & Entertaining | Hosting Holidays & Parties | Space for a large dining table, open entertaining space; Dedicated Dining Room |
| Social Life & Entertaining | A peaceful personal retreat | Wooded lot, private backyard |
| Community & Connection | A connected community | Small-town setting |
| Community & Connection | Living somewhere quiet & secluded | Low-Traffic Street, rural acreage, mature trees |
| Community & Connection | An active downtown lifestyle | Urban neighborhood, public transportation access |
| Community & Connection | Walking to local businesses | Walkable downtown / Walkable Neighborhood |

### 6.1 Suggestion behavior

- When an intended suggestion already exists among the featured 36, highlight or recommend that existing card in its category; do not make a duplicate option.
- When it is a valid extended criterion, surface it in the relevant category (or a compact suggestions area within that category). No unrelated mass-expansion of the catalog.
- Offer suggestions as invitations, not decisions: “You might also like…” rather than “You need…” or “We added…”. Explicitly selecting a suggestion makes it a regular rankable property preference. Unaccepted suggestions never score.
- Dedupe across multiple lifestyle answers and aliases. Don't automatically add both a broad criterion and its narrower equivalent or silently substitute one for another.
- **Proposed:** show a small number of the most relevant extra options per category, with a way to see the rest. Founder review is required for the final mapping and expanded criteria (including preparing for an empty nest). Do not infer downsizing, family composition, disability, income, or other circumstances from a lifestyle answer.
- When someone later edits Your Life, update recommendations and personality without discarding or changing confirmed home preferences or their levels.

## 7. Selections — Quick and Full

**Decision:** both paths feature the same 36 property preferences, organized into six categories with six primary choices each. The primary choices are visual/photo cards; the extended options are available within each category without overwhelming the main grid. Full adds personalized suggestions, not a different core catalog.

### 7.1 Founder-approved featured catalog (36)

| Functionality & Floor Plan | Bedrooms & Bathrooms | Kitchen & Dining |
|---|---|---|
| Single-Floor Living | Private Primary Bath | Kitchen Island or Peninsula |
| Accessibility Features | Walk-in Closet | Walk-in Pantry |
| Dedicated Home Office | Separate Tub & Shower | Dedicated Dining Room |
| Flexible Bonus Room | Guest Bedroom with Private Bathroom | Eat-in Kitchen |
| Formal Entryway or Foyer | Main-floor Bedroom | Kitchen Overlooking the Backyard |
| Dedicated Laundry Room | Jack-and-Jill Bathroom | Ample Kitchen Cabinetry |

| Indoor-Outdoor Living | Comfort & Character | Neighborhood & Community |
|---|---|---|
| Sunroom | Fireplace | Walkable Neighborhood |
| Fenced Yard | High Ceilings | Low-Traffic Street |
| Garden Space | Large Windows | Generous Distance Between Homes |
| Patio or Deck | Central Air Conditioning | No HOA |
| Covered Front Porch | Energy-Efficient Home | Cul-de-sac |
| Swimming Pool | Crown Molding & Detailed Trim | Nearby Lakes or Rivers |

The category names reflect the agreed refinements, with minor capitalization/spelling normalization of labels. Keep the meaning of each founder-selected feature intact. For example, “Guest Bedroom with Private Bathroom” is more specific than an ordinary guest bedroom. A photo card is a way to recognize a preference, not an example of verified home evidence.

### 7.2 Presentation

- Organize categories in a consistent, visually spacious order. Six across where desktop space permits; three across or another accessible responsive layout at smaller widths where appropriate. On narrow phones, use sufficiently large targets and legible labels rather than shrinking six cards into one row.
- Preserve a clear selected state; powder blue and a visible check are the design foundation. Include a live selection count if it helps, without making people feel they should select a target number.
- Allow multi-select without intervening dialogs or importance choices. The entire selection stage should feel like browsing possibilities, not completing an exhaustive assessment.
- Within each category provide **More options** and **Add your own**. Primary 36 get photographic treatment; extended/custom options can be readable text, not hundreds of extra photos. Text inputs should suggest matching existing features first, normalize aliases, and prevent accidental duplicates.
- A category may be skipped entirely. A personalized suggestion is never preselected. Any custom feature accepted by the user can be ranked and evaluated manually where objective matching is unavailable.
- Lifestyle choices and featured property choices are 56 possible primary interactions in Full, plus the Basics; this is an inventory of options, **not** a 56-question requirement. Quick has only the 36 featured property options, with the same access to more options.

### 7.3 Extended options — proposed review pool, not release catalog

The following are candidates for More options and lifestyle suggestions. This pool intentionally retains useful omitted ideas, without adding them to the 36 featured cards. Founder approval and an identity/evidence audit are required before enabling them. Some overlap with the Basics or existing criteria: avoid offering a second ranked representation of the same requirement.

| Category | Candidate extended options and suggestions |
|---|---|
| Functionality & Floor Plan | Open-concept living; defined living spaces; mudroom; playroom; loft; den/library; workshop; craft or hobby room; dedicated storage; main-floor laundry; finished attic; separate living and family rooms; wide doorways; step-free entry; flexible guest space; multigenerational suite |
| Bedrooms & Bathrooms | Guest bedroom; guest suite; separate guest bath; dual primary suites; double vanity; linen storage; large primary bedroom; walk-in shower; soaking tub; separate water closet; private bedroom wing |
| Kitchen & Dining | Countertop seating; breakfast nook; large dining-table space; open entertaining space; double ovens; gas cooking; coffee station; butler's pantry; prep kitchen; abundant counter space; separate dining area; kitchen storage |
| Indoor-Outdoor Living | Outdoor entertaining space; private backyard; large usable lawn; wooded lot; mature trees; screened porch; covered patio; outdoor dining area; fire pit space; room for raised beds; greenhouse; garden shed; dog run; privacy fence; outdoor workshop; detached outbuilding |
| Comfort & Character | Architectural character; original architectural details; hardwood floors; built-in shelving; arched doorways; character windows; natural light; updated kitchen; updated bathrooms; renovation potential; updated major systems; efficient windows; insulation; solar panels; low-maintenance finishes; historic charm |
| Neighborhood & Community | Nearby Parks & Trails (including the previously approved park preference); nearby dog parks; walkable downtown; small-town setting; urban neighborhood; rural acreage; public transportation access; sidewalks; bike paths; community amenities; access to recreation; community gathering spaces; nearby local businesses |

Do not score a subjective or unobservable criterion as if a listing proves it. “Friendly neighbors,” “putting down roots,” “room to grow,” and similar emotional concepts are better used as Vision context unless the user chooses an identifiable property requirement. Do not infer housing suitability for people based on demographic composition or use protected-class proxies to steer housing choices. User-defined location amenities should be neutral, observable facts or personal context.

## 8. Rank Priorities — one three-column board

**Decision:** return to the three-column method. It is the sole ranking/review screen, replacing separate dealbreaker selection, nice-to-have selection, and final-review pages. A buyer can see the entire set of criteria and understand where their choices sit relative to one another.

| Must Have | Important | Nice to Have |
|---|---|---|
| Dealbreakers / essential criteria | Meaningful factors in the decision | Bonuses, not requirements |
| Example: max $350,000 | Example: 3+ bedrooms | Example: covered front porch |
| Example: dedicated home office | Example: fenced yard | Example: fireplace |

*Illustrative examples only; never prepopulate these preferences for a real person.*

### 8.1 What appears on the board

- Explicit rankable Basics: Budget, Beds, Baths, Square Feet, Lot Size, Garage Capacity, Garage Type and Basement, where applicable to the search type. These use clear text chips with their actual values and units.
- All explicitly selected primary, extended, suggested and custom property features.
- Feature chips can reuse a small recognizable photo thumbnail if it improves scanning; the core ranking surface should remain compact. The descriptive label must always be present. Numeric criteria do not need an image.
- New criteria begin at **Important**. Users can drag or move them to Must Have or Nice to Have. Do not require them to move anything if Important reflects their intent.
- Existing confirmed levels, explicit absence choices, and stored-but-intentionally-uncounted states must not be overwritten merely by opening or editing an existing profile. Audit how a newly created numeric preference is distinguished from an existing uncounted one.

### 8.2 What does not appear

Search type, Your Life choices, Search Team, Places Important to Me, unaccepted suggestions, blank/Any fields, and skipped feature options do not appear as rankable chips. They do not silently acquire an importance level.

### 8.3 Interaction

- Desktop: three simultaneous columns with drag and drop; every chip also supports a keyboard-accessible or click-to-move alternative.
- Mobile: show a responsive board or grouped columns that preserve the three categories and allow simple tap-to-move controls. Dragging must not be mandatory, particularly on a narrow touch screen. Exact mobile implementation to be designed and tested rather than returning to three consecutive ranking pages.
- Show Back, an obvious way to edit a preference, and a single clear confirmation. No redundant final-review step. Moving a chip changes its priority, not its value or selection identity. Removing a feature requires an explicit action.
- Confirmation saves the profile and routes Quick to My Homes and Full to the personality reveal. An accidental navigation or refresh must not silently confirm an unfinished draft.

### 8.4 Match contract

Retain the existing rank weights, numeric matching/partial-credit rules, unknown handling and established role-specific calculation boundaries unless a specifically approved change is identified. Must Have indicates importance; do not interpret it as an automatic hard filter that hides saved homes or fabricate a new score formula. Missing, unconfirmed or contradictory facts are Unknown, not misses. Explicit None can meet or miss only when evidence confirms presence or absence. The intentional exception to previous scoring is the informational-only Places decision in §4; implement and verify that change explicitly.

## 9. Home Personality — Full Discovery

**Decision:** Full Discovery culminates in a personal, emotionally rewarding reflection. Quick users do not have to see it before they can use FLH. The personality is a hybrid: one recognizable archetype, a small set of defining themes (approximately three or four), and a short personalized narrative grounded in the user's chosen lifestyle and ranked home preferences.

This is a friendly interpretation of what a person wants from their home, not a psychological assessment, an eligibility decision, a claim about the person, or an authoritative prediction of the only home style they should consider. It must never change Match, rewrite criteria, or filter homes.

### 9.1 Proposed archetype library — naming and rules subject to review

| Proposed archetype | Possible emphasis |
|---|---|
| Rooted Homemaker | Putting down roots, making a welcoming home |
| Creative Nest | Making, creating, working or renovating |
| Gathering Place | Welcoming guests, getting together at home |
| Nature Seeker | Gardens, parks, trees, spending time outside |
| Quiet Retreat | Privacy, quiet streets, defined personal space |
| Urban Explorer | Walkability, local businesses, access to activity |
| Visionary | A home to improve and make one's own |
| Simple Living Seeker | Ease, accessibility, flexible day-to-day living |
| Community Connector | Neighborhood connections and nearby amenities |
| Open-Air Host | Outdoor living, entertaining, usable yard |
| Everyday Sanctuary | Comfort, recharging, practical spaces |
| Next Chapter | Flexibility for changing routines and needs |

A rules-based mapping is the proposed first implementation. It should be deterministic, explainable, grounded in selections and not assign a persona solely from sensitive or life-stage answers. Establish rules for ties, mixed lifestyles, weak signals, and skipped questions. If insufficient evidence exists, use a neutral, honest reflection rather than inventing a specific personality. Final names, theme library, copy and tie-break rules are open.

### 9.2 Illustration and reveal

- Use the **same recognizable cottage** across archetypes. Its surroundings and details may reflect themes (garden, sidewalk, trees, gathering space, warmly lit windows); don't portray a completely different style of house as the person's only ideal home.
- Retain the previously approved cottage progress concept: build from a simple illustrated home toward a warm, landscaped home. It signals journey progress, not a literal checklist of property requirements. Progress must adapt to the Quick and Full paths and not imply that a skipped optional lifestyle stage leaves a Quick user incomplete.
- Present the Full reveal with a brief, delightful animation when first shown. Approximately 200 ms was the earlier Figma transition concept; timing, final artwork and optional longer reveal need design validation. Respect system reduced-motion preferences automatically and keep the completed result usable with no animation. Do not add a prominent motion setting purely for this prototype.
- After the reveal provide a clear action into My Homes. The permanent Home Profile retains the result; no forced repeated reveal on every visit.

Illustrative copy grounded in selected answers: “Your home is a place to create, recharge and bring people together. A dedicated workspace, practical living spaces and a welcoming outdoor area help make everyday life feel like yours.” This is an example, not a universal default. The eventual copy must only mention themes and preferences the person actually selected.

## 10. Home Profile — permanent and editable

**Decision:** two tabs, **My Vision** and **My Priorities**. This is a useful ongoing “home identity,” not a locked record of an onboarding session. No placeholder “coming later” sections.

| My Vision | My Priorities |
|---|---|
| Home Personality, cottage and personal narrative (if completed) | Search basics, with editable real values |
| Defining themes from Your Life and ranked preferences | Must Have / Important / Nice to Have assigned features |
| Lifestyle selections and a way to edit them | Browse/add/remove property features, including custom |
| For Quick users, optional invitation to discover more about their vision — not an incomplete-account warning | Personal destinations in a separately labeled informational section, not mixed with ranked criteria |

- Full users see the personality reveal initially. Later viewing Home Profile should make both tabs easy to reach. **Proposed:** default Quick profiles to My Priorities and Full to My Vision, remembering a returning user's recent tab where appropriate.
- Edit in place: update a budget, add or remove a selection, change its priority, or manage a destination without being forced through all of Discovery. Preserve unrelated choices, levels and private data. Clear save/cancel behavior and refresh the affected views after a confirmed change.
- Quick users can complete Your Life later; existing priorities remain unchanged and new suggestions require explicit acceptance. No forced “upgrade” and no reduced Match fidelity.
- Changes to ranked property preferences update Match. Editing lifestyle answers updates the Vision and suggestions only; it must not quietly change property scores. Editing destination limits updates informational context only.
- Individual profiles retain their existing permissions. Neither a Realtor nor a co-buyer receives another individual's private destinations or unauthorized profile data.

## 11. Visual identity and experience requirements

The newer homepage and the approved Figma illustrated/playful direction are the stylistic foundation. The older Figma screens and PR #233 screenshots demonstrate previous controls, colors, and component patterns, but are not the approved VNext structure.

| Role | Brand direction |
|---|---|
| Background / warm neutral | Cream `#FAF5EA` |
| Primary actions / anchors | Forest `#183F33` |
| Selected state | Powder blue `#D7E7F3` |
| Accent | Honey `#F0C681` |
| Accent | Brick red `#AD392C` |
| Headings | Bricolage Grotesque |
| Body and interface | Figtree |
| Identity | Official FLH house mark and wordmark, consistent persistent presence |

The palette and typography are the working brand reference; verify exact approved tokens in the existing design assets and brand-alignment PR. Final wordmark/address typography, logo-red consistency, and placement of the mark on the app header were outstanding branding decisions in PR #232 and should not be silently resolved here.

**Design requirements**

- A compact warm welcome, useful architectural icons, expressive but restrained illustrated controls, strong typography, and breathing room. Give the photography the emotional work rather than repeating instructions.
- Desktop layout should feel part of FLH: visible identity and clear named progress tied to the actual path, not an unrelated questionnaire. Phone layout gets compact progress and responsive content. Keep a single coherent design system, not separate “serious” and “fun” apps.
- Use real, attractive feature photos that communicate exactly the named preference. Primary Lifestyle and Selections options need a curated visual asset inventory. Reuse founder-approved photography when it accurately represents the option; no placeholder illustration masquerading as approved feature photography. The cottage/architectural illustration has its own deliberately illustrative role.
- Preserve readable labels, visible focus, color-independent selection cues, sensible reading order, and at least 44 px touch targets. Verify 320, 360, 390 and 1440 px widths and intermediate layout changes. Avoid overflow, clipped labels, unreadably tiny text, and input resets when navigating.
- No PWA install interruption during discovery. Keep the official logo visible throughout. Remove decorative progress labels that do not help navigation, duplicate section explanations, and unnecessary instructional fine print.
- System reduced motion disables nonessential movement but never hides selected states, progress or the personality result.

## 12. Product-data boundaries

This is a conceptual model, not an approved schema or a migration plan.

| Data | Purpose | Rankable / Match-scored? |
|---|---|---|
| Search type | Establish buying/rental context and appropriate controls | No |
| Explicit basic numeric/property criteria | Evaluate corresponding confirmed home facts | Yes, where supported |
| Selected property features | Evaluate supported facts or the user's own explicit answers | Yes |
| Accepted custom preferences | Manual evaluation or a supported existing fact if explicitly mapped | Yes, using existing evidence rules |
| Lifestyle selections | Suggestions and personal vision | No |
| Unaccepted suggestions | Optional choices, not profile constraints | No |
| Personal destinations and drive-time limits | Private informational travel context | No |
| Search Team | Collaboration context | No |
| Archetype, themes and narrative | Optional profile/vision reflection | No |
| Draft state, route choice and progress | Resume experience | No |

**Identity and evidence requirements**

- One canonical stable identity per criterion, with aliases used for search and display. Preserve semantics when reusing existing IDs; don't reinterpret an old criterion just because a new label looks similar. Check broad/narrow pairs (guest bedroom vs ensuite guest bedroom, full vs finished basement, architectural character vs original details, privacy fence vs fenced yard).
- Keep criteria, home facts and evidence separate. Listing text, images, and property records can supply evidence only under existing confirmation rules. Do not auto-apply extracted facts or imply a photo establishes ADA accessibility, energy efficiency, absence of HOA, or other uncertain data.
- For new options, inventory what is supported by property facts, what requires explicit manual confirmation, what is not objectively measurable and what must remain Unknown. Preserve established Unknown behavior rather than creating unearned matches or misses. No HOA should be met only when reliable accepted facts confirm none.
- Explicit None for garage/basement needs presence/absence semantics in every relevant scorer; incompatible or contradictory evidence stays Unknown. Mere omission of garage information from a listing does not establish no garage.
- Keep the existing private destination routing and permissions guardrails. Review all public/authorized output boundaries when changing score summaries.
- Confirm draft/confirmed profile compatibility, even though the founder reports no existing public users. Founder and preview test accounts and live records may still exist; this is not permission to reset, delete or rewrite them.

## 13. Current implementation baseline and release constraints

**Historical status from the preceding Claude reports; not independently reverified on December 24.** Verify current heads, diffs, deployment environment and migrations before any engineering work.

| Item | Reported state |
|---|---|
| Main / Package 6 | PR #231 merged at `579c1a22386d38049ada868f2c638148e7421532`; production deployment succeeded at that time. |
| PR #232 | Draft visual identity alignment; last reported head `5c92f984ecb87b0ad13b77a86c26d78ffc8bbac0`. |
| PR #233 | Draft stacked on #232; latest reported hosted head `a06bde31` on `claude/discovery-three-step`. Contains the previous 24-photo, three-step design, not VNext. |
| Preview flag | `FLH_HOME_DISCOVERY_V9=on` was approved and enabled for the PR #233 Preview branch only, with a redeployment. Other previews may still show the legacy flow. |
| Production flag | Subsequent Vercel audit reported V9 already on in Production; do not assume it is off or that merging the new UI is harmless. |
| Preview database | Previously reported to use the same database settings as Production. Preview writes can affect live data. |
| Garage/basement migration | Explicit None scoring migration in #233 reported tested but not applied to the live database. Must verify exact migration and ordering before release. |
| Package 7 | Paused. Out of scope. |

**Release decision:** Leave #232 and #233 as drafts until their relationship to VNext is audited. Reuse compatible brand work, controls, photos, security hardening, and tests rather than automatically discarding previous engineering. Decide the branch/PR strategy explicitly before making changes. Merging #233 as-is would not deliver this specification and could immediately expose the older redesign to live buyers. Do not make a flag change, migration, code push/merge, data cleanup, paid API call, or production release under cover of this product specification.

Preview isolation is strongly recommended for repeat usability testing. The founder previously successfully obtained screenshots from the enabled PR #233 Preview. Those are reference screenshots of an earlier build, not confirmation that VNext exists or is deployed. If shared preview/production data must be used later, secure explicit approval and use designated test accounts without touching personal real profiles. Apply required migrations in the verified order only under a separately approved plan; test rollback and unfinished-draft behavior first.

## 14. Outstanding design and technical work

The agreed direction is sufficient to start a design specification and a read-only implementation audit. The following details are not silently decided here:

| Topic | What needs resolution |
|---|---|
| Rental / apartment | Approve relevant field and selection catalogs; audit existing rental scoring and profile compatibility. |
| Asset inventory | Identify reusable founder photos for all 36 primary property options and 20 lifestyle options; list only the real missing assets. Check orientation, formats, exact IDs and alt text. Use previous sidewalks/parks images only where they genuinely match the chosen feature. |
| Extended catalog | Approve the final More options set and its canonical feature IDs; validate suggested extras and custom deduplication. |
| Lifestyle mappings | Confirm Empty Nest mapping and review contextual suggestions, overloaded labels and how suggestions appear. |
| Personality | Approve archetype names, themes, narrative rules, sparse answers, cottage variants and animation exports. |
| Team and co-buyer | Confirm informational controls and safely shared prefill rules; preserve personal score and role boundaries. |
| Match | Scope removal of private destination scoring; verify uniform evidence semantics and parity for both own and authorized shared scoring. Inventory garage/basement migration and new IDs. |
| Ranking and review | Final responsive board design, accessible interaction, numeric validation, draft restore and edit-in-place behavior. |
| Brand | Resolve the outstanding wordmark, logo-red and address-type decisions separately; reuse approved direction. |
| Release | Verify PR heads, flags, migration order, preview isolation and rollback. No release authorization in this document. |

## 15. Acceptance criteria for implementation and founder review

These are requirements to verify in a future build, not a report of tests that have already passed.

### A. Product journeys

- [ ] A new search organizer enters Discovery before My Homes, with search type plus budget/bed/bath and other basics on one page.
- [ ] Quick path: Basics → 36-feature Selections → one ranking board → My Homes, with a functional profile and individual Match; no forced personality reveal.
- [ ] Full path: Basics → 20 lifestyle choices → same 36-feature Selections plus relevant optional suggestions → one ranking board → Home Personality → My Homes.
- [ ] An invited co-buyer can Explore First without a personal Match, or take either discovery path and confirm their own priorities. Organizer cannot Explore First. No blended score.
- [ ] Back, refresh, resume, optional answers, switching compatible paths and editing an existing profile preserve data and don't create accidental defaults or duplicates.
- [ ] A user can later complete Your Life or edit My Vision/My Priorities without repeating Discovery or losing previous rankings.
- [ ] Rental routes behave coherently with approved adaptations and do not show inappropriate house-only options. Until adapted and tested, clearly identify them as outstanding.

### B. Selection and ranking

- [ ] The 20/36 catalogs exactly match this specification; featured cards have correct approved imagery and labels; More options and custom additions function, dedupe and are not silently ranked unless explicitly selected.
- [ ] Lifestyle suggestions have no direct score. A feature only appears in ranking after explicit acceptance. Multiple lifestyle signals do not duplicate features.
- [ ] Numerical preferences, fractional bathroom/garage inputs, acres and square feet, compatible basement choices, and None vs Any work and display correctly. None clears incompatible data; Any creates no criterion.
- [ ] All rankable values and selections start Important when newly created. Prior saved levels persist. Each move affects only that item, through mouse, keyboard and touch. The single board serves as review and confirm.
- [ ] Profile editing updates confirmed criteria and all affected home views consistently; editing lifestyle alone does not alter Match.

### C. Match, evidence, privacy and cost

- [ ] Match results and coverage counts agree between relevant My Homes, Home Detail, Compare and Realtor/co-buyer perspectives for equivalent authorized criteria, except for intentional perspective-specific differences. Unknown is not a miss.
- [ ] Explicit absence and contradictory home facts are tested in every relevant scorer, including production-style database-backed Compare. Existing unrelated score behavior is regression-tested.
- [ ] Personal drive times display privately and are excluded from the Match score and denominator; no personal destinations or route results leak to co-buyers/Realtors through UI, API, responses, caches or logs.
- [ ] Completing Discovery (including lifestyle and suggestions) makes no paid routing/geocoding requests. Normal later home routing respects Package 6 request-size protections, caching, no-duplicate behavior and safe error logging.
- [ ] Search Team does not invite or require a Realtor; personal preference confirmation cannot be performed or overwritten by an unauthorized collaborator.
- [ ] No new photo-driven false facts, unauthorized auto-apply, or speculative score changes are introduced.

### D. Design, accessibility and deployment

- [ ] Review signed-in implementation at 320, 360, 390 and 1440 px; no horizontal overflow, blocked primary actions, clipping, or unusably small targets. Step progress and logo remain clear.
- [ ] Keyboard navigation, focus, screen reader labels and board alternatives work. Respect system reduced motion. Test actual Safari and iPhone/Android-relevant layouts where supported, not only automated Chromium.
- [ ] Standard tests, database-backed tests, production build and signed-in end-to-end journeys pass. Include role/permission, migration parity, draft restore, rental routing and request-count regressions. Record baseline/preexisting failures rather than weakening unrelated tests.
- [ ] Preview uses the intended commit, flags and safe data environment; screenshot each relevant screen at multiple widths. Verify founder acceptance before any production release. Document migration and rollback alongside the reviewed PR.
- [ ] No unrelated configuration, native, Package 7, or paid-provider expansion is included without separate approval.

## 16. Recommended next sequence

1. **Founder review:** treat this document as the single product decision record. Resolve any wording or behavior discrepancies before implementation.
2. **Read-only audit:** current PRs, catalog identity/evidence support, uploaded asset inventory, rentals, score contract and permissions. Return gaps and dependencies, not code changes.
3. **Design:** update the Figma direction for the actual two paths and the two-tab profile. Design the Basics, shared Selections, optional Your Life, three-column ranking, reveal and profile as a coherent system; capture mobile/desktop behavior. Prepare and approve the missing asset list and design details.
4. **Technical plan:** choose reuse/branch strategy, isolate the preview, define data compatibility and scoring changes, map identities, write acceptance tests and propose migrations with explicit release sequencing.
5. **Implementation and QA:** only after separate approval. Preserve the working core app, run regression and production-like tests, and conduct founder walkthrough on a safe preview.
6. **Release:** confirm reviewed designs, actual behavior, migration status, flags, merge approval, production smoke checks and rollback plan.

---

**Product principle:** The Basics sets the practical context. Your Life explores how a person wants to live. Selections translate that into tangible preferences. Ranking establishes what matters most. Home Personality reflects the person back to themselves. Match helps them evaluate a real home against only the preferences they actually chose and ranked.

*End of specification.*
