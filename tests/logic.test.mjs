// Logic tests: run with `node tests/logic.test.mjs`
import assert from 'node:assert/strict';
import { ALIGNMENT, newLeague, currentSeason, simGames, startNextSeason, beginOffseason, draftWarnings, clearResult, estimateHE, migrateLeague, addConference, rebuildSchedule, weekName, defaultSettings } from '../js/league.js';
import { simulateGame, winProbability, simulatedWinRate, matchOdds, ovr } from '../js/sim.js';
import { confRounds, confSeriesCounts, confTarget, DEFAULT_REG_WEEKS, DEFAULT_MAX_MATCHES, dateOf } from '../js/schedule.js';
import { isFinal, isTie, winnerOf, resultFor } from '../js/standings.js';
import { gameVenue, postseasonFinish, postseasonRecord, wsTeams, ncaaProblems, fieldSize, DEFAULT_NCAA, postWeeks, aqConferences, autoBids } from '../js/postseason.js';
import { recordBook } from '../js/records.js';
import { readAauLogos, applyAauLogos } from '../js/logo-import.js';
import { seedTeams, splitOvr, COACHES, MEN_COACHES, CONFERENCES, SIDES } from '../js/data.js';
import { existsSync } from 'node:fs';
import { rng } from '../js/util.js';

const t0 = Date.now();
let n = 0;
const check = (name, fn) => {
  try { fn(); } catch (e) { console.error(`✗ ${name}`); throw e; }
  n++;
};
const reg = s => s.games.filter(g => g.type === 'regular');
const count = (games, pick = () => true) => { const c = {}; for (const g of games) for (const t of [g.home, g.away]) if (pick(g, t)) c[t] = (c[t] || 0) + 1; return c; };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const absDay = g => g.week * 7 + DAYS.indexOf(g.day);

