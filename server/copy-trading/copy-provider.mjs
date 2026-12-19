// One provider per deployment. Unknown nonempty values disable both paths.
export const customCopySelected=(env=process.env)=>!env.COPY_TRADING_PROVIDER||env.COPY_TRADING_PROVIDER==='custom';
export const nativeCopySelected=(env=process.env)=>env.COPY_TRADING_PROVIDER==='legacy-native';
export const bulkCopySelected=(env=process.env)=>env.COPY_TRADING_PROVIDER==='bulk';
export function nativeCopyConfig(env=process.env){
 const appId=env.COPY_TRADING_LEGACY_APP_ID?.trim();
 if(!nativeCopySelected(env)||!/^\d{1,16}$/.test(appId??'')||!Number.isSafeInteger(Number(appId))||Number(appId)<1)return null;
 return Object.freeze({appId,linksEnabled:env.COPY_TRADING_NATIVE_LINKS_ENABLED==='true'});
}
