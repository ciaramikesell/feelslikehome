'use client';

import { useFeatureFlag, useSearchHub } from '@/components/FeatureFlags';
import HomePhoto from '@/components/HomePhoto';

import { useState, useMemo, Fragment } from 'react';
import Link from 'next/link';
import { Columns, Star, Heart, Home as HomeIcon, Footprints } from 'lucide-react';
import { TOUR_RATING_KEY, criterionDisplayLabel, isApartmentRental } from '@/lib/constants';
import { isArchivedStatus } from '@/lib/constants';
import { withConfirmedSaves } from '@/lib/confirmedHomeSaves';
import { parseNum, computeMatch, matchColor } from '@/lib/matching';
import { homeIdentity, homeVocabulary } from '@/lib/homePresentation';
import { formatDateOnly, formatHomePrice, formatLotSizeDisplay, formatPropertyType, formatTriState, freeformText } from '@/lib/homeDisplay';
import { searchIntentCapabilities } from '@/lib/searchIntent';
import { useCommuteMatrix } from '@/lib/useCommuteObserver';
import { commuteResultSignature, uniqueShortestIndex } from '@/lib/commute';
import { evaluateDestinations } from '@/lib/personalDestinations';

const MAX_COMPARE = 4;
const PRIVATE_DRIVE_TIMES_NOTE = 'Leaves out private drive times';

// Compare's rows come from computeMatch's `allSelected`, whose `key` is either a plain
// field key (e.g. "budget") or a "categoryKey:label" pair for itemlist criteria (e.g.
// "exterior:Privacy"). Only the latter ever has a display-label override to apply.
function rowDisplayLabel(row) {
  const idx = row.key.indexOf(':');
  if (idx === -1) return row.label;
  return criterionDisplayLabel(row.key.slice(0, idx), row.label);
}

// Purely quantitative reference facts — kept separate from Match/Must-Haves/priorities,
// which use the qualitative satisfied/missed/unknown language instead. A quiet "—" for
// anything unavailable; never treated as a negative.
const PHYSICAL_FACT_ROWS = [
  { key: 'beds', label: 'Beds', betterHigh: true, get: (h) => parseNum(h.beds), fmt: (v) => (v === null ? '—' : v) },
  { key: 'baths', label: 'Baths', betterHigh: true, get: (h) => parseNum(h.baths), fmt: (v) => (v === null ? '—' : v) },
  { key: 'sqft', label: 'Sq ft', betterHigh: true, get: (h) => parseNum(h.sqft), fmt: (v) => (v === null ? '—' : v.toLocaleString()) },
  { key: 'lot', label: 'Lot', betterHigh: null, get: (h) => h.lotSize || null, fmt: (v) => (v ? formatLotSizeDisplay(v) : '—') },
  { key: 'garage', label: 'Garage', betterHigh: true, get: (h) => parseNum(h.garageSpaces), fmt: (v) => (v === null ? '—' : v) },
  { key: 'year', label: 'Year built', betterHigh: null, get: (h) => h.yearBuilt || null, fmt: (v) => v || '—' },
  { key: 'dom', label: 'Days on market', betterHigh: false, get: (h) => parseNum(h.daysOnMarket), fmt: (v) => (v === null ? '—' : v) },
];

// Apartment-to-Rent communities don't have a meaningful per-listing lot the
// way a standalone home does — showing it just because the shared `homes`
// model has the column would present an irrelevant Home field as if it were
// an apartment fact. Garage and Year built, by contrast, are real, valid
// apartment/community facts when known (assigned parking, when the building
// was built) — they're only suppressed here if genuinely unset, the same as
// every other fact row, never categorically hidden for apartments. Beds/
// baths/sqft/days-on-market are equally per-unit facts for both.
const APARTMENT_IRRELEVANT_FACT_KEYS = new Set(['lot']);