check("the AAU lacrosse programs in the commissioner's conferences", () => {
  assert.deepEqual(Object.keys(SIDES), ['women', 'men']);
  const W = seedTeams('women'), M = seedTeams('men');
  assert.equal(Object.keys(W).length, 37); assert.equal(Object.keys(M).length, 24);
  const sizes = T => { const z = {}; for (const t of Object.values(T)) z[t.conference] = (z[t.conference] || 0) + 1; return z; };
  assert.deepEqual(sizes(W), { 'Big Ten': 4, 'Coastal Atlantic Conference': 7, 'Ivy League': 8, 'Metro Conference': 6, 'Pacific-10 Conference': 6, 'Southwest Conference': 1, 'UC Athletic Association': 1, 'University Athletic Association': 4 });
  assert.deepEqual(sizes(M), { 'Big Ten': 3, 'Coastal Atlantic Conference': 5, 'Ivy League': 7, 'Metro Conference': 4, 'Pacific-10 Conference': 1, 'University Athletic Association': 4 });
  assert.equal(M['Johns Hopkins'].conference, 'University Athletic Association');
  assert.ok(!CONFERENCES['Atlantic Lacrosse League'] && !CONFERENCES['Midlands Lacrosse League'], 'no made-up conferences');
  for (const T of [W, M]) {
    assert.ok(Object.values(T).every(t => t.stadium && t.city && t.color && t.mascot), 'fields, cities, colors, mascots');
    for (const t of Object.values(T)) assert.ok(Math.abs(ovr(t) - (t.off * 0.4 + t.pit * 0.3 + t.def * 0.3)) < 1);
  }
  assert.equal(M.Princeton.coach, 'Matt Madalon'); assert.equal(W.Northwestern.coach, 'Kelly Amonte Hiller');
  assert.equal(M.Maryland.stadium, 'SECU Stadium');
  assert.ok(ovr(M.Princeton) >= 90 && ovr(W.Northwestern) >= 90, 'the 2026 national champions lead');
  assert.ok(ovr(M.Princeton) > ovr(M.MIT) + 35);
  assert.equal(new Set(Object.values(MEN_COACHES)).size, Object.keys(MEN_COACHES).length);
  assert.equal(new Set(Object.values(COACHES)).size, Object.keys(COACHES).length);
  for (const c of Object.keys(CONFERENCES)) if (CONFERENCES[c].logo) assert.ok((/^https:\/\//.test(CONFERENCES[c].logo) || existsSync(new URL(`../${CONFERENCES[c].logo}`, import.meta.url))), `${c} logo`);
  const s = splitOvr('Duke', 80);
  assert.ok(Math.abs(0.4 * s.off + 0.3 * s.pit + 0.3 * s.def - 80) <= 0.5);
  assert.equal(newLeague({ side: 'men' }).sport, 'lacrosse');
});

check('games: four quarters, sudden-victory overtime, never a tie', () => {
  for (const otMinutes of [4, 3]) {
    const T = seedTeams(otMinutes === 4 ? 'men' : 'women'), A = T.Yale, B = T.Cornell;
    let ots = 0, goals = 0, shots = 0, sog = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const r = simulateGame(A, B, { type: 'regular' }, { seed: i + 1, otMinutes });
      assert.ok(r.homeLine.length >= 4);
      assert.equal(r.home.R, r.homeLine.reduce((a, b) => a + b, 0));
      assert.notEqual(r.home.R, r.away.R, 'no ties');
      assert.ok(r.home.H >= r.home.E && r.home.E >= r.home.R, 'shots ≥ shots on goal ≥ goals');
      if (r.homeLine.length > 4) {
        ots++;
        const last = r.homeLine.length - 1;
        assert.equal(r.homeLine[last] + r.awayLine[last], 1, 'one goal ends it');
        for (let k = 4; k < last; k++) assert.equal(r.homeLine[k] + r.awayLine[k], 0);
      }
      goals += r.home.R + r.away.R; shots += r.home.H + r.away.H; sog += r.home.E + r.away.E;
    }
    console.log(`  ${otMinutes}-minute OT: ${(goals / N / 2).toFixed(1)} goals, ${(shots / N / 2).toFixed(1)} shots, ${(sog / N / 2).toFixed(1)} on goal per team, ${(100 * ots / N).toFixed(1)}% overtime`);
    assert.ok(goals / N / 2 > 9 && goals / N / 2 < 14);
    assert.ok(ots > 0 && ots / N < 0.15);
  }
  const T = seedTeams('men');
  assert.ok(matchOdds(T.Princeton, T.MIT, {}).win > 0.97);
  const est = winProbability(T.Cornell, T.Harvard, {}), simd = simulatedWinRate(T.Cornell, T.Harvard, {}, {}, 1500);
  assert.ok(Math.abs(est - simd) < 0.06, `win chance ${est.toFixed(2)} vs simulated ${simd.toFixed(2)}`);
  const g = { type: 'regular', home: 'A', away: 'B', homeR: 9, awayR: 10, final: true, homeLine: [2, 3, 2, 2, 0], awayLine: [3, 2, 2, 2, 1] };
  assert.equal(winnerOf(g), 'B'); assert.equal(resultFor(g, 'A'), 'L'); assert.ok(!isTie(g));
  const L = newLeague(), s = currentSeason(L), x = reg(s)[0];
  const e = estimateHE(s, x, [3, 2, 4, 1], [1, 2, 0, 3]);
  assert.ok(e.home.H >= e.home.E && e.home.E >= 10);
});

for (const side of ['women', 'men']) check(`${side}'s schedule: weekends and midweek, conference play at the end`, () => {
  const L = newLeague({ side }), s = currentSeason(L), g = reg(s);
  assert.equal(s.regWeeks, DEFAULT_REG_WEEKS);
  assert.equal(dateOf(s.year, 1, 'Sat').toISOString().slice(0, 10), '2031-02-01', 'the first Saturday in February of the spring (the 2030 season is 2030–31)');
  assert.ok(g.every(x => x.week > 1 || ['Sat', 'Sun'].includes(x.day)), 'opening weekend first');
  const seen = new Set();
  for (const x of g) for (const t of [x.home, x.away]) { const k = `${t}|${absDay(x)}`; assert.ok(!seen.has(k), k); seen.add(k); }
  const byTeam = {};
  for (const x of g) for (const t of [x.home, x.away]) (byTeam[t] ||= []).push(x);
  for (const [t, list] of Object.entries(byTeam)) {
    list.sort((a, b) => absDay(a) - absDay(b));
    for (let i = 1; i < list.length; i++) assert.ok(absDay(list[i]) - absDay(list[i - 1]) > 1, `${t}: back to back`);
    const perWeek = {}; for (const x of list) perWeek[x.week] = (perWeek[x.week] || 0) + 1;
    assert.ok(Math.max(...Object.values(perWeek)) <= 2, `${t}: at most two games a week`);
  }
  const satShare = g.filter(x => x.day === 'Sat').length / g.length;
  assert.ok(satShare > 0.45, 'mostly Saturdays');
  const cap = side === 'men' ? 16 : 17, totals = Object.values(count(g));
  console.log(`  ${side}: ${Math.min(...totals)}–${Math.max(...totals)} games per team, ${Math.round(100 * satShare)}% on Saturday`);
  assert.equal(s.settings.maxMatches ?? DEFAULT_MAX_MATCHES, cap);
  assert.ok(Math.min(...totals) >= cap - 3 && Math.max(...totals) <= cap);
  const sizes = {};
  for (const t of Object.values(s.teams)) sizes[t.conference] = (sizes[t.conference] || 0) + 1;
  const conf = count(g.filter(x => x.confGame));
  for (const t of Object.values(s.teams)) assert.equal(conf[t.school] || 0, confTarget(sizes[t.conference]), t.school);
  const meets = {};
  for (const x of g.filter(x => x.confGame)) (meets[[x.home, x.away].sort().join('|')] ||= []).push(x.home);
  for (const [k, homes] of Object.entries(meets)) {
    if (sizes[s.teams[k.split('|')[0]].conference] <= 6) assert.ok(homes.length === 2 && homes[0] !== homes[1], `${k}: home and away`);
    else assert.equal(homes.length, 1);
  }
  for (const x of g.filter(x => x.confGame)) assert.ok(['Wed', 'Sat'].includes(x.day));
  if (side === 'men') {
    assert.equal(conf.Princeton, 6, 'the 7-team Ivy plays everyone once');
    assert.equal(conf.Duke, 8, 'the 5-team Coastal Atlantic plays everyone twice');
    assert.equal(conf.Michigan, 4, 'the 3-team Big Ten plays everyone twice');
    assert.ok(!conf.Utah, 'Utah has no conference games');
  }
  assert.ok(g.every(x => x.confGame || s.teams[x.home].conference !== s.teams[x.away].conference));
});

check('conference schedules are fair at every size', () => {
  const r = rng(7);
  for (let k = 2; k <= 13; k++) {
    const list = Array.from({ length: k }, (_, i) => `T${i}`);
    const c = confSeriesCounts(confRounds(list, 22, r), list);
    assert.equal(new Set(Object.values(c)).size, 1, `${k} teams`);
  }
  assert.equal(confTarget(6), 10); assert.equal(confTarget(4), 6); assert.equal(confTarget(8), 7); assert.equal(confTarget(7), 6);
});

check('automatic bids for conferences of 4 or more; formats; week names', () => {
  const L = newLeague(), s = currentSeason(L);
  assert.equal(aqConferences(s).length, 6, 'not the one-team Southwest and UC conferences');
  assert.equal(fieldSize(DEFAULT_NCAA), 16);
  assert.equal(fieldSize(defaultSettings('men').ncaa), 8);
  assert.deepEqual(ncaaProblems(DEFAULT_NCAA, 37), []);
  assert.deepEqual(postWeeks(s), { conf: 14, regional: 15, mcws: 16 });
  assert.equal(weekName(15, s), 'National Tournament');
  assert.equal(weekName(16, s), 'Final Four');
  const g = reg(s).find(x => !x.neutral);
  assert.equal(gameVenue(s, g).stadium, s.teams[g.home].stadium);
  assert.equal(defaultSettings('men').otMinutes, 4);
  assert.equal(defaultSettings('women').otMinutes, 3);
});

const leagues = {};
for (const side of ['women', 'men']) {
  const league = newLeague({ side });
  const s = currentSeason(league);
  simGames(s, undefined, { autoLock: true, max: 9000 });
  leagues[side] = league;
  check(`${side}'s season: conference tournaments, the national tournament on campus, the Final Four`, () => {
    assert.equal(s.phase, 'complete');
    const R = reg(s);
    assert.ok(R.every(isFinal) && !R.some(isTie), 'no ties');
    assert.ok(R.some(g => g.homeLine.length > 4), 'some games go to overtime');
    for (const ev of Object.values(s.post.confT)) {
      assert.equal(ev.size, 4);
      assert.deepEqual([...new Set(s.games.filter(g => g.event === ev.id).map(g => g.day))].sort(), ['Fri', 'Sun']);
    }
    assert.equal(Object.keys(s.post.confT).length, side === 'men' ? 4 : 6, 'conferences of 4 or more');
    const auto = Object.values(autoBids(s));
    assert.ok(auto.every(t => s.post.field.some(f => f.team === t)));
    const size = side === 'men' ? 8 : 16;
    assert.equal(s.post.field.length, size);
    for (const ev of s.post.regionals) {
      const gs = s.games.filter(g => g.event === ev.id);
      assert.equal(gs.length, size / 4 - 1);
      for (const g of gs) assert.ok(!g.neutral && ev.seeds.indexOf(g.home) < ev.seeds.indexOf(g.away), 'the higher seed hosts');
    }
    const ff = s.games.filter(g => g.type === 'mcws');
    assert.equal(ff.length, 3);
    assert.ok(ff.every(g => g.neutral && gameVenue(s, g).stadium === s.settings.mcwsVenue));
    assert.deepEqual(ff.map(g => g.day).sort(), side === 'men' ? ['Mon', 'Sat', 'Sat'] : ['Fri', 'Fri', 'Sun']);
    assert.equal(postseasonFinish(s, s.post.champion), 'National champion');
    assert.equal(wsTeams(s).length, 4);
    assert.equal(postseasonRecord(s, s.post.champion).ncaa.w, side === 'men' ? 3 : 4);
    assert.ok(s.polls.final);
  });
}

check('clearing a result', () => {
  const s = currentSeason(leagues.women);
  const copy = { ...s.games.find(isFinal) };
  clearResult(copy);
  assert.ok(!copy.final && copy.homeR == null);
});

check('logos from the AAU Dynasty', () => {
  const L = newLeague();
  const backup = { schools: [{ id: 'x', name: 'Duke University', short: 'Duke', logo: 'data:image/png;base64,AAAA' }], conferences: { c1: { name: 'Ivy League', logo: 'https://e.com/ivy.png' } } };
  const got = applyAauLogos(L, readAauLogos(backup));
  assert.deepEqual(got, { teams: ['Duke'], conferences: ['Ivy League'] });
  assert.throws(() => readAauLogos({ seasons: {} }));
});

check('an unstarted saved dynasty picks up the commissioner\'s conferences', () => {
  const L = newLeague(), s0 = currentSeason(L);
  delete L.alignment;
  s0.teams.Stanford.conference = 'Big Ten';
  migrateLeague(L);
  assert.equal(L.alignment, ALIGNMENT);
  assert.equal(s0.teams.Stanford.conference, 'Pacific-10 Conference');
  // A men's dynasty saved with the old made-up conferences goes back to the commissioner's.
  const M = newLeague({ side: 'men' }), m0 = currentSeason(M);
  M.alignment = 'aau-lacrosse-2030-1';
  M.conferences['Atlantic Lacrosse League'] = { abbr: 'ALL', color: '#1B4F72' };
  for (const t of ['Duke', 'North Carolina', 'Virginia', 'Maryland', 'Johns Hopkins', 'Notre Dame']) m0.teams[t].conference = 'Atlantic Lacrosse League';
  migrateLeague(M);
  assert.equal(m0.teams['Johns Hopkins'].conference, 'University Athletic Association');
  assert.equal(m0.teams.Duke.conference, 'Coastal Atlantic Conference');
  assert.ok(!M.conferences['Atlantic Lacrosse League'], 'the made-up conference is gone');
});

check('record book', () => {
  const B = recordBook(leagues.men);
  assert.ok(B.games.length > 150);
  assert.ok(B.programs.some(x => x.titles === 1));
});

check('offseason and the next season', () => {
  const league = leagues.men, prev = currentSeason(league);
  beginOffseason(league);
  assert.ok(Array.isArray(draftWarnings(league)));
  addConference(league, 'West Coast', { abbr: 'WC', color: '#123456' });
  for (const t of ['Utah', 'Ohio State', 'Penn State']) league.draft.teams[t].conference = 'West Coast';
  const s2 = startNextSeason(league);
  assert.equal(s2.year, 2031);
  assert.equal(s2.settings.otMinutes, 4);
  const conf = count(reg(s2).filter(g => g.confGame && s2.teams[g.home].conference === 'West Coast'));
  assert.deepEqual(Object.values(conf), [4, 4, 4], 'a 3-team conference plays everyone twice');
  rebuildSchedule(s2, prev);
  assert.ok(reg(s2).length > 150);
});

check('a saved league loads again', () => {
  const copy = JSON.parse(JSON.stringify(leagues.men));
  delete copy.sport;
  migrateLeague(copy);
  assert.equal(copy.currentYear, 2031);
  assert.equal(copy.sport, 'lacrosse');
});


console.log(`${n} checks ok in ${Date.now() - t0} ms`);

// ---- NPI ----
{
  const { npi, rating, records: recsOf } = await import('../js/standings.js');
  const { NPI_BY_SIDE } = await import('../js/league.js');
  for (const side of ['women', 'men']) {
    const lg = newLeague({ side }), s = currentSeason(lg);
    assert.equal(s.settings.index, 'npi', 'new leagues use the NPI');
    assert.deepEqual(s.settings.npi, NPI_BY_SIDE[side], `${side} has its own NPI dials`);
    simGames(s, g => g.type === 'regular', { max: 12000 });
    const n = npi(s), r = rating(s), recs = recsOf(s);
    const vals = Object.values(n).filter(x => x.games).map(x => x.npi);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    assert.ok(Math.abs(mean - 50) < 4, `NPI averages near 50 (${mean.toFixed(2)})`);
    for (const [t, x] of Object.entries(n)) {
      if (!x.games) continue;
      assert.equal(r[t].rpi, x.npi, 'rating() is the NPI');
      // NPI wins: a game won on penalty kicks or a shootout is a tie there.
      assert.ok(x.adj.w >= Math.min(Math.ceil(s.settings.npi.minWins), x.adj.w + x.dropped), `${t} keeps its minimum wins`);
      assert.ok(x.adj.l <= recs[t].l && x.adj.l + x.adj.t + x.adj.w + x.dropped === x.games, 'only wins are dropped');
    }
    const old = JSON.parse(JSON.stringify(lg)); delete old.indexVersion; Object.assign(currentSeason(old).settings, { index: undefined, npi: undefined });
    migrateLeague(old);
    assert.equal(currentSeason(old).settings.index, 'npi');
    assert.deepEqual(currentSeason(old).settings.npi, NPI_BY_SIDE[side]);
  }
  console.log('NPI ok');
}

// ---- Regionals keep conference rivals apart in the first round ----
{
  const P = await import('../js/postseason.js');
  const lg = newLeague({ side: 'women' }), s = currentSeason(lg);
  simGames(s, g => g.type === 'regular' || g.type === 'conf', { max: 15000 });
  if (!s.post?.field) P.proposeField(s);
  const cfg = P.ncaaConfig(s);
  if (cfg.regionals) {
    const field = [...s.post.field].sort((a, b) => a.seed - b.seed);
    const plain = P.pods(field, cfg.regionals), fixed = P.pods(field, cfg.regionals, s);
    assert.ok(P.confClashes(fixed, s).length <= P.confClashes(plain, s).length, 'never more first-round rivals than the plain serpentine');
    assert.deepEqual(fixed.map(t => t[0]), plain.map(t => t[0]), 'the top line stays put');
    assert.deepEqual(fixed.flat().sort(), plain.flat().sort(), 'same teams');
    P.lockField(s);
    assert.deepEqual(s.post.regionals.map(ev => ev.seeds), fixed, 'the announced regionals match the preview');
  }
  console.log('conference matchups ok');
}

// A realignment from AAU Dynasty's Realignment page: moves, a school that
// plays this sport joining, a new conference with its logo; applied once.
{
  const store = {};
  globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)), removeItem: k => delete store[k] };
  const R = await import('../js/realign.js');
  const { AAU_SCHOOLS: SCH, AAU_PROGRAMS: PROG } = await import('../js/aau-schools.js');
  const LG = await import('../js/league.js');
  const assert2 = (await import('node:assert/strict')).default;
  const d = LG.newLeague({ side: 'women' });
  d.draft = { year: d.currentYear + 1, teams: structuredClone(d.seasons[d.currentYear].teams), removed: {}, moves: [] };
  const T = d.draft.teams, names = Object.keys(T);
  const mover = names[0], joiner = Object.keys(PROG['women'] || {}).find(x => !T[x] && SCH[x]);
  const schools = Object.fromEntries(names.map(n => [n, T[n].conference]));
  schools[mover] = 'Greater South Conference';
  if (joiner) schools[joiner] = 'Greater South Conference';
  store['aau-realignment'] = JSON.stringify({ id: 't1', saved: new Date().toISOString(), schools, conferences: { 'Greater South Conference': { abbr: 'GSC', color: '#14284B', logo: 'img/conf/gsc.svg' } }, joins: joiner ? [joiner] : [], left: [], info: {} });
  const r = R.realignmentFor(d);
  assert2.equal(r.moves.length, 1); assert2.deepEqual(r.newConfs, ['Greater South Conference']);
  R.applyRealignment(d, r, new Set([mover, ...(joiner ? [joiner] : [])]));
  assert2.equal(T[mover].conference, 'Greater South Conference');
  assert2.equal(d.conferences['Greater South Conference'].logo, 'img/conf/gsc.svg');
  if (joiner) assert2.equal(T[joiner].conference, 'Greater South Conference');
  assert2.equal(R.realignmentFor(d), null, 'applied once');
  console.log('realignment ok' + (joiner ? ` (${joiner} joins)` : ''));
}

