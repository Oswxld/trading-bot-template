import {defaultRecoveryConfig,defaultContract,validDigit,contractLabel,validateRecoveryConfig,moveStep} from '../services/recovery-config';
describe('recovery configuration',()=>{
 it('is disabled by default',()=>expect(defaultRecoveryConfig().enabled).toBe(false));
 it('validates exact barriers and parity',()=>{expect(validDigit('DIGITUNDER',7)).toBe(true);expect(validDigit('DIGITUNDER',0)).toBe(false);expect(validDigit('DIGITOVER',9)).toBe(false);expect(validDigit('DIGITMATCH',1)).toBe(true);expect(validDigit('DIGITEVEN',null)).toBe(true);expect(validDigit('DIGITEVEN',1)).toBe(false);});
 it('supports mixed-family sequences and immutable reordering',()=>{const c=defaultRecoveryConfig();c.enabled=true;c.pattern='sequence';c.sequence=[defaultContract('DIGITUNDER'),defaultContract('DIGITEVEN'),defaultContract('DIGITMATCH')];expect(validateRecoveryConfig(c)).toEqual([]);expect(moveStep(c.sequence,2,-1).map(contractLabel)).toEqual(['Under 7','Matches 1','Even']);expect(c.sequence.map(contractLabel)).toEqual(['Under 7','Even','Matches 1']);});
 it('rejects invalid limits and empty sequences',()=>{const c=defaultRecoveryConfig();c.enabled=true;c.pattern='sequence';c.sequence=[];c.maxAttempts=0;expect(validateRecoveryConfig(c)).toHaveLength(2);});
});
