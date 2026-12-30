import Link from 'next/link';

// After Explore First (Home Discovery VNext): the one invitation above the shared
// homes, in place of one on every card.
export default function ExploreFirstBanner() {
  return (
    <section className="hh-explore-first" aria-labelledby="explore-first-title">
      <div>
        <h2 id="explore-first-title">No personal Match yet</h2>
        <p>Look around as long as you like. When you’re ready, tell us what matters to you and every home here gets a Match of your own.</p>
      </div>
      <Link className="hh-btn" href="/discovery">Start my Discovery</Link>
    </section>
  );
}