// Conference home and away (the owner's rule, Nov. 2026): no team plays more
// than two conference weekends in a row away, or three at home, this season
// or the next (when once-a-year pairs swap hosts).
{
  const LG = await import('../js/league.js');
  const SC = await import('../js/schedule.js');
  const { homeAwayRuns, MAX_AWAY, MAX_HOME } = await import('../js/homeaway.js');
  const assert3 = (await import('node:assert/strict')).default;
  for (const side of ['women', 'men']) {
    const s = LG.currentSeason(LG.newLeague({ side }));
    let prev = null, over = 0, teams = 0;
    for (let y = 0; y < 3; y++) {
      const games = SC.generateSchedule(s, 900 + y, prev);
      const runs = homeAwayRuns(games, s.teams);
      const bad = Object.entries(runs).filter(([, v]) => v.away > MAX_AWAY || v.home > MAX_HOME);
      if (!prev) assert3.equal(bad.length, 0, `${side}: ${bad.map(([t, v]) => `${t} ${v.away} away, ${v.home} home`).join('; ')}`);
      over += bad.length; teams += Object.keys(runs).length;
      // A pair that meets twice still plays once at each school.
      const hosts = {};
      for (const g of games) if (g.type === 'regular' && g.confGame && !g.neutral) { const k = [g.home, g.away].sort().join('|'); (hosts[k] ||= new Set()).add(g.home); }
      const twice = {};
      for (const g of games) if (g.type === 'regular' && g.confGame && !g.neutral) { const k = [g.home, g.away].sort().join('|'); (twice[k] ||= new Set()).add(g.week); }
      for (const [k, w] of Object.entries(twice)) if (w.size > 1) assert3.equal(hosts[k].size, 2, `${k} meets twice, once at each school`);
      prev = { games };
    }
    // With last year's hosts swapped, the rule holds for nearly every team.
    assert3.ok(over <= Math.ceil(teams * 0.02), `${side}: ${over} of ${teams} teams over the limit`);
  }
  console.log('conference home and away ok');
}

