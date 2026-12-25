'use client';

// Your Life (Full only) and Selections (both paths, the same 36 cards). Answers
// in Your Life only suggest; nothing here is ever chosen for the person.

import { useId, useState } from 'react';
import { ChevronDown, Plus, Sparkles, X } from 'lucide-react';
import { VNEXT_LIFESTYLE, VNEXT_LIFESTYLE_GROUPS } from '@/lib/homeDiscoveryVNextCatalog';
import { addOwnFeature, removeFeature, selectionsView, setFeature, setLifestyleAnswer } from '@/lib/homeDiscoveryVNextDraft';
import { vnextCardImage } from '@/lib/homeDiscoveryVNextImages';
import { Button, Hero, PhotoCard } from './VNextShell';

export function LifestyleCards({ answers, onToggle }) {
  return VNEXT_LIFESTYLE_GROUPS.map((group) => (
    <section key={group.id} className="vn-group" aria-labelledby={`vn-life-${group.id}`}>
      <h2 id={`vn-life-${group.id}`}>{group.title}</h2>
      <div className="vn-cards" data-columns="4">
        {VNEXT_LIFESTYLE.filter((entry) => entry.group === group.id).map((entry) => (
          <PhotoCard key={entry.id} image={vnextCardImage(entry.id)} label={entry.label} selected={answers.includes(entry.id)} onChange={(on) => onToggle(entry.id, on)} />
        ))}
      </div>
    </section>
  ));
}

export function LifestyleScreen({ answers, attempt, titleRef }) {
  return (
    <>
      <Hero eyebrow="02 / Your Life" title="What does home make room for?" lead="Choose what feels like you. Your answers inspire suggestions, not your Match." stage={2} tone="sage" titleRef={titleRef} />
      <LifestyleCards answers={answers} onToggle={(id, on) => attempt((current) => setLifestyleAnswer(current, id, on))} />
    </>
  );
}

function AddYourOwn({ category, attempt, onAdded, onClose }) {
  const id = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const submit = (event) => {
    event.preventDefault();
    const result = attempt((current, options) => addOwnFeature(current, text, category.id, options), { onError: setError });
    if (result) { onAdded(text.trim()); setText(''); onClose(); }
  };
  return (
    <form className="vn-own" onSubmit={submit} onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}>
      <label className="vn-label" htmlFor={id}>{`Add your own to ${category.title}`}</label>
      <div className="vn-row">
        {/* Opened by the person's own click, so moving focus here is expected. */}
        {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
        <span className="vn-input" data-invalid={error ? 'true' : undefined}><input id={id} autoFocus maxLength={80} placeholder="A feature you’d love" value={text} onChange={(event) => { setText(event.target.value); setError(null); }} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} /></span>
        <Button type="submit">Add</Button><Button variant="secondary" onClick={onClose}>Cancel</Button>
      </div>
      {error && <p id={`${id}-error`} className="vn-error" role="alert">{error}</p>}
    </form>
  );
}

function Category({ category, attempt, onAnnounce }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const moreId = useId();
  const suggested = category.more.filter((entry) => entry.suggestedBy.length).length;
  const chosen = category.more.filter((entry) => entry.selected);
  const pick = (id) => (on) => attempt((current, options) => setFeature(current, id, on, options));
  // Closed, More options still shows what was chosen from it.
  const shown = open ? category.more : chosen;
  return (
    <section className="vn-group" aria-labelledby={`vn-cat-${category.id}`}>
      <h2 id={`vn-cat-${category.id}`}>{category.title}</h2>
      <div className="vn-cards" data-columns="6">
        {category.cards.map((card) => <PhotoCard key={card.id} image={vnextCardImage(card.id)} {...card} onChange={pick(card.id)} />)}
      </div>
      {(shown.length > 0 || category.others.length > 0) && (
        <div id={moreId} className="vn-pills" role="group" aria-label={`More options for ${category.title}`}>
          {shown.map((entry) => (
            <label key={entry.id} className="vn-pill" data-suggested={entry.suggestedBy.length ? 'true' : undefined} title={entry.description}>
              <input type="checkbox" checked={entry.selected} onChange={(event) => pick(entry.id)(event.target.checked)} />
              <span>{entry.suggestedBy.length > 0 && <Sparkles size={14} aria-hidden="true" />}{entry.label}<span className="vn-sr-only">{`. ${entry.description}${entry.suggestedBy.length ? ` You might also like this, because of ${entry.suggestedBy.join(' and ')}.` : ''}`}</span></span>
            </label>
          ))}
          {category.others.map((entry) => (
            <span key={entry.key} className="vn-pill vn-pill-own"><span>{entry.label}<button type="button" aria-label={`Remove ${entry.label}`} onClick={() => attempt((current) => removeFeature(current, entry.key))}><X size={14} aria-hidden="true" /></button></span></span>
          ))}
        </div>
      )}
      {adding ? <AddYourOwn category={category} attempt={attempt} onAdded={(name) => onAnnounce(`${name} added.`)} onClose={() => setAdding(false)} /> : (
        <div className="vn-row">
          <Button variant="secondary" aria-expanded={open} aria-controls={shown.length || category.others.length ? moreId : undefined} onClick={() => setOpen(!open)}>
            {open ? 'Fewer options' : 'More options'}{!open && suggested > 0 && <span className="vn-badge">{`${suggested} suggested`}</span>}<ChevronDown size={15} aria-hidden="true" data-open={open || undefined} />
          </Button>
          <Button variant="secondary" onClick={() => setAdding(true)}>Add your own<Plus size={15} aria-hidden="true" /></Button>
        </div>
      )}
    </section>
  );
}

export function SelectionCategories({ draft, attempt }) {
  const [announcement, setAnnouncement] = useState('');
  return (
    <>
      {selectionsView(draft).categories.map((category) => <Category key={category.id} category={category} attempt={attempt} onAnnounce={setAnnouncement} />)}
      <p className="vn-sr-only" role="status">{announcement}</p>
    </>
  );
}

export function SelectionsScreen({ draft, attempt, titleRef, number }) {
  return (
    <>
      <Hero eyebrow={`0${number} / Selections`} title="What feels like home to you?" lead="Pick the home features you love. You’ll rank them next." stage={3} titleRef={titleRef} />
      {draft.path === 'full' && <p className="vn-tip"><Sparkles size={16} aria-hidden="true" />Look for suggestions based on Your Life. Choose only what fits.</p>}
      <SelectionCategories draft={draft} attempt={attempt} />
    </>
  );
}