function homeFactRows(priorities) {
  const apartment = isApartmentRental(priorities);
  const searchType = priorities.searchType;
  const { showsRentalFacts } = searchIntentCapabilities(searchType);
  const physicalRows = apartment ? PHYSICAL_FACT_ROWS.filter((row) => !APARTMENT_IRRELEVANT_FACT_KEYS.has(row.key)) : PHYSICAL_FACT_ROWS;
  const price = { key: 'price', label: showsRentalFacts ? 'Monthly Rent' : 'Price', betterHigh: false, get: (h) => parseNum(h.price), fmt: (v) => (v === null ? '—' : formatHomePrice(String(v), searchType)) };
  if (showsRentalFacts) return [price, ...physicalRows,
    { key: 'propertyType', label: 'Property Type', betterHigh: null, get: (h) => h.propertyType || null, fmt: formatPropertyType },
    { key: 'availableOn', label: 'Available On', betterHigh: null, get: (h) => h.availableOn || null, fmt: formatDateOnly },
    { key: 'petsAllowed', label: 'Pets Allowed', betterHigh: null, get: (h) => h.petsAllowed, fmt: formatTriState },
    { key: 'utilitiesIncluded', label: 'Utilities Included', betterHigh: null, get: (h) => h.utilitiesIncluded, fmt: formatTriState },
    { key: 'inUnitLaundry', label: 'In-Unit Laundry', betterHigh: null, get: (h) => h.inUnitLaundry, fmt: formatTriState },
  ];
  return [price,
  { key: 'estMonthly', label: 'Est. monthly payment', betterHigh: false, get: (h) => parseNum(h.estMonthly), fmt: (v) => (v === null ? '—' : formatHomePrice(String(v), searchType)) },
  ...physicalRows,
  { key: 'pps', label: '$/sq ft', betterHigh: false, get: (h) => (parseNum(h.price) && parseNum(h.sqft) ? Math.round(parseNum(h.price) / parseNum(h.sqft)) : null), fmt: (v) => (v === null ? '—' : '$' + v) },
  { key: 'hoa', label: 'HOA', betterHigh: false, get: (h) => (typeof h.hoaFeeMonthly === 'number' ? h.hoaFeeMonthly : null), fmt: (v) => (v === null ? '—' : `$${v.toLocaleString()}/mo`) },
  { key: 'tax', label: 'Property tax', betterHigh: false, get: (h) => (typeof h.propertyTaxAnnual === 'number' ? h.propertyTaxAnnual : null), fmt: (v, h) => (v === null ? '—' : `$${v.toLocaleString()}/yr${h?.propertyTaxYear ? ` · ${h.propertyTaxYear}` : ''}`) },
  ];
}

function MiniStars({ value }) {
  return (
    <span style={{ display: 'inline-flex', gap: 1 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={12} fill={n <= value ? '#C69245' : 'none'} color={n <= value ? '#C69245' : '#DED2C1'} strokeWidth={1.5} />
      ))}
    </span>
  );
}

// Renders one criterion's value using whichever representation actually fits it —
// never forcing every kind of fact into the same visual shape. `c` is one entry from
// computeMatch's `allSelected` (or null if this home never had this priority evaluated
// at all — kept for symmetry across homes in the grid).
function CriteriaValue({ c }) {
  if (!c || !c.evaluated) {
    return <span className="hh-criteria-value is-unknown"><b aria-hidden="true">?</b><span>Not evaluated</span></span>;
  }
  if (c.met === null) {
    return <span className="hh-criteria-value is-neutral"><b aria-hidden="true">—</b><span>{c.detail || 'Neutral'}</span></span>;
  }
  // Subjective/experiential criteria are captured in Post-Tour as Liked/Didn't Like,
  // not a star scale — showing stars here would be a stale artifact of a UI that no
  // longer exists. c.met is already exactly "value >= 3" from the shared Match
  // calculation, so a historical fine-grained star rating (e.g. an old 4/5) still
  // displays correctly as "Liked" through this same threshold, with nothing rewritten.
  const text = c.objective ? c.detail : (c.met ? 'Liked' : "Didn't like");
  return <span className={`hh-criteria-value ${c.met ? 'is-met' : 'is-missed'}`}>
    <b aria-hidden="true">{c.met ? '✓' : '—'}</b><span>{text}</span>
  </span>;
}

// A row's "signature" for Differences Only: two homes count as "the same" only if
// they're both unevaluated, or both evaluated with the same met/rating outcome.
function rowSignature(c) {
  if (!c || !c.evaluated) return 'unevaluated';
  if (c.met === null) return 'neutral';
  if (!c.objective) return `r${Math.round((c.score || 0) * 5)}`;
  return c.met ? 'met' : 'missed';
}

function MatchSummary({ match, emptyCopy }) {
  if (!match) return <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', fontStyle: 'italic' }}>{emptyCopy}</div>;
  if (match.pct === null) return <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', fontStyle: 'italic' }}>Not enough information yet</div>;
  return (
    <div>
      <span className="hh-mono" style={{ fontSize: 17, fontWeight: 700, color: matchColor(match.pct) }}>{match.pct}% Match</span>
      {match.evaluatedCount < match.selectedCount && (
        <div style={{ fontSize: 10.5, color: 'var(--ink-soft)', fontStyle: 'italic' }}>Based on {match.evaluatedCount} of {match.selectedCount} priorities evaluated</div>
      )}
    </div>
  );
}

