// Private store analytics. Only ctx.save() persists changes.
const platforms = ["iOS", "Android"];
const statuses = ["Unanswered", "Draft", "Published"];
const files = {
  days: "date,platform,downloads,country",
  ratings: "date,platform,country,rating,count",
  reviews: "id,date,platform,country,rating,title,body,reply,status",
};
const labels = { days: "Downloads", ratings: "Ratings", reviews: "Reviews" };
const fmt = new Intl.NumberFormat("en-US");
const number = value => fmt.format(value);
const region = new Intl.DisplayNames("en", { type: "region" });
const countryName = code => /^[A-Z]{2}$/.test(code) ? region.of(code) : "Unspecified";
const at = date => new Date(date + "T00:00:00Z");
const shift = (date, days) => new Date(+at(date) + days * 86400000).toISOString().slice(0, 10);
const dateLabel = date => at(date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const newest = rows => rows.reduce((max, row) => row.date > max ? row.date : max, "");
const group = row => row.platform + "/" + row.date;
const rowKey = (type, r) => type === "reviews" ? r.id :
  group(r) + "/" + r.country + (type === "ratings" ? "/" + r.rating : "");

// Quoted commas, doubled quotes, embedded line breaks, CRLF and optional BOM.
function readCSV(input) {
  if (input.length > 2_000_000) throw Error("Choose a CSV smaller than 2 MB.");
  const rows = [];
  let row = [], field = "", quoted = false, closed = false;
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i+1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === "," || c === "\n") {
      row.push(field);
      field = ""; closed = false;
      if (c === "\n") {
        if (row.some(value => value.trim())) rows.push(row);
        row = [];
      }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw Error("Check quotes in CSV record " + (rows.length + 1) + ".");
    else field += c;
  }
  if (quoted) throw Error("A quoted field is missing a closing quote.");
  return rows;
}

function validate(type, input, today) {
  const r = { ...input };
  if (!platforms.includes(r.platform)) throw Error("Use iOS or Android.");
  if (!/^\d{4}-\d\d-\d\d$/.test(r.date) || r.date < "2008-01-01" || r.date > today ||
      !Number.isFinite(+at(r.date)) || shift(r.date, 0) !== r.date)
    throw Error("Use a real YYYY-MM-DD date through today.");
  r.country = r.country.trim().toUpperCase();
  if (r.country && !/^[A-Z]{2}$/.test(r.country)) throw Error("Use a two-letter country code or leave it blank.");
  function integer(key, min, max) {
    if (!/^\d+$/.test(String(r[key])) || +r[key] < min || +r[key] > max)
      throw Error(`Use a whole number from ${min} to ${max} for ${key}.`);
    r[key] = +r[key];
  }
  if (type === "days") integer("downloads", 0, 1e9);
  else integer("rating", 1, 5);
  if (type === "ratings") integer("count", 0, 1e9);
  if (type === "reviews") {
    if (!r.id || r.id.length > 250 || /[\x00-\x1f]/.test(r.id)) throw Error("Give each review a unique ID.");
    if (!r.title && !r.body) throw Error("Add a review title or text.");
    if (!statuses.includes(r.status)) throw Error("Use Unanswered, Draft or Published.");
    if (r.status === "Unanswered" && r.reply) throw Error("Set the reply to Draft or Published.");
    if (r.status !== "Unanswered" && !r.reply) throw Error("Add the reply or mark the review Unanswered.");
  }
  return r;
}

export function importPlan(type, text, existing, today) {
  const [header = [], ...rows] = readCSV(text);
  const fields = header.map(v => v.trim());
  if ([...fields].sort().join(",") !== files[type].split(",").sort().join(","))
    throw Error("Use these headers in any order — " + files[type]);
  if (!rows.length) throw Error("Include at least one data row below the header.");
  const keys = new Set(), scopes = new Map();
  const incoming = rows.map((values, index) => {
    try {
      if (values.length !== fields.length) throw Error("Column count differs from the header.");
      const input = Object.fromEntries(fields.map((f,i) => [f, values[i].trim().replace(/^'(?=['=+\-@])/, "")]));
      const r = validate(type, input, today);
      const key = rowKey(type, r);
      if (keys.has(key)) throw Error("Duplicate record in this file. Combine counts or use unique review IDs.");
      keys.add(key);
      if (type !== "reviews") {
        const key = group(r);
        if (scopes.has(key) && scopes.get(key) !== !!r.country)
          throw Error("Use either a total or countries for the same platform and date.");
        scopes.set(key, !!r.country);
      }
      return r;
    } catch (e) { throw Error(`Record ${index + 2} — ${e.message}`); }
  });
  const keep = existing.filter(r => type === "reviews" ? !keys.has(r.id) : !scopes.has(group(r)));
  return { next: [...keep, ...incoming], imported: incoming.length, replaced: existing.length - keep.length };
}

