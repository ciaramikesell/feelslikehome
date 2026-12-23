'use client';

// The permanent Home Profile (Home Discovery V9, work package C).
// docs/home-discovery-v9/work-package-c.md
//
// One participant's CONFIRMED preferences for the selected search, as a
// personal editorial page: the personalized reveal, then search essentials,
// location preferences, the Home Collection and the search team. Every
// section is edited where it is shown, with the same controls Discovery uses,
// in a private in-memory draft; nothing is stored until Save, and Cancel
// discards it (src/lib/homeProfile.js). A Discovery draft is never shown here
// and an unfinished Discovery is never touched.

import ProfileVisitSection from '@/components/touring/ProfileVisitSection';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { Masthead, NdButton, NdRoot, Notice } from '@/components/neighborhood-desk/NeighborhoodDesk';
import { AddInline, ToggleChip } from '@/components/neighborhood-desk/Cards';
import HomeCollection from '@/components/neighborhood-desk/HomeCollection';
import { SearchEssentialsFields } from '@/components/discovery/SearchEssentialsScreen';
import NeighborhoodScreen from '@/components/discovery/NeighborhoodScreen';
import { ConflictChoice } from '@/components/discovery/FinalReviewScreen';
import { draftErrorMessage, customFeatureOutcome } from '@/components/discovery/FeatureGallery';
import { useMediaQuery, DESKTOP_QUERY } from '@/components/discovery/useMediaQuery';
import YourPeople from '@/components/YourPeople';
import {
  FRESH_PICKS, homeCollectionView, moveCollectionItem, removeCollectionItem, resolveConfirmationConflict, setImportantDestinations,
  undoCollectionRemoval,
} from '@/lib/homeDiscoveryDraft';
import { PLACES_PRIVACY_NOTE, collectionSummary, destinationSummary, discoveryHref, resumeScreen } from '@/lib/homeDiscoveryFlow';
import {
  PROFILE_SAVE_OUTCOMES, SAVE_A_HOME_HREF, addProfileCustomFeature, addProfilePreset, applyDestinationChoices, hasUnfinishedDiscovery,
  homeProfileView, profileCatalogView, profileEditHasChanges, removeProfilePreset, runProfileSave, searchTeamView,
  settleProfileEditOnCancel, startProfileEdit,
} from '@/lib/homeProfile';

// Inspiration, never a listing. The approved design's brick house has not
// been delivered as a licensed, full-resolution file; FLH's existing welcome
// photograph stands in, as it does on Discovery's Welcome
// (docs/home-discovery-v9/design-system.md §4).
export const PROFILE_PHOTO = Object.freeze({
  src: '/images/Warm Cottage.png',
  alt: 'A welcoming cottage with a front porch and a garden path',
});

const LEVEL_TITLES = { must: 'Must Have', important: 'Important', nice: 'Nice to Have' };
const SECTION_TITLES = { essentials: 'search essentials', location: 'location preferences', collection: 'Home Collection' };

const PROFILE_CONFLICT_COPY = Object.freeze({
  eyebrow: (index, total) => (total > 1 ? `Home Profile · Change ${index + 1} of ${total}` : 'Home Profile · Changed elsewhere'),
  lead: (what) => `Your ${what === 'budget' ? 'budget' : what} was also changed somewhere else — another device or tab, or My Search — while you were editing. Choose which to keep; your other changes stay as they are.`,
  current: 'Saved elsewhere',
  mine: 'Your edit',
  back: 'Back to editing',
  note: 'Nothing is saved until you choose.',
});

const SAVE_MESSAGES = {
  [PROFILE_SAVE_OUTCOMES.FAILED]: 'We couldn’t save your changes. Nothing has changed: Match still uses your previous preferences. Your edits are still here — check your connection and try again.',
  [PROFILE_SAVE_OUTCOMES.UNKNOWN]: 'We couldn’t hear back, so your changes may already be saved. Your edits are still here: try again, and they’ll only ever be saved once.',
  [PROFILE_SAVE_OUTCOMES.DESTINATION_LIMIT]: 'Together with destinations added on another device, that would be more than 10 important destinations. Nothing has been saved: remove one and save again.',
  [PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS]: 'You have a Home Discovery in progress, and it holds your important destinations too. Finish or continue it to change destinations; your other preferences can be edited here.',
};