function Perspective({ label, match, feeling, emptyCopy, note = null }) {
  return (
    <div className="hh-compare-perspective">
      <div className="hh-compare-perspective-label">{label} perspective</div>
      <MatchSummary match={match} emptyCopy={emptyCopy} />
      {note && match && <div className="hh-compare-perspective-note">{note}</div>}
      {feeling > 0 ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5 }}>
          <MiniStars value={feeling} />
          <span style={{ fontSize: 11, color: 'var(--ink-soft)' }}>Overall feeling</span>
        </div>
      ) : <div style={{ fontSize: 11, color: 'var(--ink-soft)', fontStyle: 'italic', marginTop: 5 }}>No overall feeling yet</div>}
    </div>
  );
}

function CollaboratorState({ state }) {
  if (!state) return null;
  const choices = [state.isFavorite ? 'Favorite' : null, state.status === 'Want to Tour' ? 'Want to Tour' : null, state.status === 'Archived' ? 'Archived' : null, state.reaction || null].filter(Boolean);
  return choices.length ? <div className="hh-collaborator-state">{choices.join(' · ')}</div> : null;
}

function HomeHeaderCard({ home, match, isFavorite, coBuyerPerspective, searchType, priorities, basePath = '/homes', vocabulary, isCollaborative, readOnly = false, names = null, placesInMatch = true }) {
  const hub = useSearchHub();
  const exploringFirst = useFeatureFlag('exploringFirst');
  // A read-only view computes the buyer's Match without the buyer's private
  // places, so it says so (Package 6). Where places never count, nothing is left out.
  const ownNote = readOnly && placesInMatch ? PRIVATE_DRIVE_TIMES_NOTE : null;
  const otherNote = placesInMatch ? PRIVATE_DRIVE_TIMES_NOTE : null;
  // Someone helping two buyers reads both, so each is named rather than "You".
  const unsetCopy = names ? `${names.own} hasn’t confirmed preferences yet` : exploringFirst ? 'No personal Match yet' : `Set priorities in ${hub.name} to see Match`;
  const showPhoto = Boolean(home.photoUrl);
  const overallRating = home.ratings?.[TOUR_RATING_KEY] || 0;

  return (
    <article className="hh-compare-home">
      <div className="hh-compare-photo">
        {showPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <HomePhoto src={home.photoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <HomeIcon size={26} color="var(--ink-soft)" style={{ opacity: 0.5 }} />
          </div>
        )}
        {isFavorite && (
          <span style={{ position: 'absolute', top: 8, right: 8, width: 26, height: 26, borderRadius: '50%', background: 'rgba(255,255,255,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Heart size={13} color="var(--look-tomato, var(--brick))" fill="var(--look-tomato, var(--brick))" />
          </span>
        )}
      </div>

      <div className="hh-mono hh-compare-price">{formatHomePrice(home.price, searchType) || 'Price not added'}</div>
      {home.suggestedBy && <span className="hh-provenance">Suggested by {home.suggestedBy}</span>}
      <Link href={`${basePath}/${encodeURIComponent(home.id)}`} className="hh-address hh-compare-address hh-home-identity-link">{homeIdentity(home, priorities).primary}</Link>{homeIdentity(home, priorities).option && <div className="hh-compare-option">{homeIdentity(home, priorities).option}</div>}{homeIdentity(home, priorities).supporting && <div className="hh-compare-supporting">{homeIdentity(home, priorities).supporting}</div>}
      <div className="hh-mono hh-compare-facts">
        {[home.beds ? `${home.beds} bd` : null, home.baths ? `${home.baths} ba` : null, parseNum(home.sqft) ? `${parseNum(home.sqft).toLocaleString()} sqft` : null]
          .filter(Boolean).join(' · ') || '—'}
      </div>
      {/* Existing lifecycle state, never invented for the card -- Saved is
          the default and not worth a badge; Want to Tour/Toured are. */}
      {home.status && home.status !== 'Saved' && (
        <div className="hh-lifecycle-status">
          <Footprints size={12} color="var(--moss)" /> {home.status}
        </div>
      )}

      {coBuyerPerspective ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <Perspective label={names?.own || 'You'} match={match} feeling={overallRating} emptyCopy={unsetCopy} note={ownNote} />
          {/* Package 6: another participant's Match is computed without their
              private places (never shared, never routed for anyone else). The
              note is the same for everyone, so it reveals nothing about them. */}
          <Perspective label={names?.other || 'Collaborator'} match={coBuyerPerspective.match} feeling={coBuyerPerspective.overallFeeling} emptyCopy={names ? `${names.other} hasn’t confirmed preferences yet` : "Your collaborator hasn't set relevant priorities yet"} note={otherNote} />
          <CollaboratorState state={coBuyerPerspective.state} />
        </div>
      ) : match ? (
        match.pct !== null ? (
          <div style={{ marginBottom: 4 }}>
            <span className="hh-mono" style={{ fontSize: 17, fontWeight: 700, color: matchColor(match.pct) }}>{match.pct}% Match</span>
            {match.evaluatedCount < match.selectedCount && (
              <div style={{ fontSize: 10.5, color: 'var(--ink-soft)', fontStyle: 'italic' }}>Based on {match.evaluatedCount} of {match.selectedCount} priorities evaluated</div>
            )}
            {ownNote && <div className="hh-compare-perspective-note">{ownNote}</div>}
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', fontStyle: 'italic', marginBottom: 4 }}>Not enough information yet</div>
        )
      ) : (
        <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', fontStyle: 'italic', marginBottom: 4 }}>{unsetCopy}</div>
      )}

      {!coBuyerPerspective && overallRating > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <MiniStars value={overallRating} />
          <span style={{ fontSize: 11, color: 'var(--ink-soft)' }}>{names ? 'Overall feeling' : 'Your overall feeling'}</span>
        </div>
      )}

      {/* Notes are a shared field on the home record itself, not a
          per-participant one (see SHARED_FIELDS in collaboration.js) --
          "Shared notes"/"What you want to remember" is the same truthful
          language Home Detail already uses for this exact same tension,
          reused here rather than a new "Your notes" label that would claim
          personal ownership this data doesn't actually have. Clamped to two
          lines so one long note never stretches a card past its neighbors;
          the full text is still one tap away via View home. */}
      <div className="hh-compare-note">
        <span className="hh-compare-note-label">{isCollaborative ? 'Shared notes' : 'What you want to remember'}</span>
        <p className={`hh-compare-note-text ${home.notes ? '' : 'is-empty'} hh-card-clamp`}>{home.notes || 'Nothing noted yet.'}</p>
      </div>

      <Link href={`${basePath}/${encodeURIComponent(home.id)}`} className="hh-btn hh-btn-ghost hh-compare-view-home">View {vocabulary?.singularLower || 'home'}</Link>
    </article>
  );
}

