'use client';

import HomePhoto from '@/components/HomePhoto';

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Plus, Search, Archive as ArchiveIcon, ArrowUpRight, Car, ChevronDown,
  Heart, Home as HomeIcon, Undo2, Footprints, MessageCircle, Check, SlidersHorizontal, X, ChevronRight, MoreHorizontal,
  Pencil, LayoutPanelTop,
} from 'lucide-react';
import { CriteriaDisclosure, MatchSummary } from '@/components/ui';
import { useFeatureFlag, useSearchHub } from '@/components/FeatureFlags';
import ExploreFirstBanner from '@/components/ExploreFirstBanner';
import { useCommuteObserver, readCommuteResult, useCommuteCacheVersion } from '@/lib/useCommuteObserver';
import { evaluateDestinations } from '@/lib/personalDestinations';
import HomeModal from '@/components/HomeModal';
import PostTourModal from '@/components/PostTourModal';
import ArchiveConfirmModal from '@/components/ArchiveConfirmModal';
import Sheet from '@/components/Sheet';
import { FloorPlansAction, FloorPlansViewer } from '@/components/FloorPlans';
import HomeFiltersSheet from '@/components/HomeFiltersSheet';
import { useHomesWorkspace } from '@/components/HomesWorkspace';
import {
  EMPTY_FILTERS, SORT_MENU, activeFilterCount, activeFilterLabels, applyContenderFilters, currentUserWantsToTour,
  singleFilterCounts, sortContenders,
} from '@/lib/homesCollection';
import {
  EMPTY_HOME_FILTERS, SHOW_CONFIRMED, SHOW_POSSIBLE, applyHomeFilters, filterableCriteria, possibleMatchNote,
  readStoredHomeFilters, writeStoredHomeFilters,
} from '@/lib/homeFilters';
import { emptyHome, isArchivedStatus } from '@/lib/constants';
import { isLikelyListingUrl, findHomeByListingUrl } from '@/lib/listingUrl';
import { parseNum, fmtMoney, homeStyleSummary, computeMatch, matchColor, matchTint, selectHomeCardCriteria, criterionLabel } from '@/lib/matching';
import { homeCardSnapshot } from '@/lib/homeCardPresentation';
import { homeIdentity, homeVocabulary } from '@/lib/homePresentation';
import { formatHomePrice, formatLotSizeDisplay, homeNoteGroups } from '@/lib/homeDisplay';
import HomeNotesPreview from '@/components/HomeNotesPreview';
import { normalizeSearchIntent, searchIntentCapabilities } from '@/lib/searchIntent';
import { isNativeApp } from '@/lib/platform';
import { selectionHaptic } from '@/lib/haptics';
import { deriveFlhMoment } from '@/lib/flhMoments';
import { applyPostTourVerdict, archiveHome, hasToured, isFavoriteHome, restoreHome as restoreLifecycleHome } from '@/lib/lifecycle';
import SavedHomesFilters from '@/components/touring/SavedHomesFilters';
import TourStatusStrip, { beforeVisitHref } from '@/components/touring/TourStatusStrip';
import { usePersonalStateBroadcasts, useTourRecords } from '@/lib/tourRecordSync';
import {
  normalizeTouringView, reflectHref, reflectionEntry, REFLECTION_ENTRY_LABELS, REFLECTION_FAVORITES_EMPTY, tourStripState, touringCounts, touringViewHomes, touringViewHref, TOURING_EMPTY_STATES,
} from '@/lib/touringLifecycle';
import { createClient } from '@/lib/supabase/client';
import { deleteHome as deleteHomeQuery } from '@/lib/supabase/data';
import { refreshMyHomes } from '@/app/(app)/homes/actions';
import { recordConfirmedHomeSave, recordDeletedHome, withConfirmedSave, withConfirmedSaves } from '@/lib/confirmedHomeSaves';
import {
  deriveWantToTourState, hasSharedHomeChanges, saveHomePersonalAndShared, saveHomePersonalState,
} from '@/lib/supabase/collaboration';

const RETURN_MODES = new Set(['tour', 'favorites', 'archive']);
export function overlayHref(homeId, mode) {
  return `/homes/${encodeURIComponent(homeId)}${RETURN_MODES.has(mode) ? `?from=${mode}` : ''}`;
}

/* -------------------------------- confirm modal -------------------------------- */