// Recruiting, the transfer portal, the coaching shortlist, past classes and
// the KPI (from MCS Dynasty, Nov. 2026).
{ const LG = await import('../js/league.js'), RC = await import('../js/recruiting.js'), ST = await import('../js/standings.js');
  const Lr = LG.newLeague(), y0 = Lr.currentYear, s0 = Lr.seasons[y0];
  const n0 = Object.keys(s0.teams).length;
  assert.ok(Object.values(s0.teams).every(t => t.units?.length === 4 && t.units.every(u => u.kind === 'class' && u.rank)), 'a new dynasty starts with four ranked classes on every team');
  assert.deepEqual(Object.values(s0.teams).map(t => t.units.find(u => u.year === y0).rank).sort((a, b) => a - b), Array.from({ length: n0 }, (_, i) => i + 1));
  LG.simGames(s0, undefined, { autoLock: true });
  assert.equal(s0.phase, 'complete');
  // The KPI: every game -1 to +1, averaged; a Rankings tab and a Settings option.
  const K = ST.kpi(s0);
  const played = Object.keys(s0.teams).filter(t => K[t].games);
  assert.ok(played.length === n0 && played.every(t => K[t].kpi >= -1 && K[t].kpi <= 1 && K[t].best >= K[t].worst));
  const top = played.find(t => K[t].rank === 1), bottom = played.find(t => K[t].rank === n0);
  assert.ok(K[top].kpi > 0.2 && K[bottom].kpi < 0, `KPI spreads teams out (${K[top].kpi.toFixed(3)} to ${K[bottom].kpi.toFixed(3)})`);
  const was = s0.settings.index;
  s0.settings.index = 'kpi';
  assert.equal(ST.indexName(s0), 'KPI');
  assert.equal(ST.rating(s0)[top].rank, 1);
  s0.settings.index = was;
  { const PS = await import('../js/postseason.js'); assert.equal(PS.committeeSheet(s0).stat[top].kpiRank, 1); assert.ok(PS.COMMITTEE_TIERS[1].items.some(([k]) => k === 'kpi'), 'the KPI is a Tier 2 criterion'); }
  // The offseason: classes, the portal and development on top.
  const d = LG.beginOffseason(Lr);
  assert.ok(d.plan && Object.keys(d.plan.classes).length === n0, 'every team signs a class');
  assert.ok(Object.values(d.teams).every(t => t.dev.recruit && Math.abs(t.dev.recruit.total) <= 30));
  const vac = Object.keys(d.teams).sort()[0];
  d.teams[vac].coachId = null;
  const sl = LG.coachShortlist(Lr, vac);
  assert.ok(sl.length >= 3 && sl.some(c => c.kind === 'unnamed'), 'an open job gets a shortlist');
  const cand = sl.find(c => c.kind === 'unnamed'), id = LG.hireUnnamed(Lr, vac, cand, 'Pat Example');
  assert.equal(d.teams[vac].coachId, id);
  assert.equal(LG.prestigeOf(Lr, LG.coachResumes(Lr), id), cand.prestige, 'an unnamed hire starts at their pedigree');
  const s1 = LG.startNextSeason(Lr);
  assert.ok(Object.values(s1.teams).every(t => t.units.some(u => u.year === y0 + 1 && u.kind === 'class') && t.units.every(u => RC.lastYear(u) >= y0 + 1)), 'the new class in, the seniors out');
  assert.ok(s1.recruiting?.classes && Array.isArray(s1.recruiting.portal));
  assert.ok(s1.recruiting.portal.every(e => e.reason && e.to), 'each season keeps its portal moves');
  // An older save gets its past classes, ranked, from the season before.
  const old = JSON.parse(JSON.stringify(Lr));
  for (const se of Object.values(old.seasons)) { delete se.recruiting; for (const t of Object.values(se.teams)) delete t.units; }
  delete old.recruitVersion;
  LG.migrateLeague(old);
  for (const se of Object.values(old.seasons)) assert.ok(Object.values(se.teams).every(t => t.units?.length >= 4) && se.recruiting?.past);
  const c1 = Object.values(old.seasons[y0 + 1].teams).map(t => t.units.find(u => u.year === y0 + 1));
  assert.ok(c1.every(u => u && !u.legacy && u.rank >= 1), 'later classes come from the season before');
  console.log(`  recruiting ok: KPI ${top} ${K[top].kpi.toFixed(3)}, ${d.plan.entries.filter(e => e.to).length} transfers`);
}