// Compact visual contender selector — a plain text chip answers "is this
// selected" but not "which home is this, at a glance," especially once
// several candidates have similar-sounding addresses/property names. A
// thumbnail + identity + Match keeps that answerable without turning
// selection into its own control surface (falls back to the same empty-photo
// icon Home cards use elsewhere — no new placeholder system).
//
// `matchTrustworthy` gates whether `match`'s percentage is shown at all — see
// the comment on pickerMatches/commuteIsSelectedPriority below for why: this
// component itself has no opinion on trust, it just doesn't render a number
// it wasn't told to trust.
function PickerChip({ home, priorities, match, matchTrustworthy, matchOwner = null, isSelected, disabled, onToggle }) {
  const identity = homeIdentity(home, priorities);
  const showPhoto = Boolean(home.photoUrl);
  return (
    <button
      type="button"
      className={`hh-compare-picker-chip ${isSelected ? 'on' : ''}`}
      disabled={disabled}
      aria-pressed={isSelected}
      onClick={onToggle}
    >
      <span className="hh-compare-picker-thumb">
        {showPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <HomePhoto src={home.photoUrl} alt="" />
        ) : (
          <HomeIcon size={13} color="var(--ink-soft)" style={{ opacity: 0.6 }} />
        )}
      </span>
      <span className="hh-compare-picker-text">
        <span className="hh-compare-picker-name">{identity.primary}</span>
        {matchTrustworthy && match?.pct != null ? (
          <span className="hh-compare-picker-match" style={{ color: matchColor(match.pct) }}>{matchOwner ? `${matchOwner}: ` : ''}{match.pct}% Match</span>
        ) : matchTrustworthy ? (
          <span className="hh-compare-picker-match is-unset">Match unavailable</span>
        ) : (
          <span className="hh-compare-picker-match is-unset">Select to see Match</span>
        )}
      </span>
    </button>
  );
}

function CommuteValue({ result, destination, emphasized }) {
  const known = result?.status === 'ok' && Number.isFinite(result.minutes);
  const overBy = known && destination.maxDriveMinutes != null
    ? result.minutes - destination.maxDriveMinutes : 0;
  const text = known ? `${result.minutes} min`
    : (!result || result.status === 'idle' || result.status === 'loading') ? 'Calculating…' : 'Not available';
  return (
    <div className="hh-commute-value" style={{ color: emphasized ? 'var(--moss)' : 'var(--ink)', fontWeight: emphasized ? 700 : 500 }}>
      <div className="hh-mono">{text}</div>
      {overBy > 0 && <div style={{ color: 'var(--look-negative, var(--brick))', fontSize: 11, fontWeight: 600, marginTop: 2 }}>Over by {overBy} min</div>}
      {known && destination.maxDriveMinutes != null && overBy <= 0 && <div style={{ color: 'var(--positive)', fontSize: 11, fontWeight: 600, marginTop: 2 }}>Within {destination.maxDriveMinutes} min</div>}
    </div>
  );
}

