import React,{useState} from 'react';
import brandConfig from '../../../brand.config.json';
import {MetricCards,CopyReports,money,formatTime} from './master-console';
import FollowerEnrollment from './follower-enrollment';
import FollowerSettings from './follower-settings';
import FollowerRealControls from './follower-real-controls';
import useBrokerDashboard from './use-broker-dashboard';
const followerMetrics=['Net Copy P/L','Copied Trades','Win Rate','Max Drawdown','Active Contracts','Unconfirmed Orders'];
export default function FollowerConsole({accountId,accountType,enrollmentEnabled=false,dashboardEnabled=false,getSessionToken,masterAccountId,masterName,initialRecordId=null,onEnrollmentChanged,activationAvailable=true}){
 const [recordId,setRecordId]=useState(initialRecordId);
 const dashboard=useBrokerDashboard({accountId,accountType,role:'follower',enabled:dashboardEnabled,getSessionToken});
 const {data:d,busy,error,balances}=dashboard,s=d?.summary,member=d?.followers?.[0],ownBalance=balances[accountId];
 const values=s?{'Net Copy P/L':money(s.profitMinor),'Copied Trades':s.copied,'Win Rate':s.settled?(100*s.won/s.settled).toFixed(1)+'%':'—','Max Drawdown':money(s.maxDrawdownMinor),'Active Contracts':s.open,'Unconfirmed Orders':s.unresolved}:{};
 const enrollment=<FollowerEnrollment accountId={accountId} accountType={accountType} enabled={enrollmentEnabled} getSessionToken={getSessionToken} onPendingRecordChange={setRecordId} masterAccountId={masterAccountId} initialRecordId={initialRecordId} onEnrollmentChanged={onEnrollmentChanged}/>;
 if(masterAccountId&&!initialRecordId)return <>
  <section className='ct-card ct-onboarding'>
   <div className='ct-master-identity'>
    <span className='ct-mark' aria-hidden='true'>{masterName?.slice(0,1).toUpperCase()}</span>
    <div><h2>{masterName}</h2><span className='ct-account'>{masterAccountId}</span> · {accountType.toUpperCase()}</div>
   </div>
   <p>First register your authorisation. Then save stake and risk limits and approve copying.</p>
  </section>
  {enrollment}
 </>;
 return <>
  <section className='ct-card ct-follower-profile' aria-label='Master Trader profile'>
   <div className='ct-master-identity'>
    <span className='ct-mark' aria-hidden='true'>{(masterName||brandConfig.brand_name||'M').slice(0,1).toUpperCase()}</span>
    <div><div className='ct-badges'><h1>{masterName||(brandConfig.brand_name+' Official')}</h1><span className='ct-badge'>Master Trader</span>{masterAccountId&&<span className='ct-account'>{masterAccountId}</span>}<span className='ct-badge ct-status'><i/>{d?.broadcast.configured&&d.broadcast.state==='active'?'Broadcasting enabled':d?'Broadcasting inactive':'Broadcasting status not loaded'}</span></div><p><span className='ct-badge'>{accountType.toUpperCase()}</span> · Your copy performance is shown below.</p></div>
   </div>
  </section>
  <section className='ct-card ct-copy-controls' aria-label='Copying controls'>
   <div className='ct-master-identity'><span className='ct-mark' aria-hidden='true'>✓</span><div><h2>Deriv Account Verified</h2><p><span className='ct-account'>{accountId}</span> · {accountType.toUpperCase()}</p><p className='ct-muted'>Load your saved settings before editing limits. Refresh permission after saving to review and approve them.</p></div></div>
   <FollowerRealControls key={accountType+':'+(recordId??'unregistered')} accountId={accountId} accountType={accountType} recordId={recordId} getSessionToken={getSessionToken} masterAccountId={masterAccountId} activationAvailable={activationAvailable}/>
   <div className='ct-controls'>
    <button type='button' disabled={!dashboardEnabled||busy} onClick={()=>dashboard.refresh()}>Refresh activity</button>
    <button type='button' disabled={!dashboardEnabled||busy} onClick={()=>dashboard.balance(accountId)}>Check my balance</button>
   </div>
   {ownBalance&&<p>Verified balance: {ownBalance.currency} {ownBalance.balance.toFixed(2)} · {formatTime(ownBalance.asOf)}</p>}
   {member&&member.state!=='revoked'&&<div className='ct-controls'><button type='button' disabled={busy} onClick={()=>dashboard.share(!member.balanceShared)}>{member.balanceShared?'Stop sharing my balance':'Share my balance with master'}</button><span className='ct-muted'>{member.balanceShared?'Your master can request your current balance.':'Optional: allow your master to check your Deriv balance. This does not enable copying.'}</span></div>}
   {error&&<p role='alert'>{error}</p>}
  </section>
  {enrollment}
  <MetricCards labels={followerMetrics} values={values}/>
  <div className='ct-workspace'>
   <FollowerSettings key={recordId??'unregistered'} accountId={accountId} accountType={accountType} recordId={recordId} getSessionToken={getSessionToken}/>
   <CopyReports title='Activity Reports' metrics={['Gross Profit','Gross Loss','Total Stake','Won / Lost']} dashboard={dashboard}/>
  </div>
 </>;
}
