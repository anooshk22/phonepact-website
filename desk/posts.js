export function posts({root, state, esc, uid, day, save, toast, focusId}) {
  let view="All", search="";
  const option=(values, selected)=>values.map(s=>`<option ${s===selected?"selected":""}>${esc(s)}</option>`).join("");
  function list(){
    root.innerHTML=`<div class="stack">
      <div class="between"><div class="row"><input type="search" placeholder="Search posts" aria-label="Search posts" value="${esc(search)}"><select aria-label="Post status">${option(["All","Draft","Unpublished changes","Published"],view)}</select></div>
      <button class="primary" data-new>New post</button></div><div class="stack" data-items></div>
      <p class="sources">Status labels record work completed elsewhere. Saving here never publishes a page or sends email.</p></div>`;
    root.querySelector("[data-new]").onclick=()=>edit();
    root.querySelector("select").onchange=e=>{view=e.target.value;items()};
    root.querySelector("input").oninput=e=>{search=e.target.value;items()};
    function items(){
      const visible=state.posts.filter(p=>(view==="All"||p.status===view)&&[p.title,p.summary,p.body].join(" ").toLowerCase().includes(search.toLowerCase()));
      const el=root.querySelector("[data-items]");
      el.innerHTML=visible.map(p=>`<button class="panel post-item" data-id="${esc(p.id)}">
        <span><b>${esc(p.title)}</b><small>${esc(p.updated)} · ${esc(p.summary)}</small></span>
        <span class="row"><span class="muted">${esc(p.mailStatus)}</span><span class="badge">${esc(p.status)}</span></span></button>`).join("")||
        `<div class="panel">${state.posts.length?"No matching updates.":"Write a short post about a change people can try today."}</div>`;
      el.querySelectorAll("button").forEach(b=>b.onclick=()=>edit(visible.find(p=>p.id===b.dataset.id)));
    }
    items();
  }
  function edit(original){
    const p=original||{title:"",summary:"",body:"",subject:"",mail:"",status:"Draft",mailStatus:"Email draft"};
    const dialog=document.createElement("dialog");
    dialog.style.maxWidth="min(980px,96vw)";
    dialog.innerHTML=`<form class="stack">
      <div class="between"><h2>${original?"Edit post":"New post"}</h2><button type="button" data-cancel>Close</button></div>
      <div class="row">${["Write","Preview","Email"].map(t=>`<button type="button" data-tab="${t}">${t}</button>`).join("")}</div>
      <div class="stack" data-panel="Write">
        <label>Title<input name="title" required maxlength="140" value="${esc(p.title)}"></label>
        <label>Summary<input name="summary" maxlength="260" value="${esc(p.summary)}"></label>
        <label>Post body<textarea name="body" rows="9" maxlength="40000" placeholder="What changed? Who can use it? How do they get started?">${esc(p.body)}</textarea></label>
        <div class="row"><label>Website status<select name="status">${option(["Draft","Unpublished changes","Published"],p.status)}</select></label>
        <button type="button" data-export>Export text ↓</button></div>
      </div>
      <div class="stack" data-panel="Preview" hidden>
        <div class="row"><select aria-label="Preview size" name="size">${option(["Computer","Tablet","Phone"])}</select>
        <select aria-label="Preview theme" name="theme">${option(["Light","Dark"])}</select></div>
        <article class="article"></article>
      </div>
      <div class="stack" data-panel="Email" hidden>
        <label>Email subject<input name="subject" maxlength="180" value="${esc(p.subject)}"></label>
        <label>Email body<textarea name="mail" rows="9" maxlength="40000">${esc(p.mail)}</textarea></label>
        <div class="row"><button type="button" data-copy>Use post text</button><button type="button" data-mail>Export email ↓</button>
        <label>Email status<select name="mailStatus">${option(["Email draft","Email ready","Emailed"],p.mailStatus)}</select></label></div>
      </div>
      <div class="between"><p class="sources">Private record only. Nothing is sent or published.</p><div class="row">${original?'<button type="button" data-delete>Remove record</button>':""}<button class="primary" type="submit">Save</button></div></div>
    </form>`;
    root.append(dialog);
    const q=s=>dialog.querySelector(s),f=q("form"),el=f.elements;
    let dirty=false;
    function preview(){
      const area=q("article");
      area.style.maxWidth=({Phone:380,Tablet:700,Computer:960})[el.size.value]+"px";
      area.classList.toggle("dark",el.theme.value==="Dark");
      area.innerHTML=`<small>PhonePact · ${day()}</small><h2>${esc(el.title.value||"Untitled")}</h2><b>${esc(el.summary.value)}</b><p>${esc(el.body.value)}</p>`;
    }
    function show(name){
      dialog.querySelectorAll("[data-panel]").forEach(p=>p.hidden=p.dataset.panel!==name);
      dialog.querySelectorAll("[data-tab]").forEach(b=>{b.classList.toggle("primary",b.dataset.tab===name);b.setAttribute("aria-pressed",String(b.dataset.tab===name))});
      if(name==="Preview")preview();
    }
    dialog.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>show(b.dataset.tab));
    el.size.onchange=el.theme.onchange=preview;
    el.title.oninvalid=()=>show("Write");
    function discard(){if(!dirty||confirm("Discard unsaved edits to this post?"))dialog.close()}
    dialog.oncancel=e=>{e.preventDefault();discard()};
    dialog.onclose=()=>dialog.remove();
    q("[data-cancel]").onclick=discard;
    f.oninput=e=>{
      const key=e.target.name;
      if(["size","theme"].includes(key))return;
      dirty=true;
      if(["title","summary","body"].includes(key)&&el.status.value==="Published")el.status.value="Unpublished changes";
      if(["subject","mail"].includes(key))el.mailStatus.value="Email draft";
      el.title.setCustomValidity("");
    };
    q("[data-copy]").onclick=()=>{
      if((el.mail.value||el.subject.value)&&!confirm("Replace the email draft with the current post?"))return;
      el.subject.value=el.title.value;el.mail.value=[el.summary.value,el.body.value].filter(Boolean).join("\n\n");el.mailStatus.value="Email draft";dirty=true;
    };
    function download(email){
      const rows=email?[el.subject.value,el.mail.value]:[el.title.value,el.summary.value,el.body.value];
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([rows.join("\n\n")],{type:"text/plain;charset=utf-8"}));
      a.download="phonepact-"+(email?"email-":"post-")+day()+".txt";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
    }
    q("[data-export]").onclick=()=>download(false);q("[data-mail]").onclick=()=>download(true);
    if(original)q("[data-delete]").onclick=async()=>{
      if(!confirm("Remove this local post record and its email draft?"))return;
      state.posts=state.posts.filter(item=>item.id!==p.id);
      await save();dialog.close();list();toast("Local record removed");
    };
    f.onsubmit=async e=>{
      e.preventDefault();
      if(!el.title.value.trim()){show("Write");el.title.setCustomValidity("Enter a title.");el.title.reportValidity();return}
      const record={id:p.id||uid(),updated:day()};
      for(const key of ["title","summary","body","subject","mail","status","mailStatus"])record[key]=el[key].value.trim();
      q('[type="submit"]').disabled=true;
      state.posts=[record,...state.posts.filter(item=>item.id!==p.id)];
      await save();dialog.close();view="All";search="";list();toast("Saved");
    };
    show("Write");dialog.showModal();
  }
  list();
  const found=state.posts.find(p=>p.id===focusId);
  if(found)edit(found);
}
