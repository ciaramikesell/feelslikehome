import { SHARED_ACTIVITY, privateToEach } from '@/lib/collaborationPrivacy';

export default function CollaborationPrivacy({ vnext = false }) {
  return (
    <dl className="hh-privacy-split">
      <div><dt>Shared with this search</dt><dd>Each buyer’s {SHARED_ACTIVITY}, plus the homes themselves.</dd></div>
      <div><dt>Private to you</dt><dd>Your {privateToEach(vnext)}. Nobody you invite can see these.</dd></div>
    </dl>
  );
}
