'use client';

// The interactive Home Collection (spec §3; Figma "Home Collection" frames).
//
//   • Fresh Picks above Must Have, Important and Nice to Have (three columns
//     on desktop, stacked on phones and tablets).
//   • Every chip is a button: click, tap or Enter opens a small move menu in
//     place — Move to Must Have / Important / Nice to Have, Remove from
//     collection, Cancel. That is the keyboard and touch way to move, and
//     needs no dragging. On desktop a chip can also be dragged to a level.
//   • Removal is undoable from the bar that appears ("… removed · Undo").
//   • Moves, removals and undo are announced politely.
//   • `variant` 'disclosure' is the compact line that expands in place (no
//     navigation, so the question keeps its scroll position); 'panel' is
//     always open. On phones a large collection opens with only Fresh Picks
//     expanded; each level opens on its own and stays as the buyer left it.
//
// No product rules: `view` is homeCollectionView(); the screen applies the
// draft operations behind onMove / onRemove / onUndo. Fresh Picks is never a
// destination (a new pick lands there).

import { useEffect, useId, useRef, useState } from 'react';

const cx = (...names) => names.filter(Boolean).join(' ');
const MOVE_TARGETS = [
  { key: 'must', title: 'Must Have' },
  { key: 'important', title: 'Important' },
  { key: 'nice', title: 'Nice to Have' },
];
const BUCKET_EMPTY = {
  fresh_picks: 'New picks land here.',
  must: 'Nothing here yet.',
  important: 'Nothing here yet.',
  nice: 'Nothing here yet.',
};
// Above this many features, a phone opens the collection with only Fresh
// Picks expanded, so the levels don't push the question far away.
const COMPACT_THRESHOLD = 12;

function ChipMenu({ item, bucket, onMove, onRemove, onClose }) {
  const firstRef = useRef(null);
  useEffect(() => { firstRef.current?.focus(); }, []);
  const targets = MOVE_TARGETS.filter((target) => target.key !== bucket.key);
  return (
    <div
      className="nd-chip-menu"
      role="group"
      aria-label={`Move or remove ${item.displayLabel}`}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(true); } }}
    >
      <p className="nd-chip-menu-title">{item.displayLabel}</p>
      <p className="nd-chip-menu-where">{`Currently in ${bucket.title}`}</p>
      <div className="nd-chip-menu-actions">
        {targets.map((target, index) => (
          <button key={target.key} ref={index === 0 ? firstRef : undefined} type="button" className="nd-chip-menu-action" onClick={() => onMove(item, target)}>
            {`Move to ${target.title}`}
          </button>
        ))}
        <button type="button" className="nd-chip-menu-action" data-tone="remove" onClick={() => onRemove(item)}>Remove from collection</button>
        <button type="button" className="nd-chip-menu-action" data-tone="cancel" onClick={() => onClose(true)}>Cancel</button>
      </div>
    </div>
  );
}

