import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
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
