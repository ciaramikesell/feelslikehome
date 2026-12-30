'use client';

import { useEffect, useState, Fragment } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Home as HomeIcon, Columns, Footprints, SlidersHorizontal, Map, Users, User, Search, Plus, Heart, DoorOpen, Sparkles, Scale, Compass, X, CircleHelp, ChevronRight, UserPlus, Archive as ArchiveIcon, LogOut } from 'lucide-react';
import { BrandMark } from '@/components/ui';
import { PRIMARY_TABS, MOBILE_PRIMARY_TABS } from '@/lib/constants';
import { homeVocabulary } from '@/lib/homePresentation';
import { createClient } from '@/lib/supabase/client';
import { updateProfileName } from '@/lib/supabase/data';
import { isNativeApp } from '@/lib/platform';
import SearchSwitcher, { SearchSwitchOptions } from '@/components/SearchSwitcher';
import InviteCoBuyer from '@/components/InviteCoBuyer';
import BetaFeedback from '@/components/BetaFeedback';
import Sheet from '@/components/Sheet';
import { FeatureFlagsProvider } from '@/components/FeatureFlags';
import { REFLECTION_TUTORIAL_LINE } from '@/lib/touringLifecycle';
import { searchHub } from '@/lib/searchHub';
import { privateToEach } from '@/lib/collaborationPrivacy';

const TAB_ICONS = {
  homes: HomeIcon,
  tour: Footprints,
  compare: Columns,
  map: Map,
  search: SlidersHorizontal,
};

// Narrow-viewport-only replacement for the desktop top tab bar — see
// .hh-mobile-nav / .hh-tabs in globals.css for the display toggle between
// them. A route is "active" for its own page and anything nested under it
// (e.g. /homes/[homeId] still highlights Homes), unlike the desktop tabs'
// exact-match check, since a fixed bottom bar needs to read as "where am I"
// even while drilled into a detail screen. `highlightKey` lights up one item
// during the first-run tour (see MobileFirstRunTour) — undefined/no match
// the rest of the time.
function MobileNav({ pathname, vocabulary, highlightKey, hub }) {
  return (
    <nav className="hh-mobile-nav" aria-label="Primary navigation">
      {MOBILE_PRIMARY_TABS.map((tab) => {
        // A Home Discovery VNext buyer's priorities live in Home Profile.
        const { key, label, href } = tab.key === 'search' && hub.isHomeProfile ? { key: 'search', label: 'Profile', href: '/profile' } : tab;
        const Icon = TAB_ICONS[key];
        const presentationLabel = key === 'homes' ? vocabulary.plural : label;
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={key} href={href} className={`hh-mobile-nav-item ${active ? 'active' : ''} ${key === highlightKey ? 'hh-tour-highlight' : ''}`} aria-current={active ? 'page' : undefined}>
            <span className="hh-mobile-nav-icon"><Icon size={21} strokeWidth={active ? 2.3 : 2} aria-hidden="true" /></span>
            <span className="hh-mobile-nav-label">{presentationLabel}</span>
          </Link>
        );
      })}
    </nav>
  );
}

// Focused mobile subpages (My Search's editors) own the whole phone screen: their
// own back/cancel header and a sticky save action replace the shared header and
// bottom navigation below the phone breakpoint (see .hh-focused-route in
// globals.css). Desktop chrome is unchanged on these routes.
// Explore My Priorities (/search/explore, behind FLH_ONBOARDING_V3) is the
// category walkthrough with its own top bar and footer, so it is focused too
// (not found while the flag is off).
export const FOCUSED_MOBILE_ROUTES = Object.freeze(['/search/priorities', '/search/places', '/search/explore']);

// Device-specific by design for V1 — see MOBILE_TOUR_DISMISS_KEY usage below.
const MOBILE_TOUR_DISMISS_KEY = 'flh-mobile-tour-dismissed';

