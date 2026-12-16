// Private desk only. Keep personal details out of support notes and out of board cards.
const sources = ["Email", "In-app", "YouTube", "Other"];
const categories = ["Feature request", "Integration", "Bug", "Other"];
const ratings = ["Positive", "Neutral", "Negative"];
const statuses = ["Open", "Waiting", "Resolved"];
const guides = {
  "Restore access": ["Confirm the original store and platform", "Suggest Restore purchases on the original store account", "Confirm access returned or refer to support"],
  "Account": ["Identify the sign-in method without collecting credentials", "Review sign-in and verification steps", "Confirm the outcome with the member"],
  "Sync": ["Note which devices disagree and when", "Check connectivity, app versions and sign-in on each device", "Confirm the same state appears after reconnecting"],
};
const kinds = Object.keys(guides);
let jumpToCase = "", jumpToNotes = "";

const norm = s => s.trim().replace(/\s+/g, " ").toLowerCase();
const match = (a, b) => norm(a).includes(norm(b));
const key = m => JSON.stringify([m.category, norm(m.topic)]);
const fingerprint = m => JSON.stringify([m.source, norm(m.title), norm(m.body), m.ref || ""]);
const option = (esc, items, current, empty) =>
  (empty ? '<option value="">' + empty + '</option>' : '') +
  items.map(v => '<option' + (v === current ? " selected" : "") + '>' + esc(v) + '</option>').join("");
const action = (name, label, style = "") => '<button type="button" class="' + style + '" data-act="' + name + '">' + label + '</button>';
const privacy = "Use a paraphrase. Leave out names, contact details, account IDs, credentials and private usage details.";
const noIdentity = /@|https?:\/\/|www\.|(?:\+?\d[(). -]*){10,}|\b(?:password|token|api[-_ ]?key)\s*[:=]|\b[A-Za-z0-9_-]{28,}\b/i;
const checkText = (value, len, label, needed = true) => {
  if (typeof value !== "string" || (needed && !value.trim()) || value.trim().length > len)
    throw Error(label + " must be " + (needed ? "1–" : "at most ") + len + " characters.");
  if (noIdentity.test(value)) throw Error("Remove contact details, links or identifiers from " + label.toLowerCase() + ".");
  return value.trim();
};
function reference(ref) {
  if (!ref) return "";
  if (typeof ref !== "string" || !/^CASE-[A-Z0-9]{4,10}$/i.test(ref.trim()))
    throw Error("Use a local code such as CASE-7B2F.");
  return ref.trim().toUpperCase();
}

const topics = [
  ["Apple Health", /apple health|healthkit/i],
  ["Google Calendar", /google calendar/i],
  ["Calendar", /calendar/i],
  ["Widgets", /widget/i],
  ["Screen Time", /screen time|screen-time|usage access/i],
  ["Shared check-ins", /shared check.ins?|circle check.ins?/i],
  ["Personal check-ins", /personal check.ins?|whatsapp|sms/i],
  ["Private notices", /private notices?|reminders?/i],
  ["Sign-in", /sign.in|login|log in|verification/i],
  ["Supporter access", /purchase|billing|subscription|restore|supporter/i],
  ["History", /history|backup/i],
  ["Insights", /insights/i],
  ["Circle invites", /invit|join code/i],
  ["Sync", /sync|out of date/i],
  ["Chat", /message|chat/i],
];

export function suggest(title, body) {
  const text = title + " " + body;
  const category = /\b(?:bug|broken|crash\w*|error|fail\w*|stuck|missing|freez\w*)\b|doesn.t work|not working/i.test(text)
    ? "Bug" : /integrat|connect to|calendar|healthkit|apple health|zapier/i.test(text)
    ? "Integration" : /\b(?:please add|wish|feature|request|could you|want|would love|can you add)\b/i.test(text)
    ? "Feature request" : "Other";
  const topic = topics.find(([, re]) => re.test(text))?.[0] || title.trim().slice(0, 64);
  return { category, topic };
}

