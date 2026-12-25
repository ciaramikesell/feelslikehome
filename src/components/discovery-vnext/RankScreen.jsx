'use client';

// Rank Priorities: three columns side by side on desktop, stacked on phones.
// Drag, tap and keyboard all use the same move, and every move or removal can be
// undone. Confirming is the review; there is no other step.

import { useEffect, useState } from 'react';
import { EllipsisVertical } from 'lucide-react';
import { boardView, chipSnapshot, essentialText, moveChip, removeChip, restoreChip } from '@/lib/homeDiscoveryVNextDraft';
import { Button, Dialog, Hero } from './VNextShell';

const COLUMN_COPY = {
  must: { about: 'Essentials for your search', empty: 'Move your essentials here.' },
  important: { about: 'Meaningful factors in your decision', empty: 'New preferences land here.' },
  nice: { about: 'Bonuses, not requirements', empty: 'Move your optional extras here.' },
};
export const LEVEL_TITLES = { must: 'Must Have', important: 'Important', nice: 'Nice to Have' };

function MoveDialog({ chip, onMove, onRemove, onClose }) {
  return (
    <Dialog title="Move preference" lead={chip.label} onClose={onClose}>
      <div className="vn-move">
        {Object.entries(LEVEL_TITLES).map(([level, title]) => (
          <button key={level} type="button" data-level={level} aria-pressed={chip.level === level} onClick={() => onMove(level)}>{title}{chip.level === level && <span>Current</span>}</button>
        ))}
      </div>
      <Button variant="danger" onClick={onRemove}>Remove preference</Button>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
    </Dialog>
  );
}

export function PriorityBoard({ draft, attempt }) {
  const view = boardView(draft);
  const [open, setOpen] = useState(null); // the chip whose sheet is open
  const [over, setOver] = useState(null);
  const [undo, setUndo] = useState(null);
  const chips = [...view.columns.flatMap((column) => column.chips), ...view.uncounted];
  const change = (chip, operation, text) => {
    setOpen(null);
    const before = chipSnapshot(draft, chip.id);
    if (attempt((current) => operation(current, chip.id))) setUndo({ before, text });
  };
  const move = (chip, level) => (chip.level === level ? setOpen(null) : change(chip, (current, id) => moveChip(current, id, level), `${chip.label} moved to ${LEVEL_TITLES[level]}.`));
  const remove = (chip) => change(chip, removeChip, `${chip.label} removed.`);
  const Chip = (chip) => (
    <li key={chip.id}>
      <button type="button" className="vn-chip" draggable onDragStart={(event) => { event.dataTransfer.setData('text/plain', chip.id); event.dataTransfer.effectAllowed = 'move'; }} onClick={() => setOpen(chip)} aria-haspopup="dialog">
        <span>{chip.label}</span><span className="vn-sr-only">{chip.level ? `, in ${LEVEL_TITLES[chip.level]}. Move or remove` : ', not counted yet. Choose a level'}</span><EllipsisVertical size={16} aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <>
      <div className="vn-board">
        {view.columns.map((column, index) => (
          <section key={column.level} data-level={column.level} data-over={over === column.level || undefined} aria-labelledby={`vn-col-${column.level}`}
            onDragOver={(event) => { event.preventDefault(); setOver(column.level); }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(null); }}
            onDrop={(event) => { event.preventDefault(); setOver(null); const chip = chips.find((entry) => entry.id === event.dataTransfer.getData('text/plain')); if (chip) move(chip, column.level); }}>
            <h2 id={`vn-col-${column.level}`}><span aria-hidden="true">{index + 1}</span>{column.title}</h2>
            <p>{COLUMN_COPY[column.level].about}</p>
            {column.chips.length ? <ul>{column.chips.map(Chip)}</ul> : <p className="vn-empty">{COLUMN_COPY[column.level].empty}</p>}
          </section>
        ))}
      </div>
      {view.uncounted.length > 0 && (
        <section className="vn-uncounted" aria-labelledby="vn-uncounted"><h2 id="vn-uncounted">Not counted in Match yet</h2><p>You saved these without a level. Choose one to start counting it.</p><ul>{view.uncounted.map(Chip)}</ul></section>
      )}
      <div className="vn-undo-slot" role="status">
        {undo && <p className="vn-undo"><span>{undo.text}</span><Button variant="text" onClick={() => { attempt((current) => restoreChip(current, undo.before)); setUndo(null); }}>Undo</Button></p>}
      </div>
      {open && <MoveDialog chip={open} onMove={(level) => move(open, level)} onRemove={() => remove(open)} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ------------------------------ competing changes ----------------------------- */

const GARAGE = { any: 'Either', attached: 'Attached', detached: 'Detached' };
function valueText({ type, key }, value) {
  if (type === 'essential') return value?.value ? `${essentialText(key, value.value)}${LEVEL_TITLES[value.tier] ? ` · ${LEVEL_TITLES[value.tier]}` : ''}` : 'Any';
  if (type === 'garage') return GARAGE[value] || 'Either';
  if (type === 'lifestyle') return `${value?.length || 0} chosen`;
  if (type === 'places') return value?.length ? value.map((place) => place.label).join(', ') : 'None';
  return LEVEL_TITLES[value] || 'Not chosen';
}

// The same preference changed somewhere else meanwhile. Nothing is preselected,
// and nothing is saved until the person confirms.
export function ConflictScreen({ conflict, total, busy, error, onKeep, onBack }) {
  const [choice, setChoice] = useState(null);
  useEffect(() => { setChoice(null); }, [conflict.id]);
  const clash = conflict.type === 'contradiction';
  const options = clash
    ? [['keep_current', 'Already in your Home Profile', conflict.with.label], ['use_discovery', 'Chosen here', conflict.label]]
    : [['keep_current', 'In your Home Profile now', valueText(conflict, conflict.current)], ['use_discovery', 'Chosen here', valueText(conflict, conflict.discovery)]];
  return (
    <section className="vn-panel vn-conflict" aria-labelledby="vn-conflict">
      <h2 id="vn-conflict">Which one should we keep?</h2>
      <p>{clash ? `${conflict.label} and ${conflict.with.label} don’t go together.` : `${conflict.label} changed somewhere else while you were here.`}{total > 1 && ` ${total} to settle.`}</p>
      <fieldset><legend className="vn-sr-only">{conflict.label}</legend>
        {options.map(([key, source, text]) => <label key={key}><input type="radio" name="vn-conflict" checked={choice === key} onChange={() => setChoice(key)} /><span><span>{source}</span><strong>{text}</strong></span></label>)}
      </fieldset>
      {error && <p className="vn-error" role="alert">{error}</p>}
      <div className="vn-row"><Button disabled={!choice} busy={busy} onClick={() => onKeep(choice)}>Keep this one</Button><Button variant="secondary" onClick={onBack}>Back</Button></div>
    </section>
  );
}

export default function RankScreen({ draft, attempt, titleRef, number, onEdit, notice }) {
  return (
    <>
      <Hero eyebrow={`0${number} / Rank Priorities`} title="Rank your priorities" lead="Keep what matters most front and center." stage={4} titleRef={titleRef} />
      {notice && <p className="vn-notice" role="alert">{notice}</p>}
      <div className="vn-rank-bar">
        <p>New preferences start in Important. Select a chip to move it.</p>
        <div className="vn-row"><Button variant="secondary" onClick={() => onEdit('basics')}>Edit Basics</Button><Button variant="secondary" onClick={() => onEdit('selections')}>Edit Selections</Button></div>
      </div>
      <PriorityBoard draft={draft} attempt={attempt} />
    </>
  );
}
