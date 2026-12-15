'use client';

// Home Profile: "Before your visit" (The Touring Experience, D1; frame
// "Home Profile"). Replaces the "My touring guide · Coming later"
// placeholder when the experience is on. Lists only homes this participant
// marked Want to Tour; with none, the section is absent.
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import HomePhoto from '@/components/HomePhoto';
import { beforeVisitHref } from '@/components/touring/TourStatusStrip';
import './touring.css';

export default function ProfileVisitSection({ visits }) {
  if (!visits?.length) return null;
  return (
    <section className="tx-profile-visit" aria-labelledby="tx-profile-visit-title">
      <h2 id="tx-profile-visit-title">Before your visit</h2>
      <p>What we still don’t know about the homes you want to tour, measured against this profile.</p>
      <ul role="list">
        {visits.map((visit) => (
          <li key={visit.id}>
            <Link href={beforeVisitHref(visit.id)}>
              <span className="tx-photo" aria-hidden="true"><HomePhoto src={visit.photoUrl} alt="" /></span>
              <span className="tx-profile-visit-text"><strong>{visit.address}</strong><span>{visit.summary}</span></span>
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
