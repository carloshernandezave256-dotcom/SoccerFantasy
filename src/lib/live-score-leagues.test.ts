import {expect,it,vi} from 'vitest';
import {refreshAffectedLeagueScores} from './live-score-leagues';
import type {LiveScoreStore} from './live-score-store';
function mockStore(){return {
 affectedLeagueIds:async()=>['league-1'],
 scoringLeagueContexts:vi.fn(async()=>[{league:{calendar_competition:'La Liga',player_pool:'La Liga'},window:{gameweek:1,roster_lock_at:'2026-08-23T00:00:00Z'}}]),
 gameweekFinalized:vi.fn(async()=>false),
 scoringWeekFixtures:vi.fn(async()=>[{fixture_id:10,status:'FT',kickoff:'2026-08-23T18:00:00Z',competition:'La Liga',gameweek:1,data_complete:false}]),
 fixtureStats:vi.fn(async()=>[]),lineupPlayerIds:async()=>[100],poolPlayerIds:async()=>[100,101],
 publishLeagueScores:vi.fn(async()=>2),
};}
const now=new Date('2026-08-23T21:00:00Z');
it('uses one atomic publication for the authoritative week',async()=>{
 const store=mockStore();expect(await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[10],now)).toEqual({leagueRowsUpdated:2,leagueGameweeksUpdated:1,errors:[]});
 expect(store.publishLeagueScores).toHaveBeenCalledTimes(1);
 expect(store.publishLeagueScores.mock.calls[0]).toBeDefined();
});
it('a catch-up match outside the frozen set cannot write or settle current matchups',async()=>{
 const store=mockStore();await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[99],now);
 expect(store.fixtureStats).not.toHaveBeenCalled();expect(store.publishLeagueScores).not.toHaveBeenCalled();
});
it('never publishes provider corrections into a finalized week',async()=>{
 const store=mockStore();store.gameweekFinalized.mockResolvedValue(true);
 await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[10],now);
 expect(store.scoringWeekFixtures).not.toHaveBeenCalled();expect(store.publishLeagueScores).not.toHaveBeenCalled();
});

it('only the explicit scheduler path can settle an all-excluded week',async()=>{
 const store=mockStore();store.scoringWeekFixtures.mockResolvedValue([{fixture_id:10,status:'EXCLUDED',kickoff:'2026-08-23T18:00:00Z',competition:'La Liga',gameweek:1,data_complete:true}]);
 await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[10],now);
 expect(store.publishLeagueScores).not.toHaveBeenCalled();
 await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[],now,['league-1']);
 expect(store.fixtureStats).not.toHaveBeenCalled();expect(store.publishLeagueScores).toHaveBeenCalledTimes(1);
});

it('continues the old locked week after the next transaction window opens',async()=>{
 const store=mockStore();
 store.scoringLeagueContexts.mockResolvedValue([
  {league:{calendar_competition:'La Liga',player_pool:'La Liga'},window:{gameweek:1,roster_lock_at:'2026-08-23T00:00:00Z'}},
  {league:{calendar_competition:'La Liga',player_pool:'La Liga'},window:{gameweek:2,roster_lock_at:'2026-08-30T00:00:00Z'}},
 ]);
 await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[10],now);
 expect(store.publishLeagueScores).toHaveBeenCalledTimes(1);
 expect((store.publishLeagueScores.mock.calls as unknown as Array<unknown[]>)[0][1]).toBe(1);
});

it('retries publication without any provider fixture when complete evidence already exists',async()=>{
 const store=mockStore();store.scoringWeekFixtures.mockResolvedValue([{fixture_id:10,status:'FT',kickoff:'2026-08-23T18:00:00Z',competition:'La Liga',gameweek:1,data_complete:true}]);
 await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[],now,['league-1']);
 expect(store.publishLeagueScores).toHaveBeenCalledTimes(1);
});
it('does not turn a provider-free retry with incomplete proof into DNPs',async()=>{
 const store=mockStore();await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[],now,['league-1']);
 expect(store.publishLeagueScores).not.toHaveBeenCalled();
});
it('isolates publication errors so a broken league cannot starve another',async()=>{
 const store=mockStore();store.affectedLeagueIds=async()=>['league-1','league-2'];
 store.publishLeagueScores.mockRejectedValueOnce(Error('publication failed'));
 const result=await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[10],now);
 expect(result.leagueGameweeksUpdated).toBe(1);
 expect(result.errors).toEqual([{leagueId:'league-1',gameweek:1,error:'publication failed'}]);
 expect(store.publishLeagueScores).toHaveBeenCalledTimes(2);
});

it('does not read, calculate, or publish scores for the confirmed skip, while another league can score the same round',async()=>{
 const skipped='9dec3905-0882-46a8-a5a5-d87c79c3ac9c';
 const store=mockStore();
 store.affectedLeagueIds=async()=>[skipped,'another-league'];
 store.scoringLeagueContexts.mockResolvedValue([{league:{calendar_competition:'La Liga',player_pool:'La Liga'},window:{gameweek:13,roster_lock_at:'2026-08-23T00:00:00Z'}}]);
 const result=await refreshAffectedLeagueScores(store as unknown as LiveScoreStore,[10],now,[skipped]);
 expect(result).toEqual({leagueRowsUpdated:2,leagueGameweeksUpdated:1,errors:[]});
 expect(store.scoringWeekFixtures).toHaveBeenCalledExactlyOnceWith('another-league',13);
 expect(store.publishLeagueScores).toHaveBeenCalledTimes(1);
});