const allowedFields = ["title", "body", "source", "category", "topic", "ref", "satisfaction", "day"];
export function prepareNotes(input, existing, today) {
  if (!Array.isArray(input) || !input.length || input.length > 100) throw Error("Use a JSON array of 1–100 notes.");
  const known = new Set(existing.map(fingerprint)), rows = [];
  for (const [i, item] of input.entries()) {
    try {
      if (!item || typeof item !== "object" || Array.isArray(item) || Object.keys(item).some(k => !allowedFields.includes(k)))
        throw Error("Use only the listed fields.");
      if (Object.values(item).some(v => typeof v !== "string")) throw Error("Use text values only.");
      const title = checkText(item.title, 120, "Subject"), body = checkText(item.body, 4000, "Note");
      const guessed = suggest(title, body);
      const source = item.source ?? "Other", category = item.category || guessed.category;
      const satisfaction = item.satisfaction || "", ref = reference(item.ref);
      const topic = checkText(item.topic || guessed.topic, 64, "Topic"), day = item.day ?? today;
      if (!sources.includes(source) || !categories.includes(category) || (satisfaction && !ratings.includes(satisfaction)))
        throw Error("Choose a listed source, category and rating.");
      if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) ||
          new Date(day).toISOString().slice(0, 10) !== day) throw Error("Use a valid YYYY-MM-DD date.");
      const note = { title, body, source, category, satisfaction, topic, ref, day };
      const id = fingerprint(note);
      if (!known.has(id)) rows.push(note);
      known.add(id);
    } catch (err) { throw Error("Note " + (i + 1) + " · " + err.message); }
  }
  return rows;
}

export function groups(notes) {
  const result = new Map();
  for (const m of notes) {
    if (!result.has(key(m))) result.set(key(m), []);
    result.get(key(m)).push(m);
  }
  return [...result.values()].sort((a,b) => b.length - a.length || a[0].topic.localeCompare(b[0].topic));
}
function linkedCard(group, cards) {
  const ids = new Set(group.map(m => m.cardId).filter(Boolean));
  return cards.find(c => ids.has(c.id));
}
export function promote(group, cards, addCard) {
  const { category, topic } = group[0];
  const id = linkedCard(group, cards)?.id || addCard({
    title: category + " · " + topic,
    detail: "From Messages. Review this topic on both platforms. " + group.length + " saved report" + (group.length === 1 ? "" : "s") + " at creation.",
    priority: "P2", platforms: ["iOS", "Android"],
  });
  group.forEach(m => { m.cardId = id; });
  return id;
}

function mount({root}) {
  const el = document.createElement("div");
  el.className = "pp-inbox";
  root.replaceChildren(el);
  return el;
}

function dialog(ctx, heading, body, submit, apply, danger = false) {
  const d = document.createElement("dialog");
  d.className = "pp-intake";
  d.setAttribute("aria-label", heading);
  d.innerHTML = `<form>
    <h2>${heading}</h2>${body}
    <p role="alert" hidden></p>
    <div class="row">${action("cancel", "Cancel")}<button type="submit" class="${danger ? "pp-remove" : "primary"}">${submit}</button></div>
    </form>`;
  ctx.root.append(d);
  d.addEventListener("close", () => d.remove(), { once: true });
  d.querySelector("[data-act=cancel]").onclick = () => d.close();
  d.querySelector("form").onsubmit = async ev => {
    ev.preventDefault();
    const button = d.querySelector("[type=submit]");
    button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(ev.target));
      await apply(data);
      d.close();
    } catch (e) {
      const p = d.querySelector("[role=alert]");
      p.hidden = false;
      p.textContent = e.message;
    } finally { button.disabled = false; }
  };
  d.showModal();
  return d;
}

