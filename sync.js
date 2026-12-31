// Firebase 동기화 (v1.1.8). app 본체의 전역 state/setTab 등을 사용
const V='13.5.1',B=`https://www.gstatic.com/firebasejs/${V}/`,cfg=window.WORLDCUP_FIREBASE_CONFIG||{};
const bar=document.createElement('div');bar.className='panel row';bar.style.cssText='position:sticky;top:0;z-index:5';
bar.innerHTML='<b id="ss" role="status" aria-live="polite" style="display:block;flex:1 0 100%;min-height:1.55em"></b><button class="small" id="sServer" hidden>서버 기록 사용</button><button class="small" id="sKeep" hidden>이 기기 기록 유지</button><button class="small" id="sIn" hidden>Google 로그인</button><label id="sTl" hidden><input type="checkbox" id="sT">신뢰하는 기기</label><button class="small" id="sCatalog" hidden>이 기기 후보 목록 올리기</button><span class="caption" id="catalogStatus"></span><button class="small" id="sUp" hidden>이 기기 대회 올리기</button><button class="small" id="sNow" hidden>지금 동기화</button><button class="small" id="sOut" hidden>로그아웃</button>';
document.querySelector('.app').prepend(bar);
const E=id=>document.getElementById(id),say=t=>E('ss').textContent=t,show=(ids,on)=>ids.forEach(i=>E(i).hidden=!on);
const device=uid();let F,db,auth,ref,off,rev=0,cloud=false,pend=false,conflict=false,busy=false,latest=null,timer,stash=null,added=[];
let runEpoch=0,baseData=null,account=null,initialRun=true,preInitEdited=false,resolving=false;
const outboxKey=()=>`wc117-outbox:${cfg.projectId}:${account}`;
function readOutbox(){try{return account?JSON.parse(sessionStorage.getItem(outboxKey())||'null'):null}catch{return null}}
function writeOutbox(){if(!account)return;try{if(pend&&state.run&&!state.run.demo)sessionStorage.setItem(outboxKey(),JSON.stringify({rev,baseData,data:payload()}));else sessionStorage.removeItem(outboxKey())}catch{/* existing device journal remains the fallback */}}
function buttons(){show(['sServer','sKeep'],conflict)}
function confirmed(s){return !s.metadata?.fromCache&&!s.metadata?.hasPendingWrites}
function remember(s){if(!confirmed(s))return;if(!latest||!latest.exists()||s.exists()&&s.data().rev>=latest.data().rev)latest=s}
function draftComparable(d,run){if(!d)return null;const {started,...rest}=d;if(!run)return rest;const m=bracketOrder(run)[run.matches.length];if(!m)return rest;const ratings={A:{},B:{}},carried={A:{},B:{}};for(const side of ['A','B'])for(const prev of run.matches||[]){const id=side==='A'?m.a:m.b,prevSide=prev.a===id?'A':prev.b===id?'B':null;if(prevSide)for(const [k,v] of Object.entries(prev.ratings?.[prevSide]||{})){ratings[side][k]=v;carried[side][k]=true}}const fresh={index:m.index,ratings,carried,winner:null,reasons:[],decisive:'',confidence:'보통',note:'',bothLow:false};return JSON.stringify(stable(rest))===JSON.stringify(stable(fresh))?null:rest}
function stable(o){if(Array.isArray(o))return o.map(stable);if(o&&typeof o==='object')return Object.fromEntries(Object.keys(o).sort().map(k=>[k,stable(o[k])]));return o}
function sameRunDraft(a,b){try{const x=JSON.parse(a),y=JSON.parse(b);return JSON.stringify(stable([x.run,draftComparable(x.draft,x.run)]))===JSON.stringify(stable([y.run,draftComparable(y.draft,y.run)]))}catch{return false}}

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
 if(tab==='setup'||tab==='library')render();scheduleURLCheck();catSay('후보 동기화 완료 · '+rows.length+'개');}
function catClash(s){catLatest=s;catConflict=true;catSay('후보 충돌 · 지금 동기화로 해결');backup();}
function catReceive(s){if(s.metadata?.fromCache||s.metadata?.hasPendingWrites)return;if(!catLatest||!catLatest.exists()||s.exists()&&s.data().rev>=catLatest.data().rev)catLatest=s;if(catBusy||catConflict)return;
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
 catBusy=true;catSay('후보 저장 중');try{const ack=await F.runTransaction(db,async tx=>{const snap=await tx.get(target),o=snap.exists()?snap.data():null;if(o&&o.data===data)return o.rev;if((o?o.rev:0)!==expected)throw {catalogConflict:snap};tx.set(target,{rev:expected+1,data,device,updatedAt:F.serverTimestamp()});return expected+1});
  if(epoch!==catEpoch)return;catRev=ack;catExists=true;catBase=data;catPending=catalogData()!==data;if(catPending)catTimer=setTimeout(catPush,700);else catSay('후보 저장 완료 · '+JSON.parse(data).candidates.length+'개');
 }catch(e){if(epoch!==catEpoch)return;if(e.catalogConflict)catClash(e.catalogConflict);else {catSay('후보 저장 실패 · '+(e.code||e.message));catTimer=setTimeout(catPush,8000)}}finally{if(epoch===catEpoch){catBusy=false;if(!catConflict&&catLatest?.exists()&&catLatest.data().rev>catRev)catReceive(catLatest)}}}