// The four real nav items the tour walks through, in order. Map is
// intentionally excluded per product direction. Vocabulary-adaptive copy
// mirrors how the rest of the app never hardcodes "home" for apartment
// search types.
function mobileTourSteps(vocabulary, hub) {
  return [
    { key: 'homes', label: vocabulary.plural, body: `Your contenders live here. Add ${vocabulary.pluralLower} as you find them and keep everything in one place.` },
    { key: 'tour', label: 'Tour', body: `Keep track of the ${vocabulary.pluralLower} you want to see.` },
    { key: 'compare', label: 'Compare', body: 'See where your strongest contenders differ.' },
    { key: 'search', label: hub.isHomeProfile ? 'Profile' : 'Search', body: 'This is where what matters to you lives. Change it anytime.' },
  ];
}

// Contextual coach-mark tour, replacing the old full-page tutorial modal.
// The user stays on Homes the whole time (AppShell only renders this while
// pathname === '/homes' — see the gate below); each step highlights one real
// nav item via MobileNav's `highlightKey` and a small callout near it
// explains it, with the rest of the screen dimmed by a backdrop that sits
// below the nav's z-index so the nav itself stays undimmed. Step index is
// owned by AppShell (not here) because the highlight lives in a sibling
// component (MobileNav), not inside this one.
//
// Structured so a future "Replay mobile tour" control (e.g. from How to Use)
// only needs to clear MOBILE_TOUR_DISMISS_KEY and reset step to 0 — not
// built here, per scope, but nothing here stands in the way of it.
function MobileFirstRunTour({ vocabulary, hub, step, onNext, onFinish }) {
  const steps = mobileTourSteps(vocabulary, hub);
  const isFinal = step >= steps.length;
  const current = steps[step];

  return (
    <>
      <div className="hh-tour-backdrop" onMouseDown={onFinish} />
      {!isFinal && current && (
        <div className={`hh-tour-callout hh-tour-callout-${current.key}`} role="dialog" aria-modal="true" aria-labelledby="mobile-tour-step-title">
          <div id="mobile-tour-step-title" className="hh-serif" style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>{current.label}</div>
          <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.5, margin: '0 0 12px' }}>{current.body}</p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <button type="button" className="hh-btn hh-btn-ghost" style={{ fontSize: 11.5, padding: '5px 9px' }} onClick={onFinish}>Skip</button>
            <span style={{ fontSize: 10.5, color: 'var(--ink-soft)' }}>{step + 1} of {steps.length}</span>
            <button type="button" className="hh-btn" style={{ fontSize: 11.5, padding: '5px 11px' }} onClick={onNext}>Next</button>
          </div>
        </div>
      )}
      {isFinal && (
        <div className="hh-tour-callout hh-tour-callout-final" role="dialog" aria-modal="true" aria-labelledby="mobile-tour-final-title">
          <div id="mobile-tour-final-title" className="hh-serif" style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)', marginBottom: 4 }}>You&apos;re ready.</div>
          <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', lineHeight: 1.5, margin: '0 0 14px' }}>Add a {vocabulary.singularLower} and we&apos;ll take it from there.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="hh-btn" style={{ fontSize: 12.5, padding: '6px 13px' }} onClick={onFinish}>Got it</button>
          </div>
        </div>
      )}
    </>
  );
}

// Plain-language explanation of the whole workflow. Purely presentational — no
// database field, no localStorage, nothing persisted; the modal just closes on
// its own state, so a returning user who already knows the app can ignore it.
const HOW_TO_STEPS = [
  { title: 'Find homes wherever you already look', body: 'Start on Zillow, Realtor.com, Homes.com, builder websites, rental sites — wherever you normally search. Feels Like Home is not a listing-search engine.', icon: Search },
  { title: 'Bring the contenders here', body: "Add the homes you're actually considering. We'll keep them together and help you see how each lines up with what matters to you. Map is another view of the homes already in your search.", icon: Plus },
  { title: "Decide what's worth seeing", body: 'Favorite the standouts and use Want to Tour to narrow the field. Fewer tabs, better contenders.', icon: Heart },
  { title: 'Go see them', body: 'Pictures only tell you so much. A house can check every box and still not feel like home.', icon: DoorOpen },
  { title: 'Tell us how it actually felt', body: "After touring, record Overall Feeling and weigh in on the light, flow, and other things a listing couldn't really tell you.", icon: Sparkles },
  { title: 'Compare your finalists', body: "At some point, you're not looking for more homes — you're choosing between the right ones. Use Compare when the question becomes, “Which of these is actually right for me?”", icon: Scale },
];

