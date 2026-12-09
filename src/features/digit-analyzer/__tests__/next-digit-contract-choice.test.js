import { nextDigitCandidates, chooseNextDigitQuote, nextDigitTypes } from '../services/next-digit-contract-choice';
const counts=[0,5,10,15,20,10,10,10,10,10];
const prediction={status:'ready',nextDigit:4,transitionCount:100,candidates:counts.map((count,digit)=>({count,digit}))};
describe('Next-digit contract selection',()=>{
 it('preserves Matches and chooses the least observed digit for Differs',()=>{
  expect(nextDigitCandidates(prediction,'matches')).toEqual([{contractType:'DIGITMATCH',digit:4}]);
  expect(nextDigitCandidates(prediction,'differs')).toEqual([{contractType:'DIGITDIFF',digit:0,p:0.95}]);
  expect(nextDigitTypes('auto')).toEqual(['DIGITMATCH','DIGITDIFF']);
 });
 it('can select either contract based on quoted estimated ROI, not raw win probability',()=>{
  const candidates=nextDigitCandidates(prediction,'auto');
  const quotes=candidates.map(c=>({...c,id:c.contractType,ask:1,payout:c.contractType==='DIGITMATCH'?5:1.12}));
  expect(chooseNextDigitQuote(quotes)).toMatchObject({contractType:'DIGITDIFF',digit:0});
  expect(chooseNextDigitQuote([{...quotes[0],payout:9},quotes[1]])).toMatchObject({contractType:'DIGITMATCH',digit:4});
  expect(chooseNextDigitQuote([quotes[0]])).toBeNull();
 });
 it('rejects incomplete or invalid data rather than inventing a Differs candidate',()=>{
  expect(nextDigitCandidates({...prediction,candidates:prediction.candidates.slice(0,9)},'auto')).toEqual([]);
  expect(nextDigitCandidates({...prediction,transitionCount:99},'differs')).toEqual([]);
  expect(nextDigitCandidates({...prediction,status:'insufficient-data'},'auto')).toEqual([]);
 });
});
