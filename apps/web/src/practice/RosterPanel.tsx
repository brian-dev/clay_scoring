import { useCallback, useEffect, useState } from 'react';
import { useNotify } from '../lib/toast.tsx';
import { errText } from '../admin/AdminApp.tsx';
import { getPracticeApi } from '../lib/env.ts';
import { useClub } from './clubScope.tsx';
import { isEmail, type MemberInput, type RosterMember } from './practiceApi.ts';

const blank: MemberInput = { firstName: '', lastName: '', isMinor: true, division: '', active: true };

function MemberRow({ member, onSaved }: { member: RosterMember | null; onSaved: (msg: string) => Promise<void> }) {
  const api = getPracticeApi();
  const { club } = useClub();
  const [m, setM] = useState<MemberInput>(member ?? blank);
  const [parents, setParents] = useState((member?.guardians ?? []).join(', '));
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setError(null);
    const emails = parents.split(/[\s,;]+/).filter(Boolean);
    const bad = emails.find((e) => !isEmail(e));
    if (!m.firstName.trim()) return setError('First name is required.');
    if (bad) return setError(`"${bad}" is not an email address.`);
    try {
      const id = await api.saveMember(club.id, m);
      await api.setGuardians(id, emails);
      if (!member) {
        setM(blank);
        setParents('');
      }
      await onSaved(`${m.firstName.trim()} saved.`);
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <tr>
      <td><input className="text" value={m.firstName} onChange={(e) => setM({ ...m, firstName: e.target.value })} aria-label="First name" placeholder="First" /></td>
      <td><input className="text" value={m.lastName} onChange={(e) => setM({ ...m, lastName: e.target.value })} aria-label="Last name" placeholder="Last" /></td>
      <td><input className="text" value={m.division ?? ''} onChange={(e) => setM({ ...m, division: e.target.value })} aria-label="Division" placeholder="Junior" /></td>
      <td style={{ textAlign: 'center' }}><input type="checkbox" checked={m.isMinor} onChange={(e) => setM({ ...m, isMinor: e.target.checked })} aria-label="Under 18" /></td>
      <td>
        <input className="text" value={parents} onChange={(e) => setParents(e.target.value)} aria-label="Parent emails" placeholder="parent@example.com" />
        {error && <div className="error small" role="alert">{error}</div>}
      </td>
      <td style={{ textAlign: 'center' }}><input type="checkbox" checked={m.active} onChange={(e) => setM({ ...m, active: e.target.checked })} aria-label="On the team" /></td>
      <td className="actions"><button className="btn btn-clay btn-sm" onClick={() => void save()}>{member ? 'Save' : 'Add'}</button></td>
    </tr>
  );
}

export function RosterPanel() {
  const api = getPracticeApi();
  const { club } = useClub();
  const [roster, setRoster] = useState<RosterMember[] | null>(null);
  const setMsg = useNotify();
  const load = useCallback(async () => {
    try {
      setRoster(await api.listRoster(club.id));
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  }, [api, club.id]);
  useEffect(() => void load(), [load]);

  return (
    <div className="stack">
      <div className="card stack">
        <span className="eyebrow">Team roster</span>
        <p className="muted small" style={{ margin: 0 }}>
          Parents sign in to the team site's Members area with the email listed here and see only their own shooter.
          On the team site every shooter shows by first and last name. Untick "On team" when someone leaves; their history stays.
        </p>
        <div className="scroll">
          <table className="tbl">
            <thead><tr><th>First</th><th>Last</th><th>Division</th><th>Under 18</th><th>Parent emails</th><th>On team</th><th /></tr></thead>
            <tbody>
              {roster?.map((m) => (
                <MemberRow key={`${m.id}-${m.firstName}-${m.lastName}-${m.active}-${m.guardians.join()}`} member={m} onSaved={async (t) => { await load(); setMsg({ ok: true, text: t }); }} />
              ))}
              <MemberRow key={`new-${roster?.length ?? 0}`} member={null} onSaved={async (t) => { await load(); setMsg({ ok: true, text: t }); }} />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
