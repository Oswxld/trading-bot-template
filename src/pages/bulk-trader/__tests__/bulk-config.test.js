import { DEFAULT_BULK_CONFIG as defaults, sanitizeBulkConfig, validateBulkConfig,
    validateBatchBalance, makeBulkSessionConfig, singleBatchConfig, validBulkDigit, validateStandaloneBulkConfig } from '../bulk-config';

describe('Bulk Trader configuration', () => {
    it('validates all new limits independently of the old execution engine', () => {
        expect(validateBulkConfig(defaults).valid).toBe(true);
        expect(validateBulkConfig({...defaults,quantity:'2000',maxOpen:'2000'}).valid).toBe(true);
        expect(validateBulkConfig({...defaults,quantity:'2001'}).valid).toBe(false);
        expect(validateBulkConfig({...defaults,quantity:'100',maxTrades:'99'}).valid).toBe(false);
        expect(validateBulkConfig({...defaults,maxOpen:'0'}).valid).toBe(false);
        expect(validateBulkConfig({...defaults,duration:'11'}).valid).toBe(false);
        expect(validateBulkConfig({...defaults,prediction:'10'}).valid).toBe(false);
    });
    it('validates optional risk controls only when enabled', () => {
        expect(validateBulkConfig({...defaults,stopLossEnabled:true,stopLoss:'25'}).valid).toBe(true);
        expect(validateBulkConfig({...defaults,stopLossEnabled:true,stopLoss:'0'}).valid).toBe(false);
        expect(validateBulkConfig({...defaults,takeProfitEnabled:true,takeProfit:''}).valid).toBe(false);
    });
    it('captures enabled risk limits in the immutable session configuration', () => {
        const config={...defaults,stopLossEnabled:true,stopLoss:'5',takeProfitEnabled:true,takeProfit:'10',batchMode:'continuous'};
        const session=makeBulkSessionConfig(config,{accountId:'VRTC1',currency:'USD',contractType:'DIGITOVER'});
        expect(session).toMatchObject({stopLoss:5,takeProfit:10,batchMode:'continuous'});
        expect(Object.isFrozen(session)).toBe(true);
        expect(makeBulkSessionConfig(defaults,{accountId:'VRTC1',currency:'USD',contractType:'DIGITOVER'})).toMatchObject({stopLoss:null,takeProfit:null});
    });
    it('checks funds without rejecting a floating-point boundary', () => {
        expect(validateBatchBalance(.1,3,.3)).toBe(true);
        expect(validateBatchBalance(.5,20,9.99)).toBe(false);
        expect(validateBatchBalance(.5,1,null)).toBe(false);
    });
    it('sanitizes persisted data and freezes a numeric session snapshot', () => {
        expect(sanitizeBulkConfig({quantity:'9999',market:'bad market'})).toMatchObject({quantity:'1',market:'R_100'});
        const config={...defaults};
        const session=makeBulkSessionConfig(config,{accountId:'VRTC1',currency:'USD',contractType:'DIGITOVER'});
        config.stake='999';
        expect(Object.isFrozen(session)).toBe(true);
        expect(session).toMatchObject({stake:.5,digit:4,batchSize:1,requestedStake:.5});
    });
});

test('legacy saved automation settings cannot revive hidden continuous execution',()=>{const cfg=singleBatchConfig({...defaults,tradeType:'OVER_UNDER',quantity:'60',batchMode:'continuous',maxTrades:'2000',maxOpen:'2000',stopLossEnabled:true,takeProfitEnabled:true});expect(cfg).toMatchObject({tradeType:'DIGITOVER',batchMode:'single',maxTrades:'60',maxOpen:'50',stopLossEnabled:false,takeProfitEnabled:false});expect(makeBulkSessionConfig(cfg,{accountId:'VRTC1',currency:'USD',contractType:'DIGITOVER'})).toMatchObject({batchSize:60,maxTrades:60,maxOpen:50,stopLoss:null,takeProfit:null});expect(validBulkDigit('DIGITOVER',9)).toBe(false);expect(validBulkDigit('DIGITUNDER',0)).toBe(false);});

test('standalone executions cannot exceed 50',()=>{
 expect(validateStandaloneBulkConfig(singleBatchConfig({...defaults,quantity:'50'})).valid).toBe(true);
 expect(validateStandaloneBulkConfig(singleBatchConfig({...defaults,quantity:'51'}))).toMatchObject({valid:false,exposure:null});
});
