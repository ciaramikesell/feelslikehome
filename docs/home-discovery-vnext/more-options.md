# More options: the audit

The approved candidates for the text-only section under each category, checked against the criteria the app already stores. The list is `VNEXT_MORE_OPTIONS` in `src/lib/homeDiscoveryVNextCatalog.js`. The 36 photo cards are unchanged.

**38 of the 39 candidates are ready.** The other, Breakfast Nook, is the same criterion as a featured card.

## Findings

- **Breakfast Nook is Eat-in Kitchen.** The live app already offers that criterion as "Eat-in kitchen or nook", so existing answers mean either. Typing "breakfast nook" finds Eat-in Kitchen. A separate option would count one thing twice.
- **Four needed new identities**, because Match ignores the old ones: Dedicated Storage, Updated Kitchen, Natural Light, Nearby Dog Parks. No one's older, uncounted choice is revived or reinterpreted.
- **Renovation Potential** can also be confirmed as an older home-condition choice, which Match counts. When it is, the option is not offered.
- **Mudroom** was held back until Production's scorer counted it. It does: the version verified before PR #236 includes that fix.
- **Close, but separate:** Guest Bedroom and Guest Bedroom with Private Bathroom; Walk-in Shower and Separate Tub & Shower; Covered Patio and Patio or Deck; Butler's Pantry and Walk-in Pantry; Natural Light and Large Windows; Nearby Local Businesses (any distance you'd travel) and Walkable Neighborhood (on foot). Neither one is ever inferred from the other.
- **Opposites are asked about:** Unfenced Yard with Fenced Yard or Privacy Fence. Open-Concept Living and Defined Living Spaces can both be chosen: one home can have both.
- **A buyer's own feature with the same name** shows as already chosen, and is never added twice.

## Evidence

Every option is Yes, No or Unknown for each home. **Unknown never counts against a home, and only the buyer's answer counts.** For four of them, listing text can suggest an answer for the buyer to confirm. "Personal" options are a matter of taste, so nothing suggests an answer.

| Option | Stored as | Identity | Answered by |
| --- | --- | --- | --- |
| Open-Concept Living | `features:Open-Concept Living` | New | Buyer |
| Defined Living Spaces | `features:Defined Living Spaces` | New | Buyer |
| Mudroom | `features:Mudroom` | Existing | Buyer, with a listing suggestion |
| Library | `features:Library` | New | Buyer |
| Workshop | `exterior:Workshop Space` | Existing | Buyer |
| Playroom | `features:Playroom` | Existing | Buyer |
| Dedicated Storage | `features:Dedicated Storage` | New | Buyer |
| Guest Bedroom | `features:Guest Bedroom` | Existing | Buyer, with a listing suggestion |
| Double Vanity | `features:Double Vanity` | Existing | Buyer |
| Soaking Tub | `features:Soaking Tub` | Existing | Buyer |
| Walk-in Shower | `features:Walk-in Shower` | New | Buyer |
| Linen Storage | `features:Linen Closet` | Existing | Buyer |
| Butler’s Pantry | `features:Butler's Pantry` | New | Buyer |
| Gas Cooking | `features:Gas Cooking` | New | Buyer |
| Double Ovens | `features:Double Ovens` | New | Buyer |
| Countertop Seating | `features:Countertop Seating` | Existing | Buyer |
| Abundant Counter Space | `features:Abundant Counter Space` | New | Buyer (personal) |
| Unfenced Yard | `exterior:Unfenced Yard` | Existing | Buyer, with a listing suggestion |
| Privacy Fence | `exterior:Privacy Fencing` | Existing | Buyer, with a listing suggestion |
| Mature Trees | `location:Mature Trees` | Existing | Buyer |
| Wooded Lot | `location:Wooded Setting` | Existing | Buyer |
| Screened Porch | `exterior:Screened-in Porch` | Existing | Buyer |
| Covered Patio | `exterior:Covered Patio` | New | Buyer |
| Garden Shed | `exterior:Garden Shed` | New | Buyer |
| Outbuilding | `exterior:Outbuilding` | New | Buyer |
| Original Architectural Details | `features:Original Architectural Details` | Existing | Buyer |
| Hardwood Floors | `features:Hardwood Flooring` | Existing | Buyer |
| Built-in Shelving | `features:Built-in Shelving` | Existing | Buyer |
| Arched Doorways | `features:Arched Doorways` | New | Buyer |
| Updated Kitchen | `features:Kitchen Already Updated` | New | Buyer (personal) |
| Natural Light | `features:Plenty of Natural Light` | New | Buyer (personal) |
| Renovation Potential | `features:Renovation Potential` | Existing | Buyer (personal) |
| Nearby Parks and Trails | `location:Parks nearby` | Existing | Buyer |
| Nearby Dog Parks | `location:Nearby Dog Parks` | New | Buyer |
| Public Transportation Access | `location:Public Transportation Access` | New | Buyer |
| Sidewalks | `location:Sidewalks` | Existing | Buyer |
| Bike Paths | `location:Bike Paths` | New | Buyer |
| Nearby Local Businesses | `location:Nearby Local Businesses` | New | Buyer |