function CommuteSection({ homes, destinations, diffsOnly, getResult, priorities }) {
  const hub = useSearchHub();
  const rows = destinations.map((destination) => {
    const results = homes.map((home) => getResult(home, destination));
    return { destination, results, shortest: uniqueShortestIndex(results) };
  }).filter(({ results }) => !diffsOnly || new Set(results.map(commuteResultSignature)).size > 1);

  if (!rows.length) return null;
  return (
    <section className="hh-commute-section">
      <h3 className="hh-serif" style={{ fontSize: 16, fontWeight: 600, marginBottom: 4, color: 'var(--ink)' }}>{hub.driveTimes}</h3>
      <p style={{ fontSize: 11.5, color: 'var(--ink-soft)', margin: '0 0 10px' }}>Your drive times from each home.</p>
      <div className="hh-commute-desktop hh-scrollx">
        <div style={{ display: 'grid', gridTemplateColumns: `200px repeat(${homes.length}, minmax(120px, 1fr))`, minWidth: 200 + homes.length * 120 }}>
          <div />
          {homes.map((home) => <div key={home.id} className="hh-commute-heading">{homeIdentity(home, priorities).primary}</div>)}
          {rows.map(({ destination, results, shortest }) => (
            <Fragment key={destination.id}>
              <div className="hh-commute-label"><strong>{destination.label}</strong>{destination.maxDriveMinutes != null && <span>{destination.maxDriveMinutes} min max</span>}</div>
              {results.map((result, index) => <CommuteValue key={homes[index].id} result={result} destination={destination} emphasized={index === shortest} />)}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="hh-commute-mobile">
        {rows.map(({ destination, results, shortest }) => (
          <div key={destination.id} className="hh-commute-mobile-group">
            <div className="hh-commute-label"><strong>{destination.label}</strong>{destination.maxDriveMinutes != null && <span>{destination.maxDriveMinutes} min max</span>}</div>
            {homes.map((home, index) => <div key={home.id} className="hh-commute-mobile-row"><span>{homeIdentity(home, priorities).primary}</span><CommuteValue result={results[index]} destination={destination} emphasized={index === shortest} /></div>)}
          </div>
        ))}
      </div>
    </section>
  );
}

// Shared row-comparison layout for Must-Haves, What matters to you, and
// {Singular} facts — each is "one row per criterion/fact, one value per
// home," which a desktop table reads fine but a 390px screen does not (see
// CommuteSection above, which already solved exactly this: render both a
// desktop grid and a vertical mobile grouping, then let CSS pick one per
// breakpoint instead of reproducing the table at phone width). `renderValue`
// stays a plain per-cell renderer so this has no opinion on what a "value"
// looks like — CriteriaValue's met/missed/unknown treatment for priority
// rows, or a formatted fact string for the Facts table, both pass through
// unchanged.
function CompareRowsSection({ title, legend, rows, homes, priorities, renderValue, labelColWidth = 200, minColWidth = 120 }) {
  if (!rows.length) return null;
  return (
    <section>
      {title && <h3 className="hh-serif" style={{ fontSize: 16, fontWeight: 600, marginBottom: legend ? 4 : 10, color: 'var(--ink)' }}>{title}</h3>}
      {legend}
      <div className="hh-compare-rows-desktop hh-scrollx">
        <div style={{ display: 'grid', gridTemplateColumns: `${labelColWidth}px repeat(${homes.length}, minmax(${minColWidth}px, 1fr))`, minWidth: labelColWidth + homes.length * minColWidth }}>
          <div />
          {homes.map((h) => <div key={h.id} className="hh-compare-rows-heading">{homeIdentity(h, priorities).primary}</div>)}
          {rows.map((row) => (
            <Fragment key={row.key}>
              <div className="hh-compare-rows-label">{row.label}</div>
              {row.values.map((value, i) => (
                <div key={row.key + '-' + i} className="hh-compare-rows-cell">{renderValue(value, homes[i], row)}</div>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <div className="hh-compare-rows-mobile">
        {rows.map((row) => (
          <div key={row.key} className="hh-compare-rows-mobile-group">
            <div className="hh-compare-rows-label">{row.label}</div>
            {row.values.map((value, i) => (
              <div key={row.key + '-' + i} className="hh-compare-rows-mobile-row">
                <span>{homeIdentity(homes[i], priorities).primary}</span>
                {renderValue(value, homes[i], row)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function CompareBoard({ homes: serverHomes, userId = null, priorities, coBuyerPerspectives = {}, commuteDestinations = [], readOnly = false, basePath = '/homes', perspectiveNames = null, placesInMatch = true }) {
  // The buyer's own Compare gets every home they can read, archived ones
  // included. A page restored from the client Router Cache can predate an
  // archive, restore or other save made since: a confirmed save newer than the
  // read wins, a newer read wins over the save, then archived homes are left
  // out (issue 208).
  const homes = useMemo(() => (userId ? withConfirmedSaves(userId, serverHomes).filter((home) => !isArchivedStatus(home.status)) : serverHomes), [userId, serverHomes]);
  const [selectedIds, setSelectedIds] = useState(() => homes.slice(0, Math.min(2, homes.length)).map((h) => h.id));
  const [diffsOnly, setDiffsOnly] = useState(true);
  const vocabulary = homeVocabulary(priorities);

  const toggle = (id) => setSelectedIds((prev) => {
    if (prev.includes(id)) return prev.filter((x) => x !== id);
    if (prev.length >= MAX_COMPARE) return prev;
    return [...prev, id];
  });

  // A quick Match badge for every candidate in the picker, not just the ones
  // currently selected — deliberately without commute evaluation, since that
  // needs an active comparison's commute matrix (see useCommuteMatrix below),
  // not a request fired for every home just to decorate the picker. Same
  // shared computeMatch as everywhere else, never a separate scoring path.
  //
  // Trust guard: a percentage is only ever labeled "Match" if it is provably
  // identical to what the same home would show once actually selected and
  // fully evaluated. That's true whenever the user hasn't selected "Commute"
  // as a location priority at all — computeMatch never looks at commute in
  // that case, with or without evaluation data, so the two calculations are
  // the same calculation. The moment Commute IS a selected priority, this
  // no-commute calculation and the real, commute-aware one selecting the
  // home would trigger can genuinely diverge (different evaluatedCount,
  // different pct) — so the picker shows no percentage at all rather than
  // one that might not match what the user sees a moment later. Detected
  // structurally from computeMatch's own `allSelected` (whether a
  // 'location:Commute' row was selected at all), not by re-deriving tier
  // logic here.
  const pickerMatches = useMemo(() => {
    const byId = new Map();
    homes.forEach((home) => byId.set(home.id, computeMatch(home, priorities)));
    return byId;
  }, [homes, priorities]);

  const commuteIsSelectedPriority = useMemo(
    () => Array.from(pickerMatches.values()).some((m) => m?.allSelected?.some((c) => c.key === 'location:Commute')),
    [pickerMatches]
  );
  // Package 6: the buyer's own drive-time destinations are route-based too.
  const pickerMatchTrustworthy = !commuteIsSelectedPriority && !commuteDestinations.some((d) => d.criterion === 'destination');

  const selected = useMemo(() => selectedIds.map((id) => homes.find((h) => h.id === id)).filter(Boolean), [selectedIds, homes]);
  const getCommuteResult = useCommuteMatrix(selected, commuteDestinations);
  const matches = selected.map((home) => computeMatch(
    home,
    priorities,
    evaluateDestinations(commuteDestinations, (destination) => getCommuteResult(home, destination))
  ));
  const factRows = homeFactRows(priorities).filter((row) => {
    if (!diffsOnly) return true;
    const values = selected.map((home) => row.get(home));
    return new Set(values.map((value) => value == null ? 'unknown' : String(value))).size > 1;
  });

  // One row per label the user selected as a priority, aligned across homes by label
  // (a priority either exists for every home's computeMatch result or none, since it's
  // driven by the same shared `priorities` object) — pulled from the same shared
  // Match 2.0 calculation, never a separate scoring path.
  const { mustRows, otherRows, allCriteriaCount } = useMemo(() => {
    const byLabel = new Map(); // label -> { tier, perHome: [c|null, ...] }
    matches.forEach((m, i) => {
      (m?.allSelected || []).forEach((c) => {
        if (!byLabel.has(c.label)) byLabel.set(c.label, { key: c.key, tier: c.tier, perHome: new Array(selected.length).fill(null) });
        byLabel.get(c.label).perHome[i] = c;
      });
    });
    const rows = Array.from(byLabel.entries()).map(([label, r]) => ({ label, ...r }));
    const differs = (row) => new Set(row.perHome.map(rowSignature)).size > 1;
    const visible = diffsOnly ? rows.filter(differs) : rows;
    return {
      mustRows: visible.filter((r) => r.tier === 'must'),
      otherRows: visible.filter((r) => r.tier !== 'must'),
      allCriteriaCount: rows.length,
    };
  }, [matches, selected.length, diffsOnly]);

  // Compare stays participant-aware, never a merged view: coBuyerPerspectives
  // only has entries for a home when the current search actually has another
  // participant (see resolveCoBuyerComparePerspectives) -- this never blends
  // Match, it just decides whether the collaboration copy below is shown at all.
  const isCollaborative = selected.some((home) => coBuyerPerspectives[home.id]);

  if (homes.length < 2) {
    return (
      <div className="hh-corner" style={{ border: '1px dashed var(--line)', borderRadius: 16, padding: '36px 24px', textAlign: 'center', color: 'var(--ink-soft)' }}>
        <Columns size={22} style={{ marginBottom: 8, opacity: 0.5 }} />
        <p className="hh-serif" style={{ fontSize: 18, color: 'var(--ink)', margin: '0 0 5px' }}>The showdown starts here.</p>
        <p style={{ fontSize: 13.5 }}>{vocabulary.apartment ? 'Pick 2–4 properties and see how they stack up.' : 'Pick 2–4 homes and see how they stack up.'}</p>
        {!readOnly && <Link className="hh-btn" href="/homes?add=1">{homes.length === 0 ? (vocabulary.apartment ? 'Add a property' : 'Add a home') : (vocabulary.apartment ? 'Add another property' : 'Add another home')}</Link>}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <div>
        <div className="hh-label" style={{ marginBottom: 8 }}>Choose {vocabulary.pluralLower} to compare {selectedIds.length >= MAX_COMPARE && <span>(max {MAX_COMPARE})</span>}</div>
        <div className="hh-compare-picker">
          {homes.map((h) => {
            const isSelected = selectedIds.includes(h.id);
            const disabled = !isSelected && selectedIds.length >= MAX_COMPARE;
            return (
              <PickerChip
                key={h.id}
                home={h}
                priorities={priorities}
                match={pickerMatches.get(h.id)}
                matchTrustworthy={pickerMatchTrustworthy}
                matchOwner={perspectiveNames?.own}
                isSelected={isSelected}
                disabled={disabled}
                onToggle={() => toggle(h.id)}
              />
            );
          })}
        </div>
      </div>

      {selected.length < 2 ? (
        <div className="hh-corner" style={{ border: '1px dashed var(--line)', borderRadius: 16, padding: '36px 24px', textAlign: 'center', color: 'var(--ink-soft)' }}>
          <Columns size={22} style={{ marginBottom: 8, opacity: 0.5 }} />
          <p style={{ fontSize: 13.5 }}>Pick at least two homes above to compare them.</p>
        </div>
      ) : (
        <>
          {/* Identification + the big picture: Match and Overall Feeling */}
          <div className="hh-compare-identity-scroll">
            <div className="hh-compare-identity-grid" data-count={selected.length} style={{ '--compare-count': selected.length }}>
              {selected.map((h, i) => (
                <HomeHeaderCard key={h.id} home={h} match={matches[i]} isFavorite={h.isFavorite} coBuyerPerspective={coBuyerPerspectives[h.id]} searchType={priorities.searchType} priorities={priorities} basePath={basePath} vocabulary={vocabulary} isCollaborative={isCollaborative} readOnly={readOnly} names={perspectiveNames} placesInMatch={placesInMatch} />
              ))}
            </div>
          </div>

          {(mustRows.length > 0 || otherRows.length > 0 || commuteDestinations.length > 0 || factRows.length > 0 || allCriteriaCount > 0) && (
            <div className="hh-compare-diff-toggle" role="group" aria-label="Comparison detail level">
              <button type="button" className={diffsOnly ? 'active' : ''} aria-pressed={diffsOnly} onClick={() => setDiffsOnly(true)}>Showing differences only</button>
              <button type="button" className={!diffsOnly ? 'active' : ''} aria-pressed={!diffsOnly} onClick={() => setDiffsOnly(false)}>Show all ({allCriteriaCount})</button>
            </div>
          )}

          {/* Must-Haves */}
          <CompareRowsSection
            title={perspectiveNames ? `Must-Haves for ${perspectiveNames.own}` : 'Must-Haves'}
            legend={<p className="hh-compare-legend"><span className="is-met">✓ Meets preference</span><span className="is-missed">— Doesn't meet</span><span className="is-unknown">? Not evaluated</span></p>}
            rows={mustRows.map((row) => ({ key: row.key, label: rowDisplayLabel(row), values: row.perHome }))}
            homes={selected}
            priorities={priorities}
            renderValue={(c) => <CriteriaValue c={c} />}
          />

          {commuteDestinations.length > 0 && <CommuteSection homes={selected} destinations={commuteDestinations} diffsOnly={diffsOnly} getResult={getCommuteResult} priorities={priorities} />}

          {/* What Matters to You */}
          <CompareRowsSection
            title={perspectiveNames ? `What matters to ${perspectiveNames.own}` : 'What Matters to You'}
            rows={otherRows.map((row) => ({ key: row.key, label: rowDisplayLabel(row), values: row.perHome }))}
            homes={selected}
            priorities={priorities}
            renderValue={(c) => <CriteriaValue c={c} />}
          />

          {mustRows.length === 0 && otherRows.length === 0 && diffsOnly && (
            <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', fontStyle: 'italic' }}>These homes look the same on everything {perspectiveNames ? `${perspectiveNames.own} said` : "you've told us"} matters — toggle to "show all" to see the full picture.</p>
          )}

          {/* Participant-specific context returned by the secure perspective boundary. */}
          {selected.some((home) => coBuyerPerspectives[home.id]?.differentTakes?.length > 0) && (
            <details className="hh-details hh-different-takes" open>
              <summary>Different Takes</summary>
              <p className="hh-different-takes-intro">You both evaluated these, and experienced them differently.</p>
              <div className="hh-compare-notes">
                {selected.map((home) => (
                  <div key={home.id} className="hh-different-takes-home">
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 8 }}>{homeIdentity(home, priorities).primary}</div>
                    {(coBuyerPerspectives[home.id]?.differentTakes || []).map((take) => (
                      <div key={take.key} className="hh-different-take">
                        <strong>{criterionDisplayLabel(take.key.split(':')[0], take.label)}</strong>
                        <div><span><b>You</b> {take.youLiked ? 'Liked' : "Didn't like"}</span><span><b>Collaborator</b> {take.coBuyerLiked ? 'Liked' : "Didn't like"}</span></div>
                      </div>
                    ))}
                    {!coBuyerPerspectives[home.id]?.differentTakes?.length && <div style={{ fontSize: 12, color: 'var(--ink-soft)', fontStyle: 'italic' }}>No different takes here.</div>}
                  </div>
                ))}
              </div>
            </details>
          )}

          <details className="hh-details">
            <summary>{vocabulary.singular} Facts</summary>
            <div style={{ marginTop: 10 }}>
              <CompareRowsSection
                rows={factRows.map((row) => ({ key: row.key, label: row.label, values: selected.map((h) => row.get(h)), fmt: row.fmt }))}
                homes={selected}
                priorities={priorities}
                labelColWidth={160}
                minColWidth={100}
                renderValue={(v, h, row) => <span className="hh-mono" style={{ color: 'var(--ink)', fontWeight: 500 }}>{row.fmt(v, h)}</span>}
              />
            </div>
          </details>

          <details className="hh-details">
            <summary>What Stood Out</summary>
            <div className="hh-compare-notes" style={{ marginTop: 10 }}>
              {selected.map((h) => {
                // Shown exactly as written — never split on commas ("Bright, open living room" is one phrase).
                const liked = freeformText(h.pros);
                const disliked = freeformText(h.cons);
                return (
                  <div key={h.id} style={{ border: '1px solid var(--line)', borderRadius: 14, padding: 14, background: 'var(--paper-raised)' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 8 }}>{homeIdentity(h, priorities).primary}</div>
                    {liked && (
                      <div className="hh-compare-freeform" style={{ fontSize: 12, color: 'var(--ink)', marginBottom: 6 }}><strong style={{ color: 'var(--moss)' }}>Liked: </strong>{liked}</div>
                    )}
                    {disliked && (
                      <div className="hh-compare-freeform" style={{ fontSize: 12, color: 'var(--ink)' }}><strong style={{ color: 'var(--look-negative, var(--brick))' }}>Didn't like: </strong>{disliked}</div>
                    )}
                    {!liked && !disliked && <div style={{ fontSize: 12, color: 'var(--ink-soft)', fontStyle: 'italic' }}>Nothing noted yet.</div>}
                  </div>
                );
              })}
            </div>
          </details>
          {/* The dedicated "Notes" section that used to live here duplicated
              the exact same home.notes text now surfaced on each contender
              card above (see HomeHeaderCard's note excerpt) -- this was
              presentation deduplication only, home.notes and its Home Detail
              edit path are untouched. */}
        </>
      )}
    </div>
  );
}