window.catalogChange=()=>{if(!catReady||!auth?.currentUser)return;let data=catalogData();if(data===catBase&&!catBusy){catPending=false;clearTimeout(catTimer);return}catPending=true;catSay('후보 저장 대기');clearTimeout(catTimer);catTimer=setTimeout(catPush,750)};
window.cloudInitializing=()=>!!auth?.currentUser&&(!catReady||!runReady);
window.cloudSessionActive=()=>!!auth?.currentUser&&(catReady||cloud);
function catNow(){if(catConflict){if(catLatest?.exists()&&confirm('서버 최신 후보 목록을 불러올까요? 이 기기의 미전송 목록은 백업했습니다.'))applyCatalog(catLatest.data());return}if(catPending)catPush();else if(catReady&&!catExists&&state.pool.length)catUpload();else if(catExists)catSay('후보 동기화 완료 · '+JSON.parse(catBase).candidates.length+'개')}
function catUpload(){if(!catReady||catConflict||catBusy)return toast('후보 서버 확인 또는 저장 완료 후 다시 시도하세요.');if(!state.pool.length)return toast('먼저 PC에서 후보를 등록하세요.');if(catExists&&!confirm('현재 이 기기의 후보 목록을 서버와 동기화할까요?'))return;catPending=true;catPush()}
function catDetach(){catOff?.();catOff=null;clearTimeout(catTimer);catEpoch++;catReady=catExists=catBusy=catPending=catConflict=false;catRev=0;catBase='';catLatest=null;catRef=null;catOmitted=new Set();runReady=false;catSay('')}
addEventListener('online',catPush);addEventListener('beforeunload',e=>{if(catPending){e.preventDefault();e.returnValue=''}});

