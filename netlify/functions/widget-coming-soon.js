// GET: the "Streaming soon" widget feed. Serves the cached copy and asks for a rebuild when it is over 6 hours old.
const {connectLambda,getStore}=require('@netlify/blobs');
const MAX_AGE=6*3600000,RETRY=10*60000;
const headers={'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'public, max-age=900'};
exports.handler=async event=>{
 connectLambda(event);
 const store=getStore({name:'widget-coming-soon'});
 const [feed,building]=await Promise.all([store.get('feed',{type:'json'}).catch(()=>null),store.get('building',{type:'json'}).catch(()=>null)]);
 const now=Date.now(),stale=!feed||(feed.version||0)<3||now-(feed.generatedAt||0)>MAX_AGE;
 if(stale&&now-(building?.at||0)>RETRY){
  await store.setJSON('building',{at:now});
  try{await fetch(process.env.URL+'/.netlify/functions/widget-coming-soon-background',{method:'POST',signal:AbortSignal.timeout(5000)});}catch{}
 }
 if(!feed)return {statusCode:200,headers:{...headers,'Cache-Control':'no-store'},body:JSON.stringify({version:1,building:true,films:[],albums:[],tv:null,notes:['First build is running']})};
 return {statusCode:200,headers,body:JSON.stringify({...feed,stale})};
};
