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
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dateLabel = date => monthDay.format(at(date));
const dateSpan = (a,b) => a === b ? dateLabel(b) + ", " + b.slice(0,4) :
  dateLabel(a) + (a.slice(0,4) !== b.slice(0,4) ? ", " + a.slice(0,4) : "") + " – " + dateLabel(b) + ", " + b.slice(0,4);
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
  const ratingSources = [...new Set(current.filter(r => r.count).map(r => r.platform + (r.country ? " · " + r.country : "")))];
  const through = new Map(stores.map(s => [s, newest(rows.filter(r => r.platform === s))]));
  for (const r of current) if (r.country) nation(r.country).ratings.push(r);
  const countries = Array.from(nations.values(), r => ({ ...r, ...ratingMean(r.ratings) }))
    .sort((a,b) => (b.downloads ?? -1) - (a.downloads ?? -1) || b.count - a.count || a.code.localeCompare(b.code));
  return { stores, first, start, end, sum, countryStart, countryTotal, aggregate, points, countries, cutoff,
    total: rows.reduce((sum,r) => sum + r.downloads, 0), skipped: selected.length - rows.length,
    recent: week(0), previous: week(7), latest, through, ratingSources, ...ratingMean(current) };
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

// Always anchor daily counts at zero. Tiny series get integer ticks, large
// series use rounded steps. Missing observations cannot become a peak.
export function dailyAxis(points) {
  let peak = null, complete = 0;
  for (const point of points) {
    if (point.complete) complete++;
    if (Object.keys(point.entry).length && (!peak || point.sum > peak.sum)) peak = point;
  }
  const high = peak?.sum || 0;
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, high / 4))));
  const step = Math.ceil(Math.max(1, high / 4) / unit) * unit;
  const lines = Math.max(1, Math.ceil(high / step));
  return { peak, complete, max: lines * step, ticks: Array.from({ length: lines + 1 }, (_,i) => (lines - i) * step) };
}

export function dayDetails(point, stores) {
  const parts = stores.map(s => s + " " + (point.entry[s] == null ? "missing" : number(point.entry[s])));
  const total = stores.length > 1 && Object.keys(point.entry).length ? " · " + number(point.sum) + " reported" : "";
  return dateSpan(point.date,point.date) + total + " · " + parts.join(" · ");
}