const done=()=>say('서버 저장 완료 '+new Date().toLocaleTimeString('ko-KR'));
// Acknowledgements update revision/status only, never the live evaluation DOM.
function accept(d){rev=d.rev;baseData=d.data;cloud=true;pend=payload()!==d.data;conflict=false;buttons();writeOutbox();if(pend){say('저장 대기 · 계속 진행 가능');clearTimeout(timer);timer=setTimeout(push,250)}else done()}
function hydrate(p){
 for(const raw of p.candidates||[]){let c;try{c=normalize(raw)}catch{continue}const old=state.pool.find(x=>x.id===c.id);if(!old){state.pool.push(c);added.push(c.id)}else if(remote(c.image)&&(!old.image||remote(old.image)&&old.image!==c.image||local(old.image)&&old.imageUrl&&old.imageUrl!==c.image)){Object.assign(old,{image:c.image,imageUrl:c.image,checked:false,error:false})}}
 state.run=p.run;state.draft=p.draft;
}
function apply(d){const p=JSON.parse(d.data),previousMatch=matchKey(),wasMatch=tab==='match';if(!stash)stash={run:state.run,draft:state.draft};
 hydrate(p);rev=d.rev;baseData=d.data;cloud=true;pend=conflict=false;buttons();clearTimeout(timer);writeOutbox();queueAuto();done();
 if(wasMatch&&previousMatch&&previousMatch===matchKey())render();else{resetZoom();setTab(nextMatch()?'match':'results')}
}
function clash(s){if(s)remember(s);conflict=true;clearTimeout(timer);buttons();writeOutbox();say('서버 기록 차이 · 기기 진행 가능 / 기록 선택 필요');}
function receive(s){if(!confirmed(s))return;remember(s);runReady=true;if(busy||conflict)return;
 if(initialRun){initialRun=false;const recovered=readOutbox();
   if(recovered?.data){try{const p=JSON.parse(recovered.data);if(p.run&&!p.run.demo){if(!stash)stash={run:state.run,draft:state.draft};hydrate(p);queueAuto();cloud=true;pend=true;rev=recovered.rev;baseData=recovered.baseData;resetZoom();setTab(nextMatch()?'match':'results');if(s.exists()&&s.data().data===recovered.data){accept(s.data());return}if((s.exists()?s.data().rev:0)===rev&&(!s.exists()||!baseData||s.data().data===baseData)){writeOutbox();timer=setTimeout(push,0);return}clash(s);return}}catch{/* malformed recovery is not applied */}}
   if(!s.exists()){if(preInitEdited&&state.run&&!state.run.demo){cloud=true;pend=true;writeOutbox();timer=setTimeout(push,0)}else say('로그인됨 · 서버에 대회 없음');return}
   const d=s.data();if(state.run&&!state.run.demo&&sameRunDraft(payload(),d.data)){rev=d.rev;baseData=d.data;cloud=true;pend=false;done();return}
   // Upgrade from older clients: preserve a locally advanced or edited same-run branch.
   try{const p=JSON.parse(d.data);if(state.run&&!state.run.demo&&(preInitEdited||p.run?.id===state.run.id&&state.run.matches.length>=p.run.matches.length)){cloud=true;pend=true;rev=d.rev;baseData=d.data;clash(s);return}}catch{}
   if(state.run&&!state.run.demo)preserveLocalRecovery();apply(d);return;
 }
 if(!s.exists()){if(cloud){clash(s)}else say('로그인됨 · 서버에 대회 없음');return}
 const d=s.data();if(d.rev<=rev)return;
 if(d.data===payload()){accept(d);return}
 if(d.data===baseData){rev=d.rev;writeOutbox();if(pend)timer=setTimeout(push,0);return}
 if(pend||tab==='match'&&state.run&&!state.run.demo){clash(s);return}
 apply(d)
}
async function push(){clearTimeout(timer);if(!cloud||!pend||conflict||!state.run||state.run.demo||!ref||!account)return;
 if(busy){timer=setTimeout(push,250);return}
 if(!navigator.onLine){say('오프라인 · 기기 저장 / 재연결 후 전송');return}
 const data=payload(),expected=rev,target=ref,epoch=runEpoch,user=account,runId=state.run.id,base=baseData;
 if(new Blob([data]).size>900000){say('서버 저장 한도 초과 · 기기 저장 / 전체 백업 필요');return}
 busy=true;say('서버 저장 중 · 계속 진행 가능');
 try{const ack=await F.runTransaction(db,async tx=>{const s=await tx.get(target),o=s.exists()?s.data():null;
   if(o&&o.data===data)return {rev:o.rev,data};
   if((o?o.rev:0)!==expected||(base!==null&&o?.data!==base))throw {conflict:s};
   const oldId=o&&JSON.parse(o.data).run?.id;
   if(o&&oldId&&oldId!==runId)tx.set(F.doc(db,'users',user,'worldcup','run-'+oldId),{rev:o.rev,data:o.data,device:o.device,updatedAt:F.serverTimestamp()});
   tx.set(target,{rev:expected+1,data,device,updatedAt:F.serverTimestamp()});return {rev:expected+1,data};
 });
 if(epoch!==runEpoch)return;accept(ack);
 }catch(e){if(epoch!==runEpoch)return;if(e.conflict){clash(e.conflict)}else{say('서버 미전송 · 기기 진행 가능: '+(e.code||e.message||'연결 오류'));writeOutbox();timer=setTimeout(push,8000)}}
 finally{if(epoch===runEpoch){busy=false;if(!conflict&&latest?.exists()&&latest.data().rev>rev)receive(latest)}}
}
window.cloudChange=()=>{if(!state.run||state.run.demo)return;if(!cloud&&auth?.currentUser&&runReady&&!latest?.exists()){cloud=true;stash=stash||{run:state.run,draft:state.draft}}if(!cloud){if(account&&!runReady)preInitEdited=true;return}pend=payload()!==baseData||busy||conflict;writeOutbox();clearTimeout(timer);if(conflict){say('서버 기록 차이 · 기기 진행 가능 / 기록 선택 필요');return}if(pend){say('저장 대기 · 계속 진행 가능');timer=setTimeout(push,750)}else done()};
// Offline or divergent branches can progress locally; no automatic overwrite of another branch.
window.cloudBlocked=()=>false;
function serverCopy(s){if(!s?.exists())return;const p=JSON.parse(s.data().data),pool=new Map(state.pool.map(c=>[c.id,c]));for(const raw of p.candidates||[]){const c=normalize(raw);pool.set(c.id,c)}download(JSON.stringify({...state,pool:[...pool.values()],run:p.run,draft:p.draft,exportedAt:Date.now()}),`worldcup_server_backup_${Date.now()}.json`)}
async function resolveConflict(keep){if(!conflict||busy||resolving||!ref)return;if(!navigator.onLine)return toast('연결 후 기록을 선택하세요.');const epoch=runEpoch,target=ref;resolving=true;try{const s=await F.getDocFromServer(target);if(epoch!==runEpoch)return;remember(s);if(!confirm(keep?'이 기기 기록을 서버에 반영할까요? 양쪽 기록을 백업하며, 서버가 다시 변경되면 재확인합니다.':'서버 기록으로 바꿀까요? 이 기기 기록은 백업합니다.'))return;
 backup();preserveLocalRecovery();if(keep){serverCopy(s);rev=s.exists()?s.data().rev:0;baseData=s.exists()?s.data().data:null;conflict=false;cloud=true;pend=true;buttons();writeOutbox();push()}else if(s.exists()){apply(s.data())}else{conflict=false;cloud=false;pend=false;rev=0;baseData=null;buttons();writeOutbox();say('서버 대회 없음 · 기기 기록 유지')}}catch(e){say('기록 확인 실패 · '+(e.code||e.message))}finally{if(epoch===runEpoch)resolving=false}}
