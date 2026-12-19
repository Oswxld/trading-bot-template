import { DBOT_TABS, TAB_HASHES, TAB_IDS } from '../bot-contents';
describe('Analysis navigation configuration',()=>{
 const expected=[
 ['DASHBOARD','dashboard','id-dbot-dashboard'],['BOT_BUILDER','bot_builder','id-bot-builder'],['CHART','chart','id-charts'],['ANALYSIS','analysis','id-analysis'],['BULK_TRADER','bulk_trader','id-bulk-trader'],['TRADING_BOTS','trading_bots','id-trading-bots'],['CUSTOM_TRADER','custom_trader','id-custom-trader'],['MATCH_HUNTER','match_hunter','id-match-hunter'],['SIGNALS','signals','id-signals'],['MANUAL_TRADER','manual_trader','id-manual-trader'],['COPY_TRADING','copy_trading','id-copy-trading'],['TUTORIAL','tutorial','id-tutorials'],['COMMUNITY','community','id-community']
 ];
 it('keeps stable hashes and DOM ids aligned',()=>{
 expect(TAB_HASHES).toEqual(expected.map(x=>x[1]));
 expect(TAB_IDS).toEqual(expected.map(x=>x[2]));
 expected.forEach(([name],i)=>expect(DBOT_TABS[name]).toBe(i));
 });
});
