import {proceeds} from "./feed.js";
const num=n=>Number.isFinite(n)?n.toLocaleString():"—";
const when=n=>new Date(n).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
export function showMetrics(el,page,m,esc,refresh){
  el.hidden=!["today","analytics","messages","users"].includes(page);
  if(el.hidden)return;
  const head=`<div class="between"><h2>PhonePact pulse</h2><span class="muted">${m?esc(when(m.at)):"Waiting for a reading"} <button type="button" data-sync>Refresh</button></span></div>`;
  const card=(name,value,desc)=>`<div><span class="eyebrow">${esc(name)}</span><strong>${esc(value)}</strong><small>${esc(desc)}</small></div>`;
  let items=[],lines=[];
  if(m){
    const times=(key)=>`${num(m[key+7])} in 7 days · ${num(m[key+30])} in 30`;
    if(page==="today"||page==="analytics"||page==="users"){
      items.push(card("Profiles",num(m.profiles),times("profiles")),card("Circles",num(m.circles),times("circles")),card("Written pacts",num(m.written),times("written")),card("Pact events · 7d",num(m.events7),num(m.events30)+" in 30 days"));
      lines.push("Counts include test records. One person can generate multiple events. Delivery and active users are measured separately when available.");
    }
    if(page==="messages"||page==="today"){
      lines.push(`${num(m.feedback)} feedback records  ·  ${num(m.reports)} open reports  ·  ${num(m.proposals)} pending community suggestions`);
      if(page==="messages")lines.push("For privacy, source messages stay in their original systems. The inbox below holds your redacted notes.");
    }
    if(page==="analytics"||page==="today"){
      const a=m.apple, s=m.stores;
      lines.push(`US App Store  ·  ${a?`v${a.version}  ·  ${a.rating?.toFixed(2)??"—"} stars from ${num(a.count)} ratings`:"Unavailable"}  ·  Website HTTP ${num(m.site)}`);
      if(s?.iosAt)lines.push(`App Store Connect  ·  ${when(s.iosAt)}  ·  ${s.release}  ·  Beta build ${s.beta}  ·  ${num(s.reviewCount)} written reviews`);
      if(s?.playAt)lines.push(`Google Play  ·  ${when(s.playAt)}  ·  ${num(s.monthly)} active monthly products  ·  ${num(s.single)} one-time products  ·  ${num(s.reviewRecent)} recent reviews`);
      if(s?.rcAt){
        const money=n=>n.toLocaleString("en-US",{style:"currency",currency:"USD"});
        lines.push(`RevenueCat · ${when(s.rcAt)} · ${num(s.active)} active subscriptions · ${money(s.mrr)} monthly recurring revenue · ${money(s.revenue)} revenue in 28 days`);
        if(page==="analytics")lines.push(`${num(s.trials)} active trials · ${num(s.newCustomers)} new RevenueCat customers in 28 days. This includes people who have never paid.`);
      }else lines.push("RevenueCat update unavailable.");
      if(page==="analytics"){
        lines.push(`Account flags  ·  ${num(m.subscriptions)} marked subscribed  ·  ${num(m.supporter)} marked Supporter. These groups can overlap and include test accounts.`);
        lines.push(proceeds(s));
        lines.push("Apple counts first downloads. Google Play counts device installs. The two stores report on different dates. Verified store reports take precedence over manual entries. A dash means no verified reading.");
      }
    }
  }
  el.innerHTML=`<section class="panel stack">${head}${items.length?`<div class="pulse-grid">${items.join("")}</div>`:""}<div>${lines.map(l=>`<p class="muted">${esc(l)}</p>`).join("")}</div></section>`;
  el.querySelector("button").onclick=e=>{e.currentTarget.textContent="Refreshing…";refresh()};
}
