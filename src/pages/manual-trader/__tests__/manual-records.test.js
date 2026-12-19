import {readManualRecords,writeManualRecord,hasUnresolvedManualTrade,manualRecordKey,clearManualRecords} from '../manual-records';
beforeEach(()=>localStorage.clear());
test('records are separated by account and simulation mode and preserve unresolved rows',()=>{
    const row={localId:'one',accountId:'VRTC1',simulated:false,status:'buying'};
    writeManualRecord(localStorage,'VRTC1',false,row);
    expect(hasUnresolvedManualTrade(readManualRecords(localStorage,'VRTC1',false))).toBe(true);
    expect(readManualRecords(localStorage,'VRTC1',true)).toEqual([]);
    expect(readManualRecords(localStorage,'VRTC2',false)).toEqual([]);
    writeManualRecord(localStorage,'VRTC1',false,{...row,status:'won'});
    expect(readManualRecords(localStorage,'VRTC1',false)).toEqual([{...row,status:'won'}]);
});
test('corrupted or cross-account history fails closed',()=>{
    localStorage.setItem(manualRecordKey('VRTC1',false),'invalid');
    expect(()=>readManualRecords(localStorage,'VRTC1',false)).toThrow();
    expect(()=>writeManualRecord(localStorage,'VRTC1',false,{accountId:'VRTC2',simulated:false})).toThrow();
});

test('reset refuses unresolved records and clears only the selected account and mode',()=>{
    const row={localId:'one',accountId:'VRTC1',simulated:false,status:'open'};
    writeManualRecord(localStorage,'VRTC1',false,row);
    writeManualRecord(localStorage,'VRTC1',true,{...row,simulated:true,status:'won'});
    expect(()=>clearManualRecords(localStorage,'VRTC1',false)).toThrow();
    writeManualRecord(localStorage,'VRTC1',false,{...row,status:'won'});
    clearManualRecords(localStorage,'VRTC1',false);
    expect(readManualRecords(localStorage,'VRTC1',false)).toEqual([]);
    expect(readManualRecords(localStorage,'VRTC1',true)).toHaveLength(1);
});
