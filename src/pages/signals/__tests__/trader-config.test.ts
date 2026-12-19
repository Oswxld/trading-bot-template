import {defaultTraderConfig,traderScanPreferences} from '../trader-config';
describe('Signal Trader review configuration',()=>{
 it('uses automatic markets and one selected family by default',()=>{const c=defaultTraderConfig();expect(traderScanPreferences(c,'USD')).toMatchObject({family:'over-under',sampleSize:1000,referenceStake:1,quoteSource:'broker'});expect(traderScanPreferences(c,'USD').symbols).toBeUndefined();});
 it('honors explicit market, contract, sample and manual entry in read-only scans',()=>{const c={...defaultTraderConfig(),marketMode:'specific' as const,symbol:'R_25',family:'parity' as const,contractKey:'odd',entryMode:'manual' as const,entryDigit:4,sampleSize:2000 as const};expect(traderScanPreferences(c,'USD')).toMatchObject({symbols:['R_25'],contractKey:'odd',entryDigit:4,sampleSize:2000});});
 it('rejects conflicting or invalid settings',()=>{const c=defaultTraderConfig();expect(()=>traderScanPreferences({...c,contractKey:'even'},'USD')).toThrow();expect(()=>traderScanPreferences({...c,minObservations:''},'USD')).toThrow();expect(()=>traderScanPreferences({...c,entryMode:'manual',entryDigit:10},'USD')).toThrow();});
});
