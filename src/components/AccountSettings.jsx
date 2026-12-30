'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CircleHelp, LogOut, MessageSquare, Share, SlidersHorizontal, UserRound } from 'lucide-react';
import { useSearchHub } from '@/components/FeatureFlags';
import { createClient } from '@/lib/supabase/client';
import { updateProfileName } from '@/lib/supabase/data';
import ShareTutorial from '@/components/ShareTutorial';
import { feedbackAvailable, openFeedbackDrawer } from '@/lib/feedbackEntry';

// Account & Settings: profile, access, and session. It never needs an active
// buyer search. Access is described only from what the product actually has:
// there is no paid-access entitlement in the app or database today, so none is
// claimed here.
export default function AccountSettings({ userId, email, firstName, lastName, searchSummary }) {
  const hub = useSearchHub();
  const router = useRouter();
  const [first, setFirst] = useState(firstName);
  const [last, setLast] = useState(lastName);
  const [state, setState] = useState('idle');
  const [shareTutorialOpen, setShareTutorialOpen] = useState(false);
  const dirty = first.trim() !== firstName.trim() || last.trim() !== lastName.trim();

  const saveName = async (event) => {
    event.preventDefault();
    if (!first.trim() || !last.trim()) { setState('invalid'); return; }
    setState('saving');
    try {
      await updateProfileName(createClient(), userId, first, last);
      setState('saved');
      router.refresh();
    } catch {
      setState('error');
    }
  };

  const signOut = async () => {
    await createClient().auth.signOut();
    router.push('/');
    router.refresh();
  };

  return (
    <main className="flh-account">
      <header className="flh-account-header">
        <p className="flh-eyebrow">Account &amp; Settings</p>
        <h1 className="hh-serif">Your account</h1>
      </header>

      <section className="flh-card flh-account-section" aria-labelledby="account-profile">
        <h2 id="account-profile" className="flh-section-kicker"><UserRound size={14} aria-hidden="true" /> Profile</h2>
        <form onSubmit={saveName} className="flh-account-form">
          <div className="flh-account-name-row">
            <div><label className="hh-label" htmlFor="account-first">First name</label><input id="account-first" className="hh-input" value={first} onChange={(e) => { setFirst(e.target.value); setState('idle'); }} autoComplete="given-name" /></div>
            <div><label className="hh-label" htmlFor="account-last">Last name</label><input id="account-last" className="hh-input" value={last} onChange={(e) => { setLast(e.target.value); setState('idle'); }} autoComplete="family-name" /></div>
          </div>
          <div><span className="hh-label">Email</span><p className="flh-account-value">{email || 'No email on file'}</p></div>
          <div className="flh-account-actions">
            <button type="submit" className="hh-btn" disabled={!dirty || state === 'saving'}>{state === 'saving' ? 'Saving…' : 'Save name'}</button>
            <span role="status" className="flh-account-status">
              {state === 'saved' && 'Saved.'}
              {state === 'invalid' && 'Please enter your first and last name.'}
              {state === 'error' && 'We couldn’t save that. Please try again.'}
            </span>
          </div>
        </form>
      </section>

      <section className="flh-card flh-account-section" aria-labelledby="account-access">
        <h2 id="account-access" className="flh-section-kicker">My access</h2>
        <p className="flh-account-copy">Everything in Feels Like Home today is included with your account. There’s nothing to upgrade or manage here yet.</p>
      </section>

      <section className="flh-card flh-account-section" aria-labelledby="account-search">
        <h2 id="account-search" className="flh-section-kicker"><SlidersHorizontal size={14} aria-hidden="true" /> Your search</h2>
        {searchSummary ? <>
          <p className="flh-account-copy">{searchSummary.participantCount > 1 ? `A shared search with ${searchSummary.participantCount} people.` : 'A search just for you.'}{!searchSummary.isOwner && ' You were invited to it.'}</p>
          <Link className="hh-btn hh-btn-ghost" href={hub.href}>Open {hub.name}</Link>
        </> : <>
          <p className="flh-account-copy">You don’t have an active home search yet.</p>
          <Link className="hh-btn hh-btn-ghost" href="/onboarding">Start a search</Link>
        </>}
      </section>

      {/* Help for the installed iOS app only: the Share Extension it teaches
          doesn't exist in a browser. Shown by the first-paint native flag
          (see .flh-native-only and NATIVE_SHELL_FLAG_SCRIPT). Replayable any
          time without signing out; nothing about it is stored. */}
      <section className="flh-card flh-account-section flh-native-only" aria-labelledby="account-help">
        <h2 id="account-help" className="flh-section-kicker"><CircleHelp size={14} aria-hidden="true" /> Help</h2>
        <p className="flh-account-copy">Save a home straight from Safari or a listing app with the Share button.</p>
        <div className="flh-account-help-actions">
          <button type="button" className="hh-btn hh-btn-ghost flh-press" onClick={(event) => { event.currentTarget.focus(); setShareTutorialOpen(true); }}><Share size={15} aria-hidden="true" /> Practice sharing a home</button>
          {/* iPhone shell only (.flh-native-phone-only): there the floating
              Feedback tab is hidden and this opens the same drawer. */}
          {feedbackAvailable() && <button type="button" className="hh-btn hh-btn-ghost flh-press flh-native-phone-only" aria-haspopup="dialog" onClick={(event) => openFeedbackDrawer(event.currentTarget)}><MessageSquare size={15} aria-hidden="true" /> Send feedback</button>}
        </div>
      </section>
      {shareTutorialOpen && <ShareTutorial onClose={() => setShareTutorialOpen(false)} />}

      <section className="flh-card flh-account-section" aria-labelledby="account-session">
        <h2 id="account-session" className="flh-section-kicker">Session</h2>
        <button type="button" className="hh-btn hh-btn-ghost flh-account-signout" onClick={signOut}><LogOut size={15} aria-hidden="true" /> Sign out</button>
      </section>
    </main>
  );
}