// Post-Tour Reflections (D2, FLH_TOUR_REFLECTIONS with Touring on, eligible
// buyer searches only): Favorites now come from how a visit felt, so the two
// steps that taught the retired Favorite-before-touring and Overall Feeling
// flows are re-worded. Every other step, and the flag-off copy, is unchanged.
const REFLECTION_STEP_COPY = {
  "Decide what's worth seeing": 'Use Want to Tour to narrow the field to the homes worth seeing in person. Fewer tabs, better contenders.',
  'Tell us how it actually felt': `${REFLECTION_TUTORIAL_LINE} Homes that felt like home become your Favorites, and anything you want to remember stays private unless you choose to share it.`,
};

export function howToSteps({ tourReflections = false } = {}) {
  if (!tourReflections) return HOW_TO_STEPS;
  return HOW_TO_STEPS.map((step) => (REFLECTION_STEP_COPY[step.title] ? { ...step, body: REFLECTION_STEP_COPY[step.title] } : step));
}

function HowToUseModal({ onClose, hub, tourReflections = false }) {
  return (
    <Sheet open onClose={onClose} title="How Feels Like Home works" size="journey" className="hh-how-to">
      <div className="hh-how-to-intro">
        <p>
          You found the homes. We&apos;ll help you choose.
        </p>
      </div>

      <ol className="hh-how-to-steps">
        {howToSteps({ tourReflections }).map((step, i) => {
          const Icon = step.icon;
          return (
            <li key={step.title} className="hh-how-to-step">
              <span className="hh-how-to-number" aria-hidden="true">{i + 1}</span>
              <div className="hh-how-to-step-copy">
                <span className="hh-how-to-icon" aria-hidden="true"><Icon size={16} strokeWidth={1.8} /></span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="hh-how-to-notes">
        <section className="hh-how-to-note hh-how-to-match">
          <h3>Match on paper</h3>
          <p>
            <strong>Match shows how the known information about a home lines up with what matters to you.</strong> Your Must Haves, Important features, and Nice to Haves shape the score, while unknown details don&apos;t count against a home. It&apos;s a useful on-paper view — not a prediction of whether you&apos;ll love the home. Overall Feeling stays separate because that comes from being there.
          </p>
        </section>
        <section className="hh-how-to-note hh-how-to-together">
          <h3>Searching together</h3>
          <p>
            <strong>The house is ours. The opinion is mine. The conversation is shared.</strong> People in a shared search can see each other&apos;s search-specific priorities and opinions, but only their author can change them. Each person keeps an independent Match and Overall Feeling — there is no combined score or winner. Your {privateToEach(hub.isHomeProfile)} stay private to you.
          </p>
        </section>
      </div>

      <div className="hh-how-to-actions">
        <button className="hh-btn" onClick={onClose}>Got it</button>
      </div>
    </Sheet>
  );
}

// Native My Homes header (iPhone shell only; hidden everywhere else by CSS):
// the wordmark plus two icons. Help opens How it works. The search-context
// icon (one person / two people) opens this sheet, which gathers what the web
// header shows as text links: who this search is with, search switching,
// invitations, Account & Settings, Realtor links and Sign out. Nothing here is
// new behavior; each row reuses the existing destination or component.
function NativeSearchContextSheet({ open, onClose, userId, accessibleSearches, activeSearchId, isCollaborative, showRealtorLinks, onSignOut, showHomeProfile = false, exploringFirst = false, hub }) {
  const [inviting, setInviting] = useState(false);
  const active = accessibleSearches?.find((search) => search.id === activeSearchId) || accessibleSearches?.[0] || null;
  const isOwner = active?.relationshipType === 'owner';
  const ContextIcon = isCollaborative ? Users : User;
  return (
    <>
      <Sheet open={open && !inviting} onClose={onClose} title="Your search" size="compact" className="hh-native-context-sheet">
        <div className="hh-native-context-status">
          <span className="hh-native-context-icon" aria-hidden="true"><ContextIcon size={20} /></span>
          <div>
            <strong>{isCollaborative ? 'Searching together' : 'Searching alone'}</strong>
            {active && <span>{active.label}{isCollaborative ? ' · your own Match' : ''}</span>}
          </div>
        </div>
        {accessibleSearches?.length > 1 && (
          <section className="hh-native-context-section" aria-labelledby="native-switch-search">
            <h3 id="native-switch-search">Switch search</h3>
            <SearchSwitchOptions userId={userId} searches={accessibleSearches} activeSearchId={activeSearchId} onSwitched={onClose} />
          </section>
        )}
        <ul className="hh-native-context-links" role="list">
          {isOwner && !isCollaborative && (
            <li><button type="button" onClick={() => setInviting(true)} aria-haspopup="dialog"><UserPlus size={18} aria-hidden="true" /><span>Invite someone to search with you</span><ChevronRight size={16} aria-hidden="true" /></button></li>
          )}
          {isCollaborative && (
            <li><Link href={hub.peopleHref} onClick={onClose}><Users size={18} aria-hidden="true" /><span>People in this search</span><ChevronRight size={16} aria-hidden="true" /></Link></li>
          )}
          {showHomeProfile && <li><Link href="/profile" onClick={onClose}><HomeIcon size={18} aria-hidden="true" /><span>My Home Profile</span><ChevronRight size={16} aria-hidden="true" /></Link></li>}
          {exploringFirst && <li><Link href="/discovery" onClick={onClose}><HomeIcon size={18} aria-hidden="true" /><span>Start Home Discovery</span><ChevronRight size={16} aria-hidden="true" /></Link></li>}
          <li><Link href="/archive" onClick={onClose}><ArchiveIcon size={18} aria-hidden="true" /><span>Archived homes</span><ChevronRight size={16} aria-hidden="true" /></Link></li>
          {showRealtorLinks && <li><Link href="/realtor" onClick={onClose}><Compass size={18} aria-hidden="true" /><span>Realtor Home</span><ChevronRight size={16} aria-hidden="true" /></Link></li>}
          {showRealtorLinks && <li><Link href="/people" onClick={onClose}><Users size={18} aria-hidden="true" /><span>My Clients</span><ChevronRight size={16} aria-hidden="true" /></Link></li>}
          <li><Link href="/account" onClick={onClose}><User size={18} aria-hidden="true" /><span>Account &amp; Settings</span><ChevronRight size={16} aria-hidden="true" /></Link></li>
          <li><button type="button" onClick={onSignOut}><LogOut size={18} aria-hidden="true" /><span>Sign out</span></button></li>
        </ul>
      </Sheet>
      {open && inviting && active && <InviteCoBuyer searchId={active.id} userId={userId} embedded onClose={() => { setInviting(false); onClose(); }} />}
    </>
  );
}

// Existing beta accounts predate name capture at signup (see the account
// name-capture migration) and must keep working with no forced re-auth and
// no manual backfill — so this is a dismissible, non-blocking nudge, not a
// gate. Same localStorage-dismiss mechanism as the mobile tour/install
// banner: per-device, no schema change, no risk of a redirect loop.
const NAME_PROMPT_DISMISS_KEY = 'flh-name-prompt-dismissed';

function NameCompletionPrompt({ userId, onSaved }) {
  const [dismissed, setDismissed] = useState(true);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    try { setDismissed(localStorage.getItem(NAME_PROMPT_DISMISS_KEY) === '1'); } catch { setDismissed(false); }
  }, []);

  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(NAME_PROMPT_DISMISS_KEY, '1'); } catch { /* best-effort; never blocks dismissal */ }
  };

  const save = async (event) => {
    event.preventDefault();
    if (!firstName.trim() || !lastName.trim()) { setError('Please enter your first and last name.'); return; }
    setBusy(true); setError('');
    try {
      await updateProfileName(createClient(), userId, firstName, lastName);
      onSaved?.();
      dismiss();
    } catch {
      setError("We couldn't save that. Please try again.");
      setBusy(false);
    }
  };

  if (dismissed) return null;
  return (
    <div className="hh-name-prompt" role="region" aria-label="Add your name">
      <form onSubmit={save}>
        <div>
          <strong>Add your name</strong>
          <p>Helps the people you&apos;re searching or working with know who they&apos;re talking to.</p>
        </div>
        <div className="hh-name-prompt-fields">
          <input className="afh-input hh-name-prompt-input" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="First name" autoComplete="given-name" aria-label="First name" />
          <input className="afh-input hh-name-prompt-input" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Last name" autoComplete="family-name" aria-label="Last name" />
          <button type="submit" className="hh-btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
        {error && <p className="hh-error-text" role="alert">{error}</p>}
      </form>
      <button type="button" className="hh-name-prompt-dismiss" onClick={dismiss} aria-label="Dismiss">
        <X size={15} />
      </button>
    </div>
  );
}