function SectionHead({ id, title, onEdit, editLabel, editing, level = 2, aside = null }) {
  const Heading = `h${level}`;
  return (
    <div className="nd-review-head nd-profile-head">
      <Heading id={id} className={level === 2 ? 'nd-heading' : undefined} tabIndex={-1}>{title}</Heading>
      {aside}
      {onEdit && !editing && <button type="button" className="nd-edit" onClick={onEdit} aria-label={editLabel}>Edit</button>}
    </div>
  );
}

function EditActions({ onSave, onCancel, busy, changed, label }) {
  return (
    <div className="nd-form-actions nd-profile-edit-actions">
      <NdButton onClick={onSave} busy={busy} disabled={!changed}>{label}</NdButton>
      <NdButton variant="quiet" onClick={onCancel} disabled={busy}>Cancel</NdButton>
      {!changed && <span className="nd-helper nd-profile-unchanged">No changes yet</span>}
    </div>
  );
}

function EssentialsSummary({ essentials }) {
  return (
    <ul className="nd-essentials-review nd-profile-essentials">
      {essentials.map((entry) => (
        <li key={entry.field}>
          <span className="nd-essential-value">{entry.display}</span>
          <span className="nd-essential-label">{entry.label}</span>
          {entry.levelLabel && <span className="nd-essential-level" data-level={entry.level}>{entry.levelLabel}</span>}
        </li>
      ))}
    </ul>
  );
}

// Neighborhood settings and nearby amenities are shown only to a buyer who
// saved some: Discovery no longer asks for them, and nothing saved is hidden.
const hasNeighborhoodContext = (location) => Boolean(location.settings.length || location.amenities.length);

