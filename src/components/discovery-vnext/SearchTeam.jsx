'use client';

// Search Team in Home Profile: who is on this search and their roles, invitation
// links for a co-buyer or a Realtor (copy, revoke), and removing someone or
// leaving. The same controls and database rules as My Search's Your People.

import CollaborationPrivacy from '@/components/CollaborationPrivacy';
import YourPeople from '@/components/YourPeople';

export default function SearchTeam({ team }) {
  if (!team?.people) return <p>We couldn’t load your Search Team just now. Refresh to try again.</p>;
  return (
    <>
      <YourPeople inline search={team.search} userId={team.userId} isOwner={team.isOwner} participantCount={team.participantCount} memberUserId={team.memberUserId}
        people={team.people} invitations={team.realtorInvitations} coBuyerInvitations={team.coBuyerInvitations} />
      <CollaborationPrivacy vnext />
    </>
  );
}