export function exportCSV(type, rows) {
  function cell(value) {
    const s = String(value ?? "");
    // Guard formula-like text if exported review fields are opened in a spreadsheet.
    const safe = /^\s*[=+\-@']/.test(s) ? "'" + s : s;
    return '"' + safe.replaceAll('"', '""') + '"';
  }
  const fields = files[type].split(",");
  return [files[type], ...rows.map(row => fields.map(f => cell(row[f])).join(","))].join("\r\n") + "\r\n";
}

function ratingMean(rows) {
  const count = rows.reduce((sum,r) => sum + r.count, 0);
  const total = rows.reduce((sum,r) => sum + r.rating * r.count, 0);
  return { count, mean: count ? (total / count).toFixed(2) : null };
}

export function report(state, platform, range, today, countryRange = 30) {
  const stores = platform ? [platform] : platforms;
  const matches = r => stores.includes(r.platform);
  // A restored backup can predate CSV validation. A store total takes
  // precedence over its country rows. Keep the last copy of any duplicate.
  const selected = state.days.filter(matches);
  const globalDays = new Set(selected.filter(r => !r.country).map(group));
  const byKey = new Map();
  for (const r of selected) {
    if (r.country && globalDays.has(group(r))) continue;
    byKey.set(rowKey("days", r), r);
  }
  const rows = [...byKey.values()];
  const end = newest(rows);
  const first = rows.reduce((min,r) => r.date < min ? r.date : min, end);
  const start = end && range ? shift(end, 1 - range) : first;
  const countryStart = end && countryRange ? shift(end, 1 - countryRange) : first;
  const totals = new Map(), nations = new Map();
  let sum = 0, countryTotal = 0, aggregate = 0;
  const nation = code => {
    if (!nations.has(code)) nations.set(code, { code, downloads: null, ratings: [] });
    return nations.get(code);
  };
  for (const r of rows) {
    if (!totals.has(r.date)) totals.set(r.date, {});
    const entry = totals.get(r.date);
    entry[r.platform] = (entry[r.platform] ?? 0) + r.downloads;
    if (r.date >= start) sum += r.downloads;
    if (r.date < countryStart) continue;
    countryTotal += r.downloads;
    if (r.country) {
      const item = nation(r.country);
      item.downloads = (item.downloads ?? 0) + r.downloads;
    } else aggregate += r.downloads;
  }
  const points = [];
  const complete = entry => stores.every(store => entry[store] != null);
  for (let date = start; date && date <= end; date = shift(date, 1)) {
    const entry = totals.get(date) || {};
    points.push({ date, entry, complete: complete(entry), sum: Object.values(entry).reduce((s,n) => s+n, 0) });
  }
  const cutoff = end && end === today ? shift(today, -1) : end;
  function week(offset) {
    let value = 0;
    if (!cutoff) return null;
    for (let i = offset; i < offset + 7; i++) {
      const entry = totals.get(shift(cutoff, -i));
      if (!entry || !complete(entry)) return null;
      value += stores.reduce((sum, store) => sum + entry[store], 0);
    }
    return value;
  }
  const ratings = state.ratings.filter(matches);
  const latest = new Map(stores.map(store => [store, newest(ratings.filter(r => r.platform === store))]));
  const current = currentRatings(ratings, stores);
  for (const r of current) if (r.country) nation(r.country).ratings.push(r);
  const countries = Array.from(nations.values(), r => ({ ...r, ...ratingMean(r.ratings) }))
    .sort((a,b) => (b.downloads ?? -1) - (a.downloads ?? -1) || b.count - a.count || a.code.localeCompare(b.code));
  return { stores, first, start, end, sum, countryStart, countryTotal, aggregate, points, countries, cutoff,
    total: rows.reduce((sum,r) => sum + r.downloads, 0), skipped: selected.length - rows.length,
    recent: week(0), previous: week(7), latest, ...ratingMean(current) };
}

// Rating buckets are snapshots. Each country can be refreshed independently.
// An all-country snapshot supersedes older country snapshots for that store.
function currentRatings(ratings, stores) {
  return stores.flatMap(platform => {
    const rows = ratings.filter(r => r.platform === platform);
    const lastTotal = newest(rows.filter(r => !r.country));
    if (lastTotal && lastTotal === newest(rows)) return rows.filter(r => !r.country && r.date === lastTotal);
    const byCountry = new Map();
    for (const r of rows) {
      if (r.country && r.date > lastTotal && (byCountry.get(r.country) ?? "") < r.date) byCountry.set(r.country, r.date);
    }
    return rows.filter(r => byCountry.get(r.country) === r.date);
  });
}

export function analytics(ctx) {
  const { root, state, save, toast, esc, uid, day } = ctx;
  let platform = "", range = 30, countryRange = 30;
  let country = "", rating = "", unanswered = false, query = "";
  let reviewLimit = 12;
  const shell = document.createElement("div");
  shell.className = "da stack";
  root.replaceChildren(shell);
  const find = selector => shell.querySelector(selector);
  const options = (items, selected) => items.map(item => {
    const [value, text] = Array.isArray(item) ? item : [item, item];
    return `<option value="${esc(String(value))}" ${String(value) === String(selected) ? "selected" : ""}>${esc(String(text))}</option>`;
  }).join("");
  const segments = (label, name, items, selected) => `<div class="da-tabs" role="group" aria-label="${label}">
    ${items.map(([value, label]) => `<button type="button" data-${name}="${value}" aria-pressed="${value === selected}">${label}</button>`).join("")}</div>`;
  const metric = (label, value, sub) => `<div class="panel da-metric"><span class="muted">${label}</span><strong>${value}</strong><small>${sub}</small></div>`;
  const ratingText = r => r.count ? `${r.mean} ★ <small>· ${number(r.count)}</small>` : "—";
  function show() {
    const current=ctx.readFeed();
    const data = report(current, platform, range, day(), countryRange);
    const { start, end, cutoff, recent, previous, points, countries, stores } = data;
    const compare = recent != null && previous != null;
    const delta = compare ? recent - previous : 0;
    const change = compare ? `${delta > 0 ? "+" : ""}${number(delta)}${previous ? ` (${(delta / previous * 100).toFixed(1)}%)` : ""} vs prior 7 days` : "Needs 14 complete days";
    const covered = points.filter(p => p.complete).length;
    const dates = end ? `${esc(start)} – ${esc(end)}` : "Awaiting download records";
    const through = stores.map(store => {
      const date = newest(current.days.filter(r => r.platform === store));
      return `${store} ${date ? "through " + esc(date) : "· no downloads imported"}`;
    }).join(" &nbsp;·&nbsp; ");
    const ratingDates = [...data.latest.entries()].filter(([,d]) => d).map(([s,d]) => s + " " + esc(d)).join(" · ");
    shell.innerHTML = `
      <div class="between">
        ${segments("Filter all analytics by platform", "store", [["", "All platforms"], ...platforms.map(s => [s,s])], platform)}
        <div class="row">
          <a class="btn" rel="noreferrer" target="_blank" href="https://appstoreconnect.apple.com/apps/6786930042">App Store Connect ↗</a>
          <a class="btn" rel="noreferrer" target="_blank" href="https://play.google.com/console/">Play Console ↗</a>
          <button type="button" data-csv>Import / export CSV</button>
        </div>
      </div>
      <div class="da-kpis">
        ${metric(range ? "Reported downloads" : "All-time downloads", end ? number(data.sum) : "—", dates + (end && range ? "<br>All time · " + number(data.total) + " reported" : ""))}
        ${metric("Last 7 days", recent != null ? number(recent) : "—", cutoff ? `${change}<br>${dateLabel(shift(cutoff,-6))} – ${dateLabel(cutoff)}, ending ${cutoff.slice(0,4)}` : "Awaiting complete weeks")}
        ${metric("Store rating", data.mean ? data.mean + " ★" : "—", ratingDates ? `${number(data.count)} ratings · latest snapshots<br>${ratingDates}` : "Add store rating counts")}
      </div>
      <section class="panel stack">
        <div class="between"><h2>Daily downloads</h2>
          ${segments("Download date range", "range", [[30, "30 days"], [90, "90 days"], [0, "All time"]], range)}
        </div>
        ${data.skipped ? `<small role="status">Excluded ${number(data.skipped)} overlapping rows. Store totals take precedence over country rows for the same date.</small>` : ""}
        ${end ? `<div class="between"><div class="row da-legend">${stores.map(s => `<span><i class="da-${s}"></i>${s}</span>`).join("")}
          <span><i class="da-gap"></i>Incomplete</span></div>
          <span class="muted">${covered} of ${points.length} days complete</span></div>
          <div class="da-graph"></div>
          <div class="between"><small>${through}</small><small>Hover, tap or use arrow keys for daily counts.</small></div>`
          : `<div class="da-empty"><strong>Bring in your first daily report</strong>
          <p>Import download counts by store and date. Include zero days to compare full weeks.</p>
          <button type="button" class="primary" data-csv>Import downloads</button></div>`}
      </section>
      <section class="panel stack">
        <div class="between"><h2>Countries</h2>
          <div class="row">
            ${segments("Country download date range", "country-range", [[7, "7 days"], [30, "30 days"], [0, "All time"]], countryRange)}
            <button type="button" data-rate>Add ratings</button>
          </div>
        </div>
        ${end ? `<div class="between"><small>${esc(data.countryStart)} – ${esc(end)}</small>
          <span><strong>${number(data.countryTotal - data.aggregate)}</strong> ranked · ${number(data.countryTotal)} reported downloads</span></div>` : ""}
        ${countries.length ? `<div class="da-table"><table><thead><tr><th>Country</th><th>Downloads</th><th>Latest rating · count</th></tr></thead>
          <tbody>${countries.map(c => `<tr><td>${esc(countryName(c.code))} <small>${esc(c.code)}</small></td>
          <td>${c.downloads == null ? "—" : number(c.downloads)}</td><td>${ratingText(c)}</td></tr>`).join("")}</tbody></table></div>`
          : `<small>Country rankings appear when you import country codes or add regional ratings.</small>`}
        ${countries.length || data.aggregate ? `<small>${data.aggregate ? `${number(data.aggregate)} downloads have no country breakdown. ` : ""}The date range filters downloads only. Ratings use the latest snapshot per country and store, weighted by count.</small>` : ""}
      </section>
      <section class="panel stack">
        <div class="between"><h2>Reviews <small data-count></small></h2><button type="button" class="primary" data-new>Add review</button></div>
        <div class="da-filters">
          <input type="search" aria-label="Search reviews and replies" placeholder="Search reviews and replies" value="${esc(query)}">
          <select aria-label="Review country" data-country>${options([["","All countries"], ...[...new Set(state.reviews.map(r => r.country).filter(Boolean))].sort().map(c => [c, countryName(c)]), ["_","Unspecified"]],country)}</select>
          <select aria-label="Review rating" data-score>${options([["","All ratings"], ...[5,4,3,2,1].map(n => [n, n+" ★"])], rating)}</select>
          <label class="da-check"><input type="checkbox" ${unanswered ? "checked" : ""}> Unanswered</label>
        </div>
        <div data-reviews></div>
        <small>Replies stay here. Post in the store console, then mark the saved reply as published.</small>
      </section>`;
    shell.querySelectorAll("[data-store]").forEach(button => button.onclick = () => {
      platform = button.dataset.store; reviewLimit = 12; show();
    });
    shell.querySelectorAll("[data-range]").forEach(button => button.onclick = () => { range = +button.dataset.range; show(); });
    shell.querySelectorAll("[data-country-range]").forEach(button => button.onclick = () => {
      countryRange = +button.dataset.countryRange;
      show();
      find('[data-country-range][aria-pressed="true"]').focus({ preventScroll: true });
    });
    shell.querySelectorAll("[data-csv]").forEach(button => button.onclick = csvDialog);
    find("[data-new]").onclick = () => reviewDialog();
    find("[data-rate]").onclick = ratingDialog;
    find('input[type="search"]').oninput = e => { query = e.target.value; renderReviews(true); };
    find("[data-country]").onchange = e => { country = e.target.value; renderReviews(true); };
    find("[data-score]").onchange = e => { rating = e.target.value; renderReviews(true); };
    find('input[type="checkbox"]').onchange = e => { unanswered = e.target.checked; renderReviews(true); };
    if (end) chart(points, stores);
    renderReviews();
  }

  function chart(points, stores) {
    const target = find(".da-graph");
    const high = points.reduce((max,p) => Math.max(max, p.sum), 0);
    const peak = Math.max(1, high);
    const description = p => `${p.date} · ${stores.map(s => s + " " + (p.entry[s] == null ? "missing" : number(p.entry[s]))).join(" · ")}`;
    target.innerHTML = `<div class="between"><small>Peak reported · ${number(high)}</small><output></output></div>
      <div class="da-scroll"><div class="da-plot" role="group" aria-label="Downloads by day">
        ${points.map((p,i) => `<button type="button" class="da-bar ${p.complete ? "" : "da-gap"}" data-i="${i}" aria-label="${esc(description(p))}" tabindex="${i === points.length-1 ? 0 : -1}">
          ${stores.map(s => p.entry[s] ? `<i class="da-${s}" style="height:${p.entry[s] / peak * 100}%"></i>` : "").join("")}
          ${p.sum === 0 && Object.keys(p.entry).length ? '<i class="da-zero"></i>' : ""}
        </button>`).join("")}
      </div></div>
      <div class="between"><small></small><small></small></div>`;
    const track = target.querySelector(".da-scroll");
    const plot = track.firstElementChild;
    plot.style.minWidth = points.length * 7 + "px";
    const bars = plot.children;
    const focus = (bar, move) => {
      if (!bar) return;
      const old = plot.querySelector('[tabindex="0"]');
      if (old) old.tabIndex = -1;
      bar.tabIndex = 0;
      target.querySelector("output").textContent = description(points[+bar.dataset.i]);
      if (move) bar.focus();
    };
    const labels = () => {
      const width = plot.offsetWidth / points.length || 1;
      const lo = Math.max(0, Math.floor(track.scrollLeft / width));
      const hi = Math.min(points.length-1, Math.ceil((track.scrollLeft + track.clientWidth) / width)-1);
      target.lastElementChild.firstElementChild.textContent = points[lo]?.date || "";
      target.lastElementChild.lastElementChild.textContent = points[hi]?.date || "";
    };
    track.scrollLeft = track.scrollWidth;
    track.onscroll = labels;
    labels();
    focus(bars[bars.length-1]);
    plot.onpointerover = plot.onfocusin = e => focus(e.target.closest("button"));
    plot.onkeydown = e => {
      if (!["ArrowRight","ArrowLeft","End","Home"].includes(e.key)) return;
      e.preventDefault();
      const i = +e.target.dataset.i;
      const next = { ArrowRight: i+1, ArrowLeft: i-1, End: bars.length-1, Home: 0 };
      focus(bars[next[e.key]], true);
    };
  }

  function renderReviews(reset) {
    if (reset) reviewLimit = 12;
    const filtered = state.reviews.filter(r =>
      (!platform || r.platform === platform) && (!country || (r.country || "_") === country) &&
      (!rating || r.rating === +rating) && (!unanswered || r.status === "Unanswered") &&
      [r.title,r.body,r.reply].join(" ").toLowerCase().includes(query.trim().toLowerCase())
    ).sort((a,b) => b.date.localeCompare(a.date));
    find("[data-count]").textContent = number(filtered.length);
    const list = find("[data-reviews]");
    list.innerHTML = filtered.slice(0,reviewLimit).map((r,i) => `<article class="da-review">
      <div class="between"><div class="row"><strong>${esc(String(r.rating))} ★</strong>
        <small>${esc(r.platform)} · ${esc(r.country || "—")} · ${esc(r.date)}</small><span class="badge">${esc(r.status)}</span></div>
        <button type="button" data-edit="${i}">${r.reply ? "Edit review & reply" : "Draft reply"}</button></div>
      ${r.title ? `<h3>${esc(r.title)}</h3>` : ""}${r.body ? `<p>${esc(r.body)}</p>` : ""}
      ${r.reply ? `<blockquote>${esc(r.reply)}</blockquote>` : ""}
    </article>`).join("") || `<p class="muted">${state.reviews.length ? "No reviews match these filters." : "Add a review or import a CSV to start drafting replies."}</p>`;
    list.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => reviewDialog(filtered[+b.dataset.edit]));
    if (filtered.length > reviewLimit) {
      const button = document.createElement("button");
      button.textContent = "Show more"; button.type = "button";
      button.onclick = () => { reviewLimit += 12; renderReviews(); };
      list.append(button);
    }
  }

  function dialog(title, body, submitText) {
    const box = document.createElement("dialog");
    box.className = "da-dialog";
    box.setAttribute("aria-label", title);
    box.innerHTML = `<form class="stack">
      <div class="between"><h2>${title}</h2><button type="button" aria-label="Close" data-close>×</button></div>
      ${body}
      <p class="da-error" role="alert" hidden></p>
      <div class="row da-actions"><button type="button" data-close>Cancel</button>
        <button class="primary" type="submit">${submitText}</button></div>
      </form>`;
    shell.append(box);
    const form = box.querySelector("form");
    box.querySelectorAll("[data-close]").forEach(b => b.onclick = () => box.close());
    box.onclose = () => box.remove();
    box.showModal();
    const error = message => {
      const node = box.querySelector(".da-error");
      node.textContent = message;
      node.hidden = !message;
    };
    const commit = async (type, rows) => {
      const controls = Array.from(form.elements).filter(node => !node.disabled && "disabled" in node);
      controls.forEach(node => node.disabled = true);
      box.oncancel = event => event.preventDefault();
      state[type] = rows;
      try { await save(); }
      catch {
        // The shell offers a recovery export of the unsaved workspace.
        // Keep the pending data in that export if persistence failed.
        controls.forEach(node => node.disabled = false);
        box.oncancel = null;
        error("Couldn’t save these changes. Try again.");
        return;
      }
      box.close();
      show();
      toast(labels[type] + " saved.");
    };
    return { form, error, commit };
  }

  function commonFields(row = {}) {
    return `<div class="da-fields">
      <label>Date<input type="date" name="date" min="2008-01-01" max="${day()}" value="${esc(row.date || day())}" required></label>
      <label>Platform<select name="platform">${options(platforms, row.platform || platform || "iOS")}</select></label>
      <label>Country<input name="country" placeholder="US" maxlength="2" pattern="[A-Za-z]{2}" value="${esc(row.country || "")}"></label>
    </div>`;
  }

  function reviewDialog(row) {
    const { form, error, commit } = dialog(row ? "Review & reply" : "Add a review", `
      ${commonFields(row)}
      <div class="da-fields da-title">
        <label>Rating<select name="rating">${options([["","Choose"], ...[5,4,3,2,1].map(n => [n,n+" ★"])],row?.rating ?? "")}</select></label>
        <label>Title<input name="title" value="${esc(row?.title || "")}"></label>
      </div>
      <label>Review<textarea name="body" rows="4">${esc(row?.body || "")}</textarea></label>
      <label>Reply draft<textarea name="reply" rows="4">${esc(row?.reply || "")}</textarea></label>
      <label class="da-check"><input name="published" type="checkbox" ${row?.status === "Published" ? "checked" : ""}> I already posted this reply in the store console</label>
      <small>Saved only in this dashboard. Reviews are separate from the store rating totals.</small>`, "Save");
    form.elements.reply.oninput = () => { form.elements.published.checked = false; };
    form.onsubmit = e => {
      e.preventDefault();
      try {
        const { published, ...input } = Object.fromEntries(Array.from(new FormData(form), ([k,v]) => [k,v.trim()]));
        const value = validate("reviews", { ...input, id: row?.id || uid(),
          status: published ? "Published" : input.reply ? "Draft" : "Unanswered" }, day());
        const next = row ? state.reviews.map(r => r.id === row.id ? value : r) : [...state.reviews,value];
        void commit("reviews", next);
      } catch (e) { error(e.message); }
    };
  }

  function ratingDialog() {
    const { form, error, commit } = dialog("Store rating snapshot", `
      ${commonFields()}
      <small>Use total counts at the end of the selected date. Leave country blank for a store-wide total. A newer snapshot replaces the older one in the dashboard.</small>
      <div class="da-stars">${[5,4,3,2,1].map(n => `<label>${n} ★<input type="number" name="star${n}" min="0" max="1000000000" step="1" required></label>`).join("")}</div>
      <small data-existing></small>`, "Save snapshot");
    const snapshot = () => {
      const { platform, date, country } = form.elements;
      return { platform: platform.value, date: date.value, country: country.value.trim().toUpperCase() };
    };
    function refresh() {
      const row = snapshot();
      const same = state.ratings.filter(r => group(r) === group(row));
      const records = same.filter(r => r.country === row.country);
      for (let n = 1; n <= 5; n++) {
        form.elements["star"+n].value = records.find(r => r.rating === n)?.count ?? "";
      }
      const conflict = same.some(r => !!r.country !== !!row.country);
      const note = form.querySelector("[data-existing]");
      note.textContent = conflict ? "This date already uses a different breakdown. Choose another date or replace the full day by CSV." :
        records.length ? "Saving replaces this existing snapshot. Enter 0 for empty star levels." : "Enter 0 for empty star levels.";
      form.querySelector('[type="submit"]').disabled = conflict;
    }
    form.querySelector(".da-fields").onchange = refresh;
    refresh();
    form.onsubmit = e => {
      e.preventDefault();
      try {
        const row = snapshot();
        const same = r => group(r) === group(row);
        if (state.ratings.some(r => same(r) && !!r.country !== !!row.country)) throw Error("Choose one breakdown per platform and date.");
        const incoming = [1,2,3,4,5].map(rating => validate("ratings", {
          ...row, rating, count: form.elements["star"+rating].value,
        }, day()));
        const other = state.ratings.filter(r => !same(r) || r.country !== row.country);
        void commit("ratings", [...other,...incoming]);
      } catch (e) { error(e.message); }
    };
  }

  function csvDialog() {
    const { form, error, commit } = dialog("Import / export CSV", `
      <div class="between">
        <label>Data<select name="dataset">${options(Object.entries(labels), "days")}</select></label>
        <button type="button" data-export>Export all</button>
      </div>
      <small>Export includes all platforms and dates, regardless of filters.</small>
      <div><strong>Example format</strong><pre></pre><small data-help></small></div>
      <label>Upload CSV<input type="file" name="file" accept=".csv,text/csv"></label>
      <label>Or paste CSV with header<textarea name="csv" rows="5" spellcheck="false"></textarea></label>
      <small data-summary aria-live="polite"></small>`, "Preview import");
    const { dataset, file, csv } = form.elements;
    const summary = form.querySelector("[data-summary]");
    const submit = form.querySelector('[type="submit"]');
    const examples = {
      days: "2026-01-15,iOS,12,US",
      ratings: "2026-01-15,iOS,US,5,12",
      reviews: "review-1,2026-01-15,iOS,US,5,Title,Review text,,Unanswered",
    };
    const hints = {
      days: "Use iOS or Android. Leave country blank for a store total. Include explicit zero days. Each imported date and platform replaces its entire breakdown.",
      ratings: "Use one row per star level and country. Counts are snapshots. Omitted stars count as zero. Each imported date and platform replaces its entire breakdown.",
      reviews: "Use a stable ID per review. Matching IDs replace the entire review, including any local draft. Status must be Unanswered, Draft or Published.",
    };
    let preview = null;
    function reset() {
      preview = null;
      summary.textContent = "";
      submit.textContent = "Preview import";
      error("");
    }
    function change() {
      reset();
      csv.value = ""; file.value = "";
      const type = dataset.value;
      form.querySelector("pre").textContent = files[type] + "\n" + examples[type];
      form.querySelector("[data-help]").textContent = hints[type];
      form.querySelector("[data-export]").textContent = "Export all (" + number(ctx.readFeed()[type].length) + ")";
    }
    dataset.onchange = change;
    change();
    csv.oninput = () => { file.value = ""; reset(); };
    file.onchange = async () => {
      reset();
      csv.value = "";
      const selected = file.files[0];
      if (!selected) return;
      if (selected.size > 2_000_000) return error("Choose a CSV smaller than 2 MB.");
      try {
        const text = await selected.text();
        if (file.files[0] === selected) { csv.value = text; reset(); }
      } catch { error("Couldn’t read this file."); }
    };
    form.querySelector("[data-export]").onclick = () => {
      const type = dataset.value;
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob([exportCSV(type,ctx.readFeed()[type])], { type: "text/csv;charset=utf-8" }));
      link.href = url;
      link.download = `phonepact-${type}-${day()}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    };
    form.onsubmit = e => {
      e.preventDefault();
      const type = dataset.value;
      if (preview) return void commit(type, preview.next);
      try {
        preview = importPlan(type, csv.value, state[type], day());
        error("");
        summary.textContent = `Import ${number(preview.imported)} rows. Replace ${number(preview.replaced)} existing rows. ${number(preview.next.length)} rows will remain.`;
        submit.textContent = preview.replaced ? "Replace & import" : "Confirm import";
      } catch (e) { error(e.message); }
    };
  }
  root.refreshReports=show;
  show();
  const focused = ctx.focusId && state.reviews.find(r => r.id === ctx.focusId);
  if (focused) reviewDialog(focused);
}