// No conference rematch in back-to-back weeks (the owner's report, Nov. 2026:
// trading conference weeks had put home-and-homes back to back).
{ const LG = await import('../js/league.js');
  for (const side of ['men', 'women']) {
    const s = LG.currentSeason(LG.newLeague({ side }));
    const by = {};
    for (const g of s.games) if (g.type === 'regular' && g.confGame) (by[[g.home, g.away].sort().join('|')] ||= []).push(g.week);
    const b2b = Object.entries(by).filter(([, w]) => w.length > 1 && Math.abs(w[0] - w[1]) === 1);
    assert.equal(b2b.length, 0, `${side}: back-to-back rematches ${b2b.map(([k]) => k).join(', ')}`);
  }
  console.log('  no back-to-back conference rematches');
}

// Custom brackets from AAU Dynasty's bracket editor (the owner's ask, Dec. 2026):
// pool play to semifinals, and double elimination with an if-necessary game.
{ const LG = await import('../js/league.js'), PS = await import('../js/postseason.js'), CB = await import('../js/custom-bracket.js'), ST = await import('../js/standings.js');
  const L = LG.newLeague(), s = LG.currentSeason(L);
  const confs = [...new Set(Object.values(s.teams).map(t => t.conference))].map(c => [c, Object.values(s.teams).filter(t => t.conference === c).length]).sort((a, b) => b[1] - a[1]);
  const nPool = confs[0][1] >= 8 ? 8 : 6, nDe = Math.min(6, confs[1][1]);
  const pool = CB.finish({ ...CB.poolPlayTemplate({ teams: nPool, pools: 2, advance: 'semis' }), id: 'b-pool' }, 'Pool play');
  const de = CB.finish({ ...CB.doubleElimTemplate({ teams: nDe }), id: 'b-de' }, 'Double elimination');
  assert.equal(CB.validate(pool).errors.length + CB.validate(de).errors.length, 0);
  s.settings.customBrackets = { [pool.id]: pool, [de.id]: de };
  s.settings.confFormat ||= {};
  s.settings.confFormat[confs[0][0]] = 'custom:b-pool';
  s.settings.confFormat[confs[1][0]] = 'custom:b-de';
  LG.simGames(s, g => g.type === 'regular');
  const evP = s.post.confT[confs[0][0]], evD = s.post.confT[confs[1][0]];
  assert.equal(evP.kind, 'custom'); assert.equal(evP.seeds.length, nPool); assert.equal(evD.kind, 'custom'); assert.equal(evD.seeds.length, nDe);
  LG.simGames(s, g => g.type === 'conf');
  for (const ev of [evP, evD]) {
    assert.ok(ev.champion && ev.seeds.includes(ev.champion), `${ev.bracketName} crowns a champion`);
    assert.ok(PS.runnerUp(ev) && PS.runnerUp(ev) !== ev.champion, 'and a runner-up');
    const games = s.games.filter(g => g.event === ev.id);
    assert.ok(games.every(g => ST.isFinal(g)));
    for (const g of games) assert.equal(g.day, ev.nodes.find(n => n.key === g.node).day, 'games on the bracket\'s days');
  }
  const perPool = pool.pools.reduce((a, p) => a + p.seeds.length * (p.seeds.length - 1) / 2, 0);
  assert.equal(s.games.filter(g => g.event === evP.id && evP.nodes.find(n => n.key === g.node).pool).length, perPool, 'a round robin in each pool');
  const sf = s.games.find(g => g.event === evP.id && g.node === 'SF1');
  const stA = CB.poolStandings(evP, 'A'), stB = CB.poolStandings(evP, 'B');
  assert.deepEqual(new Set([sf.home, sf.away]), new Set([stA.teams[0].team, stB.teams[1].team]), 'A1 v B2');
  const ifn = s.games.find(g => g.event === evD.id && g.node === 'IF'), ch = s.games.find(g => g.event === evD.id && g.node === 'CH');
  assert.equal(!!ifn, ST.winnerOf(ch) !== evD.nodes.find(n => n.code === 'W-Final').winner, 'the if-necessary game only when needed');
  console.log('  custom brackets ok');
}

