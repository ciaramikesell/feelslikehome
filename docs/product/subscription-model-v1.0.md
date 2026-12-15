# FLH subscription model — v1.0

**Status:** founder-approved product direction. Documentation only: nothing here is implemented. Monthly prices and the entitlement structure below are approved. The billing platform, fees, web and iOS payment implementation, and unit economics are a separate planning task.

## 1. Plans

| Plan | Price | Includes |
|---|---|---|
| **FLH Free** | $0 | Full individual Home Discovery, Home Profile, Match and decision experience. **Two unique successful property saves in total**, cumulatively. |
| **FLH+** | $5 / month | Everything in Free. **Unlimited individual saved homes** (the working paid entitlement). |
| **FLH++** | $10 / month total | Everything in FLH+. **One invited co-buyer and one invited Realtor.** |

**Free save allowance:**

- It counts unique successful saves, not active saves. Deleting a saved home does not give the allowance back.
- Re-importing the same underlying property does not use a second save.

**FLH++ invitees:**

- Neither the co-buyer nor the Realtor needs their own subscription.
- A Realtor can collaborate with several separate paying households at no extra charge.

## 2. Search ownership and roles

- **The main account holder** pays the subscription and owns the master homes list. They save homes directly, accept or decline suggestions, and manage the shared list and invitations.
- **The co-buyer and the Realtor** submit home suggestions for the main account holder to approve. They cannot add accepted homes to the master list directly.
- **Co-buyers own their own preferences.** Each co-buyer independently owns and edits their own preferences, Home Profile, personal Match results and personal impressions.
- **Realtors cannot edit buyer preferences.**
- **No blended household Match.**
- **Each Realtor client relationship is separate.** A Realtor's access to each client household must stay separate and permission-scoped.

**Ownership of the homes list is not ownership of preferences.** Paying for the subscription and owning the master homes list never makes the payer the owner of anyone else's preferences, drafts or Match.

## 3. Cancellation

- After a paid entitlement ends, existing saved homes, confirmed buyer preferences and the account holder's research stay accessible.
- New saves and collaboration are restricted according to the resulting entitlement.
- Historical participant relationships and research are preserved where it is safe to do so, rather than deleted on cancellation.
- Detailed collaborator access and the lifecycle of pending suggestions are decided during future entitlements work.

## 4. Upgrade moments

- Trying to save a **third unique home** introduces FLH+.
- Trying to **invite a co-buyer or Realtor** introduces FLH++.
- Answering "With someone else" or "Working with a Realtor" during Home Discovery must **not** trigger a paywall.
- A pending listing or invitation intention is preserved through a future upgrade flow.

## 5. Engineering notes (current state, for future work)

- **Already consistent.** Preferences, Home Discovery drafts and private context are stored per participant (`search_member_priorities`, `home_discovery_drafts`, `home_discovery_private_context`), for every decision-maker: the owner and each co-buyer. Nothing assumes that only the payer has preferences or a draft. Realtors already cannot write buyer preferences, and there is no blended Match.
- **Differs today; to change only in the entitlements work.**
  - Co-buyers can save homes directly to the shared search today (`homes_insert_decision_maker`).
  - There is no home-suggestion and approval flow yet (only tour suggestions).
  - There is no save counter, plan or entitlement record.
- **Not started.** No payments, subscription tables, limits, entitlements, billing providers or invitation restrictions exist. Live home-saving behavior is unchanged.
