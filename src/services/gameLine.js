/**
 * The recap gets ONE game line. Several games can have something to say about a
 * drive; this picks the most interesting: something won, then something new,
 * then progress, then "no change".
 */
const RANK = [
  'boss:beaten', 'drill:earned', 'ghost:record', 'boss:new', 'boss:clean',
  'ghost:close', 'drill:passed', 'ghost:behind', 'drill:missedRound', 'drill:missed', 'boss:miss', 'drill:skipped',
];

/** lines: [{ game, kind, title, text, ... } | null] → the one to show, or null. */
export function pickGameLine(lines){
  const rank = l => { const i = RANK.indexOf(`${l.game}:${l.kind}`); return i < 0 ? RANK.length : i; };
  return lines.filter(Boolean).sort((a, b) => rank(a) - rank(b))[0] || null;
}
