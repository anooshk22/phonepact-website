// A verified daily report supersedes CSV entries for that store/day.
// Keep the read-only feed outside the editable revision and backup.
export function feed(state,live){
  const stores=live?.stores;
  const rows=[...(stores?.playDays||[]),...Object.values(stores?.appleReports||{}).flatMap(d=>d.rows)];
  function merge(manual,verified){
    const key=r=>r.platform+"|"+r.date;
    const covered=new Set(verified.map(key));
    return [...manual.filter(r=>!covered.has(key(r))),...verified];
  }
  const a=live?.apple;
  const ratings=a?.count>0&&a.rating>0?[{platform:"iOS",country:"US",date:new Date(live.at).toISOString().slice(0,10),count:a.count,rating:a.rating}]:[];
  return {...state,days:merge(state.days,rows),ratings:merge(state.ratings,ratings)};
}
export function proceeds(stores){
  const dates=Object.keys(stores?.appleReports||{}).sort();
  if(!dates.length)return "Apple proceeds unavailable";
  const totals=new Map();
  for(const date of dates){
    for(const [currency,cents] of Object.entries(stores.appleReports[date].proceeds)){
      totals.set(currency,(totals.get(currency)||0)+cents);
    }
  }
  const parts=Array.from(totals,([unit,cents])=>unit+" "+(cents/100).toFixed(2));
  return "Apple estimated proceeds · "+(parts.join(" · ")||"0")+" across "+dates.length+" daily reports ("+dates[0]+" – "+dates.at(-1)+")";
}
