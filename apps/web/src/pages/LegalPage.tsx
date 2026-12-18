import { Link } from 'react-router-dom';
import { Band } from '../components/Brand.tsx';

/*
 * Plain-language Terms of Use and Privacy Policy. Written for Birdline's current
 * setup (invite only, no payments, no ads). Have a lawyer review before Birdline
 * opens sign-ups or starts charging.
 */
export const LEGAL_EFFECTIVE = 'December 17, 2026';
const CONTACT = 'hello@birdlinescoring.com';

export function LegalPage({ doc }: { doc: 'terms' | 'privacy' }) {
  const title = doc === 'terms' ? 'Terms of Use' : 'Privacy Policy';
  return (
    <div className="admin">
      <Band label={title} />
      <main className="page stack legal">
        <article className="card stack">
          <h1>{title}</h1>
          <p className="muted small">Effective {LEGAL_EFFECTIVE}</p>
          {doc === 'terms' ? <Terms /> : <Privacy />}
          <p className="muted small">
            Questions: <a href={`mailto:${CONTACT}`}>{CONTACT}</a> · <Link to={doc === 'terms' ? '/privacy' : '/terms'}>{doc === 'terms' ? 'Privacy Policy' : 'Terms of Use'}</Link> · <Link to="/">Birdline home</Link>
          </p>
        </article>
      </main>
    </div>
  );
}

function Terms() {
  return (
    <>
      <h2>What Birdline is</h2>
      <p>Birdline is a web app for scoring clay target shoots and practices and showing results. “We” means Birdline; “you” means anyone who uses it, whether you score, organize, coach, or just look at a results board.</p>
      <h2>Accounts</h2>
      <p>Accounts are only for adults 18 or older; no one under 18 may open one, and an account opened by someone under 18 will be removed. Organizer, coach and parent accounts are by invitation. Keep your sign-in to yourself and tell us right away if you think someone else is using it. You’re responsible for what happens under your account. Young shooters and volunteer scorers don’t need an account: shooters are entered by their organization, and scorers use the event code, which gives their phone a temporary sign-in for that event.</p>
      <h2>Your organization’s content</h2>
      <p>Organizations own the events, shooter names, squads and scores they put into Birdline. You give us permission to store, process and display that content so the app works: scoring, standings, results boards and the practice tracker. Organizers are responsible for having the right to enter the people they add, and for getting a parent’s okay where a shooter is a minor and their organization requires it.</p>
      <h2>Fair use</h2>
      <p>Don’t use Birdline to break the law, to harass anyone, to enter false scores on purpose, to get into data you weren’t given access to, or to overload or attack the service. We may suspend an account or organization that does, and we’ll tell you why when we can.</p>
      <h2>Results are only as good as what’s entered</h2>
      <p>Birdline adds up what scorers enter. Official results, ties, disputes and payouts are decided by the event’s organizers and referees, not by Birdline. Birdline doesn’t handle money or track payouts.</p>
      <h2>Service “as is”</h2>
      <p>We work to keep Birdline running and your scores safe, including offline scoring that syncs later, but we can’t promise it will never be down or never lose data. Keep a paper backup for anything that matters. To the extent the law allows, Birdline is provided as is, without warranties, and we aren’t liable for indirect or consequential losses from using it.</p>
      <h2>Leaving</h2>
      <p>You can delete your account at any time from Your account. Events and scores stay with the organization that ran them. An organizer can ask us to remove their organization and its data.</p>
      <h2>Changes</h2>
      <p>If we change these terms in a way that matters, we’ll update the date above and tell account holders before it takes effect. Texas law governs these terms.</p>
    </>
  );
}

function Privacy() {
  return (
    <>
      <h2>The short version</h2>
      <p>Birdline keeps what it needs to score shoots and show results. We don’t sell personal information, we don’t show ads, and we don’t use tracking or advertising cookies.</p>
      <h2>What we keep</h2>
      <ul>
        <li><b>Account holders</b> (organizers, coaches, parents): name, email address, how you sign in (Google, email link or password, which is stored only as a secure hash), when you signed in, and which organizations you belong to and in what role.</li>
        <li><b>Shooters</b>: first and last name, division and class, squad, and scores, as entered by the organization. We don’t ask for a shooter’s age, birthday, address or phone number.</li>
        <li><b>Scorers</b>: a temporary sign-in for the phone and which targets it scored, so disputes can be checked.</li>
        <li><b>Side games</b>: entries, tries and money taken in are visible only to that event’s organizers.</li>
        <li><b>Technical records</b>: our hosting providers keep standard server logs (such as IP address and browser) for security and troubleshooting.</li>
      </ul>
      <h2>Who can see it</h2>
      <p>Results boards are public by design: they show shooter names, squads and scores for the events an organization publishes. Practice records are private: a parent sees only their own shooter, and coaches and board members see their own organization’s team. Account details are visible to the people in your organization and to the Birdline admin.</p>
      <h2>Kids</h2>
      <p>Accounts are only for adults 18 or older: when you open one, we ask you to confirm your age (we don’t ask for or keep a birth date), and if you tell us you’re under 18 the account is deleted right away. Many shooters are minors. Their names and scores are entered by the organization running the event or practice, not collected from the children themselves. Birdline doesn’t show shooters’ contact details or ages. A parent can ask the organization, or us, to correct or remove their child’s information.</p>
      <h2>Where it’s kept</h2>
      <p>Data is stored with Supabase (database and sign-in) and served through Cloudflare. If you sign in with Google, Google tells us your name and email address. Your phone also keeps some data in its own storage so scoring works offline; it’s cleared when the event is finished on that phone.</p>
      <h2>How long</h2>
      <p>Event results stay as long as the organization keeps them. When you delete your account, your sign-in and memberships are removed right away; events and scores you helped record stay with the organization. Backups roll off on our providers’ normal schedule.</p>
      <h2>Your choices</h2>
      <p>You can change your name, email and password, or delete your account, from Your account. For anything else (a copy of your data, a correction, removing a shooter), email us at the address below and we’ll answer within 30 days.</p>
      <h2>Changes</h2>
      <p>If we change this policy in a way that matters, we’ll update the date above and tell account holders before it takes effect.</p>
    </>
  );
}