// Up to 16 teams a region (the owner's ask, Dec. 2026): a field of four
// regions plays through to a champion, no team twice in a day.
{ const LG = await import('../js/league.js'), D = await import('../js/data.js'), PS = await import('../js/postseason.js');
  assert.deepEqual(PS.ncaaProblems({ regionals: 4, perRegional: 16, wsSize: 4 }, 72), []);
  assert.ok(PS.ncaaProblems({ regionals: 4, perRegional: 17, wsSize: 4 }, 90).length);
  for (const per of [16, 9]) {
    const teams = D.seedTeams('women'), base = Object.values(teams);
    for (let i = 0; Object.keys(teams).length < 4 * per + 4; i++) { const t = base[i % base.length]; teams[`${t.school} B${i}`] = { ...JSON.parse(JSON.stringify(t)), school: `${t.school} B${i}`, coachId: null }; }
    const L = LG.newLeague({ side: 'women', teams }), s = LG.currentSeason(L);
    s.settings.ncaa = { ...(s.settings.ncaa || {}), regionals: 4, perRegional: per, wsSize: 4 };
    LG.simGames(s, () => true, { autoLock: true });
    assert.equal(s.phase, 'complete'); assert.equal(s.post.field.length, 4 * per);
    const reg = s.games.filter(g => g.type === 'regional');
    assert.equal(reg.length, 4 * (per - 1), `${per} a region: every round played`);
    const seen = new Set();
    for (const g of reg) for (const t of [g.home, g.away]) { const k = `${t}|${g.week}|${g.day}`; assert.ok(!seen.has(k), `${t} twice on week ${g.week} ${g.day}`); seen.add(k); }
  }
  console.log('  up to 16 a region ok');
}

