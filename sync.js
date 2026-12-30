// Firebase 동기화 (v1.1.2). app 본체의 전역 state/setTab 등을 사용
const V='13.5.1',B=`https://www.gstatic.com/firebasejs/${V}/`,cfg=window.WORLDCUP_FIREBASE_CONFIG||{};
const bar=document.createElement('div');bar.className='panel row';bar.style.cssText='position:sticky;top:0;z-index:5';
bar.innerHTML='<b id="ss"></b><button class="small" id="sIn" hidden>Google 로그인</button><label id="sTl" hidden><input type="checkbox" id="sT">신뢰하는 기기</label><button class="small" id="sUp" hidden>이 기기 대회 올리기</button><button class="small" id="sNow" hidden>지금 동기화</button><button class="small" id="sOut" hidden>로그아웃</button>';
document.querySelector('.app').prepend(bar);
const E=id=>document.getElementById(id),say=t=>E('ss').textContent=t,show=(ids,on)=>ids.forEach(i=>E(i).hidden=!on);
const device=uid();let F,db,auth,ref,off,rev=0,cloud=false,pend=false,conflict=false,busy=false,latest=null,timer,stash=null,added=[];
// Protect the locally stashed run and current cloud run without changing their data.
let protectedSnapshot=null,protectedStash=null,protectedIds=new Set();
window.cloudCandidateProtected=id=>{if(protectedSnapshot!==latest||protectedStash!==stash?.run){protectedSnapshot=latest;protectedStash=stash?.run;protectedIds=new Set();let serverRun=null;try{serverRun=latest?.exists()?JSON.parse(latest.data().data).run:null}catch{}for(const run of [protectedStash,serverRun])if(run&&!run.demo)for(const item of run.ids||[])protectedIds.add(item)}return protectedIds.has(id)};
const payload=()=>JSON.stringify({run:state.run,draft:state.draft,candidates:(state.run?.ids||[]).map(id=>{const c=state.pool.find(x=>x.id===id)||{id};return {id,game:c.game,name:c.name,skin:c.skin,source:c.source,image:remote(c.image)?c.image:(remote(c.imageUrl)?c.imageUrl:'')}})});
const backup=()=>download(JSON.stringify({...state,exportedAt:Date.now()}),`worldcup_backup_${Date.now()}.json`);
const done=()=>say('서버 저장 완료 '+new Date().toLocaleTimeString('ko-KR'));
function apply(d){const p=JSON.parse(d.data);if(!stash)stash={run:state.run,draft:state.draft};
 for(const raw of p.candidates){let c;try{c=normalize(raw)}catch{continue}const old=state.pool.find(x=>x.id===c.id);if(!old){state.pool.push(c);added.push(c.id)}else if(remote(c.image)&&(!old.image||remote(old.image)&&old.image!==c.image||local(old.image)&&old.imageUrl&&old.imageUrl!==c.image)){Object.assign(old,{image:c.image,imageUrl:c.image,checked:false,error:false})}else if(remote(c.image)&&local(old.image)&&!old.imageUrl){/* preserve local file without assuming that it matches the remote image */}}
 rev=d.rev;cloud=true;pend=conflict=false;state.run=p.run;state.draft=p.draft;resetZoom();setTab(nextMatch()?'match':'results');done()}
function clash(){conflict=true;say('충돌: 다른 기기가 먼저 저장함');backup();
 if(confirm('다른 기기에서 먼저 저장했습니다. 이 기기의 입력은 백업 파일로 저장했습니다. 서버의 최신 상태를 불러올까요?'))apply(latest.data())}