export function inbox(ctx) {
  const { state, esc, uid, day, save, toast, addCard, openPage } = ctx;
  const el = mount(ctx), notes = state.messages;
  let selected = ctx.focusId || "", filter = "", source = "", hide = false, search = "", tab = "notes", groupFilter = "", caseFilter = jumpToNotes;
  jumpToNotes = "";
  const current = () => notes.find(m => m.id === selected);
  function storeNotes(rows, previous) {
    if (!rows.length) throw Error("These notes are already in Messages.");
    const inserted = rows.map(row => {
      const old = previous && key(previous) === key(row) ? previous : null;
      const linked = notes.find(m => key(m) === key(row) && m.cardId && state.cards.some(c => c.id === m.cardId));
      return { starred: false, read: false, replied: false, draft: "", id: uid(), ...previous, ...row, cardId: linked?.cardId || old?.cardId || "" };
    });
    if (previous) Object.assign(previous, inserted[0]);
    else notes.unshift(...inserted);
    selected = inserted[0].id;
    search = groupFilter = caseFilter = filter = source = "";
    tab = "notes";
    hide = false;
    render();
    return save();
  }
  function edit(m) {
    const d = dialog(ctx, m ? "Edit note" : "Add a note", `
      <p class="muted">${privacy}</p>
      <div class="pp-fields">
        <label>Source<select name="source">${option(esc, sources, m?.source)}</select></label>
        <label>Received<input type="date" name="day" value="${esc(m?.day || day())}" required></label>
      </div>
      <label>Subject<input name="title" required maxlength="120" value="${esc(m?.title || "")}"></label>
      <label>Sanitized note<textarea name="body" required rows="4" maxlength="4000">${esc(m?.body || "")}</textarea></label>
      <div class="pp-fields">
        <label>Category<select name="category">${option(esc, categories, m?.category, "Suggest locally")}</select></label>
        <label>Topic<input name="topic" maxlength="64" value="${esc(m?.topic || "")}" placeholder="Suggest locally"></label>
      </div>
      <small class="muted" data-explain></small>
      <div class="pp-fields">
        <label>Case code, optional<input name="ref" value="${esc(m?.ref || "")}" placeholder="CASE-7B2F" maxlength="15"></label>
        <label>Reported satisfaction<select name="satisfaction">${option(esc, ratings, m?.satisfaction, "Unrecorded")}</select></label>
      </div>
      ${m?.cardId ? '<small>Changing topic or category leaves the original board card in place.</small>' : ""}`,
      "Save note", data => storeNotes(prepareNotes([data], notes.filter(n => n !== m), day()), m));
    const form = d.querySelector("form");
    const explain = () => {
      const g = suggest(form.elements.title.value, form.elements.body.value);
      d.querySelector("[data-explain]").textContent = "Local keyword suggestion · " + g.category + (g.topic ? " / " + g.topic : "") + ". Blank fields use this suggestion.";
    };
    form.oninput = explain;
    explain();
  }
  function bulk() {
    dialog(ctx, "Import sanitized notes", `
      <p>${privacy} Paste a JSON array or select a file. Up to 100 notes and 1 MB.</p>
      <small>Required fields are title and body. Optional fields are source, category, topic, ref, day (YYYY-MM-DD) and satisfaction.</small>
      <small>Sources · ${sources.join(", ")}<br>Categories · ${categories.join(", ")}<br>Satisfaction · ${ratings.join(", ")}</small>
      <label>JSON file<input name="file" type="file" accept=".json,application/json"></label>
      <label>Or paste JSON<textarea name="json" rows="5" maxlength="1000000" placeholder='[{"title":"…","body":"…"}]'></textarea></label>
      <small class="muted">Duplicates match on source, subject, note and case code. Blank categories and topics use local keyword suggestions.</small>
      <label class="pp-check"><input type="checkbox" required> I reviewed these notes and removed personal details.</label>`, "Import", async ({file,json}) => {
        if (file?.size && json.trim()) throw Error("Choose a file or paste JSON, one at a time.");
        if (file?.size > 1e6 || new Blob([json]).size > 1e6) throw Error("File must be 1 MB or smaller.");
        let parsed;
        try { parsed = JSON.parse(file?.size ? await file.text() : json); }
        catch { throw Error("Check the JSON and try again."); }
        const rows = prepareNotes(parsed, notes, day());
        await storeNotes(rows);
        toast("Added " + rows.length + " · Skipped " + (parsed.length - rows.length) + " duplicates");
      });
  }

  function detail(m) {
    if (!m) return '<p class="muted">Choose a note to read it.</p>';
    const hasCase = state.users.some(u => u.ref === m.ref);
    return `<div class="between"><span class="muted">${esc(m.source)} · ${esc(m.day)}</span>
      <div class="row">${action("edit","Edit")}${action("remove","Remove","pp-remove")}</div></div>
      <h2>${esc(m.title)}</h2>
      <div class="row"><span class="badge">${esc(m.category)}</span><span class="badge">${esc(m.topic)}</span>
      ${m.satisfaction ? '<span class="badge">' + esc(m.satisfaction) + '</span>' : ""}
      ${m.ref ? action("case",(hasCase ? "View " : "Open case ") + esc(m.ref)) : ""}</div>
      <p class="pp-note">${esc(m.body)}</p>
      <div class="row">${action("starred",m.starred ? "★ Unstar" : "☆ Star")}
      ${action("read",m.read ? "Mark unread" : "Mark read")}
      ${action("replied",m.replied ? "Reopen" : "Mark replied")}</div>
      <label>Reply draft<textarea rows="5" maxlength="4000" data-draft placeholder="Draft a reply without personal details.">${esc(m.draft || "")}</textarea></label>
      <div class="between"><small class="muted" data-status role="status">Local only. Nothing is sent.</small>${action("copy","Copy draft")}</div>`;
  }
  function render() {
    const scrollTop = el.querySelector(".pp-list")?.scrollTop || 0;
    const rated = notes.filter(m => m.satisfaction), unread = notes.filter(m => !m.read).length;
    const replies = notes.filter(m => m.replied).length;
    const shown = notes.filter(m =>
      (!source || m.source === source) && (!hide || !m.replied) &&
      (!groupFilter || key(m) === groupFilter) && (!caseFilter || m.ref === caseFilter) &&
      (!filter || (filter === "unread" ? !m.read : !!m[filter])) &&
      (!search || [m.title,m.body,m.source,m.topic,m.category,m.ref,m.draft].some(v => v && match(v, search))));
    const grouped = tab === "groups" ? groups(shown) : [];
    const byTopic = new Map();
    if (grouped.length) {
      for (const m of notes) {
        const k = key(m);
        if (!byTopic.has(k)) byTopic.set(k, []);
        byTopic.get(k).push(m);
      }
    }
    if (!shown.some(m => m.id === selected)) selected = shown[0]?.id || "";
    const tabButton = (id, label) => `<button type="button" data-act="${id}" aria-pressed="${tab === id}">${label}</button>`;
    el.innerHTML = `<div class="between">
      <div class="row">${tabButton("notes","Inbox · " + notes.length)}${tabButton("groups","Topics")}</div>
      <div class="row">${action("import","Import JSON")}${action("add","+ Add note","primary")}</div>
    </div>
    <div class="row muted"><span>${unread} unread</span><span>·</span><span>${replies} replied</span>
      ${rated.length ? '<span>·</span><span>' + rated.filter(m => m.satisfaction === "Positive").length + ' positive of ' + rated.length + ' rated</span>' : ""}</div>
    ${notes.length ? `<div class="pp-filters">
      <input type="search" aria-label="Search messages" placeholder="Search messages or case code" data-search value="${esc(search)}">
      <select data-source aria-label="Source">${option(esc, sources, source, "All sources")}</select>
      <select data-filter aria-label="View messages"><option value="">All messages</option>${["unread","starred","draft"].map(x =>
        '<option value="' + x + '"' + (filter === x ? ' selected' : '') + '>' + (x === "draft" ? "Drafts" : x[0].toUpperCase() + x.slice(1)) + '</option>').join("")}</select>
      <label class="pp-check"><input type="checkbox" data-hide ${hide ? "checked" : ""}> Hide replied</label>
      ${groupFilter ? action("clearTopic","Clear topic ×") : ""}
      ${caseFilter ? action("clearCase",esc(caseFilter) + " ×") : ""}
    </div>` : ""}
    ${!notes.length ? `<section class="panel pp-empty"><h2>Start with a support note</h2>
      <p>Collect sanitized feedback from email, the app or YouTube. Group recurring requests and bugs into board cards.</p>
      <p class="muted">This local inbox has no connected accounts. Drafts stay here.</p></section>` :
      !shown.length ? '<section class="panel pp-empty">No notes match these filters. ' + action("clear","Clear filters") + '</section>' :
      tab === "groups" ? `<section class="panel pp-topic">
        <h2>Topics by report count</h2>
        <p class="muted">Matching category and topic names group together. Edit a note to move it. Cards include the topic and count only.</p>
        ${grouped.map((group,index) => {
          const m = group[0], all = byTopic.get(key(m));
          return `<div class="between pp-group" data-group="${index}">
            <div><strong>${esc(m.topic)}</strong><br><small class="muted">${esc(m.category)} · ${group.length} shown${group.length !== all.length ? " of " + all.length : ""}</small></div>
            <div class="row">${action("show","View notes")}${linkedCard(all, state.cards) ? action("board","On board ↗") : action("promote","Add topic to board","primary")}</div></div>`;
        }).join("")}</section>` :
      `<div class="pp-split">
       <div class="panel pp-list" aria-label="Messages">${shown.map((m,index) =>
         `<button type="button" class="pp-item" data-idx="${index}" aria-current="${m.id === selected}">
           <small>${m.starred ? "★ " : ""}${esc(m.source)} · ${esc(m.day)} ${!m.read ? " · Unread" : ""}</small>
           <strong>${esc(m.title)}</strong>
           <span class="muted">${esc(m.body.slice(0,130))}</span>
           <small>${esc(m.topic)}${m.replied ? " · Replied" : ""}${m.draft ? " · Draft" : ""}</small>
         </button>`).join("")}</div>
       <section class="panel pp-detail">${detail(current())}</section>
      </div>`}`;
    const list = el.querySelector(".pp-list");
    if (list) list.scrollTop = scrollTop;
    el.querySelectorAll("[data-idx]").forEach(b => b.onclick = () => {
      const m = shown[+b.dataset.idx];
      selected = m.id;
      if (!m.read) { m.read = true; if (filter === "unread") filter = ""; persist(); }
      render();
    });
    el.querySelectorAll("[data-group]").forEach(row => {
      const g = grouped[+row.dataset.group];
      row.querySelector("[data-act=show]").onclick = () => { groupFilter = key(g[0]); tab = "notes"; render(); };
      const cardBtn = row.querySelector("[data-act=board]");
      if (cardBtn) cardBtn.onclick = () => openPage("board",linkedCard(byTopic.get(key(g[0])),state.cards)?.id);
      const promoteBtn = row.querySelector("[data-act=promote]");
      if (promoteBtn) promoteBtn.onclick = async () => {
        promote(byTopic.get(key(g[0])), state.cards, addCard);
        render();
        if (await persist()) toast("Topic added to board");
      };
    });
    const searchEl = el.querySelector("[data-search]");
    if (!searchEl) return;
    searchEl.oninput = ev => {
      const at = ev.target.selectionStart;
      search = ev.target.value;
      render();
      const input = el.querySelector("[data-search]");
      input.focus(); input.setSelectionRange(at,at);
    };
    el.querySelector("[data-source]").onchange = ev => { source = ev.target.value; render(); };
    el.querySelector("[data-filter]").onchange = ev => { filter = ev.target.value; render(); };
    el.querySelector("[data-hide]").onchange = ev => { hide = ev.target.checked; render(); };
    const draft = el.querySelector("[data-draft]");
    if (draft) {
      const m = current(), status = el.querySelector("[data-status]");
      draft.oninput = () => {
        const problem = noIdentity.test(draft.value);
        status.textContent = problem ? "Remove contact details, links or identifiers. Changes not saved." : "Saving…";
        if (problem) return;
        m.draft = draft.value;
        const text = m.draft;
        clearTimeout(timer);
        const flush = async () => {
          draft.onblur = null;
          const ok = await persist();
          if (draft.value === text) status.textContent = ok ? "Saved. Nothing sent." : "Save failed. Edit to retry.";
        };
        draft.onblur = () => { clearTimeout(timer); flush(); };
        timer = setTimeout(flush, 320);
      };
    }
  }
  let timer;
  async function persist() {
    try { await save(); return true; } catch { return false; }
  }
  el.onclick = async ev => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    const m = current();
    if (act === "add") edit();
    else if (act === "edit" && m) edit(m);
    else if (act === "case" && m) { jumpToCase = m.ref; openPage("users"); }
    else if (act === "import") bulk();
    else if (act === "clear") { search = source = filter = groupFilter = caseFilter = ""; hide = false; render(); }
    else if (act === "clearTopic") { groupFilter = ""; render(); }
    else if (act === "clearCase") { caseFilter = ""; render(); }
    else if (act === "notes" || act === "groups") { tab = act; groupFilter = ""; render(); }
    else if (act === "copy" && m) {
      const text = el.querySelector("[data-draft]").value;
      if (!text.trim() || noIdentity.test(text)) return toast("Write a draft without personal details first.");
      try { await navigator.clipboard.writeText(text); toast("Draft copied"); }
      catch { toast("Select the draft and copy it manually."); }
    } else if (["starred","read","replied"].includes(act) && m) {
      m[act] = !m[act];
      if (act === "replied" && m.replied) m.read = true;
      render(); await persist();
    } else if (act === "remove" && m) {
      dialog(ctx, "Remove note?", `<p>${esc(m.title)}</p><p>This removes the local note and its draft. Linked cases and board cards remain.</p>`,
        "Remove note", () => { if (notes.includes(m)) notes.splice(notes.indexOf(m),1); render(); return save(); },true);
    }
  };
  render();
}