// Custom brackets with home fields, series and re-seeding (the owner's ask,
// Dec. 2026): first round at the higher seed's field, re-seeded best-of-three
// semifinals, then the final at the host site.
{ const LG = await import('../js/league.js'), CB = await import('../js/custom-bracket.js'), ST = await import('../js/standings.js');
  const L = LG.newLeague(), s = LG.currentSeason(L);
  const confs = [...new Set(Object.values(s.teams).map(t => t.conference))].map(c => [c, Object.values(s.teams).filter(t => t.conference === c).length]).sort((a, b) => b[1] - a[1]);
  const conf = confs[0][0], n = Math.min(8, confs[0][1]);
  const br = CB.finish({ ...CB.singleElimTemplate({ teams: n, reseed: true, best: [1, 3, 1], sites: ['home'] }), id: 'b-ser' }, 'Series');
  assert.deepEqual(CB.validate(br).errors, []);
  s.settings.customBrackets = { [br.id]: br }; s.settings.confFormat = { ...(s.settings.confFormat || {}), [conf]: 'custom:b-ser' };
  LG.simGames(s, g => g.type === 'regular');
  LG.simGames(s, g => g.type === 'conf');
  const ev = s.post.confT[conf], games = s.games.filter(g => g.event === ev.id), seedOf = t => ev.seeds.indexOf(t);
  assert.ok(ev.champion, 'a champion');
  const r1 = games.filter(g => /^R1-/.test(g.node));
  for (const g of r1) assert.ok(!g.neutral && seedOf(g.home) < seedOf(g.away), 'first round at the higher seed\'s field');
  const sf = games.filter(g => /^R2-/.test(g.node));
  for (const k of [...new Set(ev.nodes.filter(x => x.series).map(x => x.series))]) {
    const sg = games.filter(g => ev.nodes.find(x => x.key === g.node)?.series === k), w = {};
    sg.forEach(g => (w[ST.winnerOf(g)] = (w[ST.winnerOf(g)] || 0) + 1));
    assert.equal(Math.max(...Object.values(w)), 2, `${k}: best of three`);
    assert.equal(sg.length, Object.keys(w).length === 1 ? 2 : 3, `${k}: game 3 only after a split`);
  }
  if (n === 8 && sf.length) {
    const left = r1.map(g => ST.winnerOf(g)).sort((a, b) => seedOf(a) - seedOf(b));
    const g1 = sf.find(g => g.node === 'R2-1-G1');
    assert.deepEqual([g1.home, g1.away].sort((a, b) => seedOf(a) - seedOf(b)), [left[0], left[3]], 're-seeded: best left v worst left');
  }
  console.log('  custom brackets with series, re-seeding and home fields ok');
}

// Teams with the same poll points share a rank (the owner's ask, Dec. 2026).
{ const P = await import('../js/polls.js');
  const poll = { ranks: [['A', 100], ['B', 90], ['C', 90], ['D', 80], ['E', 80], ['F', 80], ['G', 70]].map(([team, pts]) => ({ team, pts })) };
  assert.deepEqual(P.pollTies(poll.ranks).map(P.tieLabel), ['1', 'T-2', 'T-2', 'T-4', 'T-4', 'T-4', '7']);
  assert.deepEqual(P.pollRankMap(poll), { A: 1, B: 2, C: 2, D: 4, E: 4, F: 4, G: 7 });
  console.log('  tied poll ranks ok');
}
