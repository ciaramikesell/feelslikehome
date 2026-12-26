'use client';

// Home Profile: My Vision and My Priorities, permanent and edited in place. An
// edit is an in-memory draft that is saved or cancelled as a whole and never
// touches an unfinished Discovery. Editing Your Life changes no preference, level
// or Match, and the saved personality changes only if the person keeps a new one.
// Rendered by /profile (VNextApp.jsx) and by the development preview.
//
// services: load() → { confirmed, saved }, savePreferences(draft),
// saveLifestyle(answers, before), savePlaces(places, before),
// previewPersonality() → { next, revision }, keepPersonality(next, revision),
// and leave(href). A save that was refused resolves to { saved: false, message }.

import { useEffect, useRef, useState } from 'react';
import { UsersRound } from 'lucide-react';
import { BOARD_COLUMNS, basicsView, boardView, createVNextDraft, hasVNextChanges, lifestyleAnswers, setLifestyleAnswer } from '@/lib/homeDiscoveryVNextDraft';
import { vnextLifestyle } from '@/lib/homeDiscoveryVNextCatalog';
import { BasicsFields, PlacesFields } from './BasicsScreen';
import { LifestyleCards, SelectionCategories } from './ChoiceScreens';
import CottagePlaceholder from './CottagePlaceholder';
import PersonalityCard from './PersonalityCard';
import { PriorityBoard } from './RankScreen';
import { useAttempt } from './useAttempt';
import { Button, Footer, VNextPage } from './VNextShell';

const TABS = [['vision', 'My Vision', 'Your vision and your priorities, in one place.'], ['priorities', 'My Priorities', 'Your criteria guide your personal Match.']];
const EDITORS = {
  basics: ['Edit basics', 'Leave anything open if you’re still deciding.'],
  features: ['Edit features', 'Add or remove features, then set how much each one matters.'],
  lifestyle: ['Your life', 'Your answers inspire suggestions, not your Match. Your priorities stay as they are.'],
  places: ['Places Important to Me', 'Private travel context. These places never affect your Match.'],
};
const GARAGE_TYPE = { any: 'Either', attached: 'Attached', detached: 'Detached' };
const BASEMENT = { any: 'Any', none: 'None', full: 'Full', finished: 'Finished', walkout: 'Walkout' };

const Card = ({ id, title, action, children }) => (
  <section className="vn-panel" aria-labelledby={id}><div className="vn-panel-head"><h2 id={id}>{title}</h2>{action}</div>{children}</section>
);

function Editor({ kind, data, services, onDone }) {
  const [draft, setDraft] = useState(() => createVNextDraft(data.confirmed, data.saved));
  const [places, setPlaces] = useState(data.saved.places);
  const [state, setState] = useState({ busy: false, error: null });
  const latest = useRef(draft);
  const { attempt, dialog, error } = useAttempt((operation) => { latest.current = operation(latest.current); setDraft(latest.current); return latest.current; });
  const titleRef = useRef(null);
  useEffect(() => { window.scrollTo({ top: 0 }); titleRef.current?.focus({ preventScroll: true }); }, []);
  const save = async () => {
    const invalid = document.querySelector('.vn-basics [aria-invalid=true]');
    if (invalid) { invalid.focus(); return; }
    setState({ busy: true, error: null });
    try {
      let result = null;
      if (kind === 'places') result = await services.savePlaces(places, data.saved.places);
      else if (kind === 'lifestyle') result = await services.saveLifestyle(lifestyleAnswers(latest.current), data.saved.lifestyle);
      else if (hasVNextChanges(latest.current)) result = await services.savePreferences(latest.current);
      if (result?.saved === false) { setState({ busy: false, error: result.message || 'Something here changed on another device or tab. Cancel to see the latest, then make your change again.' }); return; }
      await onDone(kind);
    } catch {
      setState({ busy: false, error: 'We couldn’t save that. Your changes are still here. Check your connection and try again.' });
    }
  };
  const problem = state.error || error;
  const [title, lead] = EDITORS[kind];
  return (
    <VNextPage editing footer={<Footer onBack={() => onDone(null)} backLabel="Cancel" onNext={save} nextLabel="Save" busy={state.busy}>{problem && <p className="vn-notice" role="alert">{problem}</p>}</Footer>}>
      <header className="vn-profile-head"><p className="vn-eyebrow">Home Profile</p><h1 ref={titleRef} tabIndex={-1}>{title}</h1><p>{lead}</p></header>
      {kind === 'basics' && <BasicsFields draft={draft} attempt={attempt} />}
      {kind === 'features' && <><PriorityBoard draft={draft} attempt={attempt} /><SelectionCategories draft={draft} attempt={attempt} /></>}
      {kind === 'lifestyle' && <LifestyleCards answers={lifestyleAnswers(draft)} onToggle={(id, on) => attempt((current) => setLifestyleAnswer(current, id, on))} />}
      {kind === 'places' && <section className="vn-panel"><PlacesFields places={places} onChange={setPlaces} /></section>}
      {dialog}
    </VNextPage>
  );
}