export function analytics(ctx) {
  const { root, state, save, toast, esc, uid, day } = ctx;
  let platform = "", range = 30, countryRange = 30;
  let country = "", rating = "", unanswered = false, query = "";
  let reviewLimit = 12, allCountries = false, selectedDate = "";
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
  const metric = (label, value, sub) => `<div class="da-metric"><span>${label}</span><strong>${value}</strong><small>${sub}</small></div>`;
  const ratingText = r => r.count ? `${r.mean} ★ <small>· ${number(r.count)}</small>` : "—";
  function show() {
    const current=ctx.readFeed();
    const data = report(current, platform, range, day(), countryRange);
    const { start, end, cutoff, recent, previous, points, countries, stores } = data;
    const axis = dailyAxis(points);
    const reviews = state.reviews.filter(r => !platform || platform === r.platform);
    const open = reviews.filter(r => r.status === "Unanswered").length;
    const ratingDates = [...data.latest].filter(([,d]) => d).map(([s,d]) => s + " " + esc(d)).join(" · ");
    const ratingSource = data.ratingSources.length === 1 ? " · " + esc(data.ratingSources[0]) : "";
    const shortDate = date => date.slice(0,4) === day().slice(0,4) ? dateLabel(date) : dateSpan(date,date);
    let weekNote = recent == null ? "Needs 7 complete days" : "Prior week incomplete";
    if (recent != null && previous != null) {
      const delta = recent - previous;
      const direction = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
      const amount = previous ? (delta / previous * 100).toFixed(1) + "%" : number(delta);
      weekNote = `<span class="da-${direction}">${delta > 0 ? "+" : ""}${amount}</span> vs prior 7 days`;
    }
    const visible = allCountries ? countries : countries.slice(0,5);
    const through = [...data.through].map(([s,date]) =>
      `<span><i class="da-${s}"></i>${s} <small>${date ? "through " + shortDate(date) : "not reported"}</small></span>`).join("");
    shell.innerHTML = `
      <div class="between da-toolbar">
        ${segments("Filter all analytics by platform", "store", [["", "All platforms"], ...platforms.map(s => [s,s])], platform)}
        <div class="row da-tools">
          <a rel="noreferrer" target="_blank" href="https://appstoreconnect.apple.com/apps/6786930042">App Store Connect ↗</a>
          <a rel="noreferrer" target="_blank" href="https://play.google.com/console/">Play Console ↗</a>
          <button type="button" data-csv>Import / export CSV</button>
        </div>
      </div>
      <section class="panel da-overview" aria-label="Store performance">
        <div class="da-kpis">
          ${metric("All reported downloads", end ? number(data.total) : "—", end ? dateSpan(data.first, end) : "No download data")}
          ${metric("Last 7 days", recent != null ? number(recent) : "—",
            weekNote + (cutoff ? `<br>${dateSpan(shift(cutoff,-6),cutoff)}` : ""))}
          ${metric("Store rating", data.mean ? data.mean + ' <span class="da-star">★</span>' : "—",
            data.mean ? `${number(data.count)} ${data.count === 1 ? "rating" : "ratings"}${ratingSource}<br>${ratingDates}` : "No ratings reported")}
          ${metric("Saved reviews", reviews.length ? number(reviews.length) : "—",
            reviews.length ? `${number(open)} unanswered` : "No reviews saved")}
        </div>
        <div class="da-trend">
          <div class="between da-header">
            <div><h2>Daily downloads</h2>
              ${end ? `<small><b>${number(data.sum)}</b> reported · ${dateSpan(start,end)}</small>` : ""}
            </div>
            ${segments("Download date range", "range", [[30, "30 days"], [90, "90 days"], [0, "All time"]], range)}
          </div>
          ${end ? `<div class="between da-context">
            <div class="row da-legend">${through}${axis.complete < points.length ? '<span><i class="da-gap"></i>Incomplete</span>' : ""}</div>
            ${axis.peak ? `<small>Peak reported <b>${number(axis.peak.sum)}</b> · ${shortDate(axis.peak.date)}</small>` : ""}
          </div>
          <div class="da-graph"></div>
          <div class="between da-foot"><small>${number(axis.complete)} of ${number(points.length)} days complete</small>
            <small>${stores.map(s => s === "iOS" ? "iOS first downloads" : "Android device installs").join(" · ")}</small></div>`
          : `<div class="da-empty"><strong>No download reports${platform ? " for " + platform : ""} yet</strong>
          <p>Import daily store counts, including zeroes, to compare full weeks.</p>
          <button type="button" class="primary" data-csv>Import downloads</button></div>`}
          ${data.skipped ? `<small role="status">Excluded ${number(data.skipped)} overlapping rows. Store totals take precedence over country rows for the same date.</small>` : ""}
        </div>
      </section>
      <section class="panel stack da-section">
        <div class="between da-header"><h2>Countries</h2>
          <div class="row">
            ${segments("Country download date range", "country-range", [[7, "7 days"], [30, "30 days"], [0, "All time"]], countryRange)}
            <button type="button" data-rate>Add ratings</button>
          </div>
        </div>
        ${end ? `<small>${dateSpan(data.countryStart,end)} · <b>${number(data.countryTotal - data.aggregate)}</b> of ${number(data.countryTotal)} downloads by country</small>` : ""}
        ${countries.length ? `<div class="da-table"><table><thead><tr><th>Country</th><th>Downloads</th><th>Rating · count</th></tr></thead>
          <tbody>${visible.map(c => `<tr><td>${esc(countryName(c.code))} <small>${esc(c.code)}</small></td>
          <td>${c.downloads == null ? "—" : `<div class="da-distribution"><span aria-hidden="true"><i style="width:${c.downloads / Math.max(1,countries[0].downloads) * 100}%"></i></span>${number(c.downloads)}</div>`}</td>
          <td>${ratingText(c)}</td></tr>`).join("")}</tbody></table></div>`
          : `<small>Include country codes in a report or add regional ratings to see rankings.</small>`}
        ${countries.length || data.aggregate ? `<div class="between"><small>${data.aggregate ? `${number(data.aggregate)} downloads have no country breakdown. ` : ""}Ratings use the latest counts for each store and country.</small>
          ${countries.length > 5 ? `<button type="button" data-expand aria-expanded="${allCountries}">${allCountries ? "Show top 5" : "Show all " + number(countries.length)}</button>` : ""}</div>` : ""}
      </section>
      <section class="panel stack da-section">
        <div class="between da-header"><h2>Reviews <small data-count></small></h2><button type="button" class="primary" data-new>Add review</button></div>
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
      platform = button.dataset.store;
      reviewLimit = 12;
      selectedDate = "";
      show();
      find('[data-store][aria-pressed="true"]').focus({ preventScroll: true });
    });
    shell.querySelectorAll("[data-range]").forEach(button => button.onclick = () => {
      range = +button.dataset.range;
      show();
      find('[data-range][aria-pressed="true"]').focus({ preventScroll: true });
    });
    shell.querySelectorAll("[data-country-range]").forEach(button => button.onclick = () => {
      countryRange = +button.dataset.countryRange;
      show();
      find('[data-country-range][aria-pressed="true"]').focus({ preventScroll: true });
    });
    const expand = find("[data-expand]");
    if (expand) expand.onclick = () => {
      allCountries = !allCountries;
      show();
      find("[data-expand]")?.focus({ preventScroll: true });
    };
    shell.querySelectorAll("[data-csv]").forEach(button => button.onclick = csvDialog);
    find("[data-new]").onclick = () => reviewDialog();
    find("[data-rate]").onclick = ratingDialog;
    find('input[type="search"]').oninput = e => { query = e.target.value; renderReviews(true); };
    find("[data-country]").onchange = e => { country = e.target.value; renderReviews(true); };
    find("[data-score]").onchange = e => { rating = e.target.value; renderReviews(true); };
    find('input[type="checkbox"]').onchange = e => { unanswered = e.target.checked; renderReviews(true); };
    if (end) chart(points, stores, axis);
    renderReviews();
  }

  function chart(points, stores, axis) {
    const target = find(".da-graph");
    const selected = points.findIndex(p => p.date === selectedDate);
    const initial = selected < 0 ? points.length - 1 : selected;
    target.innerHTML = `<div class="da-chart">
      <div class="da-scale" aria-hidden="true">${axis.ticks.map(n => `<span>${number(n)}</span>`).join("")}</div>
      <div class="da-scroll">
        <div class="da-plot" role="group" aria-label="Downloads by day. Use left and right arrows, Home or End.">
          <div class="da-grid" aria-hidden="true">${axis.ticks.map(() => "<i></i>").join("")}</div>
          ${points.map((p,i) => `<button type="button" class="da-bar ${p.complete ? "" : "is-missing"}" data-i="${i}" aria-label="${esc(dayDetails(p, stores))}" tabindex="-1">
            ${stores.map(s => p.entry[s] ? `<i class="da-${s}" style="height:${p.entry[s] / axis.max * 100}%"></i>` : "").join("")}
            ${p.sum === 0 && Object.keys(p.entry).length ? '<i class="da-zero"></i>' : ""}
          </button>`).join("")}
        </div>
      </div>
      <div class="da-dates" aria-hidden="true"></div>
    </div>
    <div class="da-selection">
      <output aria-live="polite" aria-atomic="true"></output>
      <div class="row"><small>Tap or use arrow keys</small>
        <button type="button" aria-label="Previous day" data-step="-1">‹</button>
        <button type="button" aria-label="Next day" data-step="1">›</button>
      </div>
    </div>`;
    const track = target.querySelector(".da-scroll");
    const plot = track.firstElementChild;
    const dates = target.querySelector(".da-dates");
    const bars = plot.querySelectorAll("[data-i]");
    const [prev,next] = target.querySelectorAll("[data-step]");
    // Keep a readable minimum column width on long timelines. The dedicated
    // step buttons also let touch and keyboard users select a precise day.
    plot.style.minWidth = points.length * 9 + "px";
    const labels = () => {
      const width = plot.offsetWidth / points.length || 1;
      const lo = Math.max(0, Math.floor(track.scrollLeft / width));
      const hi = Math.min(points.length - 1, Math.ceil((track.scrollLeft + track.clientWidth) / width) - 1);
      const n = Math.min(hi - lo, Math.max(1,Math.floor(track.clientWidth / 100)));
      const ticks = [];
      for (let i = 0; i <= n; i++) {
        const pos = n ? lo + Math.round((hi - lo) * i / n) : lo;
        const label = document.createElement("span");
        label.textContent = dateLabel(points[pos].date);
        ticks.push(label);
      }
      dates.replaceChildren(...ticks);
    };
    let current = -1;
    function selectDay(i, focus = false, reveal = false) {
      const bar = bars[i];
      if (!bar) return;
      if (i !== current) {
        if (bars[current]) {
          bars[current].tabIndex = -1;
          bars[current].removeAttribute("aria-current");
        }
        current = i;
        selectedDate = points[i].date;
        bar.tabIndex = 0;
        bar.setAttribute("aria-current", "true");
        target.querySelector("output").textContent = dayDetails(points[i], stores);
        prev.setAttribute("aria-disabled", String(i === 0));
        next.setAttribute("aria-disabled", String(i === bars.length - 1));
      }
      if (reveal) {
        const left = bar.offsetLeft;
        const right = left + bar.offsetWidth;
        if (left < track.scrollLeft) track.scrollLeft = left;
        else if (right > track.scrollLeft + track.clientWidth) track.scrollLeft = right - track.clientWidth;
      }
      if (focus) bar.focus({ preventScroll: true });
    }
    track.onscroll = labels;
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(labels).observe(track);
    selectDay(initial, false, true);
    labels();
    const activate = e => {
      const bar = e.target.closest("[data-i]");
      if (bar) selectDay(Number(bar.dataset.i));
    };
    plot.onpointerover = plot.onfocusin = plot.onclick = activate;
    plot.onkeydown = e => {
      const i = Number(e.target.dataset.i);
      const keys = { ArrowRight: i+1, ArrowLeft: i-1, End: bars.length-1, Home: 0 };
      if (!Object.hasOwn(keys,e.key)) return;
      e.preventDefault();
      selectDay(keys[e.key], true, true);
    };
    prev.onclick = () => selectDay(current - 1, false, true);
    next.onclick = () => selectDay(current + 1, false, true);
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
  root.refreshReports = () => {
    // A background sync should not move keyboard focus out of the graph.
    const active = document.activeElement;
    const local = active && shell.contains(active);
    if (local && active.matches("input, textarea, select, dialog *")) return;
    const controls = ["range", "country-range", "store", "step", "rate", "expand", "new", "csv"];
    const control = local && controls.find(name => active.hasAttribute("data-" + name));
    const selector = control ? `[data-${control}="${active.getAttribute("data-" + control)}"]`
      : local && active.matches(".da-bar") ? '.da-bar[aria-current]' : "";
    show();
    if (selector) find(selector)?.focus({ preventScroll: true });
  };
  show();
  const focused = ctx.focusId && state.reviews.find(r => r.id === ctx.focusId);
  if (focused) reviewDialog(focused);
}