function ConfirmModal({ title, body, cancelLabel = 'Cancel', confirmLabel, confirmTone = 'danger', onCancel, onConfirm }) {
  return (
    <Sheet open size="compact" title={title} onClose={onCancel}>
      <p style={{ fontSize: 13.5, color: 'var(--ink-soft)', lineHeight: 1.55, margin: '0 0 20px' }}>{body}</p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        <button className="hh-btn hh-btn-ghost" onClick={onCancel}>{cancelLabel}</button>
        <button
          className="hh-btn"
          style={confirmTone === 'danger' ? { background: 'var(--look-negative, var(--brick))', borderColor: 'var(--look-negative, var(--brick))' } : undefined}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------------- card view --------------------------------- */

// Long commute-route labels and pending/failed routes keep an honest status;
// a resolved route reads "Mom 14 min" (label, then the time).
// One place on the card: the drive and, for a place with a limit, whether it
// is met. Unknown stays a quiet note, never a miss (Package 6).
function commuteRouteParts(destination, state) {
  const name = destination.label;
  if (state.status === 'ok') {
    const limit = destination.maxDriveMinutes;
    if (limit == null) return { name, value: `${state.minutes} min` };
    const met = state.minutes <= limit;
    return { name, value: `${state.minutes} min`, tone: met ? 'met' : 'missed', limitText: met ? `≤ ${limit}` : `over ${limit}` };
  }
  if (state.status === 'loading') return { name, value: 'Calculating…', quiet: true };
  if (state.status === 'home_unestablished') return { name, value: 'Address not confirmed', quiet: true };
  if (state.status === 'destination_invalid') return { name, value: 'Check the address', quiet: true };
  if (state.status === 'destination_ambiguous') return { name, value: 'Add a city or ZIP', quiet: true };
  if (['unavailable', 'no_route', 'home_unavailable', 'destination_unavailable', 'home_invalid', 'home_ambiguous'].includes(state.status)) return { name, value: 'Not available', quiet: true };
  return { name, value: null };
}

// My Homes card (approved Phase 1 design), shared by Homes, Want to Tour and
// Archive: identity → photo → price/specs → Match → property facts → commute →
// actions. Every value comes from the same helpers as before (computeMatch,
// selectHomeCardCriteria, homeCardSnapshot, evaluateDestinations); only the
// presentation changed.
function HomeCard({ home, priorities, commuteDestinations, mode, filterResult = null, onEdit, onOpen, onArchiveRequest, onWantToTour, onOpenPostTour, onRemoveFromTour, onRestore, onRequestDelete, floorPlans = null, tourStrip = null }) {
  const guidedPriorities = useFeatureFlag('guidedPriorities');
  const hub = useSearchHub();
  const exploringFirst = useFeatureFlag('exploringFirst');
  const styleSummary = homeStyleSummary(home);
  const showPhoto = Boolean(home.photoUrl);
  const identity = homeIdentity(home, priorities);
  const vocabulary = homeVocabulary(priorities);
  // The home overlay over My Homes. From Want to Tour / Favorites / Archive,
  // Close returns to that page.
  const homeHref = overlayHref(home.id, mode);
  // Normalize lifecycle presentation without touching stored data: any status that
  // isn't 'Want to Tour' or 'Toured' is treated as pre-tour, whether it's the current
  // 'Saved' value or a legacy string like 'Considering' left over from before this
  // lifecycle existed (see rowToHome's 'Considering' fallback in supabase/data.js).
  const toured = hasToured(home);
  const isPreTour = !toured && home.status !== 'Want to Tour';
  const onTourList = !toured && home.status === 'Want to Tour';
  const wantToTourState = home.isCollaborative
    ? deriveWantToTourState(home, home.coBuyerWantsToTour ? [{ status: 'Want to Tour' }] : [])
    : null;
  const moment = deriveFlhMoment(home);
  // Reflections (D2): one link to the reflection replaces the legacy take.
  const entry = tourStrip?.reflections ? reflectionEntry(home, tourStrip.record) : null;
  const reflectionLink = entry ? { href: reflectHref(home.id, { edit: entry === 'edit' }), label: REFLECTION_ENTRY_LABELS[entry] } : null;

  const { setRef: commuteRef, getState: getCommuteState } = useCommuteObserver(home, commuteDestinations);
  const commuteEvaluation = evaluateDestinations(commuteDestinations, getCommuteState);
  const match = computeMatch(home, priorities, commuteEvaluation);
  const cardCriteria = selectHomeCardCriteria(match);
  const { showsPurchaseFinancials } = searchIntentCapabilities(priorities.searchType);

  // Core property specifications — beds/baths/sqft/lot only, on the line under
  // the price. Garage lives in the property facts below.
  const factLine = [
    home.beds && `${home.beds} bd`,
    home.baths && `${home.baths} ba`,
    home.sqft && `${parseNum(home.sqft)?.toLocaleString()} sq ft`,
    home.lotSize && formatLotSizeDisplay(home.lotSize),
  ].filter(Boolean);

  // Descriptive shared facts ("what this home has"). homeCardSnapshot drops a
  // fact with no saved value (or an Unknown one) rather than inventing it.
  const propertyFacts = homeCardSnapshot(home, styleSummary);
  // Shared Notes / Pros / Cons: "Notes (n) · Pros (n) · Cons (n)", one entry per
  // written line (never split on commas), each previewed on hover, tap or focus.
  // Nothing renders when none is written.
  const notesPreview = <HomeNotesPreview home={home} href={`${homeHref}${homeHref.includes('?') ? '&' : '?'}section=tour`} onOpen={onOpen} address={identity.accessible} />;
  const hasNotes = homeNoteGroups(home).length > 0;
  const floorPlansAction = floorPlans && <FloorPlansAction count={floorPlans.countFor(home)} canEdit={floorPlans.canEdit} address={identity.accessible} onOpen={() => floorPlans.open(home)} />;
  const { mustHaves, criteriaSummary } = cardCriteria;
  const coBuyerActivity = home.coBuyerWantsToTour ? 'Co-buyer wants to tour' : home.coBuyerFavorited ? 'Co-buyer favorited' : null;
  const price = formatHomePrice(home.price, priorities.searchType);
  const monthly = showsPurchaseFinancials && home.estMonthly ? `${fmtMoney(home.estMonthly)}/mo est.` : null;

  const [nativeActionsOpen, setNativeActionsOpen] = useState(false);
  const closeNativeActions = () => setNativeActionsOpen(false);
  const nativeLocation = [identity.option, identity.supporting, price].filter(Boolean).join(' · ');
  const nativeFacts = [
    home.beds && `${home.beds} ${String(home.beds) === '1' ? 'bed' : 'beds'}`,
    home.baths && `${home.baths} ${String(home.baths) === '1' ? 'bath' : 'baths'}`,
    home.sqft && parseNum(home.sqft) && `${parseNum(home.sqft).toLocaleString()} sqft`,
  ].filter(Boolean);

  return (
    <article className={`hh-home-card ${mode === 'archive' ? 'is-archived' : ''} ${mode === 'homes' ? 'is-contender' : ''} ${mode === 'tour' ? 'is-tour' : ''}`} ref={commuteRef}>
      <div className="hh-home-card-surface">
        <header className="hh-card-identity">
          <Link href={homeHref} scroll={false} onClick={onOpen} className="hh-home-identity-link">
            <h2 className="hh-address">{identity.primary}</h2>
            {identity.option && <p className="hh-card-option">{identity.option}</p>}
            {identity.supporting && <p className="hh-card-locality">{identity.supporting}</p>}
          </Link>
        </header>

        <div className={`hh-home-card-photo ${showPhoto ? '' : 'is-empty'}`}>
          <Link href={homeHref} scroll={false} onClick={onOpen} className="hh-home-card-photo-link" aria-label={`Open ${identity.accessible} details`} tabIndex={-1}>
            {showPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <HomePhoto src={home.photoUrl} alt={`${identity.accessible} ${vocabulary.singularLower} photo`} />
            ) : (
              <div className="hh-home-card-photo-fallback">
                <HomeIcon size={34} color="rgba(var(--look-rgb-forest, 46,38,33),0.22)" strokeWidth={1.5} aria-hidden="true" />
                <span>No photo yet</span>
              </div>
            )}
            {/* On Homes the Want to Tour button carries this state; the other views keep the tag. */}
            {onTourList && mode !== 'homes' && <span className="hh-card-status">WANT TO TOUR</span>}
            {moment && !coBuyerActivity && (
              <span className="hh-flh-moment" aria-label={moment.hasEyes ? `${moment.label}. Shared home signal.` : `${moment.label}.`}>
                {moment.hasEyes && <span aria-hidden="true">👀 </span>}{moment.label}
              </span>
            )}
            {home.suggestedBy && <span className="hh-image-provenance">Suggested by {home.suggestedBy}</span>}
            {coBuyerActivity && <span className="hh-cobuyer-activity">{coBuyerActivity}</span>}
          </Link>
        </div>

        {/* Native My Homes (iPhone shell only; display:none elsewhere): the same
            identity, price, personal Match and key facts as the full card, in a
            compact summary. Every card action stays one tap away in a sheet. */}
        {mode === 'homes' && (
          <div className="hh-native-card-summary">
            <Link href={homeHref} scroll={false} onClick={onOpen} className="hh-native-card-link" aria-label={`${identity.accessible}${match?.pct != null ? `, ${match.pct}% Match` : ''}${price ? `, ${price}` : ''}. Open details`}>
              <span className="hh-native-card-title-row">
                <span className="hh-native-card-address">{identity.primary}</span>
                {match?.pct != null && <span className="hh-native-card-match">{match.pct}% Match</span>}
              </span>
              <span className="hh-native-card-meta">{nativeLocation}{!price && <>{nativeLocation ? ' · ' : ''}<em>Price not added</em></>}</span>
              <span className="hh-native-card-facts-row">
                <span className="hh-native-card-facts">{nativeFacts.length ? nativeFacts.join(' · ') : (match ? '' : 'No Match yet')}</span>
                <ChevronRight size={18} aria-hidden="true" />
              </span>
              {tourStrip
                ? tourStrip.state !== 'standard' && <TourStatusStrip compact state={tourStrip.state} home={home} record={tourStrip.record} reflections={tourStrip.reflections} />
                : onTourList && <span className="hh-native-card-tag"><Check size={12} strokeWidth={2.6} aria-hidden="true" /> Want to Tour</span>}
              {filterResult?.status === 'possible' && <span className="hh-native-card-tag is-quiet">Possible match</span>}
            </Link>
            <button type="button" className="hh-native-card-more" onClick={() => setNativeActionsOpen(true)} aria-haspopup="dialog" aria-label={`Actions for ${identity.accessible}`}>
              <MoreHorizontal size={20} aria-hidden="true" />
            </button>
            <Sheet open={nativeActionsOpen} onClose={closeNativeActions} title={identity.primary} size="compact" className="hh-native-card-actions">
              <ul className="hh-native-context-links" role="list">
                {tourStrip && (tourStrip.state === 'want' || tourStrip.state === 'started') && <li><Link href={beforeVisitHref(home.id)} onClick={closeNativeActions}><Footprints size={18} aria-hidden="true" /><span>{tourStrip.state === 'started' ? 'Touring today · Worth a closer look' : 'Get ready for your visit'}</span></Link></li>}
                {isPreTour && <li><button type="button" onClick={() => { selectionHaptic(); onWantToTour(home); closeNativeActions(); }}><Footprints size={18} aria-hidden="true" /><span>Want to Tour</span></button></li>}
                {onTourList && <li><button type="button" aria-label="Remove from Want to Tour" onClick={() => { selectionHaptic(); onRemoveFromTour(home); closeNativeActions(); }}><Check size={18} aria-hidden="true" /><span>On your tour list · Remove</span></button></li>}
                {reflectionLink
                  ? <li><Link href={reflectionLink.href} onClick={closeNativeActions}><MessageCircle size={18} aria-hidden="true" /><span>{reflectionLink.label}</span></Link></li>
                  : toured && onOpenPostTour && <li><button type="button" onClick={() => { closeNativeActions(); onOpenPostTour(home); }}><MessageCircle size={18} aria-hidden="true" /><span>Edit my thoughts</span></button></li>}
                {home.listingUrl && <li><a href={home.listingUrl} target="_blank" rel="noreferrer" onClick={closeNativeActions}><ArrowUpRight size={18} aria-hidden="true" /><span>Original listing</span></a></li>}
                {floorPlans && <li><button type="button" onClick={() => { closeNativeActions(); floorPlans.open(home); }}><LayoutPanelTop size={18} aria-hidden="true" /><span>Floor plans</span></button></li>}
                <li><button type="button" onClick={() => { closeNativeActions(); onEdit(home); }}><Pencil size={18} aria-hidden="true" /><span>Edit</span></button></li>
                <li><button type="button" onClick={() => { closeNativeActions(); onArchiveRequest(home); }}><ArchiveIcon size={18} aria-hidden="true" /><span>Archive</span></button></li>
              </ul>
            </Sheet>
          </div>
        )}

        <div className="hh-home-card-body">
          <hr className="hh-card-divider" />

          <div className="hh-card-pricing">
            <p className="hh-card-price-row">
              <span className={`hh-card-price${price ? '' : ' is-missing'}`}>{price || 'Price not added'}</span>
              {monthly && <span className="hh-card-monthly">{monthly}</span>}
            </p>
            {factLine.length > 0 && <p className="hh-card-factline">{factLine.join(' · ')}</p>}
          </div>

          {/* Filter My Homes: why a shown home is only a possible match. */}
          {filterResult?.status === 'possible' && (
            <p className="hh-card-filter-note"><span>Possible match</span> {possibleMatchNote(filterResult)}</p>
          )}

          {/* On an archived Home, why it was set aside is more decision-relevant than
              whether it had an 89% Match — so this leads, and the Match panel right
              below picks up the .is-secondary treatment instead of its usual weight. */}
          {mode === 'archive' && (
            <div className="hh-archive-reason">
              <span>Why you archived it</span>
              <p>{home.rejectionReason || 'No reason saved yet.'}</p>
            </div>
          )}

          {match ? (
            <section className={`hh-match-panel${mode === 'archive' ? ' is-secondary' : ''}`} style={{ background: matchTint(match.pct), borderLeftColor: matchColor(match.pct) }} aria-label="Match">
              <MatchSummary match={match} />
              {mustHaves.length > 0 && (
                <ul className="hh-must-summary" aria-label="Must Haves">
                  {mustHaves.map((item) => {
                    const neutral = item.evaluated && item.met === null;
                    const tone = !item.evaluated ? 'is-unknown' : neutral ? 'is-neutral' : item.met ? 'is-positive' : 'is-negative';
                    return (
                      <li className={tone} key={item.key}>
                        <span className="hh-must-symbol" aria-hidden="true">{!item.evaluated ? '?' : neutral ? '—' : item.met ? '✓' : '✕'}</span>
                        {criterionLabel(item)}
                        <span className="sr-only">{!item.evaluated ? ' (unknown)' : neutral ? ' (neutral)' : item.met ? ' (met)' : ' (missing)'}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {criteriaSummary?.total > 0 && (
                <div className="hh-match-summary-line">
                  <CriteriaDisclosure symbol="✓" tone="positive" heading="Matches" items={criteriaSummary.matches} label={`${criteriaSummary.matches.length} match`} />
                  <span className="hh-match-summary-sep" aria-hidden="true">·</span>
                  <CriteriaDisclosure symbol="✕" tone="negative" heading="Doesn’t match" items={criteriaSummary.mismatches} label={`${criteriaSummary.mismatches.length} don’t match`} />
                  <span className="hh-match-summary-sep" aria-hidden="true">·</span>
                  <CriteriaDisclosure symbol="?" tone="unknown" heading="Still unknown" items={criteriaSummary.unknown} label={`${criteriaSummary.unknown.length} unknown`} />
                </div>
              )}
            </section>
          ) : !exploringFirst && (
            // After Explore First one banner above the homes says this instead.
            guidedPriorities
              // Milestone 2 (FLH_ONBOARDING_V3): nothing chosen yet is not a poor fit —
              // no number, just the way in. Flag off: the line is unchanged.
              ? <p className="hh-match-empty">No Match yet—it starts once you tell FLH what matters. {hub.isHomeProfile ? <Link href={hub.href}>Set your priorities</Link> : <Link href="/search/explore">Explore My Priorities</Link>}</p>
              : <p className="hh-match-empty">Set your priorities in <em>{hub.name}</em> to see a match score.</p>
          )}

          {propertyFacts.length > 0 && (
            <dl className="hh-property-facts">
              {propertyFacts.map(({ label, value }) => (
                <div className="hh-property-fact" key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}

          {commuteDestinations.length > 0 && (
            <>
              <hr className="hh-card-divider" />
              {/* Every saved place, in the participant's stored order — never only the
                  first. A pending or failed route keeps its row with an honest status. */}
              <div className="hh-card-commute">
                <div className="hh-card-commute-label"><Car size={13} aria-hidden="true" /> {hub.driveTimes}</div>
                <ul className="hh-card-commute-routes">
                  {commuteDestinations.map((d) => {
                    const { name, value, quiet, tone, limitText } = commuteRouteParts(d, getCommuteState(d));
                    return (
                      <li className="hh-card-commute-route" key={d.id}>
                        <span>{name}</span>{value && <> <strong className={quiet ? 'is-quiet' : undefined}>{value}</strong></>}
                        {limitText && <> <small className={`is-${tone}`}>{limitText}</small></>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </>
          )}

          {/* Floor Plans off (the default): the Notes / Pros / Cons previews alone.
              On: previews on the left, the quiet Floor Plans action on the right. */}
          {floorPlans ? (
            (hasNotes || floorPlansAction) && (
              <div className="hh-card-notes-row">
                {hasNotes ? notesPreview : <span aria-hidden="true" />}
                {floorPlansAction}
              </div>
            )
          ) : notesPreview}

          {tourStrip && <TourStatusStrip state={tourStrip.state} home={home} record={tourStrip.record} reflections={tourStrip.reflections} />}

          {mode === 'tour' && wantToTourState?.wantToTourLabel && (
            <div className="hh-lifecycle-status">
              <Footprints size={12} color="var(--moss)" aria-hidden="true" /> {wantToTourState.wantToTourLabel}
            </div>
          )}

          {/* Reflections on (D2): the legacy take is retired here; the card
              links to the reflection instead and never opens PostTourModal. */}
          {reflectionLink && (
            <Link href={reflectionLink.href} className="hh-btn hh-btn-ghost hh-card-tour-action is-quiet">
              <MessageCircle size={13} aria-hidden="true" /> {reflectionLink.label}
            </Link>
          )}
          {!tourStrip?.reflections && onOpenPostTour && onTourList && mode !== 'homes' && (
            <button type="button" className="hh-btn hh-card-tour-action" onClick={() => onOpenPostTour(home)}>
              <MessageCircle size={13} aria-hidden="true" /> I toured this home
            </button>
          )}
          {!tourStrip?.reflections && onOpenPostTour && toured && (
            <button type="button" className="hh-btn hh-btn-ghost hh-card-tour-action is-quiet" onClick={() => onOpenPostTour(home)}>
              <MessageCircle size={13} aria-hidden="true" /> Edit my thoughts
            </button>
          )}

          <div className="hh-home-card-actions">
            <div className="hh-card-secondary-actions">
              {home.listingUrl && (
                <a href={home.listingUrl} target="_blank" rel="noreferrer" className="hh-card-text-action" aria-label="Listing (opens the original listing in a new tab)">
                  Listing <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              )}
              {mode !== 'archive' && (
                <button type="button" className="hh-card-text-action" onClick={() => onArchiveRequest(home)}>Archive</button>
              )}
              <button type="button" className="hh-card-text-action" onClick={() => onEdit(home)}>Edit</button>
              {mode === 'tour' && onTourList && (
                <button type="button" className="hh-card-text-action" onClick={() => onRemoveFromTour(home)} aria-label="Remove from Want to Tour">Remove mine</button>
              )}
              {mode === 'archive' && (
                <button type="button" className="hh-card-text-action is-danger" onClick={() => onRequestDelete(home)}>Delete permanently</button>
              )}
            </div>

            {isPreTour && mode !== 'archive' && (
              <button type="button" className="hh-btn hh-card-primary-action" aria-pressed="false" onClick={() => onWantToTour(home)}>
                Want to Tour
              </button>
            )}
            {onTourList && mode === 'homes' && (
              <button type="button" className="hh-btn hh-card-primary-action is-selected" aria-pressed="true" aria-label="Want to Tour, on your tour list. Remove from Want to Tour" onClick={() => onRemoveFromTour(home)}>
                <Check size={13} strokeWidth={2.6} aria-hidden="true" /> Want to Tour
              </button>
            )}
            {mode === 'archive' && (
              <button type="button" className="hh-btn hh-card-primary-action" onClick={() => onRestore(home)}><Undo2 size={13} aria-hidden="true" /> Restore</button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function CardGrid({ homes, priorities, commuteDestinations, mode, filterResults = null, onEdit, onOpen, onArchiveRequest, onWantToTour, onOpenPostTour, onRemoveFromTour, onRestore, onRequestDelete, floorPlans = null, tourRecords = null, reflections = false }) {
  return (
    <div className="hh-homes-grid">
      {homes.map((h) => (
        <HomeCard
          key={h.id} home={h} priorities={priorities} commuteDestinations={commuteDestinations} mode={mode} filterResult={filterResults?.get(h.id) || null} onEdit={onEdit} onOpen={onOpen} onArchiveRequest={onArchiveRequest}
          onWantToTour={onWantToTour} onOpenPostTour={onOpenPostTour} onRemoveFromTour={onRemoveFromTour}
          onRestore={onRestore} onRequestDelete={onRequestDelete} floorPlans={floorPlans}
          tourStrip={tourRecords ? { state: tourStripState(h, tourRecords[h.id]), record: tourRecords[h.id] || null, reflections } : null}
        />
      ))}
    </div>
  );
}

function EmptyLifecycleState({ icon: Icon, title, body, children }) {
  return (
    <div className="hh-lifecycle-empty hh-corner">
      <div className="hh-lifecycle-empty-icon"><Icon size={22} strokeWidth={1.7} /></div>
      <p className="hh-serif">{title}</p>
      <span>{body}</span>
      {children && <div className="hh-lifecycle-empty-action">{children}</div>}
    </div>
  );
}

/* ---------------------------------- board ---------------------------------- */

// touring (FLH_TOURING_EXPERIENCE, eligible Home to Buy participants only):
// { records } — the caller's own tour records by home id. null (the default,
// and always with the flag off) leaves the board exactly as it was.
const NEEDS_MATCH = ['match90', 'noMustMissing', 'matchDesc', 'matchAsc'];

export default function HomesBoard({ mode, userId, searchId, initialHomes, initialPriorities, initialCommuteDestinations = [], sharedFactAwareness, isCollaborative = false, collaborationSlot = null, floorPlans = null, touring = null, placesInMatch = true }) {
  const router = useRouter();
  const hub = useSearchHub();
  const exploringFirst = useFeatureFlag('exploringFirst');
  const searchParams = useSearchParams();
  // The Touring Experience: Saved Homes views (personal), on My Homes only.
  const touringBoard = Boolean(touring) && mode === 'homes';
  const requestedView = normalizeTouringView(searchParams.get('view'));
  const [touringView, setTouringView] = useState(requestedView);
  useEffect(() => { setTouringView(requestedView); }, [requestedView]);
  const pathname = usePathname();
  const changeTouringView = useCallback((next) => {
    setTouringView(next);
    // Keep the path and any other parameters; only ?view changes.
    const params = new URLSearchParams(searchParams.toString());
    const viewParam = new URL(touringViewHref(next), 'http://x').searchParams.get('view');
    if (viewParam) params.set('view', viewParam); else params.delete('view');
    const query = params.toString();
    router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false });
  }, [router, pathname, searchParams]);
  // Under My Homes' layout the board shares one copy of the homes with the
  // home overlay (HomesWorkspace); Want to Tour / Favorites / Archive keep
  // their own.
  const workspace = useHomesWorkspace();
  // A cached or prefetched page can carry homes read before this tab's last
  // saves; those saves are put back over it (src/lib/confirmedHomeSaves.js).
  const [localHomes, setLocalHomes] = useState(() => withConfirmedSaves(userId, initialHomes));
  const homes = workspace?.homes ?? localHomes;
  // The caller's own tour records, kept current after Back / Forward and
  // across this browser's tabs (src/lib/tourRecordSync.js).
  const tourHomeIds = useMemo(() => homes.map((home) => home.id), [homes]);
  const liveTourRecords = useTourRecords(touringBoard ? touring : null, userId, searchId, tourHomeIds);
  const tourRecords = touringBoard ? (liveTourRecords || {}) : null;
  const setHomes = workspace?.setHomes ?? setLocalHomes;
  // Reflections (D2, FLH_TOUR_REFLECTIONS with touring): the legacy take is
  // retired for this participant — no PostTourModal, no applyPostTourVerdict.
  const reflectionsOn = touringBoard && Boolean(touring?.reflections);
  // A reflection, answer or archive in another tab of this browser: its row is
  // put over this copy only if newer (confirmedHomeSaves orders by updated_at).
  usePersonalStateBroadcasts(reflectionsOn, userId, searchId, (saved) => {
    recordConfirmedHomeSave(userId, saved);
    setHomes((current) => current.map((home) => (home.id === saved.id ? (withConfirmedSave(userId, home) || home) : home)));
  });
  // Always render from the latest server-authorized criteria. Keeping the first
  // prop in state made unknown counts and Match summaries survive router refreshes.
  const priorities = initialPriorities;
  const vocabulary = homeVocabulary(initialPriorities);
  const [query, setQuery] = useState('');
  const [nativeSearchOpen, setNativeSearchOpen] = useState(false);
  const nativeSearchButton = useRef(null);
  const nativeSearchInput = useRef(null);
  // Add a Home never restored focus for a new home; the native Add buttons
  // remember themselves so closing the sheet returns focus there.
  const nativeAddOpener = useRef(null);
  const openNativeAdd = (event) => { nativeAddOpener.current = event.currentTarget; openHomeModal(emptyHome()); };
  const closeHomeModal = () => {
    setModalHome(null);
    const opener = nativeAddOpener.current;
    nativeAddOpener.current = null;
    if (opener) requestAnimationFrame(() => { if (opener.isConnected) opener.focus(); });
  };
  const [matchHelpOpen, setMatchHelpOpen] = useState(false);
  // The iPhone shell at phone width: My Homes' Filter sheet then also carries
  // Sort and the quick filters (the toolbar that holds them is hidden there).
  const [compactNative, setCompactNative] = useState(false);
  useEffect(() => {
    if (!isNativeApp() || typeof window === 'undefined' || !window.matchMedia) return undefined;
    const query = window.matchMedia('(max-width: 700px)');
    const update = () => setCompactNative(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  // Filters combine (AND). Each one keeps its existing meaning; see homesCollection.
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sortBy, setSortBy] = useState('newest');
  // Filter My Homes (src/lib/homeFilters.js): temporary, read-only narrowing of
  // the active saved homes. Remembered for this browser session only.
  const [homeFilters, setHomeFilters] = useState(EMPTY_HOME_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The search whose filters are loaded. Switching search keeps this board
  // mounted, so each search restores its own filters rather than inheriting.
  const filtersRestoredFor = useRef(null);
  useEffect(() => {
    if (mode !== 'homes') return;
    if (filtersRestoredFor.current !== searchId) {
      filtersRestoredFor.current = searchId;
      const stored = readStoredHomeFilters(typeof window === 'undefined' ? null : window.sessionStorage, searchId);
      setHomeFilters(stored);
      return;
    }
    writeStoredHomeFilters(window.sessionStorage, searchId, homeFilters);
  }, [mode, searchId, homeFilters]);
  const [modalHome, setModalHome] = useState(null);
  // Carries the "this particular modal open should auto-run Find" intent
  // separately from modalHome itself, set at the same moment as the home
  // being opened (see openHomeModal below) rather than derived from the URL
  // at render time — the query param only exists to trigger the open once;
  // it must not be able to un-set this after router.replace clears it.
  const [modalAutoFind, setModalAutoFind] = useState(false);
  // Issue #162: every open is its own Add / Edit session. A second open while
  // one is showing (a new share arriving) starts clean instead of reusing the
  // earlier draft, its lookups and its pending answers.
  const [modalSession, setModalSession] = useState(0);
  const [postTourTarget, setPostTourTarget] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [retrySave, setRetrySave] = useState(null);
  const mutationVersions = useRef(new Map());
  const mutationQueues = useRef(new Map());
  const confirmedHomes = useRef(null);
  if (confirmedHomes.current === null) confirmedHomes.current = new Map(withConfirmedSaves(userId, initialHomes).map((home) => [home.id, home]));
  const autoOpenedRef = useRef(false);
  // Floor Plans (null unless the server-side flag is on): counts from the
  // server, kept current by the viewer; null counts mean "unknown".
  const [floorPlanCounts, setFloorPlanCounts] = useState(floorPlans?.counts ?? null);
  useEffect(() => { setFloorPlanCounts(floorPlans?.counts ?? null); }, [floorPlans?.counts]);
  const [floorPlanHome, setFloorPlanHome] = useState(null);
  const floorPlanCards = useMemo(() => floorPlans && {
    canEdit: Boolean(floorPlans.canEdit),
    countFor: (home) => (floorPlanCounts ? floorPlanCounts[home.id] ?? 0 : null),
    open: setFloorPlanHome,
  }, [floorPlans, floorPlanCounts]);
  const floorPlanViewer = floorPlans && floorPlanHome && (
    <FloorPlansViewer
      key={floorPlanHome.id}
      homeId={floorPlanHome.id}
      address={homeIdentity(floorPlanHome, initialPriorities).accessible}
      onClose={() => setFloorPlanHome(null)}
      onCountChange={(count) => setFloorPlanCounts((current) => (current ? { ...current, [floorPlanHome.id]: count } : current))}
    />
  );

  // The guard prevents concurrent effects / duplicate native events from
  // opening intake twice, but it must not outlive the consumed query. Without
  // this reset, a second Share Extension handoff while HomesBoard remained
  // mounted was silently ignored after the first handoff cleared the URL.
  useEffect(() => {
    const hasAutoOpenRequest = searchParams.get('add') === '1'
      || searchParams.get('home') !== null
      || searchParams.has('url');
    if (!hasAutoOpenRequest) autoOpenedRef.current = false;
  }, [searchParams]);

  // Single entry point for opening Add/Edit Home — every caller states its
  // own autoFind intent explicitly (defaulting off) instead of any of them
  // reading shared, possibly-stale state, so a later, unrelated open can
  // never accidentally inherit a previous open's auto-find intent.
  const openHomeModal = useCallback((home, { autoFind = false } = {}) => {
    setModalAutoFind(autoFind);
    setModalSession((session) => session + 1);
    setModalHome(home);
  }, []);

  useEffect(() => {
    if (mode === 'homes' && !autoOpenedRef.current && searchParams.get('add') === '1') {
      autoOpenedRef.current = true;
      openHomeModal(emptyHome());
      router.replace('/homes');
    }
  }, [mode, searchParams, router, openHomeModal]);

  useEffect(() => {
    const requestedId = searchParams.get('home');
    if (mode !== 'homes' || !requestedId || autoOpenedRef.current) return;
    const requestedHome = homes.find((home) => String(home.id) === requestedId);
    if (!requestedHome) return;
    autoOpenedRef.current = true;
    // Older links (/homes?home=<id>) open the home overlay.
    router.replace(`/homes/${encodeURIComponent(requestedHome.id)}`, { scroll: false });
  }, [mode, searchParams, router, homes]);

  // Share intake contract: /homes?url=<listing URL> opens Add Home pre-filled
  // and auto-looked-up, exactly as if the URL had been pasted into the
  // existing Find-a-home bar by hand — see HomeModal's autoFindOnMount. This
  // is the landing point a future native iOS Share Extension would send a
  // shared listing link to (see docs/share-intake-contract.md); nothing
  // about Share Extensions/Universal Links is implemented here, just this
  // already-web-safe entry point.
  //
  // The autoFind intent is captured into modalAutoFind right here, at the
  // moment the param is consumed — not re-derived from searchParams later —
  // so router.replace clearing the URL immediately afterward can't turn it
  // back off. autoOpenedRef still guarantees this whole effect, URL param
  // included, only ever fires once.
  useEffect(() => {
    const rawUrl = searchParams.get('url');
    if (mode !== 'homes' || rawUrl === null || autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    if (isNativeApp()) console.info('[FLH Native QA] share intake received');

    // An already-saved home with this exact listing URL wins over creating
    // another — "the user should add the home once." Anything less certain
    // than an exact URL match (a different query string, a re-shortened
    // link) is left alone rather than guessing two listings are the same
    // property.
    const existing = findHomeByListingUrl(homes, rawUrl);
    if (existing) {
      if (isNativeApp()) console.info('[FLH Native QA] share intake matched existing home');
      router.replace(`/homes/${encodeURIComponent(existing.id)}`);
      return;
    }

    // Empty (`?url=`) or not a real http(s) URL (malformed, an unsupported
    // scheme, plain garbage text) never gets treated as a shared link — that
    // would either fabricate identity from noise or run handleFind's plain-
    // text/address fallback on a value the user never actually typed. Either
    // way the existing Add Home flow still opens, ready for manual entry.
    const validUrl = isLikelyListingUrl(rawUrl);
    if (isNativeApp()) console.info(`[FLH Native QA] share intake ${validUrl ? 'starting import' : 'using manual entry'}`);
    openHomeModal(validUrl ? { ...emptyHome(), listingUrl: rawUrl.trim() } : emptyHome(), { autoFind: validUrl });
    router.replace('/homes');
  }, [mode, searchParams, router, homes, openHomeModal]);

  const saveHome = useCallback(async (home, { shared = true, optimistic = false, keepModalOpen = false } = {}) => {
    const supabase = createClient();
    const previous = homes.find((candidate) => candidate.id === home.id);
    const version = (mutationVersions.current.get(home.id) || 0) + 1;
    mutationVersions.current.set(home.id, version);
    if (optimistic) setHomes((current) => current.map((candidate) => candidate.id === home.id ? home : candidate));
    let saved;
    try {
      const write = () => shared
        ? saveHomePersonalAndShared(supabase, home, userId, searchId)
        : saveHomePersonalState(supabase, home, userId, searchId);
      const pending = (mutationQueues.current.get(home.id) || Promise.resolve()).then(write, write);
      mutationQueues.current.set(home.id, pending.catch(() => {}));
      saved = await pending;
    } catch (err) {
      // Previously uncaught: any Supabase error here (a missing column from a
      // migration that hasn't been applied yet, a network hiccup, etc.) threw
      // straight past setModalHome(null) below, leaving Edit Home permanently
      // stuck open with no explanation and Cancel as the only way out. Now it's
      // logged, surfaced here (visible once the modal closes), and re-thrown so
      // HomeModal's own catch can show it immediately, right where the user is
      // looking, without losing anything they'd entered.
      console.error('saveHome failed', err);
      // If the shared `homes` row was already persisted before this failure
      // (see saveHomePersonalAndShared), adopt its id so a retry updates that
      // row instead of inserting a duplicate for what was a brand-new home.
      const recoveredHome = err?.partialHomeId && !home.id ? { ...home, id: err.partialHomeId } : home;
      if (mutationVersions.current.get(home.id) === version) {
        const confirmed = confirmedHomes.current.get(home.id) || previous;
        if (optimistic && confirmed) setHomes((current) => current.map((candidate) => candidate.id === home.id ? confirmed : candidate));
        setSaveError("Couldn't save that change. Try again.");
        setRetrySave(() => () => saveHome(recoveredHome, { shared, optimistic }));
      }
      throw err;
    }
    // Keep server-derived co-buyer signals while replacing only this user's
    // freshly saved personal state and the shared home fields.
    confirmedHomes.current.set(saved.id, { ...(confirmedHomes.current.get(saved.id) || {}), ...saved });
    recordConfirmedHomeSave(userId, saved, { shared });
    if (mutationVersions.current.get(home.id) === version) {
      setHomes((prev) => (prev.some((h) => h.id === saved.id) ? prev.map((h) => (h.id === saved.id ? { ...h, ...saved } : h)) : [...prev, saved]));
    }
    // A new home keeps Add Home on "Adding…" until Home Facts opens.
    if (!keepModalOpen) setModalHome(null);
    setSaveError('');
    setRetrySave(null);
    // No router.refresh() (issue 208). Everything this
    // save changes on screen (the card, Want to Tour, Favorites, Archived, the
    // counts and Match) is derived from `homes`, updated above; the layouts
    // above the board read nothing a save changes. The refresh only rebuilt the
    // client Router Cache, and while its response streamed in (~1s), a tap on a
    // home was dropped: the buyer stayed on My Homes. The save is recorded
    // instead, so a page restored from that cache later still shows it.
    return saved;
  }, [userId, searchId, homes]);

  // A brand-new home lands on its Home Facts once it is actually saved — never
  // before. "New" comes from the home the modal was opened with, so a retry
  // that adopted a partially-saved row's id (partialHomeId) still lands there.
  //
  // Save Home on Add Home's found card asks for `landing: 'saved'`: the Router
  // Cache is rebuilt the same way, but the modal stays open on its saved state
  // and the buyer chooses where to go (openSavedHome, or back to My Homes).
  const saveEditedHome = useCallback(async (home, { landing = 'overlay' } = {}) => {
    const isNew = !modalHome?.id;
    const shared = !home.id || hasSharedHomeChanges(home, modalHome);
    const saved = await saveHome(home, { shared, keepModalOpen: isNew });
    if (isNew && saved?.id) {
      // The disappearing home. The client Router Cache keeps My Homes' pre-save
      // payload, which has no row for a brand-new home (recordConfirmedHomeSave
      // can only update homes a cached read already has), and Back (button or
      // browser) restores that cache as is: the
      // just-saved home was missing until a reload, unless a later edit on Home
      // Facts happened to refresh. (A refresh dispatched after the push is no
      // fix either: while the navigation is in flight it cancels it.) Awaiting
      // a revalidating Server Action rebuilds the whole cache from the server
      // first; the macrotask lets the router commit that state before the
      // navigation starts, so nothing pending can be discarded.
      await refreshMyHomes().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (landing === 'saved') return saved;
      // The new home opens in the overlay over this board (which stays
      // mounted), so Close steps back to exactly this view.
      if (workspace) workspace.openedFromBoard.current = true;
      router.push(`/homes/${encodeURIComponent(saved.id)}`, { scroll: false });
      setModalHome(null);
    }
    return saved;
  }, [modalHome, saveHome, router, workspace]);

  // The saved state's "View home": the new home's overlay over this board, so
  // Close steps back to My Homes.
  //
  // Milestone 4 fix: the revalidating refreshMyHomes() above makes the App
  // Router refetch this board in the background (~1–2s). A "View home" tap
  // before that refetch lands was superseded by it — the dialog closed and the
  // buyer stayed on My Homes (2 in 5 quick taps in QA). The refetch can't be
  // awaited from here, so if the buyer is still on /homes shortly after the
  // tap, the same navigation is issued again (at most three times). It never
  // overrides anywhere else they have gone in the meantime.
  const openSavedHome = useCallback((id) => {
    const target = `/homes/${encodeURIComponent(id)}`;
    const go = () => {
      if (workspace) workspace.openedFromBoard.current = true;
      router.push(target, { scroll: false });
    };
    go();
    setModalHome(null);
    let attempts = 0;
    const ensureOpened = () => {
      if (typeof window === 'undefined' || window.location.pathname !== '/homes' || attempts >= 3) return;
      attempts += 1;
      go();
      setTimeout(ensureOpened, 700);
    };
    setTimeout(ensureOpened, 700);
  }, [router, workspace]);

  // Opening a home (card, Edit): the overlay route. On My Homes the board stays
  // underneath, so Close can step Back to it.
  const markOpenedFromBoard = useCallback(() => {
    if (workspace && mode === 'homes') workspace.openedFromBoard.current = true;
  }, [workspace, mode]);
  const openHome = useCallback((home) => {
    if (!home?.id) { openHomeModal(home); return; }
    markOpenedFromBoard();
    router.push(overlayHref(home.id, mode), { scroll: false });
  }, [markOpenedFromBoard, router, mode, openHomeModal]);

  // "This one is worth seeing." One tap, no modal, no confirmation — reuses the
  // existing status field, just moving it to a value it already supports.
  const wantToTour = useCallback((home) => {
    const next = { ...home, status: 'Want to Tour' };
    const savedVersion = homes.find((candidate) => candidate.id === home.id);
    saveHome(next, { shared: hasSharedHomeChanges(next, savedVersion), optimistic: true }).catch(() => {});
  }, [homes, saveHome]);

  // "I'm still considering this home, but not on my tour list." Reverses Want to
  // Tour back to the normal active status — not Archive, not deletion, no
  // confirmation, and every other field (ratings, notes, Match inputs) untouched.
  const removeFromTour = useCallback((home) => {
    saveHome({ ...home, status: 'Saved' }, { shared: false, optimistic: true }).catch(() => {});
  }, [saveHome]);

  // A tour reaction is participant-owned feedback, not a home-status command.
  // In particular, "Definitely not" never archives implicitly.
  const handleVerdict = useCallback((home, verdict, patch) => {
    // Retired with reflections on (D2): a stale handler can never write the legacy take.
    if (reflectionsOn) return Promise.reject(new Error('Record your take is replaced by reflections.'));
    const next = applyPostTourVerdict(home, verdict, patch);
    return saveHome(next, { shared: hasSharedHomeChanges(next, home) });
  }, [saveHome, reflectionsOn]);

  const confirmArchive = useCallback((reason) => {
    if (!archiveTarget) return;
    const next = archiveHome(archiveTarget, reason);
    const savedVersion = homes.find((home) => home.id === archiveTarget.id);
    saveHome(next, { shared: hasSharedHomeChanges(next, savedVersion), optimistic: true }).catch(() => {});
    setArchiveTarget(null);
  }, [archiveTarget, homes, saveHome]);

  const restoreHome = useCallback((home) => {
    saveHome(restoreLifecycleHome(home), { shared: false, optimistic: true }).catch(() => {});
  }, [saveHome]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    const previous = deleteTarget;
    const id = deleteTarget.id;
    setHomes((prev) => prev.filter((h) => h.id !== id));
    setDeleteTarget(null);
    const supabase = createClient();
    try {
      await deleteHomeQuery(supabase, id);
      // No router.refresh() (issue 208): a cached page must not bring it back.
      recordDeletedHome(userId, id);
    } catch {
      setHomes((current) => current.some((home) => home.id === id) ? current : [...current, previous]);
      setSaveError("Couldn't delete that home. Try again.");
      setRetrySave(() => async () => {
        await deleteHomeQuery(createClient(), id);
        recordDeletedHome(userId, id);
        setHomes((current) => current.filter((home) => home.id !== id));
        setSaveError('');
        setRetrySave(null);
      });
    }
  }, [deleteTarget, userId]);

  const activeHomes = useMemo(() => homes.filter((h) => !isArchivedStatus(h.status)), [homes]);
  const archivedHomes = useMemo(() => homes.filter((h) => isArchivedStatus(h.status)), [homes]);
  const favoriteHomes = useMemo(() => activeHomes.filter(isFavoriteHome), [activeHomes]);
  const tourHomes = useMemo(
    () => activeHomes.filter((h) => (
      currentUserWantsToTour(h) || h.coBuyerWantsToTour
    )),
    [activeHomes]
  );

  const touringViewList = useMemo(() => (touringBoard ? touringViewHomes(homes, touringView) : null), [touringBoard, homes, touringView]);
  const touringViewCounts = useMemo(() => (touringBoard ? touringCounts(homes) : null), [touringBoard, homes]);
  const touringFilters = touringBoard ? <SavedHomesFilters view={touringView} counts={touringViewCounts} onChange={changeTouringView} /> : null;
  const baseList = touringViewList ?? (mode === 'archive' ? archivedHomes : mode === 'favorites' ? favoriteHomes : mode === 'tour' ? tourHomes : activeHomes);

  // The one canonical Match evaluation for filtering, sorting, and counting:
  // computeMatch with the same Commute route results (session cache) each card
  // renders from — never a second, commute-less pathway.
  const commuteCacheVersion = useCommuteCacheVersion();
  const evaluate = useMemo(() => {
    const cache = new Map();
    return (home) => {
      if (!cache.has(home)) {
        const commuteEvaluation = evaluateDestinations(initialCommuteDestinations, (destination) => readCommuteResult(home, destination));
        cache.set(home, computeMatch(home, priorities, commuteEvaluation));
      }
      return cache.get(home);
    };
    // commuteCacheVersion invalidates the memo whenever route results arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priorities, initialCommuteDestinations, commuteCacheVersion]);

  // Search text and the quick chips narrow first; Filter My Homes then
  // classifies what is left. The buyer's sort is applied last and never changed.
  const filterCriteria = useMemo(() => filterableCriteria(priorities, initialCommuteDestinations), [priorities, initialCommuteDestinations]);
  const isRental = normalizeSearchIntent(priorities.searchType) === 'rental';
  const quickFiltered = useMemo(() => (mode === 'homes' ? applyContenderFilters(baseList, filters, evaluate, query) : baseList), [baseList, query, mode, filters, evaluate]);
  const refinement = useMemo(
    () => applyHomeFilters(quickFiltered, mode === 'homes' ? homeFilters : EMPTY_HOME_FILTERS, evaluate, { criteria: filterCriteria, rental: isRental }),
    [quickFiltered, mode, homeFilters, evaluate, filterCriteria, isRental]
  );
  // `quickDraft` (native Filter & sort only) previews the sheet's own quick-filter
  // choices; without it the applied quick filters are used, as before.
  const previewHomeFilters = useCallback((draft, quickDraft = null) => {
    const base = quickDraft ? applyContenderFilters(baseList, quickDraft, evaluate, query) : quickFiltered;
    const preview = applyHomeFilters(base, draft, evaluate, { criteria: filterCriteria, rental: isRental });
    return { ...preview.counts, active: preview.active };
  }, [baseList, query, quickFiltered, evaluate, filterCriteria, isRental]);
  const filtered = useMemo(() => {
    if (mode !== 'homes') return baseList;
    return sortContenders(refinement.visible, sortBy, evaluate);
  }, [baseList, mode, refinement, sortBy, evaluate]);
  const clearAllFilters = () => { setFilters({ ...EMPTY_FILTERS }); setHomeFilters({ ...EMPTY_HOME_FILTERS }); };
  const nativeFilterCount = activeFilterCount(filters) + (refinement.active ? refinement.conditions.length : 0);
  // Cancel / Escape: the search is dismissed, not left silently narrowing the
  // list, and focus returns to the Search button.
  const closeNativeSearch = () => { setQuery(''); setNativeSearchOpen(false); nativeSearchButton.current?.focus(); };
  const removeHomeFilter = (key) => setHomeFilters((current) => {
    if (key === 'price') return { ...current, priceMin: '', priceMax: '' };
    if (key === 'sqft') return { ...current, sqftMin: '', sqftMax: '' };
    if (key === 'lot') return { ...current, lotMinAcres: '' };
    if (key === 'beds') return { ...current, bedsMin: '' };
    if (key === 'baths') return { ...current, bathsMin: '' };
    if (key === 'propertyType') return { ...current, propertyTypes: [] };
    return { ...current, criteria: current.criteria.filter((criterion) => `criterion:${criterion}` !== key) };
  });

  const filterCounts = useMemo(() => singleFilterCounts(activeHomes, evaluate), [activeHomes, evaluate]);
  const activeLabels = activeFilterLabels(filters);
  const toggleChip = (key) => (key === 'all' ? clearAllFilters() : setFilters((current) => {
    if (key === 'match90') return { ...current, minMatch: current.minMatch === 90 ? null : 90 };
    return { ...current, [key]: !current[key] };
  }));
  const chipOn = (key) => (key === 'all' ? activeFilterCount(filters) === 0 && !refinement.active : key === 'match90' ? filters.minMatch === 90 : !!filters[key]);

  if (mode === 'archive' || (touringBoard && touringView === 'archived')) {
    return (
      <>
        {touringFilters}
        {saveError && <div className="hh-save-error" role="alert">{saveError}{retrySave && <> <button type="button" onClick={() => retrySave().catch(() => {})}>Retry</button></>}</div>}
        {archivedHomes.length === 0 ? (
          <EmptyLifecycleState icon={ArchiveIcon} title="Nothing archived." body="Homes you set aside will stay here with your notes and history intact." />
        ) : (
          <CardGrid homes={archivedHomes} priorities={priorities} commuteDestinations={initialCommuteDestinations} mode="archive" onEdit={openHome} onOpen={markOpenedFromBoard} onRestore={restoreHome} onRequestDelete={setDeleteTarget} floorPlans={floorPlanCards} tourRecords={tourRecords} />
        )}
        {floorPlanViewer}
        {modalHome && <HomeModal key={modalSession} initial={modalHome} priorities={priorities} sharedFactAwareness={sharedFactAwareness} isCollaborative={isCollaborative} userId={userId} onSave={saveEditedHome} onClose={() => setModalHome(null)} onWantToTour={wantToTour} onArchiveRequest={setArchiveTarget} />}
        {deleteTarget && (
          <ConfirmModal
            title="Delete this home permanently?"
            body={`${deleteTarget.address || 'This home'} and everything attached to it — ratings, notes, photos — will be gone for good. This can't be undone.`}
            confirmLabel="Delete permanently"
            onCancel={() => setDeleteTarget(null)}
            onConfirm={confirmDelete}
          />
        )}
      </>
    );
  }

  const chips = [
    { key: 'all', label: 'All' },
    { key: 'match90', label: '90%+ Matches' },
    { key: 'noMustMissing', label: 'No Must-Haves Missing' },
    { key: 'wantToTour', label: 'Want to Tour' },
  ];
  // With the touring views, Want to Tour is a view of its own, not a chip.
  // Someone exploring first has no Match, so nothing here filters or sorts by one.
  const visibleChips = chips.filter((chip) => !(touringBoard && chip.key === 'wantToTour') && !(exploringFirst && NEEDS_MATCH.includes(chip.key)));
  const sortOptions = exploringFirst ? SORT_MENU.filter((option) => !NEEDS_MATCH.includes(option.key)) : SORT_MENU;

  return (
    <>
      {exploringFirst && <ExploreFirstBanner />}
      {mode === 'homes' && <section className="hh-native-homes-toolbar" aria-label={`My ${vocabulary.plural}`}>
        <div className="hh-native-homes-heading">
          <h2>My {vocabulary.plural}</h2>
          <p>{activeHomes.length} saved {activeHomes.length === 1 ? vocabulary.singularLower : vocabulary.pluralLower}</p>
        </div>
        {activeHomes.length > 0 && <>
          <div className="hh-native-homes-actions">
            <button
              ref={nativeSearchButton} type="button" className={`hh-native-square${nativeSearchOpen || query ? ' is-on' : ''}`}
              aria-label={`Search your ${vocabulary.pluralLower}`} aria-expanded={nativeSearchOpen} aria-controls="native-homes-search"
              onClick={() => { if (nativeSearchOpen) nativeSearchInput.current?.focus(); else setNativeSearchOpen(true); }}
            >
              <Search size={21} aria-hidden="true" />
            </button>
            <button
              type="button" className={`hh-native-square${nativeFilterCount ? ' is-on' : ''}`} aria-haspopup="dialog"
              aria-label={nativeFilterCount ? `Filter and sort, ${nativeFilterCount} ${nativeFilterCount === 1 ? 'filter' : 'filters'} on` : 'Filter and sort'}
              onClick={() => setFiltersOpen(true)}
            >
              <SlidersHorizontal size={21} aria-hidden="true" />
              {nativeFilterCount > 0 && <span className="hh-native-square-badge" aria-hidden="true">{nativeFilterCount}</span>}
            </button>
            <button type="button" className="hh-btn hh-native-homes-add" onClick={openNativeAdd}>
              <Plus size={18} strokeWidth={2.4} aria-hidden="true" /><span>Add {vocabulary.singular}</span>
            </button>
          </div>
          {nativeSearchOpen && (
            <form className="hh-native-search" id="native-homes-search" role="search" onSubmit={(event) => { event.preventDefault(); nativeSearchInput.current?.blur(); }}>
              <label className="hh-native-search-field">
                <Search size={18} aria-hidden="true" />
                <span className="sr-only">Search address, city, or feature</span>
                <input
                  ref={nativeSearchInput} autoFocus type="search" enterKeyHint="search" value={query} placeholder="Address, city, or feature"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); closeNativeSearch(); } }}
                />
                {query && <button type="button" className="hh-native-search-clear" aria-label="Clear search" onClick={() => { setQuery(''); nativeSearchInput.current?.focus(); }}><X size={16} aria-hidden="true" /></button>}
              </label>
              <button type="button" className="hh-native-search-cancel" onClick={closeNativeSearch}>Cancel</button>
            </form>
          )}
          {nativeFilterCount > 0 && (
            <p className="hh-native-applied" role="status">
              <span>{nativeFilterCount} {nativeFilterCount === 1 ? 'filter' : 'filters'} on · {filtered.length} of {activeHomes.length}</span>
              <button type="button" onClick={clearAllFilters}>Clear</button>
            </p>
          )}
          {filtered.length === 0 && (
            <div className="hh-native-empty is-filtered">
              <p className="hh-native-empty-title">No matching {vocabulary.pluralLower}</p>
              <p>{refinement.active && refinement.show === SHOW_CONFIRMED && refinement.counts.possible > 0
                ? `${refinement.counts.possible} might match — something is still unknown.`
                : `Your saved ${vocabulary.pluralLower} are all still here.`}</p>
              <div className="hh-native-empty-actions">
                {query && <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setQuery('')}>Clear search</button>}
                {nativeFilterCount > 0 && <button type="button" className="hh-btn hh-btn-ghost" onClick={clearAllFilters}>Clear filters</button>}
                {refinement.active && refinement.show === SHOW_CONFIRMED && refinement.counts.possible > 0 && (
                  <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setHomeFilters((current) => ({ ...current, show: SHOW_POSSIBLE }))}>Show possible</button>
                )}
              </div>
            </div>
          )}
        </>}
        {activeHomes.length === 0 && (
          <div className="hh-native-empty">
            <p className="hh-native-empty-title">Start with a {vocabulary.singularLower} you found.</p>
            <p>Paste a listing link to begin.</p>
            <button type="button" className="hh-btn hh-native-homes-add" onClick={openNativeAdd}>
              <Plus size={18} strokeWidth={2.4} aria-hidden="true" /><span>Add a {vocabulary.singular}</span>
            </button>
            <div className="hh-native-empty-links">
              <button type="button" onClick={() => setMatchHelpOpen(true)} aria-haspopup="dialog">How Match works</button>
              {archivedHomes.length > 0 && <Link href="/archive">Archived ({archivedHomes.length})</Link>}
            </div>
          </div>
        )}
        <Sheet open={matchHelpOpen} onClose={() => setMatchHelpOpen(false)} title="How Match works" size="compact" className="hh-native-match-help">
          <p>Each {vocabulary.singularLower} is measured against your own Must Haves, Important features{placesInMatch ? ', Nice to Haves, and places that matter' : ' and Nice to Haves'}. Unknown details don’t count against a {vocabulary.singularLower}.</p>
          {isCollaborative && <p>Searching together, each person keeps their own Match.</p>}
          {!exploringFirst && <Link href={hub.href} className="hh-btn hh-btn-ghost" onClick={() => setMatchHelpOpen(false)}>Review {hub.name}</Link>}
        </Sheet>
      </section>}
      {mode === 'homes' && (
        <section className="hh-homes-toolbar" aria-label={`Search, sort and filter ${vocabulary.pluralLower}`}>
          <div className="hh-homes-toolbar-row">
            <label className="hh-homes-search">
              <Search size={16} aria-hidden="true" />
              <span className="sr-only">Search your {vocabulary.pluralLower}</span>
              <input type="search" placeholder="Search address, city, or feature..." value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <label className="hh-homes-sort">
              <span className="hh-homes-sort-prefix">Sort By:</span>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label={`Sort ${vocabulary.pluralLower}`}>
                {sortOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
              <ChevronDown size={15} aria-hidden="true" />
            </label>
            <button type="button" className="hh-btn hh-homes-add" onClick={() => openHomeModal(emptyHome())}>
              <span aria-hidden="true">+</span> Add a {vocabulary.singular}
            </button>
          </div>
          <div className="hh-homes-toolbar-row is-secondary">
            <div className="hh-filter-chips" role="group" aria-label={`Filter ${vocabulary.pluralLower}`}>
              <button
                type="button" className={`hh-filter-open${refinement.active ? ' is-active' : ''}`} aria-haspopup="dialog"
                aria-label={refinement.active ? `Filter, ${refinement.conditions.length} active` : `Filter ${vocabulary.pluralLower}`}
                onClick={() => setFiltersOpen(true)}
              >
                <SlidersHorizontal size={14} aria-hidden="true" /> Filter
                {refinement.active && <span className="hh-filter-open-count" aria-hidden="true">{refinement.conditions.length}</span>}
              </button>
              <span className="hh-filter-divider" aria-hidden="true" />
              {visibleChips.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={`hh-chip ${chipOn(f.key) ? 'on' : ''}`}
                  aria-pressed={chipOn(f.key)}
                  onClick={() => toggleChip(f.key)}
                >
                  {f.label} ({filterCounts[f.key]})
                </button>
              ))}
            </div>
            {collaborationSlot && <div className="hh-homes-collaboration">{collaborationSlot}</div>}
          </div>
          {refinement.active && (
            <div className="hh-refine-summary" role="status" aria-live="polite">
              <p className="hh-refine-summary-counts">
                <strong>{refinement.counts.confirmed} confirmed</strong>
                <span>{refinement.counts.possible} possible</span>
                <span>{refinement.counts.excluded} don’t match</span>
                <span className="hh-refine-summary-of">of {refinement.counts.total} {refinement.counts.total === 1 ? vocabulary.singularLower : vocabulary.pluralLower}</span>
              </p>
              <p className="hh-refine-summary-scope">Filters apply to this list only — Want to Tour and Archived always show everything.</p>
              <ul className="hh-refine-pills" aria-label="Active filters">
                {refinement.conditions.map((condition) => (
                  <li key={condition.key}>
                    <button type="button" className="hh-refine-pill" onClick={() => removeHomeFilter(condition.key)} aria-label={`Remove filter: ${condition.label}`}>
                      {condition.label} <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="hh-refine-summary-actions">
                <div className="hh-refine-segments is-compact" role="radiogroup" aria-label="Which matches to show">
                  <button type="button" role="radio" aria-checked={refinement.show === SHOW_CONFIRMED} className={`hh-refine-segment${refinement.show === SHOW_CONFIRMED ? ' on' : ''}`} onClick={() => setHomeFilters((current) => ({ ...current, show: SHOW_CONFIRMED }))}>Confirmed only</button>
                  <button type="button" role="radio" aria-checked={refinement.show === SHOW_POSSIBLE} className={`hh-refine-segment${refinement.show === SHOW_POSSIBLE ? ' on' : ''}`} onClick={() => setHomeFilters((current) => ({ ...current, show: SHOW_POSSIBLE }))}>Confirmed + possible</button>
                </div>
                <button type="button" className="hh-refine-clear" onClick={() => setHomeFilters({ ...EMPTY_HOME_FILTERS })}>Clear filters</button>
              </div>
            </div>
          )}
        </section>
      )}

      {touringFilters}

      {saveError && <div className="hh-save-error" role="alert">{saveError}{retrySave && <> <button type="button" onClick={() => retrySave().catch(() => {})}>Retry</button></>}</div>}

      {filtered.length === 0 ? (
        touringBoard && touringView !== 'all' && quickFiltered.length === 0 && baseList.length === 0 ? (
          <EmptyLifecycleState icon={touringView === 'favorites' ? Heart : Footprints} title={(reflectionsOn && touringView === 'favorites' ? REFLECTION_FAVORITES_EMPTY : TOURING_EMPTY_STATES[touringView]).title} body={(reflectionsOn && touringView === 'favorites' ? REFLECTION_FAVORITES_EMPTY : TOURING_EMPTY_STATES[touringView]).body}>
            <button type="button" className="hh-btn hh-btn-ghost" onClick={() => changeTouringView('all')}>Show all homes</button>
          </EmptyLifecycleState>
        ) : mode === 'favorites' ? (
          <EmptyLifecycleState icon={Heart} title="No favorites yet." body={`Favorite a ${vocabulary.singularLower} from its details page to keep it close.`}>
            <Link href="/homes" className="hh-btn hh-btn-ghost">Go to My Homes</Link>
          </EmptyLifecycleState>
        ) : mode === 'tour' ? (
          <EmptyLifecycleState icon={Footprints} title="Nothing on the tour list yet." body="When a home feels worth seeing in person, mark it Want to Tour.">
            <Link href="/homes" className="hh-btn hh-btn-ghost">Go to My Homes</Link>
          </EmptyLifecycleState>
        ) : (
          activeHomes.length > 0 && refinement.active && quickFiltered.length > 0 ? (
            <div className="hh-homes-empty is-filtered">
              <p className="hh-homes-empty-title">No {vocabulary.pluralLower} meet every filter yet</p>
              <p>
                {refinement.show === SHOW_CONFIRMED && refinement.counts.possible > 0
                  ? `${refinement.counts.possible} ${refinement.counts.possible === 1 ? `${vocabulary.singularLower} might` : `${vocabulary.pluralLower} might`} — something is still unknown.`
                  : `Try relaxing a filter. Your saved ${vocabulary.pluralLower} are all still here.`}
              </p>
              <div className="hh-homes-empty-actions">
                {refinement.show === SHOW_CONFIRMED && refinement.counts.possible > 0 && (
                  <button type="button" className="hh-btn" onClick={() => setHomeFilters((current) => ({ ...current, show: SHOW_POSSIBLE }))}>Show possible matches</button>
                )}
                <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setFiltersOpen(true)}>Adjust filters</button>
                <button type="button" className="hh-btn hh-btn-ghost" onClick={clearAllFilters}>Clear filters</button>
              </div>
            </div>
          ) : (
          <div className="hh-homes-empty">
            <p className="hh-homes-empty-title">{activeHomes.length === 0 ? vocabulary.apartment ? "No properties yet" : "You found the homes. We'll help you choose." : 'Nothing matches that search'}</p>
            <p>{activeHomes.length === 0 ? 'Paste a listing link from anywhere to get started.' : 'Try a different search or filter.'}</p>
            {activeHomes.length > 0 && (activeLabels.length > 0 || refinement.active) && <button type="button" className="hh-btn hh-btn-ghost" onClick={clearAllFilters}>Clear filters</button>}
            {activeHomes.length === 0 && <button type="button" className="hh-btn" onClick={() => openHomeModal(emptyHome())}><Plus size={15} aria-hidden="true" /> Add a {vocabulary.singular}</button>}
          </div>
          )
        )
      ) : (
        <CardGrid
          homes={filtered} priorities={priorities} commuteDestinations={initialCommuteDestinations} mode={mode} filterResults={refinement.active ? refinement.byId : null} onEdit={openHome} onOpen={markOpenedFromBoard} onArchiveRequest={setArchiveTarget}
          onWantToTour={wantToTour} onOpenPostTour={reflectionsOn ? null : setPostTourTarget} onRemoveFromTour={removeFromTour}
          onRestore={restoreHome} onRequestDelete={setDeleteTarget} floorPlans={floorPlanCards} tourRecords={tourRecords} reflections={reflectionsOn}
        />
      )}

      {mode === 'homes' && !touringBoard && activeHomes.length > 0 && archivedHomes.length > 0 && (
        <p className="hh-native-archive-foot"><Link href="/archive">Archived {vocabulary.pluralLower} ({archivedHomes.length})</Link></p>
      )}

      {floorPlanViewer}

      {mode === 'homes' && (
        <HomeFiltersSheet
          open={filtersOpen} initial={homeFilters} criteria={filterCriteria} vocabulary={vocabulary} rental={isRental} showLot={!vocabulary.apartment} showCriteria={!exploringFirst}
          preview={previewHomeFilters} onApply={(next, extras) => {
            setHomeFilters(next);
            if (extras) { setSortBy(extras.sortBy); setFilters(extras.quickFilters); selectionHaptic(); }
            setFiltersOpen(false);
          }} onClose={() => setFiltersOpen(false)}
          compact={compactNative ? { sortBy, sortOptions, quickFilters: filters, quickOptions: visibleChips.filter((chip) => chip.key !== 'all'), quickCounts: filterCounts } : null}
        />
      )}

      {modalHome && (
        <HomeModal
          key={modalSession}
          initial={modalHome} priorities={priorities} sharedFactAwareness={sharedFactAwareness} isCollaborative={isCollaborative} userId={userId}
          onSave={saveEditedHome} onClose={closeHomeModal} onWantToTour={wantToTour} onArchiveRequest={setArchiveTarget}
          autoFindOnMount={modalAutoFind} existingHomes={homes} importLanding onOpenSavedHome={openSavedHome}
        />
      )}

      {postTourTarget && !reflectionsOn && (
        <PostTourModal
          key={`${postTourTarget.id}:${postTourTarget.reaction ?? 'none'}`}
          home={postTourTarget}
          priorities={priorities}
          isCollaborative={isCollaborative}
          onVerdict={handleVerdict}
          onClose={() => setPostTourTarget(null)}
        />
      )}

      {archiveTarget && (
        <ArchiveConfirmModal
          home={archiveTarget}
          onCancel={() => setArchiveTarget(null)}
          onConfirm={confirmArchive}
        />
      )}
    </>
  );
}
