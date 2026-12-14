import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {initializeRolloverDatabase,seedRolloverLeague,leagueId} from './regression-rollover-db.mjs';

const db = new PGlite();
const query = (sql,bind) => db.query(sql,bind);
const rows = async (sql, bind) => (await query(sql,bind)).rows;
try {
  await initializeRolloverDatabase(sql => db.exec(sql));
  await db.exec(await readFile(new URL('../supabase/migrations/20261214183500_map_weekend_rounds_per_league.sql',import.meta.url),'utf8'));
  const league = leagueId(61), unaffected = leagueId(62);
  const nextFriday = "date_trunc('week', now() at time zone 'UTC') at time zone 'UTC' + interval '11 days'";
  for (const [l,f] of [[league,6100],[unaffected,6200]]) {
    await seedRolloverLeague(query, l === league ? 61 : 62,{pool:'Premier League'});
    await query('delete from public.league_transaction_windows where league_id=$1',[l]);
    await query('delete from public.league_headline_fixtures where league_id=$1',[l]);
    // A standalone midweek arrives first; the desired primary round begins
    // the next weekend and concludes on a Tuesday of that same round.
    await query(`insert into public.league_headline_fixtures values
      ($1,$2,'Premier League',13,${nextFriday}-interval '2 days','NS'),
      ($1,$2+1,'Premier League',15,${nextFriday}+interval '1 day','NS'),
      ($1,$2+2,'Premier League',15,${nextFriday}+interval '4 days','NS'),
      ($1,$2+3,'Premier League',16,${nextFriday}+interval '5 days','NS')`,[l,f]);
  }
  await query(`insert into private.league_weekend_calendar
    values($1,14,15,${nextFriday},${nextFriday}+interval '1 day')`,[league]);
  const active = async (l) => (await rows('select private.refresh_league_calendar($1) as week',[l]))[0].week;
  assert.equal(await active(league),14);
  assert.equal(await active(unaffected),13);
  assert.deepEqual(await rows('select gameweek from public.league_transaction_windows where league_id=$1',[league]),[{gameweek:14}]);

  // Re-time synthetic rows together to test the same production freeze after
  // kickoff without depending on what day the test runs.
  await query(`update private.league_weekend_calendar set
    weekend_start=weekend_start-interval '35 days',first_kickoff=first_kickoff-interval '35 days'
    where league_id=$1`,[league]);
  await query(`update public.league_transaction_windows set roster_lock_at=roster_lock_at-interval '35 days',
    waiver_process_at=waiver_process_at-interval '35 days' where league_id=$1`,[league]);
  await query(`update public.league_headline_fixtures set kickoff=kickoff-interval '35 days'
    where league_id=$1`,[league]);
  await query('select private.freeze_gameweek_fixtures($1,14::smallint)',[league]);
  assert.deepEqual(await rows(`select fixture_id::int id,official_round round
    from private.gameweek_fixture_members where league_id=$1 and gameweek=14 order by fixture_id`,[league]),
  [{id:6101,round:15},{id:6102,round:15}]);
  assert.equal(await active(league),14,'calendar stays put until actual Week 14 settlement');
  // Test the two real implementations against identical cache rows. Model
  // Spain's split round (two advanced games, eight at the main weekend) and
  // an isolated make-up from a neighboring round.
  const split = leagueId(64);
  await seedRolloverLeague(query,64,{pool:'All Top Five'});
  await query('delete from public.league_transaction_windows where league_id=$1',[split]);
  await query('delete from public.league_headline_fixtures where league_id=$1',[split]);
  const pivot = "date_trunc('week', now() at time zone 'UTC') at time zone 'UTC' - interval '10 days'";
  const friday = (await rows(`select ${pivot} as friday`))[0].friday;
  const utc = (days, hours = 0) => new Date(friday.getTime() + days*86400000 + hours*3600000).toISOString();
  const fixtures = [];
  const add = async (id, competition, round, day, time = 12) => {
    const kickoff = utc(day,time);
    await query("insert into public.league_headline_fixtures values($1,$2,$3,$4,$5,'FT')",
      [split,id,competition,round,kickoff]);
    fixtures.push({fixtureId:id,competition,officialRound:round,kickoff});
  };
  await add(6401,'Premier League',25,1);
  await add(6402,'Premier League',25,2);
  await add(6403,'Premier League',25,4); // this round's Tuesday
  await add(6404,'Premier League',26,4,18); // standalone
  await add(6410,'La Liga',23,-65);
  await add(6411,'La Liga',23,-65,14);
  for (let i=0;i<8;i++) await add(6420+i,'La Liga',23,i===0?0:2,i===0?18:12+i);
  await add(6440,'La Liga',22,3); // isolated, no anchor
  for (const [i,name] of ['Serie A','Bundesliga','Ligue 1'].entries()) {
    await add(6450+i,name,20,-5); // known off-week: schedule present, no game in this week
  }
  const bundled = await build({
    entryPoints:[fileURLToPath(new URL('../src/lib/weekend-matchup-plan.ts',import.meta.url))],
    bundle:true,format:'esm',platform:'node',write:false,
  });
  const {planWeekendMatchupCarry} = await import(
    `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
  const [planned] = planWeekendMatchupCarry(
    {competition:'Premier League',skippedWeek:13,firstDestinationWeek:14,
      firstWeekendFriday:utc(0),minimumOfficialRound:25},
    [{id:'pair',gameweek:13,status:'live',home_user_id:'home',away_user_id:'away'}],
    fixtures,new Set());
  assert.deepEqual([...planned.fixtureIds].sort((a,b)=>a-b),
    [6401,6402,6403,6420,6421,6422,6423,6424,6425,6426,6427]);
  assert.equal(planned.freezeAt,utc(0,18),'Friday Spain match sets the lock anchor');
  await query(`insert into public.league_transaction_windows(league_id,gameweek,roster_lock_at,waiver_process_at)
    values($1,13,$2::timestamptz-interval '7 days',$2::timestamptz-interval '8 days')`,[split,utc(0)]);
  await query("insert into private.skipped_fantasy_gameweeks(league_id,gameweek,reason) values($1,13,'Test skipped round')",[split]);
  await query('insert into private.league_weekend_calendar values($1,14,25,$2,$3)',[split,utc(0),utc(1,12)]);
  assert.equal(await active(split),14);
  await query('select private.freeze_gameweek_fixtures($1,14::smallint)',[split]);
  assert.deepEqual(await rows('select 1 from private.gameweek_fixture_sets where league_id=$1',[split]),[],
    'stale start time cannot freeze a partial set');
  await query('update private.league_weekend_calendar set first_kickoff=$2 where league_id=$1',[split,planned.freezeAt]);
  await query(`update public.league_transaction_windows set roster_lock_at=$2::timestamptz-interval '15 minutes'
    where league_id=$1 and gameweek=14`,[split,planned.freezeAt]);
  await query('select private.freeze_gameweek_fixtures($1,14::smallint)',[split]);
  const frozen = await rows(`select fixture_id::int id,original_kickoff kickoff
    from private.gameweek_fixture_members where league_id=$1 and gameweek=14 order by fixture_id`,[split]);
  assert.deepEqual(frozen.map(f=>f.id),[...planned.fixtureIds].sort((a,b)=>a-b));
  assert.equal(new Date(Math.min(...frozen.map(f=>+new Date(f.kickoff)))).toISOString(),planned.freezeAt);
  console.log('PASS: exact planner/freeze membership and earliest kickoff for split secondary round');
  const historical = leagueId(63);
  await seedRolloverLeague(query,63,{pool:'Premier League'});
  await query('select private.freeze_gameweek_fixtures($1,1::smallint)',[historical]);
  const historicalFixtures = async () => rows('select * from private.gameweek_scoring_fixtures($1,1::smallint)',[historical]);
  assert.equal((await historicalFixtures()).length,2,'fixture set existed before skip');
  await query("insert into private.skipped_fantasy_gameweeks(league_id,gameweek,reason) values($1,1,'Test standalone midweek')",[historical]);
  assert.deepEqual(await historicalFixtures(),[],'skipped fixture set is never scored');
  assert.deepEqual(await rows('select * from public.pending_gameweek_settlements() where league_id=$1',[historical]),[]);
  assert.equal((await rows('select * from private.gameweek_fixture_members where league_id=$1',[historical])).length,2,'raw evidence remains');
  assert.equal((await rows('select * from public.finalized_gameweek_locks where league_id=$1',[historical])).length,0,'skip is not a final score');

  console.log('PASS: opt-in weekend mapping skips standalone midweeks, includes same-round Tuesday, and leaves other leagues unchanged');
} finally {
  await db.close();
}
