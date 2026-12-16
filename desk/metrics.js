import {proceeds} from "./feed.js";

const num=n=>Number.isFinite(n)?n.toLocaleString():"—";
const when=n=>new Date(n).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const money=n=>Number.isFinite(n)?n.toLocaleString("en-US",{style:"currency",currency:"USD"}):"—";

export function showMetrics(el,page,m,esc,refresh){
  el.hidden=!["today","analytics","messages","users"].includes(page);
  if(el.hidden){el.replaceChildren();return}
  const expanded=el.querySelector("details")?.open && el.dataset.page===page;
  el.dataset.page=page;
  const card=(label,value,context)=>`<div><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(context)}</small></div>`;
  const recent=k=>num(m[k+7])+" in 7 days · "+num(m[k+30])+" in 30";
  const s=m?.stores, a=m?.apple;
  const grid=page==="today"||page==="users"?
    [["Profiles","profiles"],["Circles","circles"],["Written pacts","written"]].map(([title,k])=>card(title,num(m?.[k]),m?recent(k):"Loading…")).join("")+
    (page==="today"?card("Monthly revenue",s?.rcAt?money(s.mrr):"—",s?.rcAt?num(s.active)+" active subscriptions":"RevenueCat unavailable"):
      card("Pact events",num(m?.events7),"Last 7 days · "+num(m?.events30)+" in 30")):"";
  const notes=[];
  if(m){
    if(["users","today","analytics"].includes(page)){
      notes.push(["Activity",num(m.events7)+" pact events over 7 days · "+num(m.events30)+" in 30 days. Counts include test records and repeat events."]);
      notes.push(["Accounts",num(m.subscriptions)+" subscription flags · "+num(m.supporter)+" Supporter flags. Groups can overlap."]);
    }
    if(page!=="users"){
      notes.push(["Feedback",num(m.feedback)+" submissions · "+num(m.reports)+" open reports · "+num(m.proposals)+" suggestions"]);
    }
    if(["today","analytics"].includes(page)){
      notes.push(["App Store · US",a?`v${a.version} · ${num(a.rating)} stars from ${num(a.count)} ratings`:"Unavailable"]);
      notes.push(["Apple",s?.iosAt?`${when(s.iosAt)} · ${s.release} · Beta ${s.beta} · ${num(s.reviewCount)} written reviews`:"Awaiting report"]);
      notes.push(["Google Play",s?.playAt?`${when(s.playAt)} · ${num(s.monthly)} monthly products · ${num(s.single)} one-time · ${num(s.reviewRecent)} recent reviews`:"Awaiting report"]);
      notes.push(["RevenueCat",s?.rcAt?`${when(s.rcAt)} · ${num(s.active)} active subscriptions · ${money(s.mrr)} MRR · ${money(s.revenue)} in 28 days · ${num(s.trials)} trials · ${num(s.newCustomers)} new customer records in 28 days, including non-payers`:"Awaiting report"]);
      notes.push(["Proceeds",proceeds(s)],["Website","HTTP "+num(m.site)]);
    }
  }
  el.innerHTML=`${grid?`<div class="pulse-grid">${grid}</div>`:""}<div class="readings">
    <details ${expanded?"open":""}><summary>Data sources</summary><dl>${notes.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")||"Waiting for reports"}</dl></details>
    <div class="row"><span>${m?esc(when(m.at)):"Waiting for data"}</span><button data-sync type="button" aria-label="Refresh data"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8m0-6v6h-6"/></svg>Refresh</button></div></div>`;
  el.querySelector("button").onclick=e=>{e.currentTarget.textContent="Refreshing…";refresh()};
}
