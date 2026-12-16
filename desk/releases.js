const platforms = ["iOS", "Android", "Web", "Backend"];
const statuses = ["Planned", "In progress", "Verify", "Done"];
const priorities = ["P0", "P1", "P2", "P3"];
const omitted = "Not included";

const options = (esc, choices, current) => choices.map(value =>
  `<option${value === current ? " selected" : ""} value="${esc(value)}">${esc(value)}</option>`
).join("");

const platformFilter = esc => `<label>Platform<select name="platform">
  <option value="">All platforms</option>${options(esc, platforms)}</select></label>`;

function matches(query, ...values) {
  const text = values.join(" ").toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}

const applicable = (card, platform) => platforms.filter(p => card.progress[p] && (!platform || p === platform));
const isDone = (card, platform) => applicable(card, platform).every(p => card.progress[p] === "Done");

export function selectCards(cards, platform = "", completion = "All cards", query = "") {
  const shown = cards.filter(card =>
    applicable(card, platform).length &&
    matches(query.trim().replace(/^#/, ""), card.id, card.title, card.detail, card.priority, card.version) &&
    (completion === "All cards" || isDone(card, platform) === (completion === "Done"))
  );
  return {shown, finished: shown.filter(card => isDone(card, platform)).length};
}

function sheet({root, esc}, heading, body, submit, commit) {
  const dialog = document.createElement("dialog");
  dialog.className = "rel-sheet";
  dialog.setAttribute("aria-label", heading);
  dialog.innerHTML = `<form class="stack">
    <div class="between"><h2>${esc(heading)}</h2><button type="button" data-close>Close</button></div>
    ${body}
    ${submit ? `<p class="rel-error" role="alert" hidden></p>
      <div class="rel-actions"><button class="primary" type="submit">${esc(submit)}</button></div>` : ""}
    </form>`;
  root.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = async event => {
    event.preventDefault();
    if (!commit || dialog.dataset.busy) return;
    const fields = Object.fromEntries(new FormData(event.target));
    const error = dialog.querySelector(".rel-error");
    dialog.dataset.busy = "true";
    try {
      const issue = await commit(fields);
      if (issue) {
        error.textContent = issue;
        error.hidden = false;
      } else dialog.close();
    } catch {
      // The shared store locks writes and displays the recovery instructions.
      error.textContent = "Changes could not be saved. Reload before editing again.";
      error.hidden = false;
    } finally {
      delete dialog.dataset.busy;
    }
  };
  dialog.showModal();
  return dialog;
}

export function board(ctx) {
  const {root, state, esc, uid, day, save, toast, addCard, focusId} = ctx;
  root.innerHTML = `<div class="stack rel-page">
    <div class="between">
      <div class="rel-caption" data-summary aria-live="polite"></div>
      <div class="row">
        <button data-activity>Activity</button><button data-version>Add version</button>
        <button class="primary" data-add>Add card</button>
      </div>
    </div>
    <div class="rel-filters">
      <label>Search cards<input type="search" name="search" placeholder="Card ID, title or description"></label>
      ${platformFilter(esc)}
      <label>Completion<select name="completion">${options(esc, ["All cards","Open","Done"])}</select></label>
    </div>
    <div class="rel-columns" aria-label="Versions" role="region" tabindex="0"></div>
  </div>`;
  const columns = root.querySelector(".rel-columns");
  const find = id => state.cards.find(card => String(card.id) === String(id));
  const control = key => root.querySelector(`[name="${key}"]`).value;

  function tile(card) {
    const relevant = applicable(card);
    const shortId = String(card.id).replace(/^#/, "").slice(0, 12);
    return `<button class="rel-card" draggable="true" data-id="${esc(String(card.id))}">
      <span class="between"><span class="rel-meta">#${esc(shortId)}</span>
        <span class="rel-priority" data-level="${esc(card.priority)}">${esc(card.priority)}</span></span>
      <strong>${esc(card.title)}</strong>
      ${card.detail ? `<span class="rel-clamp">${esc(card.detail)}</span>` : ""}
      <span class="rel-stages">${relevant.map(p => `<span class="between">
        <span>${p}</span><span class="rel-stage" data-phase="${statuses.indexOf(card.progress[p])}">${esc(card.progress[p])}</span>
      </span>`).join("")}</span>
      <span class="between rel-meta"><span>${relevant.filter(p => card.progress[p] === "Done").length} of ${relevant.length} done</span>
        <time>${esc(card.updated)}</time></span>
    </button>`;
  }

  function draw() {
    const platform = control("platform");
    const completion = control("completion");
    const query = control("search");
    const {shown, finished} = selectCards(state.cards, platform, completion, query);
    // Open/Done filters change which cards appear, never the denominator.
    const scope = completion === "All cards" ? shown : selectCards(state.cards, platform, "All cards", query).shown;
    root.querySelector("[data-summary]").textContent =
      `${shown.length} of ${state.cards.length} cards · ${finished} done${platform ? ` on ${platform}` : ""}` +
      (completion === "All cards" ? "" : " · Bars include open and completed cards");
    columns.innerHTML = state.versions.map((version, index) => {
      const group = shown.filter(card => card.version === version)
        .sort((a,b) => a.priority.localeCompare(b.priority) || b.updated.localeCompare(a.updated));
      const matching = scope.filter(card => card.version === version);
      const bars = platforms.filter(p => !platform || platform === p).map(p => {
        const cards = matching.filter(card => card.progress[p]);
        const total = cards.length;
        if (!total) return "";
        const done = cards.filter(card => card.progress[p] === "Done").length;
        return `<div class="rel-bar"><span>${p}</span>
          <progress aria-label="${esc(version)} · ${p} completion" aria-valuetext="${done} of ${total} cards done"
            value="${done}" max="${total}"></progress>
          <span>${done}/${total}</span></div>`;
      }).join("");
      return `<section class="rel-column" data-column="${index}">
        <div class="between"><h2>${esc(version)} <span class="rel-count">${group.length}</span></h2>
        <button data-new="${index}" aria-label="Add card to ${esc(version)}">+</button></div>
        ${bars ? `<div class="rel-bars">${bars}</div>` : ""}
        ${group.map(tile).join("") || `<p class="rel-empty">No cards to show</p>`}
      </section>`;
    }).join("");
  }

  async function record(text, cardId = null, message = text) {
    state.activity.unshift({id: uid(), date: day(), cardId, text});
    await save();
    if (!columns.isConnected) return;
    draw();
    toast(message);
  }

  function edit(card, version = state.versions[0]) {
    const initial = card ? applicable(card) : control("platform") ? [control("platform")] : ["iOS","Android"];
    const dialog = sheet(ctx, card ? `Card ${card.id}` : "Add card", `
      <label>Title<input name="title" required maxlength="180" value="${esc(card?.title || "")}" autofocus></label>
      <label>Description<textarea name="detail" rows="4" maxlength="12000">${esc(card?.detail || "")}</textarea></label>
      <div class="rel-pair">
        <label>Version<select name="version">${options(esc, state.versions, card?.version ?? version)}</select></label>
        <label>Priority<select name="priority">${options(esc, priorities, card?.priority ?? "P2")}</select></label>
      </div>
      <fieldset><legend>Platform progress</legend><div class="rel-pair">
        ${platforms.map(p => `<label>${p}<select name="${p}">${options(esc, [omitted,...statuses],
          initial.includes(p) ? card?.progress[p] ?? "Planned" : omitted)}</select></label>`).join("")}
      </div></fieldset>
      ${card ? `<div class="between"><span class="muted">Updated ${esc(card.updated)}</span>
        <button type="button" class="rel-delete" data-remove>Remove card</button></div>` : ""}`,
      card ? "Save changes" : "Add card", async data => {
        const selected = platforms.filter(p => statuses.includes(data[p]));
        const title = data.title.trim();
        if (!title) return "Enter a title.";
        if (!selected.length) return "Choose a status for at least one platform.";
        const detail = data.detail.trim();
        const item = card || find(addCard({title, detail, priority: data.priority, platforms: selected}));
        const changes = [];
        if (card) {
          if (item.version !== data.version) changes.push(`${item.version} → ${data.version}`);
          if (item.priority !== data.priority) changes.push(`${item.priority} → ${data.priority}`);
          for (const p of platforms) {
            const before = item.progress[p] || omitted;
            if (before !== data[p]) changes.push(`${p} ${before} → ${data[p]}`);
          }
        }
        const change = [`${card ? "Updated" : "Added"} ${title}`, ...changes].join(" · ");
        Object.assign(item, {
          title, detail, version: data.version, priority: data.priority, updated: day(),
          progress: Object.fromEntries(selected.map(p => [p, data[p]]))
        });
        await record(change, item.id, card ? "Card updated." : "Card added.");
      });
    if (card) dialog.querySelector("[data-remove]").onclick = async () => {
      if (dialog.dataset.busy || !window.confirm(`Remove “${card.title}” from the board? This cannot be undone.`)) return;
      dialog.dataset.busy = "true";
      const index = state.cards.indexOf(card);
      if (index !== -1) state.cards.splice(index, 1);
      try { await record(`Removed ${card.title}`, card.id, "Card removed."); }
      catch { /* The shared store displays the save failure. */ }
      dialog.close();
    };
  }

  root.querySelector(".rel-filters").oninput = draw;
  columns.onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-new")) edit(null, state.versions[Number(button.dataset.new)]);
    else edit(find(button.dataset.id));
  };
  // Dragging is optional. Editing the version in the card works with touch and keyboard.
  let moving = null;
  let target = null;
  function highlight(column) {
    if (target === column) return;
    target?.classList.remove("rel-target");
    target = column;
    target?.classList.add("rel-target");
  }
  columns.ondragstart = event => {
    const button = event.target.closest("[data-id]");
    if (!button) return;
    moving = find(button.dataset.id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", button.dataset.id);
  };
  columns.ondragover = event => {
    if (!moving) return;
    const column = event.target.closest("[data-column]");
    const allowed = column && state.versions[Number(column.dataset.column)] !== moving.version;
    highlight(allowed ? column : null);
    if (allowed) event.preventDefault();
  };
  columns.ondragend = () => { moving = null; highlight(null); };
  columns.ondrop = async event => {
    if (!moving || !target || !target.contains(event.target)) return;
    event.preventDefault();
    const card = moving;
    const next = state.versions[Number(target.dataset.column)];
    moving = null;
    highlight(null);
    const previous = card.version;
    card.version = next;
    card.updated = day();
    try { await record(`Moved ${card.title} · ${previous} → ${next}`, card.id, `Moved to ${next}.`); }
    catch { /* The shared store displays the save failure. */ }
  };
  root.querySelector("[data-add]").onclick = () => edit(null);
  root.querySelector("[data-version]").onclick = () => sheet(ctx, "Add version",
    `<label>Version name<input name="version" maxlength="60" required autofocus></label>`, "Add version", async data => {
      const version = data.version.trim();
      if (!version) return "Enter a version name.";
      if (state.versions.some(v => v.toLowerCase() === version.toLowerCase())) return "That version already exists.";
      state.versions.push(version);
      await record(`Added version ${version}`);
      columns.lastElementChild?.scrollIntoView({block: "nearest", inline: "nearest"});
    });
  root.querySelector("[data-activity]").onclick = () => {
    const body = state.activity.map(entry => {
      const current = entry.cardId != null && find(entry.cardId);
      const tag = current ? "button" : "div";
      return `<${tag} class="rel-event" ${current ? `type="button" data-card="${esc(String(entry.cardId))}"` : ""}>
        <time>${esc(entry.date)}</time><span>${esc(entry.text)}</span></${tag}>`;
    }).join("");
    const dialog = sheet(ctx, "Board activity", `<div>${body || `<p class="muted">No changes recorded yet.</p>`}</div>`);
    dialog.querySelectorAll("[data-card]").forEach(button => {
      button.onclick = () => {
        dialog.close();
        edit(find(button.dataset.card));
      };
    });
  };
  draw();
  if (focusId != null && focusId !== "") {
    const requested = find(focusId);
    if (requested) edit(requested);
    else toast("That card is no longer on this board.");
  }
}

// A suite's latest run stands on its own. Combining snapshots from different
// suites or versions can count the same tests twice or hide an older failure.
export function runMatrix(runs, platform = "", query = "") {
  const groups = new Map();
  const scope = platforms.filter(p => !platform || p === platform);
  const selected = runs.filter(run => scope.includes(run.platform) &&
    matches(query, run.platform, run.ref, run.suite, run.date, run.notes, run.id))
    .sort((a,b) => b.date.localeCompare(a.date));
  for (const run of selected) {
    if (!groups.has(run.suite)) groups.set(run.suite, []);
    groups.get(run.suite).push(run);
  }
  return {scope, groups, selected};
}

export function tests(ctx) {
  const {root, state, esc, uid, day, save, toast} = ctx;
  root.innerHTML = `<div class="stack rel-page">
    <div class="between">
      <h2>Latest recorded runs</h2><button class="primary" data-run>Record run</button>
    </div>
    <div class="rel-latest"></div>
    <p class="muted rel-caption">Historical snapshots. Each result covers one suite at the recorded reference. Skipped tests leave coverage incomplete.</p>
    <section class="panel stack">
      <div class="between"><h2>Suite history</h2><span class="muted" data-count aria-live="polite"></span></div>
      <div class="rel-filters">
        <label>Search history<input type="search" placeholder="Suite, reference, date or notes"></label>
        ${platformFilter(esc)}
      </div>
      <div class="rel-matrix"></div>
    </section>
  </div>`;
  const latest = root.querySelector(".rel-latest");
  const table = root.querySelector(".rel-matrix");
  const filters = root.querySelector(".rel-filters");
  const expanded = new Set();

  function counts(run) {
    return `<span class="rel-counts">
      <span class="rel-pass">${esc(String(run.pass))} passed</span>
      <span class="${run.fail ? "rel-fail" : ""}">${esc(String(run.fail))} failed</span>
      <span class="${run.skip ? "rel-skip" : ""}">${esc(String(run.skip))} skipped</span></span>`;
  }

  function drawLatest() {
    const {selected} = runMatrix(state.runs);
    latest.innerHTML = platforms.map(p => {
      const run = selected.find(item => item.platform === p);
      return `<section class="panel rel-result">
        <div class="between"><h3>${p}</h3>${run ? `<time>${esc(run.date)}</time>` : ""}</div>
        ${run ? `<div><strong>${esc(run.suite)}</strong>
          <div class="rel-meta">${esc(run.ref)}</div></div>${counts(run)}
          <div class="rel-meta">${run.pass + run.fail + run.skip === 0 ? "No tests recorded" : run.skip ? "Partial coverage" : "Single suite"}</div>`
          : `<span class="muted">No runs recorded</span>`}
      </section>`;
    }).join("");
  }

  function drawMatrix() {
    const {scope, groups, selected} = runMatrix(state.runs, filters.querySelector("select").value,
      filters.querySelector("input").value);
    root.querySelector("[data-count]").textContent = `${selected.length} ${selected.length === 1 ? "run" : "runs"}`;
    if (!groups.size) {
      table.innerHTML = `<p class="rel-empty">${state.runs.length ? "No matching runs" : "Record a run to start the history"}</p>`;
      return;
    }
    const rows = [...groups].map(([suite, runs], index) => `<tr>
      <th scope="row"><button data-toggle="${index}" aria-expanded="${expanded.has(suite)}" aria-controls="rel-history-${index}">
        <span aria-hidden="true">${expanded.has(suite) ? "−" : "+"}</span> ${esc(suite)}
        <span class="rel-count">${runs.length}</span></button></th>
      ${scope.map(p => {
        const run = runs.find(item => item.platform === p);
        return `<td>${run ? `${counts(run)}<div class="rel-meta">${esc(run.date)} · ${esc(run.ref)}</div>` : `<span class="muted">No run</span>`}</td>`;
      }).join("")}
      </tr>
      <tr id="rel-history-${index}" ${expanded.has(suite) ? "" : "hidden"}>
        <td colspan="${scope.length + 1}"><div class="rel-history">
          ${runs.map(run => `<article data-log="${esc(String(run.id))}" tabindex="-1">
            <div class="row"><strong>${esc(run.platform)}</strong><time>${esc(run.date)}</time><code>${esc(run.ref)}</code>${counts(run)}</div>
            ${run.notes ? `<p>${esc(run.notes)}</p>` : ""}
          </article>`).join("")}
        </div></td>
      </tr>`).join("");
    table.innerHTML = `<table aria-label="Latest matching runs by suite and platform">
      <thead><tr><th scope="col">Suite</th>${scope.map(p => `<th scope="col">${p}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody></table>`;
    table.querySelectorAll("[data-toggle]").forEach(button => {
      const suite = [...groups.keys()][Number(button.dataset.toggle)];
      button.onclick = () => {
        const isOpen = !expanded.has(suite);
        if (isOpen) expanded.add(suite);
        else expanded.delete(suite);
        button.setAttribute("aria-expanded", String(isOpen));
        button.querySelector("span").textContent = isOpen ? "−" : "+";
        table.querySelector(`#${button.getAttribute("aria-controls")}`).hidden = !isOpen;
      };
    });
  }

  root.querySelector("[data-run]").onclick = () => sheet(ctx, "Record test run", `
    <p class="muted">Enter counts from an existing test report. This only records the result.</p>
    <div class="rel-pair">
      <label>Platform<select name="platform">${options(esc, platforms, filters.querySelector("select").value)}</select></label>
      <label>Date<input type="date" name="date" required value="${day()}" max="${day()}"></label>
      <label>Suite<input name="suite" required maxlength="100" list="rel-suites" placeholder="Local client"></label>
      <datalist id="rel-suites">${[...new Set(state.runs.map(run => run.suite))].map(s => `<option value="${esc(s)}"></option>`).join("")}</datalist>
      <label>Commit or build<input name="ref" required maxlength="120"></label>
    </div>
    <div class="rel-trio">
      ${["pass","fail","skip"].map((f,i) => `<label>${["Passed","Failed","Skipped"][i]}<input type="number" min="0" max="99999999" step="1" required name="${f}"></label>`).join("")}
    </div>
    <label>Notes<textarea name="notes" rows="3" maxlength="12000" placeholder="Failures, skips or limits of this run"></textarea></label>`,
    "Record run", async data => {
      const suite = data.suite.trim();
      const ref = data.ref.trim();
      if (!suite || !ref) return "Enter the suite and reference.";
      const pass = Number(data.pass), fail = Number(data.fail), skip = Number(data.skip);
      if (![pass, fail, skip].every(v => Number.isSafeInteger(v) && v >= 0) || !(pass + fail + skip)) {
        return "Count at least one passed, failed or skipped test.";
      }
      state.runs.unshift({id: uid(), platform: data.platform, date: data.date, ref, suite, pass, fail, skip, notes: data.notes.trim()});
      await save();
      if (!latest.isConnected) return;
      filters.querySelector("input").value = "";
      filters.querySelector("select").value = "";
      expanded.add(suite);
      drawLatest();
      drawMatrix();
      toast("Test run recorded.");
    });
  filters.oninput = drawMatrix;
  const focused = ctx.focusId ? state.runs.find(run => String(run.id) === String(ctx.focusId)) : null;
  if (focused) expanded.add(focused.suite);
  drawLatest();
  drawMatrix();
  if (focused) {
    const item = [...table.querySelectorAll("[data-log]")].find(row => row.dataset.log === String(focused.id));
    // The shell scrolls a fresh page to its heading after this function returns.
    if (item) requestAnimationFrame(() => { if (item.isConnected) item.focus(); });
  }
}
