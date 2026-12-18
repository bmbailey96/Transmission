// Rebuilds the widget feed. Reads REWIND library and snapshots and Transmission V2 state; writes only its own store.
const {connectLambda,getStore}=require('@netlify/blobs');
const {getState,allReleases}=require('../../lib/v2/store');
const {buildFeed}=require('../../lib/widget/coming-soon-build');
exports.handler=async event=>{
 connectLambda(event);
 const lib=getStore({name:'rewind-library'}),out=getStore({name:'widget-coming-soon'});
 const [library,snapshots,state]=await Promise.all([lib.get('library',{type:'json'}).catch(()=>null),lib.get('snapshots',{type:'json'}).catch(()=>null),getState()]);
 const feed=await buildFeed({library:library||{},snapshots:snapshots||{},releases:allReleases(state),env:process.env});
 await out.setJSON('feed',feed);
 return {statusCode:200};
};
