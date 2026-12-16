import {feed} from "./feed.js";
import { analytics, report } from "./analytics.js";
import { board, tests } from "./releases.js";
import { inbox, users } from "./inbox.js";
import { posts } from "./posts.js";

const $ = s => document.querySelector(s);
const esc = text => String(text ?? "").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const day = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
};
const uid = () => crypto.randomUUID();
const pages = {
  today: ["Overview", overview, "Store status, open work and the next release.", "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
  analytics: ["Analytics", analytics, "Store reports by platform and country.", "M4 20V10M11 20V4M18 20v-7"],
  feedback: ["Feedback", feedback, "Messages sent directly from PhonePact.", "M3 4h18v13H9l-6 4zM7 9h10M7 13h6"],
  messages: ["Triage", inbox, "Group customer feedback and turn recurring issues into release work.", "M3 4h18v16H3zM3 6l9 7 9-7"],
  board: ["Board", board, "Follow each change across iOS, Android, the website and the backend.", "M3 4h7v16H3zM14 4h7v10h-7z"],
  tests: ["Tests", tests, "Recorded results by platform and source revision. Check the run date before release.", "M8 3h8M10 3v7L3 20h18l-7-10V3M7 14h10"],
  posts: ["Posts", posts, "Prepare an update, preview the layout and draft a matching email.", "M4 4h9M4 4v16h16v-9M9 15l1-4 9-9 3 3-9 9z"],
  users: ["Users", users, "Track account help by anonymous case reference. No access to member records.", "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0"]
};
let state, active, timer, pending=0, queue=Promise.resolve(), blocked=false;
import {showMetrics} from "./metrics.js";
let api,live,checked=0,fetching=false;
async function refreshMetrics(){
  if(fetching||blocked)return;
  fetching=true;
  const prior=live?.stores;
  try{const r=await api("metrics");if(!r.ok)throw Error();live=await r.json();checked=Date.now()}
  catch{toast("Refresh failed. Check the date of the last reading.")}finally{
    fetching=false;
    if(blocked)return;
    showMetrics($("#metrics"),active,live,esc,refreshMetrics);
    const next=live?.stores;
    if(active==="today"&&!$("dialog[open]")) updateTotals();
    if(active==="analytics"&&(!prior||next?.appleReportAt!==prior.appleReportAt||next?.playReportAt!==prior.playReportAt)&&!$("dialog[open]")&&!document.activeElement?.matches("textarea,input"))$("#workspace").firstElementChild?.refreshReports?.();
  }
}
const done = card => Object.values(card.progress).every(v=>v==="Done");
const outstanding = () => state.cards.filter(c=>!done(c)).sort((a,b)=>a.priority.localeCompare(b.priority));
function toast(message){
  const bar=$("#toast"); bar.textContent=message; bar.hidden=false;
  clearTimeout(timer); timer=setTimeout(()=>bar.hidden=true,3400);
}
function fatal(message){
  blocked=true;
  $("#failure p").textContent=message;
  $("#recover").hidden=!state;
  if (!$("#failure").open) $("#failure").showModal();
}
function save(){
  if(blocked) return Promise.reject(new Error("Reload required"));
  pending++;
  const copy = structuredClone(state);
  queue=queue.then(async()=>{
    if(blocked) throw Error("Reload required");
    copy.revision=state.revision;
    const response=await api("state",{method:"PUT",body:JSON.stringify(copy)});
    if (!response.ok) throw Error(response.status===409 ? "Another tab saved a newer copy." :
      response.status===413 ? "The workspace exceeds 850 KB. Export a backup." : "Saving failed.");
    state.revision=Number(await response.text());
    nav();
  }).catch(error=>{
    if(!blocked) fatal(error.message+" Your last edits are unsaved. Export this copy before reloading.");
    throw error;
  }).finally(()=>pending--);
  return queue;
}
function addCard({title,detail="",platforms,priority="P2"}){
  const id=uid();
  state.cards.unshift({id,title,detail,priority,version:"Backlog",updated:day(),progress:Object.fromEntries(platforms.map(p=>[p,"Planned"]))});
  return id;
}
function nav(){
  const counts={board:outstanding().length,messages:state.messages.filter(m=>!m.read).length};
  $("nav").innerHTML=Object.entries(pages).map(([key,[name,,,path]])=>
    `<a href="#${key}" ${key===active?'aria-current="page"':""}><svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7"><path d="${path}"/></svg>${name}${counts[key]?`<span>${counts[key]}</span>`:""}</a>`).join("");
}
function openPage(page,focusId=""){
  const hash="#"+page+(focusId?"/"+encodeURIComponent(focusId):"");
  if(location.hash===hash) render(); else location.hash=hash;
}
function render(){
  if (!state || blocked) return;
  const [key,id]=location.hash.slice(1).split("/");
  active=Object.hasOwn(pages,key)?key:"analytics";
  const [name,show,sub]=pages[active];
  nav();
  showMetrics($("#metrics"),active,live,esc,refreshMetrics);
  document.title=name+" · PhonePact Desk";
  $("h1").textContent=name;
  $("#sub").textContent=sub;
  document.body.dataset.page=active;
  const root=document.createElement("div");
  $("#workspace").replaceChildren(root);
  let focusId;
  try { if(id) focusId=decodeURIComponent(id); } catch { /* Ignore invalid deep links. */ }
  show({root,state,esc,day,uid,save,toast,addCard,openPage,focusId,readFeed:()=>feed(state,live)});
  $("nav [aria-current]").scrollIntoView({block:"nearest",inline:"nearest"});
  window.scrollTo(0,0);
}
function updateTotals(){
  const el=document.querySelector('.today-line [data-key="analytics"]');
  if(!el)return;
  const current=feed(state,live);
  const total=store=>current.days.some(r=>r.platform===store)?report(current,store,0,day()).total.toLocaleString():"—";
  el.querySelector("strong").textContent=total("iOS")+" / "+total("Android");
  el.querySelector(".muted").textContent="Apple first / Play device";
}
function overview({root}){
  const open=outstanding(), next=open.filter(c=>c.version===state.versions[0]);
  const status=state.distribution||{};
  const fields={date:"Apple check date",headline:"iPhone release",apple:"Build and TestFlight status",android:"Android status and check date",products:"Supporter products and check date",site:"Website checks and date"};
  const counts=["iOS","Android"].map(platform=>state.runs
    .filter(r=>r.platform===platform && r.suite==="Client suite")
    .sort((a,b)=>b.date.localeCompare(a.date))[0]).filter(Boolean);
  const failures=counts.reduce((a,r)=>a+r.fail,0);
  const entry=(key,caption,big,small)=>`<button class="panel" data-key="${key}"><span class="eyebrow">${caption}</span><strong>${esc(big)}</strong><span class="muted">${esc(small)}</span></button>`;
  root.innerHTML=`<div class="stack">
   <div class="today-line">
    ${entry("board",esc(state.versions[0]||"Next release"),next.length,"Open cards")}
    ${entry("tests","Client failures",counts.length?failures:"—",counts.length===2?"Latest client suites":"Partial records")}
    ${entry("messages","Triage",state.messages.filter(m=>!m.read).length,"Unread notes")}
    ${entry("analytics","Store activity","— / —","Awaiting store reports")}
   </div>
   <div class="home-grid">
    <section class="panel stack">
     <div class="between"><h2>Release priorities</h2><button data-key="board">Open board →</button></div>
     <div>${(next.length?next:open).slice(0,7).map(c=>`<button class="risk-link" data-card="${esc(c.id)}"><span class="badge ${c.priority<="P1"?"now":""}">${esc(c.priority)}</span><span>${esc(c.title)}<small>${esc(Object.keys(c.progress).join(" · "))} &nbsp; / &nbsp; ${esc(c.version)}</small></span>→</button>`).join("")||"<p>No open work. Add a card from the board.</p>"}</div>
    </section>
    <div class="stack">
     <section class="feature-panel"><div class="eyebrow">App Store · ${esc(status.date || "No check recorded")}</div><h2>${esc(status.headline || "Add your release status")}</h2><p>${esc(status.apple)}</p><div class="row"><a href="https://appstoreconnect.apple.com/apps/6786930042" target="_blank" rel="noreferrer">App Store Connect ↗</a></div></section>
     <section class="panel stack store-list"><div class="between"><h2>Distribution</h2><button data-edit>Update status</button></div>
     <div><b>Android</b><p>${esc(status.android)} <a target="_blank" rel="noreferrer" href="https://play.google.com/console/">Play Console ↗</a></p></div>
     <div><b>Supporter · Apple</b><p>${esc(status.products || "No product status recorded.")}</p></div>
     <div><b>Website</b><p>${esc(status.site)} <a href="https://getphonepact.com/" target="_blank" rel="noreferrer">Visit PhonePact ↗</a></p></div></section>
    </div>
   </div>
   <p class="sources">Distribution notes are dated snapshots. Live totals refresh every three minutes.</p>
  </div>`;
  updateTotals();
  root.onclick=e=>{
    const b=e.target.closest("button");
    if(b?.hasAttribute("data-edit")){
      const editor=document.createElement("dialog");
      editor.innerHTML=`<form class="stack"><h2>Update distribution notes</h2>
       <p>Record only the status you verified. Include a date for each source. These notes are saved privately.</p>
       ${Object.entries(fields).map(([key,name])=>`<label>${name}${key==="date"?`<input name="date" type="date" max="${day()}" value="${esc(status.date)}" required>`:`<textarea name="${key}" maxlength="420" rows="2">${esc(status[key])}</textarea>`}</label>`).join("")}
       <div class="row"><button class="primary">Save</button><button type="button">Cancel</button></div></form>`;
      root.append(editor);
      editor.onclose=()=>editor.remove();
      editor.querySelector('button[type="button"]').onclick=()=>editor.close();
      editor.querySelector("form").onsubmit=async event=>{
        event.preventDefault();
        state.distribution=Object.fromEntries(new FormData(event.currentTarget));
        await save();editor.close();render();toast("Status saved");
      };
      editor.showModal();
      return;
    }
    if(b?.dataset.key || b?.dataset.card) openPage(b.dataset.key||"board",b.dataset.card);
  };
}
// The feed is intentionally scoped to this mounted page. Do not put messages
// in the editable state, global search index, URL, notes, or exported JSON.
function feedback({root}) {
  root.innerHTML=`<section class="panel firsthand">
    <div class="between"><h2>From the apps</h2><div class="row">
      <span data-time class="muted" role="status"></span>
      <button data-fetch>Refresh</button></div></div>
    <p class="muted">Private messages from Home and Profile. Excluded from workspace backups.</p>
    <div data-feed></div>
    <button data-older hidden>Show older feedback</button>
  </section>`;
  const stream=root.querySelector("[data-feed]");
  const older=root.querySelector("[data-older]");
  const fresh=root.querySelector("[data-fetch]");
  const time=root.querySelector("[data-time]");
  let after=null,busy=false,latest=0;
  const short=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit"});
  async function read(more=false) {
    if(busy||blocked||!root.isConnected)return;
    busy=fresh.disabled=older.disabled=true;
    time.textContent="Checking…";
    try {
      const res=await api("feedback"+(more&&after?"?after="+encodeURIComponent(after):""));
      if(!res.ok)throw Error();
      const page=await res.json();
      if(blocked||!root.isConnected)return;
      const fragment=document.createDocumentFragment();
      for(const row of page.rows) {
        const entry=document.createElement("article");
        const meta=document.createElement("small");
        const body=document.createElement("p");
        meta.textContent=[row.platform||"App",row.build&&"Build "+row.build,short.format(new Date(row.createdAt))].filter(Boolean).join("  ·  ");
        body.textContent=row.text;
        body.dir="auto";
        entry.append(meta,body);fragment.append(entry);
      }
      if(!more)stream.replaceChildren();
      stream.append(fragment);
      if(!stream.childElementCount)stream.textContent="No feedback yet. New messages will appear here.";
      after=page.next;older.hidden=!after;
      latest=Date.now();
      time.textContent="Checked "+new Date(latest).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
    } catch {
      time.textContent="Couldn’t load feedback. Try again.";
    } finally { busy=fresh.disabled=older.disabled=false; }
  }
  let browsing=false;
  older.onclick=()=>{browsing=true;read(true)};
  fresh.onclick=()=>{browsing=false;read()};
  root.updateFeed=()=>{if(!browsing&&Date.now()-latest>55000&&!document.getSelection()?.toString())read()};
  read();
}

function download(){
  if(!state)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:"application/json"}));
  const a=document.createElement("a"); a.href=url;a.download="phonepact-desk-"+day()+".json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function results(){
  const rows=[
    ...Object.entries(pages).map(([key,[name]])=>[key,name]),
    ...state.cards.map(c=>["board",c.title,c.id,c.detail]),
    ...state.runs.map(r=>["tests",r.platform+" · "+r.suite,r.id,r.ref]),
    ...state.messages.map(m=>["messages",m.title,m.id,m.topic]),
    ...state.users.map(u=>["users",u.ref,u.id,u.kind]),
    ...state.posts.map(p=>["posts",p.title,p.id]),
    ...state.reviews.map(r=>["analytics",r.title||r.body,r.id,r.body])
  ].filter(r=>r.join(" ").toLowerCase().includes($("#query").value.toLowerCase().trim())).slice(0,30);
  $("#results").innerHTML=rows.map(([key,title,id])=>`<button data-page="${key}" data-id="${esc(id)}"><span class="muted">${pages[key][0]} · </span>${esc(title)}</button>`).join("")||"No matches";
}
$("#failure").oncancel=e=>e.preventDefault();
$("#refresh").onclick=()=>location.reload();
$("#backup").onclick=$("#recover").onclick=download;
$("#close").onclick=()=>$("#find").close();
$("#search").onclick=()=>{if(!state)return;$("#query").value="";results();$("#find").showModal();$("#query").focus()};
$("#query").oninput=results;
$("#results").onclick=e=>{const b=e.target.closest("button");if(b){$("#find").close();openPage(b.dataset.page,b.dataset.id)}};
window.addEventListener("keydown",e=>{
  if(e.key==="/"&&!$("dialog[open]")&&!e.target.closest("input,textarea,select,[contenteditable]")){e.preventDefault();$("#search").click()}
});
window.addEventListener("hashchange",render);
window.addEventListener("beforeunload",e=>{if(pending){e.preventDefault();e.returnValue=true}});
export function closeDesk(){
  blocked=true;
  state=live=undefined;
  pending=0;
  document.querySelectorAll("dialog").forEach(d=>{d.close();d.remove()});
  document.body.replaceChildren();
}
export function openDesk(snapshot,request){
  state=snapshot;
  api=request;
  $("#stamp").textContent="Owner workspace";
  render();
  refreshMetrics();
  function pollFeedback(){
    if(!document.hidden&&!blocked&&active==="feedback")$("#workspace").firstElementChild?.updateFeed?.();
  }
  setInterval(pollFeedback,60000);
  document.addEventListener("visibilitychange",pollFeedback);
  setInterval(()=>{if(!document.hidden)refreshMetrics()},180000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&Date.now()-checked>180000)refreshMetrics()});
}