addEventListener('online',push);addEventListener('offline',()=>cloud&&say('오프라인 · 기기 진행 가능'));
addEventListener('pagehide',()=>{if(pend)writeOutbox()});
addEventListener('beforeunload',e=>{if(pend){writeOutbox();e.preventDefault();e.returnValue=''}});
function detach(){catDetach();off?.();off=null;clearTimeout(timer);runEpoch++;if(stash){state.run=stash.run;state.draft=stash.draft;state.pool=state.pool.filter(c=>!added.includes(c.id)||c.image);stash=null;added=[];setTab('setup')}rev=0;cloud=pend=conflict=busy=false;latest=null;baseData=null;initialRun=true;preInitEdited=false;resolving=false;account=null;buttons()}
async function init(){await window.localRestoreReady;const [a,A,f]=await Promise.all(['app','auth','firestore'].map(n=>import(B+`firebase-${n}.js`)));F=f;
 const app=a.initializeApp(cfg);auth=A.getAuth(app);db=F.getFirestore(app);
 await A.setPersistence(auth,localStorage.wcTrust?A.browserLocalPersistence:A.browserSessionPersistence);
 E('sIn').onclick=async()=>{try{const t=E('sT').checked;t?localStorage.wcTrust='1':localStorage.removeItem('wcTrust');await A.setPersistence(auth,t?A.browserLocalPersistence:A.browserSessionPersistence);await A.signInWithPopup(auth,new A.GoogleAuthProvider())}catch(e){say('로그인 실패: '+(e.code||e.message))}};
 E('sOut').onclick=async()=>{if(pend||catPending){if(!confirm('미전송 입력이 있습니다. 백업 파일을 저장하고 로그아웃할까요?'))return;backup()}localStorage.removeItem('wcTrust');await A.signOut(auth)};
 E('sCatalog').onclick=catUpload;E('sServer').onclick=()=>resolveConflict(false);E('sKeep').onclick=()=>resolveConflict(true);E('sNow').onclick=()=>{catNow();if(conflict){say('서버 기록 차이 · 위 버튼에서 유지할 기록 선택');return}if(cloud&&(!state.run||state.run.demo)&&latest?.exists())apply(latest.data());else if(pend)push();else if(cloud)done()};
 E('sUp').onclick=()=>{if(busy||resolving)return toast('서버 저장 처리 중입니다. 완료 후 수동 교체하세요.');if(conflict)return toast('위의 기록 선택 버튼을 사용하세요.');if(!state.run||state.run.demo)return toast('올릴 실제 대회가 없습니다. 먼저 대회를 시작하세요.');
  if(latest?.exists()&&!confirm('서버의 현재 대회는 이력 문서로 보존하고 이 기기의 대회로 바꿀까요?'))return;
  backup();if(latest?.exists())serverCopy(latest);rev=latest?.exists()?latest.data().rev:0;baseData=latest?.exists()?latest.data().data:null;conflict=false;buttons();cloud=true;stash=stash||{run:state.run,draft:state.draft};window.cloudChange()};
 A.onAuthStateChanged(auth,u=>{detach();show(['sIn','sTl'],!u);show(['sUp','sNow','sOut','sCatalog'],!!u);
  if(!u)return say('로컬 모드 · 로그인 전');account=u.uid;say('연결 중');ref=F.doc(db,'users',u.uid,'worldcup','current');catRef=F.doc(db,'users',u.uid,'worldcup','catalog');catSay('후보 연결 중');catOff=F.onSnapshot(catRef,{includeMetadataChanges:true},catReceive,e=>catSay('후보 연결 오류: '+e.code));
  off=F.onSnapshot(ref,{includeMetadataChanges:true},receive,e=>say(e.code==='permission-denied'?'권한 거부: Rules의 UID 확인 (내 UID: '+u.uid+')':'오류: '+e.code))})}
if(['apiKey','authDomain','projectId','appId'].every(k=>cfg[k]))init().catch(e=>say('로컬 모드 · 클라우드 연결 실패: '+e.message));else say('로컬 모드 · Firebase 미설정');
