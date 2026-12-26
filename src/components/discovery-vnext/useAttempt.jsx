'use client';

import { useState } from 'react';
import { VNEXT_ERRORS } from '@/lib/homeDiscoveryVNextDraft';
import { Button, Dialog } from './VNextShell';

// Runs one draft operation. Two choices that can't go together are put to the
// person; any other refusal is explained in place (`onError`) or in `error`.
// An operation is (draft, options) => draft. Returns the new draft, or null.
export function useAttempt(apply) {
  const [clash, setClash] = useState(null);
  const [error, setError] = useState(null);
  const attempt = (operation, { onError = setError } = {}) => {
    try {
      const next = apply((draft) => operation(draft, {}));
      setError(null);
      return next;
    } catch (problem) {
      if (problem.code === VNEXT_ERRORS.CONFLICTING_CHOICE && problem.details?.conflicts) setClash({ operation, message: problem.message, others: problem.details.conflicts.map((entry) => entry.label) });
      else if (problem.name === 'HomeDiscoveryDraftError') onError(problem.message);
      else throw problem;
      return null;
    }
  };
  const others = clash?.others.join(' and ');
  const dialog = clash && (
    <Dialog title="These don’t go together" lead={clash.message} onClose={() => setClash(null)}>
      <Button onClick={() => { const { operation } = clash; setClash(null); apply((draft) => operation(draft, { replace: true })); }}>{`Switch, and remove ${others}`}</Button>
      <Button variant="secondary" onClick={() => setClash(null)}>{`Keep ${others}`}</Button>
    </Dialog>
  );
  return { attempt, dialog, error };
}