export default function AppShell({ children, userEmail, userId, firstName = null, accessibleSearches, activeSearchId, priorities, searchIntent, isCollaborative = false, appVersion, workspace = 'buyer', features = null, tourReflections = false, homeProfileEnabled = false, exploringFirst = false, look = null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [howToOpen, setHowToOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [tourDismissed, setTourDismissed] = useState(true);
  const [tourEligibleDevice, setTourEligibleDevice] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [native, setNative] = useState(false);
  const vocabulary = homeVocabulary(priorities);
  const hasRealtorRelationships = accessibleSearches?.some((search) => search.relationshipType === 'realtor');
  const isRealtorWorkspace = workspace === 'realtor';
  // The Home Profile (Home Discovery V9, off in Production) for a Home to Buy
  // search. With the flag off nothing here changes.
  const showHomeProfile = homeProfileEnabled && workspace === 'buyer' && searchIntent === 'purchase';
  // With Home Discovery VNext it replaces My Search instead of joining it.
  const hub = searchHub(features?.homeProfileHub);
  // Search-scoped chrome (tabs, switcher, My Search) only renders with a buyer
  // search; Realtor workspaces and a search-less Account page have none.
  const hasBuyerSearch = workspace === 'buyer';

  // One centralized native marker (hh-native) for native-only presentation.
  // Safe areas are NOT gated on it: they are owned by the body-level
  // safe-area contract in globals.css, driven by env(safe-area-inset-*),
  // which is simply 0 wherever nothing overlaps the page.
  useEffect(() => { if (isNativeApp()) setNative(true); }, []);

  // Reads localStorage once after mount — same mechanism and key style as
  // InstallPrompt's install-banner dismissal (flh-install-dismissed) — rather
  // than the search-priorities JSONB round trip this used previously. That
  // approach could reappear right after being dismissed: the write was an
  // async, fire-and-forget save, and a navigation immediately afterward could
  // re-fetch server-side priorities before the write had committed, showing
  // the tour again. A synchronous, local, per-device flag has no such race,
  // survives refresh trivially, and the product direction explicitly accepts
  // device/browser-specific dismissal for V1 — no schema/migration involved
  // either way. Viewport is also checked only once here, not on resize.
  useEffect(() => {
    let dismissed = true;
    try { dismissed = localStorage.getItem(MOBILE_TOUR_DISMISS_KEY) === '1'; } catch { dismissed = true; }
    setTourDismissed(dismissed);
    setTourEligibleDevice(window.matchMedia('(max-width: 700px)').matches);
  }, []);

  // The tour only ever shows on the Homes screen (per product direction —
  // the user learns the real nav without leaving it), so navigating away
  // simply unmounts it; navigating back before finishing starts over at step
  // 0, which is fine for something this short-lived.
  const tourOpen = tourEligibleDevice && !tourDismissed && pathname === '/homes';
  useEffect(() => { if (tourOpen) setTourStep(0); }, [tourOpen]);

  const finishTour = () => {
    setTourDismissed(true);
    try { localStorage.setItem(MOBILE_TOUR_DISMISS_KEY, '1'); } catch { /* best-effort; never blocks dismissal */ }
  };

  const signOut = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push('/');
    router.refresh();
  };

  return (
    <div data-flh-look={look || undefined} className={`hh-root ${native ? 'hh-native' : ''} ${pathname === '/homes' ? 'hh-homes-route' : ''} ${FOCUSED_MOBILE_ROUTES.includes(pathname) ? 'hh-focused-route' : ''}`}>
      <div className={`hh-app-frame ${pathname === '/map' ? 'hh-map-frame' : ''}`}>
        {/* Approved My Homes header (Phase 1): a quiet utility row, the centered
            wordmark, then the centered primary
            navigation. Realtor and Account workspaces keep the same shell
            without the search-scoped pieces. The house mark sits beside the
            wordmark everywhere except the approved Home Discovery VNext header. */}
        <header className="hh-app-header">
          <nav className="hh-utility-nav" aria-label="Account and search">
            <div className="hh-utility-group">
              {hasBuyerSearch && !hub.isHomeProfile && <Link
                href="/search"
                className={`hh-shell-action hh-shell-action-primary ${pathname === '/search' || pathname.startsWith('/search/') ? 'active' : ''}`}
                aria-current={pathname === '/search' ? 'page' : undefined}
              >
                My Search
              </Link>}
              {(showHomeProfile || (hasBuyerSearch && hub.isHomeProfile)) && <Link
                href="/profile"
                className={`hh-shell-action hh-shell-action-primary ${pathname === '/profile' ? 'active' : ''}`}
                aria-current={pathname === '/profile' ? 'page' : undefined}
              >
                Home Profile
              </Link>}
              {exploringFirst && <Link href="/discovery" className="hh-shell-action hh-shell-action-primary">Home Discovery</Link>}
              <Link href="/account" className={`hh-shell-action hh-account-entry ${pathname === '/account' ? 'active' : ''}`} aria-label="Account & Settings" aria-current={pathname === '/account' ? 'page' : undefined}>
                <span className="hh-account-entry-label">Account</span>
              </Link>
              {hasBuyerSearch && accessibleSearches && accessibleSearches.length > 1 && (
                <SearchSwitcher userId={userId} searches={accessibleSearches} activeSearchId={activeSearchId} />
              )}
              {hasBuyerSearch && isCollaborative && <span className="hh-collaboration-pill" title="Searching together"><Users size={13} aria-hidden="true" /> Searching together</span>}
            </div>
            <div className="hh-utility-group hh-utility-group-end">
              {(isRealtorWorkspace || hasRealtorRelationships) && <Link href="/realtor" className={`hh-shell-action hh-people-entry ${pathname === '/realtor' ? 'active' : ''}`}><Compass size={14} aria-hidden="true" /> Realtor Home</Link>}
              {(isRealtorWorkspace || hasRealtorRelationships) && <Link href="/people" className={`hh-shell-action hh-people-entry ${pathname.startsWith('/people') ? 'active' : ''}`}><Users size={14} aria-hidden="true" /> My Clients</Link>}
              {/* A Realtor can always start (or return to) their own home search: Homes, or onboarding if they haven't begun one. */}
              {isRealtorWorkspace && <Link href="/homes" className="hh-shell-action hh-people-entry"><HomeIcon size={14} aria-hidden="true" /> My home search</Link>}
              <button type="button" className="hh-shell-action hh-shell-action-help" onClick={() => setHowToOpen(true)}>
                How it works
              </button>
              <button type="button" className="hh-shell-action hh-shell-action-quiet hh-sign-out" onClick={signOut}>
                Sign out
              </button>
            </div>
          </nav>
          <div className="hh-brand-lockup">
            <Link href="/" className="hh-brand-link" aria-label="Feels Like Home">
              {!look && <span className="hh-brand-mark" aria-hidden="true"><BrandMark size={40} /></span>}
              <p className="hh-brand-wordmark" aria-hidden="true">Feels Like <span>Home</span></p>
            </Link>
            <p className="hh-brand-tagline">THE HOME MATCHMAKER</p>
          </div>
          {hasBuyerSearch && pathname === '/homes' && (
            <div className="hh-native-header-actions">
              <button type="button" className="hh-native-icon-button" onClick={() => setHowToOpen(true)} aria-label="How Feels Like Home works" aria-haspopup="dialog">
                <CircleHelp size={21} strokeWidth={1.9} aria-hidden="true" />
              </button>
              <button type="button" className="hh-native-icon-button" onClick={() => setContextOpen(true)} aria-haspopup="dialog" aria-label={`${isCollaborative ? 'Searching together' : 'Searching alone'}. Search and account options`}>
                {isCollaborative ? <Users size={21} strokeWidth={1.9} aria-hidden="true" /> : <User size={21} strokeWidth={1.9} aria-hidden="true" />}
              </button>
            </div>
          )}
        </header>

        {!firstName && <NameCompletionPrompt userId={userId} onSaved={() => router.refresh()} />}

        {hasBuyerSearch && <nav className="hh-tabs" aria-label="Primary navigation">
          {PRIMARY_TABS.map(({ key, label, href, muted }) => {
            const presentationLabel = key === 'homes' ? vocabulary.plural : label;
            const active = pathname === href;
            return (
              <Link key={key} href={href} className={`hh-tab ${active ? 'active' : ''} ${muted ? 'is-muted' : ''}`} aria-current={active ? 'page' : undefined}>
                {presentationLabel}
              </Link>
            );
          })}
        </nav>}

        {/* Keyed by the active search: switching searches remounts every page's
            client state (homes list, My Search editor, Compare, Map), so nothing
            from the previous search can linger after the server re-resolves it. */}
        <FeatureFlagsProvider value={features}><Fragment key={activeSearchId || workspace}>{children}</Fragment></FeatureFlagsProvider>
      </div>

      {hasBuyerSearch && <MobileNav pathname={pathname} vocabulary={vocabulary} hub={hub} highlightKey={tourOpen ? mobileTourSteps(vocabulary, hub)[tourStep]?.key : undefined} />}

      {tourOpen && (
        <MobileFirstRunTour
          vocabulary={vocabulary}
          hub={hub}
          step={tourStep}
          onNext={() => setTourStep((s) => s + 1)}
          onFinish={finishTour}
        />
      )}
      {howToOpen && <HowToUseModal hub={hub} onClose={() => setHowToOpen(false)} tourReflections={tourReflections} />}
      {hasBuyerSearch && pathname === '/homes' && (
        <NativeSearchContextSheet
          open={contextOpen} onClose={() => setContextOpen(false)} userId={userId} accessibleSearches={accessibleSearches}
          activeSearchId={activeSearchId} isCollaborative={isCollaborative} showRealtorLinks={isRealtorWorkspace || hasRealtorRelationships} onSignOut={signOut} showHomeProfile={showHomeProfile} exploringFirst={exploringFirst} hub={hub}
        />
      )}
      <BetaFeedback userId={userId} searchId={activeSearchId || undefined} searchType={searchIntent || undefined} appVersion={appVersion} />
    </div>
  );
}