function Vision({ data, services, onEdit, onChanged }) {
  const { personality, lifestyle } = data.saved;
  const [offer, setOffer] = useState(null);
  const [error, setError] = useState(null);
  const run = (work) => async () => { setError(null); try { await work(); } catch { setError('That didn’t work. Check your connection and try again.'); } };
  if (!personality && !lifestyle?.length) {
    return (
      <section className="vn-personality" data-neutral="true" aria-labelledby="vn-more-you">
        <div className="vn-personality-art"><CottagePlaceholder stage={5} /></div>
        <div>
          <p className="vn-eyebrow">Optional · Your Life</p>
          <h2 id="vn-more-you">A little more you</h2>
          <p className="vn-narrative">Explore how you like to live and see the ideas that fit. The priorities you’ve already confirmed stay as they are.</p>
          <Button onClick={() => onEdit('lifestyle')}>Explore Your Life</Button>
        </div>
      </section>
    );
  }
  const same = offer && personality && ['key', 'themes', 'mentions'].every((field) => JSON.stringify(offer.next[field]) === JSON.stringify(personality[field]));
  return (
    <>
      {personality && <PersonalityCard personality={personality} />}
      <div className="vn-refresh">
        {!offer && <Button variant="text" onClick={run(async () => setOffer(await services.previewPersonality()))}>{personality ? 'See if my Home Personality has changed' : 'Reveal my Home Personality'}</Button>}
        {same && <p role="status">Your Home Personality still fits.</p>}
        {offer && !same && (
          <>
            <p role="status">{personality ? 'Here’s how your answers read now. Keep whichever feels right.' : 'Here’s your Home Personality.'}</p>
            <PersonalityCard personality={offer.next} />
            <div className="vn-row"><Button onClick={run(async () => { await services.keepPersonality(offer.next, offer.revision); setOffer(null); await onChanged(); })}>{personality ? 'Use the new one' : 'Keep it'}</Button><Button variant="secondary" onClick={() => setOffer(null)}>{personality ? 'Keep the one I have' : 'Not now'}</Button></div>
          </>
        )}
        {error && <p className="vn-error" role="alert">{error}</p>}
      </div>
      <Card id="vn-life" title="Your lifestyle" action={<Button variant="secondary" onClick={() => onEdit('lifestyle')}>Edit lifestyle</Button>}>
        {lifestyle?.length ? <ul className="vn-themes">{lifestyle.map((id) => <li key={id}>{vnextLifestyle(id).label}</li>)}</ul> : <p>Nothing chosen yet.</p>}
      </Card>
    </>
  );
}

