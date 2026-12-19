import React from 'react';
export default function MasterBroadcastControls({dashboard,enabled}){
 const b=dashboard?.data?.broadcast,state=b?.state,canChange=enabled&&!dashboard.busy&&b?.managed===true;
 return <div>
  <p className='ct-muted' role='status'>{!enabled?'Broker dashboard not configured':!b?'Broadcast status not loaded':!b.configured?'Broker copying not configured':b.managed?'Broker broadcasting: '+state:'Broker copying enabled by server configuration'}</p>
  <div className='ct-controls'>
   <button type='button' disabled={!canChange||!b?.configured||!['inactive','stopped'].includes(state)} className='ct-primary' onClick={()=>dashboard.broadcast('start')}>Start Broadcasting</button>
   <button type='button' disabled={!canChange||state!=='active'} onClick={()=>dashboard.broadcast('pause')}>Pause All</button>
   <button type='button' disabled={!canChange||!b?.configured||state!=='paused'} onClick={()=>dashboard.broadcast('resume')}>Resume All</button>
   <button type='button' disabled={!canChange||!['active','paused'].includes(state)} onClick={()=>dashboard.broadcast('stop')}>Stop Broadcasting</button>
   <button type='button' disabled={!enabled||dashboard.busy} onClick={()=>dashboard.refresh()}>{dashboard.busy?'Working…':'Refresh activity'}</button>
  </div>
  <p className='ct-muted'>Pause and Stop affect future copies, not contracts already submitted. Followers must separately authorise copying.</p>
 </div>;
}