function Bucket({ bucket, collapsible, collapsed, onToggle, menuKey, setMenuKey, chipRefs, dragKey, setDragKey, onMove, onRemove, draggable }) {
  const [dropping, setDropping] = useState(false);
  const bodyId = useId();
  const acceptsDrop = bucket.key !== 'fresh_picks';
  const count = bucket.key === 'fresh_picks' && bucket.items.length ? `${bucket.items.length} new` : String(bucket.items.length);
  const menuItem = bucket.items.find((item) => item.key === menuKey);
  const closeMenu = (refocus) => {
    const key = menuKey;
    setMenuKey(null);
    if (refocus) requestAnimationFrame(() => chipRefs.current.get(key)?.focus());
  };
  const dropProps = acceptsDrop && draggable ? {
    onDragOver: (event) => {
      if (!dragKey || bucket.items.some((item) => item.key === dragKey)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setDropping(true);
    },
    onDragLeave: () => setDropping(false),
    onDrop: (event) => {
      event.preventDefault();
      setDropping(false);
      const key = event.dataTransfer.getData('text/plain') || dragKey;
      setDragKey(null);
      if (key) onMove({ key }, MOVE_TARGETS.find((target) => target.key === bucket.key));
    },
  } : {};
  const heading = (
    <>
      <span className="nd-bucket-title">{bucket.title}</span>
      <span className="nd-bucket-count">{count}</span>
    </>
  );
  return (
    <section className="nd-bucket" data-bucket={bucket.key} data-drop={dropping ? 'true' : undefined} aria-label={`${bucket.title}, ${bucket.items.length}`} {...dropProps}>
      {collapsible ? (
        <h3 className="nd-bucket-heading">
          <button type="button" className="nd-bucket-head nd-bucket-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={onToggle}>
            {heading}
            <span className="nd-chevron" aria-hidden="true" />
          </button>
        </h3>
      ) : (
        <h3 className="nd-bucket-heading"><span className="nd-bucket-head">{heading}</span></h3>
      )}
      <div id={bodyId} hidden={collapsible && collapsed}>
        {bucket.items.length ? (
          <ul className="nd-chips">
            {bucket.items.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  ref={(node) => { if (node) chipRefs.current.set(item.key, node); else chipRefs.current.delete(item.key); }}
                  className="nd-chip"
                  data-tone={bucket.key}
                  data-dragging={dragKey === item.key ? 'true' : undefined}
                  aria-expanded={menuKey === item.key}
                  aria-label={`${item.displayLabel}${item.source === 'custom' ? ', your own feature' : ''}, in ${bucket.title}. Move or remove`}
                  draggable={draggable}
                  onDragStart={draggable ? (event) => {
                    event.dataTransfer.setData('text/plain', item.key);
                    event.dataTransfer.effectAllowed = 'move';
                    setDragKey(item.key);
                    setMenuKey(null);
                  } : undefined}
                  onDragEnd={draggable ? () => setDragKey(null) : undefined}
                  onClick={() => setMenuKey(menuKey === item.key ? null : item.key)}
                >
                  <span className="nd-chip-grip" aria-hidden="true" />
                  <span>
                    {item.displayLabel}
                    {item.source === 'custom' && <span className="nd-chip-custom"> · Custom</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="nd-bucket-empty">{BUCKET_EMPTY[bucket.key]}</p>}
        {menuItem && <ChipMenu item={menuItem} bucket={bucket} onMove={(item, target) => { setMenuKey(null); onMove(item, target); requestAnimationFrame(() => chipRefs.current.get(item.key)?.focus()); }} onRemove={(item) => { setMenuKey(null); onRemove(item); }} onClose={closeMenu} />}
      </div>
    </section>
  );
}

export default function HomeCollection({
  view, summary, variant = 'disclosure', compact = false, draggable = false, onMove, onRemove, onUndo, undo = null,
  announcement = '', headingLevel = 2, children, memory = null, actions = null, hint = null,
}) {
  // `memory` (optional, a ref owned by the screen) keeps whether the compact
  // collection was open, and which levels were collapsed, from step to step.
  const [open, setOpenState] = useState(variant === 'panel' || Boolean(memory?.current?.open));
  const [menuKey, setMenuKey] = useState(null);
  const [dragKey, setDragKey] = useState(null);
  const chipRefs = useRef(new Map());
  const toggleRef = useRef(null);
  const bodyId = useId();
  // Which levels are collapsed on a phone: decided once, from the size of the
  // collection when it is first shown, then left as the buyer sets it.
  const [collapsed, setCollapsedState] = useState(() => new Set(memory?.current?.collapsed
    || (summary.total > COMPACT_THRESHOLD ? ['must', 'important', 'nice'] : [])));
  const setOpen = (update) => setOpenState((current) => {
    const next = typeof update === 'function' ? update(current) : update;
    if (memory && variant !== 'panel') memory.current = { ...memory.current, open: next };
    return next;
  });
  const setCollapsed = (update) => setCollapsedState((current) => {
    const next = update(current);
    if (memory) memory.current = { ...memory.current, collapsed: [...next] };
    return next;
  });
  useEffect(() => { if (variant === 'panel') setOpen(true); }, [variant]);
  // A menu for an item that has left the collection closes.
  useEffect(() => {
    if (menuKey && !view.some((bucket) => bucket.items.some((item) => item.key === menuKey))) setMenuKey(null);
  }, [view, menuKey]);

  const Heading = `h${headingLevel}`;
  const toggleBucket = (key) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const move = (item, target) => {
    const bucket = view.find((entry) => entry.items.some((candidate) => candidate.key === item.key));
    if (!bucket || bucket.key === target.key) return;
    // A level the item moves into opens, so the buyer sees where it went.
    setCollapsed((current) => { const next = new Set(current); next.delete(target.key); return next; });
    onMove(item.key, target.key);
  };
  const remove = (item) => onRemove(item.key);

  const body = (
    <>
      <div className="nd-collection-grid">
        {view.map((bucket) => (
          <Bucket
            key={bucket.key}
            bucket={bucket}
            collapsible={compact && bucket.key !== 'fresh_picks'}
            collapsed={collapsed.has(bucket.key)}
            onToggle={() => toggleBucket(bucket.key)}
            menuKey={menuKey}
            setMenuKey={setMenuKey}
            chipRefs={chipRefs}
            dragKey={dragKey}
            setDragKey={setDragKey}
            onMove={move}
            onRemove={remove}
            draggable={draggable}
          />
        ))}
      </div>
      {undo && (
        <div className="nd-undo" role="status">
          <span><strong>{undo.label}</strong> removed</span>
          <button type="button" className="nd-button nd-button-secondary" onClick={onUndo}>Undo</button>
        </div>
      )}
      {children}
    </>
  );

  return (
    <section className="nd-collection" data-variant={variant} aria-label="Home Collection">
      <p className="nd-sr-only" aria-live="polite">{announcement}</p>
      {variant === 'panel' ? (
        <>
          <div className="nd-collection-panel-head">
            <Heading className="nd-collection-heading">Home Collection</Heading>
            <span className="nd-collection-total">{`${summary.total} ${summary.total === 1 ? 'feature' : 'features'}`}</span>
          </div>
          {actions}
          {summary.total > 0 && <p className="nd-helper nd-collection-hint">{hint || `Choose a feature to move or remove it${draggable ? ', or drag it to a level' : ''}. Sorting is optional.`}</p>}
          <div className="nd-collection-panel-body">{body}</div>
        </>
      ) : (
        <>
          <button
            type="button"
            ref={toggleRef}
            className="nd-collection-toggle"
            data-compact={compact ? 'true' : undefined}
            data-filled={summary.total ? 'true' : undefined}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((value) => !value)}
          >
            <span>
              <span className="nd-collection-title">Home Collection</span>
              <span className="nd-collection-count">{summary.text}</span>
            </span>
            <span className="nd-chevron" aria-hidden="true" />
          </button>
          <div id={bodyId} className="nd-collection-body" hidden={!open}>
            {summary.total > 0 && <p className="nd-helper nd-collection-hint">Choose a feature to move or remove it. Sorting is optional.</p>}
            {body}
            {compact && <button type="button" className="nd-button nd-button-primary nd-button-block nd-collection-done" onClick={() => { setOpen(false); toggleRef.current?.focus(); }}>Done</button>}
          </div>
        </>
      )}
    </section>
  );
}
