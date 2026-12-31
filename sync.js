// Firebase 동기화 (v1.1.6). app 본체의 전역 state/setTab 등을 사용
const V='13.5.1',B=`https://www.gstatic.com/firebasejs/${V}/`,cfg=window.WORLDCUP_FIREBASE_CONFIG||{};
const bar=document.createElement('div');bar.className='panel row';bar.style.cssText='position:sticky;top:0;z-index:5';
bar.innerHTML='<b id="ss"></b><button class="small" id="sIn" hidden>Google 로그인</button><label id="sTl" hidden><input type="checkbox" id="sT">신뢰하는 기기</label><button class="small" id="sCatalog" hidden>이 기기 후보 목록 올리기</button><span class="caption" id="catalogStatus"></span><button class="small" id="sUp" hidden>이 기기 대회 올리기</button><button class="small" id="sNow" hidden>지금 동기화</button><button class="small" id="sOut" hidden>로그아웃</button>';
document.querySelector('.app').prepend(bar);
const E=id=>document.getElementById(id),say=t=>E('ss').textContent=t,show=(ids,on)=>ids.forEach(i=>E(i).hidden=!on);
const device=uid();let F,db,auth,ref,off,rev=0,cloud=false,pend=false,conflict=false,busy=false,latest=null,timer,stash=null,added=[];
// Protect the locally stashed run and current cloud run without changing their data.
let protectedSnapshot=null,protectedStash=null,protectedIds=new Set();
window.cloudCandidateProtected=id=>{if(protectedSnapshot!==latest||protectedStash!==stash?.run){protectedSnapshot=latest;protectedStash=stash?.run;protectedIds=new Set();let serverRun=null;try{serverRun=latest?.exists()?JSON.parse(latest.data().data).run:null}catch{}for(const run of [protectedStash,serverRun])if(run&&!run.demo)for(const item of run.ids||[])protectedIds.add(item)}return protectedIds.has(id)};
const payload=()=>JSON.stringify({run:state.run,draft:state.draft,candidates:(state.run?.ids||[]).map(id=>{const c=state.pool.find(x=>x.id===id)||{id};return {id,game:c.game,name:c.name,skin:c.skin,source:c.source,image:remote(c.image)?c.image:(remote(c.imageUrl)?c.imageUrl:'')}})});
const backup=()=>download(JSON.stringify({...state,exportedAt:Date.now()}),`worldcup_backup_${Date.now()}.json`);

// Candidate catalog: URL and metadata only; independent of the tournament document.
let catRef,catOff,catRev=0,catReady=false,catExists=false,catBusy=false,catPending=false,catConflict=false,catTimer,catBase='',catLatest=null,catEpoch=0,catOmitted=new Set(),runReady=false;
const catSay=t=>E('catalogStatus').textContent=t;
const catalogRow=c=>({id:c.id,game:c.game,name:c.name,skin:c.skin,image:remote(c.image)?c.image:remote(c.imageUrl)?c.imageUrl:'',source:c.source||'',note:c.note||'',enabled:c.enabled!==false});
const catalogData=()=>JSON.stringify({version:1,candidates:state.pool.filter(c=>!catOmitted.has(c.id)).map(catalogRow)});
function parseCatalog(d){const p=JSON.parse(d.data);if(p.version!==1||!Array.isArray(p.candidates))throw Error('후보 목록 형식 오류');const ids=new Set();return p.candidates.map(raw=>{let c=normalize(raw);if(ids.has(c.id))throw Error('후보 ID 중복');ids.add(c.id);return c})}
function applyCatalog(d){const rows=parseCatalog(d);if(state.pool.length&&rows.length===0&&catRev===0){preserveLocalRecovery();}const old=new Map(state.pool.map(c=>[c.id,c])),ids=new Set(rows.map(c=>c.id));catOmitted=new Set();
 const merged=rows.map(c=>{const prev=old.get(c.id);if(prev){const u=remote(prev.image)?prev.image:prev.imageUrl||'';if(u===(c.imageUrl||'')){if(local(prev.image)){c.image=prev.image;c.checked=true}else if(prev.image===c.image){c.checked=prev.checked;c.error=prev.error}}}return c});
 // Keep referenced run candidates even if an older catalog did not contain them.
 for(const c of old.values())if(!ids.has(c.id)&&locked(c.id)){merged.push(c);catOmitted.add(c.id)}
 state.pool=merged;selectedCandidates.clear();catRev=d.rev;catExists=true;catReady=true;catPending=catConflict=false;catBase=catalogData();dirty=true;queueAuto();
 if(tab==='setup'||tab==='library'||tab==='match')render();scheduleURLCheck();catSay('후보 동기화 완료 · '+rows.length+'개');}