function receive(s){latest=s;if(busy||s.metadata?.fromCache)return;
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
   const oldId=o&&JSON.parse(o.data).run.id;
   if(o&&oldId!==state.run.id)tx.set(F.doc(db,'users',auth.currentUser.uid,'worldcup','run-'+oldId),{rev:o.rev,data:o.data,device:o.device,updatedAt:F.serverTimestamp()});
   tx.set(ref,{rev:rev+1,data,device,updatedAt:F.serverTimestamp()})});
  const s=await F.getDocFromServer(ref);latest=s;if(s.data().data===data)rev=s.data().rev;
  pend=payload()!==data;if(pend)timer=setTimeout(push,1200);else done()}
 catch(e){if(e.conflict){latest=e.conflict;busy=false;clash();return}say('오류 · 미전송: '+(e.code||e.message));timer=setTimeout(push,8000)}
 busy=false;if(latest?.exists()&&latest.data().rev>rev)receive(latest)}
window.cloudChange=()=>{if(!cloud||!state.run||state.run.demo)return;pend=true;say('저장 대기');clearTimeout(timer);timer=setTimeout(push,1200)};
window.cloudBlocked=()=>{const b=cloud&&!state.run?.demo&&(conflict||!navigator.onLine);if(b)toast('오프라인 또는 충돌 상태에서는 확정·취소할 수 없습니다.');return b};
addEventListener('online',push);addEventListener('offline',()=>cloud&&say('오프라인'));
addEventListener('beforeunload',e=>{if(pend){e.preventDefault();e.returnValue=''}});
function detach(){off?.();off=null;clearTimeout(timer);if(stash){state.run=stash.run;state.draft=stash.draft;state.pool=state.pool.filter(c=>!added.includes(c.id)||c.image);stash=null;added=[];setTab('setup')}rev=0;cloud=pend=conflict=false;latest=null}
async function init(){const [a,A,f]=await Promise.all(['app','auth','firestore'].map(n=>import(B+`firebase-${n}.js`)));F=f;
 const app=a.initializeApp(cfg);auth=A.getAuth(app);db=F.getFirestore(app);
 await A.setPersistence(auth,localStorage.wcTrust?A.browserLocalPersistence:A.browserSessionPersistence);
 E('sIn').onclick=async()=>{try{const t=E('sT').checked;t?localStorage.wcTrust='1':localStorage.removeItem('wcTrust');await A.setPersistence(auth,t?A.browserLocalPersistence:A.browserSessionPersistence);await A.signInWithPopup(auth,new A.GoogleAuthProvider())}catch(e){say('로그인 실패: '+(e.code||e.message))}};
 E('sOut').onclick=async()=>{if(pend){if(!confirm('미전송 입력이 있습니다. 백업 파일을 저장하고 로그아웃할까요?'))return;backup()}localStorage.removeItem('wcTrust');await A.signOut(auth)};
 E('sNow').onclick=()=>{if(conflict)clash();else if(cloud&&(!state.run||state.run.demo)&&latest?.exists())apply(latest.data());else if(pend)push();else if(cloud)done()};
 E('sUp').onclick=()=>{if(!state.run||state.run.demo)return toast('올릴 실제 대회가 없습니다. 먼저 대회를 시작하세요.');
  if(latest?.exists()&&!confirm('서버의 현재 대회는 이력 문서로 보존하고 이 기기의 대회로 바꿀까요?'))return;
  backup();rev=latest?.exists()?latest.data().rev:0;cloud=true;stash=stash||{run:state.run,draft:state.draft};window.cloudChange()};
 A.onAuthStateChanged(auth,u=>{detach();show(['sIn','sTl'],!u);show(['sUp','sNow','sOut'],!!u);
  if(!u)return say('로컬 모드 · 로그인 전');say('연결 중');ref=F.doc(db,'users',u.uid,'worldcup','current');
  off=F.onSnapshot(ref,receive,e=>say(e.code==='permission-denied'?'권한 거부: Rules의 UID 확인 (내 UID: '+u.uid+')':'오류: '+e.code))})}
if(['apiKey','authDomain','projectId','appId'].every(k=>cfg[k]))init().catch(e=>say('로컬 모드 · 클라우드 연결 실패: '+e.message));else say('로컬 모드 · Firebase 미설정');
