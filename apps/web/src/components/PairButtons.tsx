import type { Result } from '../lib/outbox.ts';

/** One tap for a pair. Used wherever two targets are thrown as a pair, in every game. */
export function PairButtons({ onScore }: { onScore: (first: Result, second: Result) => void }) {
  return (
    <div className="pair4">
      <button className="hit" onClick={() => onScore('hit', 'hit')}>Hit both</button>
      <button className="half" onClick={() => onScore('hit', 'miss')}>1st only</button>
      <button className="half" onClick={() => onScore('miss', 'hit')}>2nd only</button>
      <button className="miss" onClick={() => onScore('miss', 'miss')}>Missed both</button>
    </div>
  );
}