function LocationSummary({ location }) {
  return (
    <div className="nd-profile-location">
      <div>
        <h3>Places that matter to you</h3>
        {location.destinations.length
          ? <ul>{location.destinations.map((entry, index) => <li key={`${entry.label}-${index}`}>{destinationSummary(entry)}</li>)}</ul>
          : <p className="nd-review-empty">None added</p>}
        <p className="nd-private-note">{PLACES_PRIVACY_NOTE}</p>
      </div>
      {(location.settingLabels.length > 0 || location.kept.length > 0) && (
        <div>
          <h3>Neighborhood</h3>
          {location.settingLabels.length > 0 && <p>{location.settingLabels.join(' · ')}</p>}
          {location.kept.length > 0 && <p className="nd-private-note">{`Also in your search: ${location.kept.join(', ')}.`}</p>}
        </div>
      )}
      {location.amenities.length > 0 && (
        <div>
          <h3>Nearby amenities</h3>
          <ul>{location.amenities.map((entry) => <li key={entry.key}>{entry.label}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

// "Add features": the approved catalog, section by section, plus the buyer's
// own wording. Exact-match dedupe and custom wording are the draft's own.
function AddFeatures({ draft, apply, onClose, onOutcome }) {
  const sections = useMemo(() => profileCatalogView(draft), [draft]);
  const toggle = (preset, on) => {
    const result = apply((current) => (on ? addProfilePreset(current, preset.id) : removeProfilePreset(current, preset.id)));
    if (result?.error) onOutcome(result.error);
    else onOutcome(on ? `${preset.label} added to Important. Move it anytime.` : `${preset.label} removed. Undo is available.`, !on && preset);
  };
  const addOwn = (text) => {
    const result = apply((current) => addProfileCustomFeature(current, text));
    if (result?.error) return { error: result.error };
    onOutcome(customFeatureOutcome(draft, result.draft, text).text);
    return null;
  };
  return (
    <section className="nd-profile-add" aria-labelledby="profile-add-heading">
      <div className="nd-review-head">
        <h3 id="profile-add-heading" className="nd-subheading">Add features</h3>
        <button type="button" className="nd-edit" onClick={onClose}>Close</button>
      </div>
      <p className="nd-helper">New features join Important. You can move them to Must Have or Nice to Have once they’re in your collection.</p>
      {sections.map((section) => (
        <fieldset key={section.key} className="nd-profile-add-group">
          <legend>{section.title}</legend>
          <div className="nd-toggles">
            {section.presets.map((preset) => (
              <ToggleChip key={preset.id} label={preset.label} name={`add-${section.key}`} value={preset.id} checked={preset.selected} onChange={(on) => toggle(preset, on)} />
            ))}
          </div>
        </fieldset>
      ))}
      <div className="nd-toggles nd-profile-add-own">
        <AddInline label="Add something that’s missing" fieldLabel="Describe a feature you’d love" placeholder="A sunny reading corner, …" onAdd={addOwn} />
      </div>
    </section>
  );
}

// The Search Team: the existing participant data and the existing actions
// (YourPeople's sheet, InviteCoBuyer). Nothing is invented or blended.
function SearchTeam({ team, role }) {
  if (!team?.people) return null;
  const view = searchTeamView(team.people, team.realtorInvitations);
  return (
    <section className="nd-review-section nd-profile-team" aria-labelledby="profile-team">
      <h2 id="profile-team" className="nd-heading">Your search team</h2>
      <YourPeople
        search={team.search}
        userId={team.userId}
        isOwner={team.isOwner}
        participantCount={team.participantCount}
        memberUserId={team.memberUserId}
        people={team.people}
        invitations={team.realtorInvitations}
        renderSummary={({ openPeople, openCoBuyerInvite, canInviteCoBuyer }) => (
          <>
            <ul className="nd-profile-team-list">
              <li>
                <div>
                  <p className="nd-profile-team-role">{role === 'co_buyer' ? 'Searching with' : 'Co-buyer'}</p>
                  <p className="nd-profile-team-detail">
                    {view.coBuyer.state === 'joined' ? view.coBuyer.names.join(', ') : 'Invite someone to search with you'}
                  </p>
                </div>
                {view.coBuyer.state === 'joined'
                  ? <button type="button" className="nd-outline-button" onClick={openPeople}>Manage</button>
                  : canInviteCoBuyer && <button type="button" className="nd-outline-button" onClick={openCoBuyerInvite} aria-haspopup="dialog">Invite</button>}
              </li>
              <li>
                <div>
                  <p className="nd-profile-team-role">Realtor</p>
                  <p className="nd-profile-team-detail">
                    {view.realtor.state === 'joined' && `${view.realtor.names.join(', ')} · suggests homes; can’t change your preferences`}
                    {view.realtor.state === 'pending' && 'Invitation pending'}
                    {view.realtor.state === 'request' && (view.realtor.requests === 1 ? 'A Realtor asked to join your search' : `${view.realtor.requests} Realtors asked to join your search`)}
                    {view.realtor.state === 'none' && 'Working with a Realtor? Invite them to follow along.'}
                  </p>
                </div>
                <button type="button" className="nd-outline-button" onClick={openPeople} aria-haspopup="dialog">
                  {view.realtor.state === 'none' ? 'Invite' : view.realtor.state === 'request' ? 'Review' : 'Manage'}
                </button>
              </li>
            </ul>
            <p className="nd-private-note">Co-buyers have their own Home Profiles and Match results. Your important destinations stay private to you.</p>
          </>
        )}
      />
    </section>
  );
}

export default function HomeProfile({
  services, initial, role = 'owner', searchLabel = null, team = null, reveal = false, leave: leaveOverride = null,
  discoveryPath = '/discovery', homesHref = '/homes', touringVisits = null,
}) {
  const router = useRouter();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const leave = useCallback((href) => (leaveOverride ? leaveOverride(href) : router.push(href)), [leaveOverride, router]);
  const [base, setBase] = useState(initial);
  const view = useMemo(() => homeProfileView(base.confirmed, base.privateContext), [base]);
  // Only a Discovery the buyer started; a Home Profile edit's own draft is not one.
  const unfinishedDiscovery = hasUnfinishedDiscovery(base.discovery);
  const titleRef = useRef(null);
  const [showReveal, setShowReveal] = useState(reveal);
  useEffect(() => { if (reveal) titleRef.current?.focus(); }, [reveal]);

  /* --------------------------------- editing --------------------------------- */

  // edit: { section, draft, basePrivate, attempt, busy, message, conflicts, index, latest,
  //         destinationMerge, destinationChoices }
  const [edit, setEdit] = useState(null);
  const editRef = useRef(null);
  const placesRef = useRef(null);
  editRef.current = edit;
  const [saved, setSaved] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [undo, setUndo] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [collectionNotice, setCollectionNotice] = useState(null);
  const [pageNotice, setPageNotice] = useState(null);

  const changed = useMemo(() => (edit ? profileEditHasChanges(edit.draft, base.confirmed, base.privateContext) : false), [edit, base]);

  // Closing or reloading with unsaved edits asks first.
  useEffect(() => {
    if (!changed) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  const begin = (section) => {
    const current = editRef.current;
    if (current?.section === section) return current;
    // basePrivate: the private destinations this edit starts from, so a save
    // merges with whatever another device saved meanwhile.
    const next = {
      section, draft: startProfileEdit(base.confirmed), basePrivate: base.privateContext, attempt: {}, busy: false, message: null,
      conflicts: [], index: 0, latest: null, destinationMerge: null, destinationChoices: {},
    };
    setEdit(next);
    editRef.current = next;
    setSaved(null);
    return next;
  };
  // Applies a pure draft operation to the in-memory edit. Returns
  // { draft } or { error } (a refused operation changes nothing).
  const apply = (operation, section = editRef.current?.section) => {
    // One section is edited at a time, so nothing unsaved is ever dropped.
    if (editRef.current && editRef.current.section !== section) {
      return { error: `Save or cancel your changes to your ${SECTION_TITLES[editRef.current.section]} first.` };
    }
    const current = editRef.current || begin(section);
    try {
      const draft = operation(current.draft);
      const next = { ...current, draft, message: null };
      editRef.current = next;
      setEdit(next);
      return { draft };
    } catch (error) {
      return { error: draftErrorMessage(error) };
    }
  };
  // Discovery's screens call apply(op) and read back the new draft.
  const applyFor = (section) => (operation) => {
    const result = apply(operation, section);
    return result.draft;
  };

  const focusSection = (section) => requestAnimationFrame(() => document.getElementById(`profile-${section}`)?.focus());
  const cancel = async () => {
    const current = editRef.current;
    const section = current?.section;
    setEdit(null);
    editRef.current = null;
    setAddOpen(false);
    setUndo(null);
    setCollectionNotice(null);
    setPageNotice(null);
    if (!section) return;
    focusSection(section);
    // Nothing was ever sent: simply discarded.
    if (!current.attempt?.pending && !current.attempt?.editId) {
      setAnnouncement(`Changes to your ${SECTION_TITLES[section]} discarded.`);
      return;
    }
    // A save was tried: say only what is known, and tidy up this edit's own
    // destination draft (never a Discovery the buyer started).
    const settled = await settleProfileEditOnCancel({ services, editDraft: current.draft, attempt: current.attempt, basePrivate: current.basePrivate });
    if (settled.latest) setBase((previous) => ({ ...previous, ...settled.latest }));
    if (settled.status === 'saved') {
      setSaved({ section, recovered: true });
      setAnnouncement(`Your last save to your ${SECTION_TITLES[section]} had already gone through.`);
    } else if (settled.status === 'unknown') {
      setPageNotice(`We couldn’t check whether your last change to your ${SECTION_TITLES[section]} was saved. This page shows what was saved when we last heard back; reload in a moment to see the latest.`);
    } else {
      setAnnouncement(`Changes to your ${SECTION_TITLES[section]} discarded.`);
    }
  };

  const save = async () => {
    // A place still being typed is kept, or its missing detail is shown.
    if (placesRef.current && !placesRef.current.commit()) return;
    const current = editRef.current;
    if (!current || current.busy) return;
    const busyEdit = { ...current, busy: true, message: null };
    setEdit(busyEdit);
    editRef.current = busyEdit;
    const result = await runProfileSave({ services, editDraft: current.draft, attempt: current.attempt, basePrivate: current.basePrivate });
    const after = editRef.current;
    if (result.outcome === PROFILE_SAVE_OUTCOMES.SAVED) {
      let next = result.latest;
      try { next = await services.load(); } catch { /* shows what was saved */ }
      setBase((previous) => ({ ...previous, ...next }));
      setEdit(null);
      editRef.current = null;
      setAddOpen(false);
      setUndo(null);
      setCollectionNotice(null);
      setSaved({ section: current.section, recovered: Boolean(result.recovered) });
      setAnnouncement(`Your ${SECTION_TITLES[current.section]} ${result.recovered ? 'were already saved' : 'are saved'}.`);
      focusSection(current.section);
      return;
    }
    if (result.outcome === PROFILE_SAVE_OUTCOMES.CONFLICTS) {
      const next = {
        ...after, busy: false, conflicts: result.conflicts, index: 0, latest: result.latest,
        destinationMerge: result.destinationMerge || null, destinationChoices: {},
      };
      setEdit(next);
      editRef.current = next;
      return;
    }
    const next = { ...after, busy: false, message: SAVE_MESSAGES[result.outcome] || SAVE_MESSAGES[PROFILE_SAVE_OUTCOMES.FAILED] };
    setEdit(next);
    editRef.current = next;
  };

  // A competing edit: keep the one saved elsewhere, or keep this one. The
  // choice changes only the in-memory edit; once every conflict is answered
  // the buyer saves again.
  const resolve = (choice) => {
    const current = editRef.current;
    const conflict = current?.conflicts[current.index];
    if (!conflict || !choice) return;
    try {
      const decision = choice === 'keep_current' ? 'keep_current' : 'use_discovery';
      const destinationChoices = conflict.type === 'destination'
        ? { ...current.destinationChoices, [conflict.id]: decision }
        : current.destinationChoices;
      let draft = conflict.type === 'destination'
        ? current.draft
        : resolveConfirmationConflict(current.draft, conflict.id, decision, current.latest.confirmed);
      const rest = current.index + 1 < current.conflicts.length;
      // Every destination answered: the edit now holds the merged list, and
      // starts from what is stored now, so the next save is a plain update.
      let basePrivate = current.basePrivate;
      if (!rest && current.destinationMerge) {
        draft = setImportantDestinations(draft, applyDestinationChoices(current.destinationMerge.slots, destinationChoices));
        basePrivate = current.latest.privateContext;
      }
      const next = {
        ...current, draft, basePrivate, destinationChoices, index: rest ? current.index + 1 : 0, conflicts: rest ? current.conflicts : [],
        destinationMerge: rest ? current.destinationMerge : null,
        message: rest ? null : 'Your choice is noted. Save to keep your changes.',
      };
      setEdit(next);
      editRef.current = next;
      if (!rest) setBase((previous) => ({ ...previous, ...current.latest }));
    } catch {
      const next = { ...current, conflicts: [], message: 'That change was already settled. Check your edits and save again.' };
      setEdit(next);
      editRef.current = next;
    }
  };

  /* ----------------------------- Home Collection ----------------------------- */

  const collectionEditing = edit?.section === 'collection';
  const collectionDraft = collectionEditing ? edit.draft : null;
  const collectionView = useMemo(() => {
    const source = collectionDraft ? homeCollectionView(collectionDraft) : null;
    return (source || [{ key: FRESH_PICKS, items: [] }, ...view.collection]).filter((bucket) => bucket.key !== FRESH_PICKS);
  }, [collectionDraft, view.collection]);
  const summary = collectionSummary(collectionView);
  const labelOf = (key) => collectionView.flatMap((bucket) => bucket.items).find((item) => item.key === key)?.displayLabel || 'Feature';
  const onMove = (key, bucket) => {
    const label = labelOf(key);
    const result = apply((current) => moveCollectionItem(current, key, bucket), 'collection');
    if (result.error) setCollectionNotice(result.error);
    else setAnnouncement(`${label} moved to ${LEVEL_TITLES[bucket]}. Save to keep it.`);
  };
  const onRemove = (key) => {
    const label = labelOf(key);
    const result = apply((current) => removeCollectionItem(current, key), 'collection');
    if (result.error) { setCollectionNotice(result.error); return; }
    setUndo({ key, label });
    setAnnouncement(`${label} removed from your Home Collection. Undo is available.`);
  };
  const onUndo = () => {
    if (!undo) return;
    const result = apply((current) => undoCollectionRemoval(current, undo.key), 'collection');
    if (result.error) setCollectionNotice(result.error);
    else setAnnouncement(`${undo.label} is back in your Home Collection.`);
    setUndo(null);
  };
  const openAdd = () => { if (!editRef.current) begin('collection'); setAddOpen(true); };
  // On a phone a large collection opens with Must Have showing and the other
  // levels folded, as in the approved design; the buyer's choice then stays.
  const collectionMemory = useRef({ collapsed: view.featureCount > 12 ? ['important', 'nice'] : [] });

  /* --------------------------------- render --------------------------------- */

  const editing = (section) => edit?.section === section;
  const otherEditing = (section) => Boolean(edit) && edit.section !== section;
  const startEdit = (section) => () => { if (!edit) { begin(section); focusSection(section); } };
  const conflict = edit?.conflicts?.length ? edit.conflicts[edit.index] : null;
  const p = view.personalization;
  const discoveryResume = unfinishedDiscovery ? discoveryHref(resumeScreen(base.discovery.draft?.progress), discoveryPath) : null;

  const editFooter = (section, label) => (
    <>
      {edit?.message && <div className="nd-save-blocked" role="alert"><p>{edit.message}</p>{edit.message === SAVE_MESSAGES[PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS] && discoveryResume && <NdButton variant="secondary" onClick={() => leave(discoveryResume)}>Continue Discovery</NdButton>}</div>}
      <EditActions onSave={save} onCancel={cancel} busy={edit?.busy} changed={changed} label={label} />
    </>
  );
  const savedNote = (section) => saved?.section === section && (
    <p className="nd-outcome nd-profile-saved" role="status">{saved.recovered ? 'Already saved. Match uses these preferences.' : 'Saved. Match now uses these preferences.'}</p>
  );

  if (conflict) {
    return (
      <NdRoot className="nd-profile">
        <ProfileMasthead homesHref={homesHref} searchLabel={searchLabel} />
        <main className="nd-main">
          <ConflictChoice conflict={conflict} index={edit.index} total={edit.conflicts.length} busy={false} onKeep={resolve} onBack={() => setEdit({ ...edit, conflicts: [], index: 0 })} copy={PROFILE_CONFLICT_COPY} />
        </main>
      </NdRoot>
    );
  }

  const locationBlock = (
    <section className="nd-review-section nd-profile-location-section" aria-labelledby="profile-location" data-editing={editing('location') ? 'true' : undefined}>
      <SectionHead id="profile-location" title="Location preferences" onEdit={otherEditing('location') ? null : startEdit('location')} editLabel="Edit location preferences" editing={editing('location')} />
      {editing('location') ? (
        <div className="nd-profile-editor">
          <NeighborhoodScreen draft={edit.draft} confirmed={base.confirmed} privateContext={base.privateContext} apply={applyFor('location')} placesRef={placesRef} withContext={hasNeighborhoodContext(view.location)} />
          {view.location.kept.length > 0 && <p className="nd-private-note">{`Also in your search, kept as they are: ${view.location.kept.join(', ')}.`}</p>}
          {hasNeighborhoodContext(view.location) && <p className="nd-helper">Neighborhood settings and nearby amenities describe what you’re looking for; they don’t change your Match.</p>}
          {editFooter('location', 'Save location')}
        </div>
      ) : <LocationSummary location={view.location} />}
      {savedNote('location')}
    </section>
  );

  return (
    <NdRoot className="nd-profile">
      <ProfileMasthead homesHref={homesHref} searchLabel={searchLabel} />
      <main className="nd-main nd-profile-main">
        <p className="nd-sr-only" aria-live="polite">{announcement}</p>
        {pageNotice && (
          <div className="nd-notice nd-profile-banner" data-tone="info" role="status">
            <p>{pageNotice}</p>
            <button type="button" className="nd-outline-button" onClick={() => setPageNotice(null)}>Dismiss</button>
          </div>
        )}
        {unfinishedDiscovery && (
          <div className="nd-notice nd-profile-banner" data-tone="info">
            <p><strong>You have a Home Discovery in progress.</strong> It stays private until you confirm it; your Home Profile shows only what you’ve confirmed.</p>
            <button type="button" className="nd-outline-button" onClick={() => leave(discoveryResume)}>Continue Discovery</button>
          </div>
        )}

        <div className="nd-profile-top" data-location-editing={editing('location') ? 'true' : undefined}>
          <section className="nd-profile-hero" aria-labelledby="profile-title">
            <p className="nd-profile-eyebrow">Your Home Profile</p>
            <h1 id="profile-title" className="nd-title nd-profile-title" ref={titleRef} tabIndex={-1}>{p.name}</h1>
            <p className="nd-lead nd-profile-description">{p.description}</p>
            {showReveal && (
              <div className="nd-notice nd-profile-reveal" data-tone="warm" role="status">
                <p><strong>Your choices are confirmed.</strong> Match now compares them with what’s known about each home you save. Choosing a feature doesn’t mean a home has it: until you or the listing confirm it, it stays Unknown, and Unknown never counts against a home.</p>
                <button type="button" className="nd-edit" onClick={() => setShowReveal(false)}>Dismiss</button>
              </div>
            )}
            <figure className="nd-profile-photo">
              <Image src={PROFILE_PHOTO.src} alt={PROFILE_PHOTO.alt} fill priority sizes="(min-width: 960px) 620px, 100vw" />
            </figure>
            <p className="nd-private-note nd-profile-caption">A little inspiration for your search. This home is not a listing.</p>
            <div className="nd-profile-actions">
              <NdButton onClick={() => leave(SAVE_A_HOME_HREF)} arrow>Save a home</NdButton>
              {/* With FLH_TOURING_EXPERIENCE on, touringVisits replaces this placeholder (below). */}
              {touringVisits == null && <span className="nd-profile-soon" aria-label="My touring guide: coming later">My touring guide <span>Coming later</span></span>}
            </div>
            {touringVisits != null && <ProfileVisitSection visits={touringVisits} />}
            {!p.fallback && (
              <details className="nd-profile-why">
                <summary>Why this name?</summary>
                <p>{`It comes from the features in your Home Collection, weighted by level: ${p.themes.map((theme) => `${theme.features.slice(0, 3).join(', ')}${theme.features.length > 3 ? '…' : ''}`).join('; ')}. It’s a description, not a score, and it never changes your Match.`}</p>
              </details>
            )}
            <p className="nd-profile-discovery">
              {view.isEmpty && !unfinishedDiscovery
                ? <>Not sure where to start? <button type="button" className="nd-button-text" onClick={() => leave(discoveryHref('basics', discoveryPath))}>Discover my preferences</button> — three short steps, at your own pace.</>
                : !unfinishedDiscovery && <>Want a fresh look? <button type="button" className="nd-button-text" onClick={() => leave(discoveryHref('basics', discoveryPath))}>Walk through Home Discovery again</button>. You can also edit any section right here.</>}
            </p>
          </section>
          {isDesktop && locationBlock}
        </div>

        <section className="nd-review-section" aria-labelledby="profile-essentials" data-editing={editing('essentials') ? 'true' : undefined}>
          <SectionHead id="profile-essentials" title="Search essentials" onEdit={otherEditing('essentials') ? null : startEdit('essentials')} editLabel="Edit search essentials" editing={editing('essentials')} />
          {editing('essentials') ? (
            <div className="nd-profile-editor">
              <SearchEssentialsFields draft={edit.draft} confirmed={base.confirmed} apply={applyFor('essentials')} withLevels />
              <p className="nd-helper">Leave a field blank and it creates no requirement.</p>
              {editFooter('essentials', 'Save essentials')}
            </div>
          ) : (
            <>
              <EssentialsSummary essentials={view.essentials} />
              {!view.essentialsSet && <p className="nd-review-empty">Nothing set yet — add a budget or size whenever you know it.</p>}
            </>
          )}
          {savedNote('essentials')}
        </section>

        {!isDesktop && locationBlock}

        <section id="profile-collection" tabIndex={-1} className="nd-review-section nd-profile-collection" data-editing={collectionEditing ? 'true' : undefined}>
          <HomeCollection
            view={collectionView}
            summary={summary}
            compact={!isDesktop}
            draggable={isDesktop && !otherEditing('collection')}
            onMove={onMove}
            onRemove={onRemove}
            onUndo={onUndo}
            undo={collectionEditing ? undo : null}
            announcement=""
            headingLevel={2}
            memory={collectionMemory}
            hint={collectionEditing ? 'Choose a feature to move or remove it. Nothing changes until you save.' : null}
            actions={!addOpen && !otherEditing('collection') && (
              <p className="nd-profile-add-open"><button type="button" className="nd-outline-button" onClick={openAdd}><span aria-hidden="true">+</span> Add feature</button></p>
            )}
          >
            {summary.total === 0 && !addOpen && <p className="nd-review-empty">Your Home Collection is empty. Add a feature you’d love, or let Home Discovery help.</p>}
            {addOpen && collectionEditing && (
              <AddFeatures
                draft={edit.draft}
                apply={(operation) => apply(operation, 'collection')}
                onClose={() => setAddOpen(false)}
                onOutcome={(text) => { setCollectionNotice(null); setAnnouncement(text); }}
              />
            )}
            {collectionNotice && <Notice tone="error" role="alert">{collectionNotice}</Notice>}
            {collectionEditing && (
              <div className="nd-profile-sticky" data-changed={changed ? 'true' : undefined}>
                {edit?.message && <div className="nd-save-blocked" role="alert"><p>{edit.message}</p></div>}
                <div className="nd-profile-sticky-row">
                  <span className="nd-profile-sticky-text">{changed ? 'Unsaved changes to your Home Collection' : 'No changes yet'}</span>
                  <NdButton variant="quiet" onClick={cancel} disabled={edit?.busy}>Cancel</NdButton>
                  <NdButton onClick={save} busy={edit?.busy} disabled={!changed}>Save collection</NdButton>
                </div>
              </div>
            )}
          </HomeCollection>
          {savedNote('collection')}
        </section>

        <SearchTeam team={team} role={role} />

        <section className="nd-review-section nd-profile-share" aria-labelledby="profile-share">
          <h2 id="profile-share" className="nd-sr-only">Sharing</h2>
          <span className="nd-profile-soon nd-profile-soon-outline" aria-label="Share my Home Profile: coming later">Share my Home Profile <span>Coming later</span></span>
          <p className="nd-private-note">When sharing arrives, you’ll choose exactly what to share. Your destinations, addresses and private notes are never included.</p>
        </section>
      </main>
    </NdRoot>
  );
}

function ProfileMasthead({ homesHref, searchLabel }) {
  return (
    <Masthead context="Home Profile">
      <nav className="nd-profile-nav" aria-label="Home Profile">
        {searchLabel && <span className="nd-masthead-context">{searchLabel}</span>}
        <span className="nd-masthead-context nd-profile-nav-current" aria-current="page">Home Profile</span>
        <a className="nd-profile-nav-link" href={homesHref}>My homes</a>
      </nav>
    </Masthead>
  );
}