function catClash(s){catLatest=s;catConflict=true;catSay('후보 충돌 · 지금 동기화로 해결');backup();}
function catReceive(s){if(s.metadata?.fromCache||s.metadata?.hasPendingWrites)return;catLatest=s;if(catBusy||catConflict)return;
 if(!s.exists()){catReady=true;catExists=false;catRev=0;catBase=catalogData();catSay('서버 후보 없음');if(state.pool.length){catPending=true;catSay('기기 후보 자동 업로드 대기');catTimer=setTimeout(catPush,0)}return}
 if(catReady&&s.data().rev<=catRev)return;
 if(catPending){catClash(s);return}
 try{const initial=!catExists, prior=initial?state.pool.slice():[],rows=parseCatalog(s.data()),serverIds=new Set(rows.map(c=>c.id)),extras=prior.filter(c=>!serverIds.has(c.id)&&!locked(c.id));
  // Never silently merge stale deleted rows back into the cloud.
  let combine=false;if(extras.length){combine=confirm('서버에 없는 이 기기 후보 '+extras.length+'개가 있습니다. 서버 목록에 추가할까요? 취소하면 서버 목록을 사용하며 기존 데이터는 백업합니다.');if(!combine){preserveLocalRecovery();backup()}}
  applyCatalog(s.data());if(combine){merge(extras);window.catalogChange()}
 }catch(e){catSay('후보 읽기 실패: '+e.message)}}
async function catPush(){clearTimeout(catTimer);if(!catReady||!catPending||catConflict||!auth?.currentUser||!catRef)return;if(catBusy){catTimer=setTimeout(catPush,500);return}if(!navigator.onLine){catSay('후보 변경 미전송 · 오프라인');return}
 const data=catalogData(), epoch=catEpoch, target=catRef,expected=catRev;
 if(new Blob([data]).size>900000){catSay('후보 저장 한도 초과 (900KB) · 백업 필요');return}
 catBusy=true;catSay('후보 저장 중');try{await F.runTransaction(db,async tx=>{const snap=await tx.get(target),o=snap.exists()?snap.data():null;if(o&&o.data===data)return;if((o?o.rev:0)!==expected)throw {catalogConflict:snap};tx.set(target,{rev:expected+1,data,device,updatedAt:F.serverTimestamp()})});
  if(epoch!==catEpoch)return;const saved=await F.getDocFromServer(target);if(epoch!==catEpoch)return;catLatest=saved;if(saved.data()?.data!==data){catClash(saved);return}catRev=saved.data().rev;catExists=true;catBase=data;catPending=catalogData()!==data;if(catPending)catTimer=setTimeout(catPush,700);else catSay('후보 저장 완료 · '+JSON.parse(data).candidates.length+'개');
 }catch(e){if(epoch!==catEpoch)return;if(e.catalogConflict)catClash(e.catalogConflict);else {catSay('후보 저장 실패 · '+(e.code||e.message));catTimer=setTimeout(catPush,8000)}}finally{if(epoch===catEpoch){catBusy=false;if(!catConflict&&catLatest?.exists()&&catLatest.data().rev>catRev)catReceive(catLatest)}}}