// A case reference only links records inside this desk. It cannot control an account.
export function users(ctx) {
  const { state, esc, uid, day, save, openPage } = ctx;
  const el = mount(ctx), cases = state.users;
  let selected = jumpToCase || cases.find(c => c.id === ctx.focusId)?.ref, search = "", status = "";
  const requested = jumpToCase;
  jumpToCase = "";
  const linked = ref => state.messages.filter(m => m.ref === ref);
  const current = () => cases.find(u => u.ref === selected);
  function edit(u, prefill) {
    const ref = u?.ref || prefill || ("CASE-" + uid().replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase().padStart(6,"0"));
    dialog(ctx, u ? "Edit case" : "New support case", `
      <p class="muted">${privacy}</p>
      <label>Local reference<input name="ref" required maxlength="15" value="${esc(ref)}" ${u ? "readonly" : ""}></label>
      <small>Use CASE- followed by 4–10 random letters or digits. Enter the same code in Messages to link notes.</small>
      <div class="pp-fields"><label>Issue<select name="kind">${option(esc,kinds,u?.kind)}</select></label>
      <label>Status<select name="status">${option(esc,statuses,u?.status)}</select></label></div>
      ${u ? '<small>Changing issue starts a fresh checklist.</small>' : ""}
      <label>Case summary<textarea rows="5" name="note" maxlength="2000">${esc(u?.note || "")}</textarea></label>`,
      "Save case", data => {
        const ref = reference(data.ref);
        if (!ref || cases.some(c => c !== u && c.ref === ref)) throw Error("Use a unique local case code.");
        const note = checkText(data.note,2000,"Case summary",false);
        if (u) {
          if (u.kind !== data.kind) u.checks = [];
          Object.assign(u,{status:data.status,kind:data.kind,note});
        } else cases.unshift({ id:uid(),ref,note,day:day(),status:data.status,kind:data.kind,checks:[] });
        selected = ref;
        search = status = "";
        render();
        return save();
      });
  }
  function render() {
    const scrollTop = el.querySelector(".pp-list")?.scrollTop || 0;
    const shown = cases.filter(c => (!status || c.status === status) && match([c.ref,c.kind,c.note].join(" "),search));
    if (!shown.some(c => c.ref === selected)) selected = shown[0]?.ref || "";
    const c = current();
    const refs = new Set(cases.map(u => u.ref));
    const unmatched = [...new Set(state.messages.map(m => m.ref).filter(ref => ref && !refs.has(ref)))];
    el.innerHTML = `<div class="between">
      <p class="muted">Pseudonymous support cases · local notes and checklists only</p>
      ${action("add","+ New case","primary")}
    </div>
    ${unmatched.length ? `<div class="row"><span class="muted">Messages without a case</span>
      ${unmatched.map((r,i) => `<button type="button" data-link="${i}">+ ${esc(r)}</button>`).join("")}</div>` : ""}
    ${cases.length ? `<div class="pp-filters">
      <input type="search" data-search aria-label="Search cases" placeholder="Search code, issue or summary" value="${esc(search)}">
      <select data-filter aria-label="Case status">${option(esc,statuses,status,"All statuses")}</select></div>
      ${!c ? '<div class="panel pp-empty">No matching cases. ' + action("clear","Clear filters") + '</div>' :
        `<div class="pp-split"><div class="panel pp-list">
          ${shown.map((u,i) => `<button class="pp-item" type="button" aria-current="${c === u}" data-idx="${i}">
            <small>${esc(u.ref)} · ${esc(u.day)}</small><strong>${esc(u.kind)}</strong>
            <span>${esc(u.status)} · ${u.checks.length}/${guides[u.kind].length} steps</span></button>`).join("")}
          </div>
          <section class="panel pp-detail">
            <div class="between"><h2>${esc(c.ref)}</h2><div class="row">${action("edit","Edit")}${action("remove","Remove","pp-remove")}</div></div>
            <div class="between"><strong>${esc(c.kind)}</strong><label>Status<select data-status>${option(esc,statuses,c.status)}</select></label></div>
            ${c.note ? '<p class="pp-note">' + esc(c.note) + '</p>' : ""}
            <h3>Support checklist</h3>
            ${guides[c.kind].map((step,i) => `<label class="pp-check"><input type="checkbox" data-check="${i}" ${c.checks.includes(i) ? "checked" : ""}>${step}</label>`).join("")}
            <h3>Linked messages</h3>
            ${linked(c.ref).length ? action("linked","Open messages · " + linked(c.ref).length) : '<p class="muted">Add this case code to a note in Messages.</p>'}
          </section></div>`}
    ` : `<section class="panel pp-empty"><h2>Track a support case</h2>
      <p>Use a local code to connect messages and follow up on access, account or sync issues.</p>
      <p class="muted">No account directory, live access or resets.</p></section>`}`;
    const list = el.querySelector(".pp-list");
    if (list) list.scrollTop = scrollTop;
    el.querySelectorAll("[data-idx]").forEach(b => b.onclick = () => { selected = shown[+b.dataset.idx].ref; render(); });
    el.querySelectorAll("[data-link]").forEach(b => b.onclick = () => edit(null,unmatched[+b.dataset.link]));
    el.querySelectorAll("[data-check]").forEach(box => box.onchange = () => {
      const i = +box.dataset.check;
      c.checks = box.checked ? [...c.checks,i] : c.checks.filter(x => x !== i);
      render(); save().catch(() => {});
    });
    const statusField = el.querySelector("[data-status]");
    if (statusField) statusField.onchange = () => {
      c.status = statusField.value; render(); save().catch(() => {});
    };
    const input = el.querySelector("[data-search]");
    if (!input) return;
    input.oninput = () => {
      const at = input.selectionStart;
      search = input.value;
      render();
      const next = el.querySelector("[data-search]");
      next.focus(); next.setSelectionRange(at,at);
    };
    el.querySelector("[data-filter]").onchange = ev => { status = ev.target.value; render(); };
  }
  el.onclick = ev => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    const c = current();
    if (act === "add") edit();
    else if (act === "edit" && c) edit(c);
    else if (act === "clear") { status = search = ""; render(); }
    else if (act === "linked" && c) { jumpToNotes = c.ref; openPage("messages"); }
    else if (act === "remove" && c) {
      dialog(ctx, "Remove case?", `<p>Remove ${esc(c.ref)} and its checklist? The ${linked(c.ref).length} linked notes stay in Messages without this case code.</p>`,
        "Remove case",() => {
          if (!cases.includes(c)) return save();
          linked(c.ref).forEach(m => { m.ref = ""; });
          cases.splice(cases.indexOf(c),1); render(); return save();
        },true);
    }
  };
  render();
  if (requested && !cases.some(u => u.ref === requested)) edit(null,requested);
}