function Priorities({ data, onEdit, team }) {
  const draft = createVNextDraft(data.confirmed, data.saved);
  const basics = basicsView(draft);
  const board = boardView(draft);
  const text = (field) => basics.essentials[field].text || 'Any';
  const { exact, choice } = basics.garageCapacity;
  const facts = [
    ['Search type', data.confirmed ? 'Home to buy' : 'Not set'], ['Budget', basics.essentials.budget.text || 'Not set'], ['Bedrooms', text('bedsMin')], ['Bathrooms', text('bathsMin')], ['Home size', text('sqftTarget')],
    ['Lot size', text('lotSizeTarget')], ['Garage capacity', choice === 'none' ? 'None' : exact ? `${exact}+ cars` : choice === 'any' ? 'Any' : `${choice}+ cars`],
    ['Garage type', basics.garageTypeAvailable ? GARAGE_TYPE[basics.garageType] : 'None'], ['Basement', basics.basement.map((key) => BASEMENT[key]).join(', ')],
  ];
  return (
    <>
      <Card id="vn-essentials" title="Search essentials" action={<Button variant="secondary" onClick={() => onEdit('basics')}>Edit basics</Button>}>
        <dl className="vn-facts">{facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
      </Card>
      <Card id="vn-ranked" title="Ranked preferences" action={<Button variant="secondary" onClick={() => onEdit('features')}>Edit features</Button>}>
        <div className="vn-ranked">
          {BOARD_COLUMNS.map(({ level, title }) => {
            const { chips } = board.columns.find((column) => column.level === level);
            return <section key={level} data-level={level} aria-labelledby={`vn-r-${level}`}><h3 id={`vn-r-${level}`}>{title}</h3>{chips.length ? <ul>{chips.map((chip) => <li key={chip.id}>{chip.label}</li>)}</ul> : <p>Nothing here yet.</p>}</section>;
          })}
        </div>
        {board.uncounted.length > 0 && <p className="vn-note">{`Saved, but not counted in Match: ${board.uncounted.map((chip) => chip.label).join(', ')}.`}</p>}
      </Card>
      <Card id="vn-places" title="Places Important to Me" action={<Button variant="secondary" onClick={() => onEdit('places')}>Edit places</Button>}>
        {data.saved.places.length > 0 && <ul className="vn-themes">{data.saved.places.map((place) => <li key={place.label}>{place.label}{place.maxDriveMinutes ? ` · within ${place.maxDriveMinutes} min` : ''}</li>)}</ul>}
        <p>Private travel context. These places never affect your Match.</p>
      </Card>
      <TeamCard>{team}</TeamCard>
    </>
  );
}

const TeamCard = ({ children }) => <Card id="vn-team" title={<><UsersRound className="vn-icon" size={22} aria-hidden="true" /> Search Team</>}>{children}</Card>;

export default function VNextHomeProfile({ services, team = null, exploring = false, initialTab }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState(initialTab === 'priorities' ? 'priorities' : 'vision');
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState('');
  const load = async () => { setFailed(false); try { setData(await services.load()); } catch { setFailed(true); } };
  useEffect(() => { if (!exploring) load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A link to one part of the page (/profile?tab=priorities#vn-team) finds it
  // once the page has loaded.
  const ready = exploring || Boolean(data);
  useEffect(() => {
    const target = ready && /^#vn-[\w-]+$/.test(window.location.hash) && document.querySelector(window.location.hash);
    if (target) target.closest('.vn-panel').scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [ready]);
  const edit = (kind) => { setStatus(''); setEditing(kind); };
  if (editing && data) return <Editor kind={editing} data={data} services={services} onDone={async (kind) => { await load(); setEditing(null); setStatus(kind ? 'Saved.' : ''); }} />;
  // After Explore First there is nothing to show yet but who they search with.
  if (exploring) {
    return (
      <VNextPage>
        <header className="vn-profile-head"><p className="vn-eyebrow">Your home identity</p><h1>Home Profile</h1><p>Your vision and priorities will live here once you’ve finished Home Discovery.</p></header>
        <section className="vn-start"><div><h2>No personal Match yet</h2><p>Tell us what matters to you and every shared home gets a Match of your own.</p></div><Button onClick={() => services.leave('/discovery')}>Start my Discovery<span aria-hidden="true"> →</span></Button></section>
        <TeamCard>{team}</TeamCard>
      </VNextPage>
    );
  }
  const onKeyDown = (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const next = tab === 'vision' ? 'priorities' : 'vision';
    setTab(next);
    document.getElementById(`vn-tab-${next}`)?.focus();
  };
  return (
    <VNextPage>
      <header className="vn-profile-head"><p className="vn-eyebrow">Your home identity</p><h1>Home Profile</h1><p>{TABS.find(([key]) => key === tab)[2]}</p></header>
      <div className="vn-tabs" role="tablist" aria-label="Home Profile" onKeyDown={onKeyDown}>
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" id={`vn-tab-${key}`} aria-selected={tab === key} aria-controls="vn-tabpanel" tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)}>{label}</button>)}
      </div>
      <p className="vn-saved" role="status">{status}</p>
      <div id="vn-tabpanel" className="vn-stack" role="tabpanel" aria-labelledby={`vn-tab-${tab}`}>
        {failed && <p className="vn-notice" role="alert">We couldn’t load your Home Profile. <Button variant="text" onClick={load}>Try again</Button></p>}
        {!data && !failed && <p className="vn-loading" role="status">Opening your Home Profile…</p>}
        {data && (tab === 'vision' ? <Vision data={data} services={services} onEdit={edit} onChanged={load} /> : <Priorities data={data} onEdit={edit} team={team} />)}
      </div>
    </VNextPage>
  );
}