window.catalogChange=()=>{if(!catReady||!auth?.currentUser)return;let data=catalogData();if(data===catBase&&!catBusy){catPending=false;clearTimeout(catTimer);return}catPending=true;catSay('후보 저장 대기');clearTimeout(catTimer);catTimer=setTimeout(catPush,750)};
window.cloudInitializing=()=>!!auth?.currentUser&&(!catReady||!runReady);
window.cloudSessionActive=()=>!!auth?.currentUser&&(catReady||cloud);
function catNow(){if(catConflict){if(catLatest?.exists()&&confirm('서버 최신 후보 목록을 불러올까요? 이 기기의 미전송 목록은 백업했습니다.'))applyCatalog(catLatest.data());return}if(catPending)catPush();else if(catReady&&!catExists&&state.pool.length)catUpload();else if(catExists)catSay('후보 동기화 완료 · '+JSON.parse(catBase).candidates.length+'개')}
function catUpload(){if(!catReady||catConflict||catBusy)return toast('후보 서버 확인 또는 저장 완료 후 다시 시도하세요.');if(!state.pool.length)return toast('먼저 PC에서 후보를 등록하세요.');if(catExists&&!confirm('현재 이 기기의 후보 목록을 서버와 동기화할까요?'))return;catPending=true;catPush()}
function catDetach(){catOff?.();catOff=null;clearTimeout(catTimer);catEpoch++;catReady=catExists=catBusy=catPending=catConflict=false;catRev=0;catBase='';catLatest=null;catRef=null;catOmitted=new Set();runReady=false;catSay('')}
addEventListener('online',catPush);addEventListener('beforeunload',e=>{if(catPending){e.preventDefault();e.returnValue=''}});

const done=()=>say('서버 저장 완료 '+new Date().toLocaleTimeString('ko-KR'));
function apply(d){const p=JSON.parse(d.data),previousMatch=matchKey(),wasMatch=tab==='match';if(!stash)stash={run:state.run,draft:state.draft};
 for(const raw of p.candidates){let c;try{c=normalize(raw)}catch{continue}const old=state.pool.find(x=>x.id===c.id);if(!old){state.pool.push(c);added.push(c.id)}else if(remote(c.image)&&(!old.image||remote(old.image)&&old.image!==c.image||local(old.image)&&old.imageUrl&&old.imageUrl!==c.image)){Object.assign(old,{image:c.image,imageUrl:c.image,checked:false,error:false})}else if(remote(c.image)&&local(old.image)&&!old.imageUrl){/* preserve local file without assuming that it matches the remote image */}}
 rev=d.rev;cloud=true;pend=conflict=false;state.run=p.run;state.draft=p.draft;queueAuto();done();if(wasMatch&&previousMatch&&previousMatch===matchKey()){render();}else{resetZoom();setTab(nextMatch()?'match':'results');}}
function clash(){conflict=true;say('충돌: 다른 기기가 먼저 저장함');backup();
 if(confirm('다른 기기에서 먼저 저장했습니다. 이 기기의 입력은 백업 파일로 저장했습니다. 서버의 최신 상태를 불러올까요?'))apply(latest.data())}
function receive(s){latest=s;if(busy||s.metadata?.fromCache||s.metadata?.hasPendingWrites)return;runReady=true;
 if(!s.exists()){say('로그인됨 · 서버에 대회 없음');return}
 if(s.data().rev<=rev)return;pend?clash():apply(s.data())}
async function push(){clearTimeout(timer);if(!cloud||!pend||conflict||!state.run||state.run.demo)return;
 if(busy){timer=setTimeout(push,500);return}
 if(!navigator.onLine){say('오프라인 · 미전송 (경기 확정 잠김)');return}
 const data=payload();if(new Blob([data]).size>1000000){say('오류: 저장 크기 초과');return}
 busy=true;say('저장 중');
 try{await F.runTransaction(db,async tx=>{const s=await tx.get(ref),o=s.exists()?s.data():null;
   if(o&&o.data===data)return;
   if((o?o.rev:0)!==rev)throw {conflict:s};
   const oldId=o&&JSON.parse(o.data).run?.id;
   if(o&&oldId&&oldId!==state.run.id)tx.set(F.doc(db,'users',auth.currentUser.uid,'worldcup','run-'+oldId),{rev:o.rev,data:o.data,device:o.device,updatedAt:F.serverTimestamp()});
   tx.set(ref,{rev:rev+1,data,device,updatedAt:F.serverTimestamp()})});
  const s=await F.getDocFromServer(ref);latest=s;if(s.data().data===data)rev=s.data().rev;
  pend=payload()!==data;if(pend)timer=setTimeout(push,1200);else done()}
 catch(e){if(e.conflict){latest=e.conflict;busy=false;clash();return}say('오류 · 미전송: '+(e.code||e.message));timer=setTimeout(push,8000)}
 busy=false;if(latest?.exists()&&latest.data().rev>rev)receive(latest)}
window.cloudChange=()=>{if(!state.run||state.run.demo)return;if(!cloud&&auth?.currentUser&&runReady&&!latest?.exists()){cloud=true;stash=stash||{run:state.run,draft:state.draft}}if(!cloud)return;pend=true;say('저장 대기');clearTimeout(timer);timer=setTimeout(push,1200)};
window.cloudBlocked=()=>{const b=cloud&&!state.run?.demo&&(conflict||!navigator.onLine);if(b)toast('오프라인 또는 충돌 상태에서는 확정·취소할 수 없습니다.');return b};
addEventListener('online',push);addEventListener('offline',()=>cloud&&say('오프라인'));
addEventListener('beforeunload',e=>{if(pend){e.preventDefault();e.returnValue=''}});
function detach(){catDetach();off?.();off=null;clearTimeout(timer);if(stash){state.run=stash.run;state.draft=stash.draft;state.pool=state.pool.filter(c=>!added.includes(c.id)||c.image);stash=null;added=[];setTab('setup')}rev=0;cloud=pend=conflict=false;latest=null}
async function init(){await window.localRestoreReady;const [a,A,f]=await Promise.all(['app','auth','firestore'].map(n=>import(B+`firebase-${n}.js`)));F=f;
 const app=a.initializeApp(cfg);auth=A.getAuth(app);db=F.getFirestore(app);
 await A.setPersistence(auth,localStorage.wcTrust?A.browserLocalPersistence:A.browserSessionPersistence);
 E('sIn').onclick=async()=>{try{const t=E('sT').checked;t?localStorage.wcTrust='1':localStorage.removeItem('wcTrust');await A.setPersistence(auth,t?A.browserLocalPersistence:A.browserSessionPersistence);await A.signInWithPopup(auth,new A.GoogleAuthProvider())}catch(e){say('로그인 실패: '+(e.code||e.message))}};
 E('sOut').onclick=async()=>{if(pend||catPending){if(!confirm('미전송 입력이 있습니다. 백업 파일을 저장하고 로그아웃할까요?'))return;backup()}localStorage.removeItem('wcTrust');await A.signOut(auth)};
 E('sCatalog').onclick=catUpload;E('sNow').onclick=()=>{catNow();if(conflict)clash();else if(cloud&&(!state.run||state.run.demo)&&latest?.exists())apply(latest.data());else if(pend)push();else if(cloud)done()};
 E('sUp').onclick=()=>{if(!state.run||state.run.demo)return toast('올릴 실제 대회가 없습니다. 먼저 대회를 시작하세요.');
  if(latest?.exists()&&!confirm('서버의 현재 대회는 이력 문서로 보존하고 이 기기의 대회로 바꿀까요?'))return;
  backup();rev=latest?.exists()?latest.data().rev:0;cloud=true;stash=stash||{run:state.run,draft:state.draft};window.cloudChange()};
 A.onAuthStateChanged(auth,u=>{detach();show(['sIn','sTl'],!u);show(['sUp','sNow','sOut','sCatalog'],!!u);
  if(!u)return say('로컬 모드 · 로그인 전');say('연결 중');ref=F.doc(db,'users',u.uid,'worldcup','current');catRef=F.doc(db,'users',u.uid,'worldcup','catalog');catSay('후보 연결 중');catOff=F.onSnapshot(catRef,{includeMetadataChanges:true},catReceive,e=>catSay('후보 연결 오류: '+e.code));
  off=F.onSnapshot(ref,{includeMetadataChanges:true},receive,e=>say(e.code==='permission-denied'?'권한 거부: Rules의 UID 확인 (내 UID: '+u.uid+')':'오류: '+e.code))})}
if(['apiKey','authDomain','projectId','appId'].every(k=>cfg[k]))init().catch(e=>say('로컬 모드 · 클라우드 연결 실패: '+e.message));else say('로컬 모드 · Firebase 미설정');
