import test from "node:test";
import assert from "node:assert/strict";
import { inbox, users, prepareNotes, suggest, groups, promote } from "../desk/inbox.js";

const day = "2026-12-16";
const sample = { title:"Widget", body:"The widget is stuck", source:"In-app" };

test("local suggestions and manual edits keep separate report categories", () => {
  assert.deepEqual(suggest("Add Google Calendar", ""), { category:"Integration",topic:"Google Calendar" });
  assert.deepEqual(suggest("Please add widgets", ""), { category:"Feature request",topic:"Widgets" });
  assert.deepEqual(suggest("Widget", sample.body), { category:"Bug",topic:"Widgets" });
  const [m] = prepareNotes([{ ...sample, category:"Other", topic:"Setup", ref:"case-ab12" }], [], day);
  assert.equal(m.topic, "Setup");
  assert.equal(m.category, "Other");
  assert.equal(m.ref, "CASE-AB12");
  assert.equal(m.satisfaction, "");
  assert.equal(m.day, day);
});

test("bulk import deduplicates within batch and existing notes without erasing other sources", () => {
  const variants = [sample, { ...sample, body:" THE   widget is stuck  " }, { ...sample, source:"Email" }];
  const rows = prepareNotes(variants, [], day);
  assert.equal(rows.length, 2);
  assert.equal(prepareNotes(variants, rows, day).length, 0);
  assert.equal(prepareNotes([{ ...sample, ref:"CASE-1234" }],rows,day).length,1);
});

test("reject unsafe fields, malformed dates and contact details without partial import", () => {
  const existing = [];
  for (const bad of [
    { id:"override" }, { user:"person" }, { body:"" }, { topic:false }, { ref:"123456" },
    { day:"2026-02-29" }, { satisfaction:"assumed" }, { source:"Unknown" },
    { body:"test@example.invalid" }, { body:"https://example.invalid/" }, { body:"+1 (555) 010-0000" },
  ]) assert.throws(() => prepareNotes([sample, { ...sample,...bad }],existing,day), /Note 2/);
  assert.deepEqual(existing, []);
  assert.throws(() => prepareNotes(Array(101).fill(sample),existing,day), /1–100/);
});

test("group counts are sorted and promotion is idempotent without transferring notes to the board", () => {
  const rows = prepareNotes([
    sample, { ...sample, source:"YouTube", topic:" widgets ", ref:"CASE-A1B2" },
    { ...sample, category:"Other" , source:"Other" },
  ], [], day);
  const grouped = groups(rows);
  assert.deepEqual(grouped.map(g => g.length),[2,1]);
  const cards = [];
  const create = fields => { const id = "" + (cards.length + 1); cards.push({...fields,id}); return id; };
  promote(grouped[0],cards,create);
  promote(grouped[0],cards,create);
  assert.equal(cards.length,1);
  assert.equal(grouped[0][1].cardId, cards[0].id);
  assert.equal(grouped[1][0].cardId, undefined);
  assert.doesNotMatch(JSON.stringify(cards),/stuck|CASE-|YouTube/);
  assert.deepEqual(cards[0].platforms,["iOS","Android"]);
  cards.length = 0;
  promote(grouped[0],cards,create);
  assert.equal(cards.length,1);
});

test("empty and populated views render escaped local text and case counts with a minimal DOM stub", () => {
  const old = globalThis.document;
  let view;
  globalThis.document = { createElement: () => ({ querySelectorAll: () => [], querySelector: () => null }) };
  try {
    const state = { users:[], messages:[], cards:[] };
    const ctx = {state,root:{replaceChildren(el){view = el;}},esc:x=>x.replaceAll("<","&lt;")};
    inbox(ctx);
    assert.match(view.innerHTML,/Start with a support note/);
    assert.doesNotMatch(view.innerHTML,/positive of/);
    users(ctx);
    assert.match(view.innerHTML,/Track a support case/);
    state.messages.push({...sample,body:"<unsafe>",id:"id",topic:"Widgets",category:"Bug",day,ref:"CASE-1234",satisfaction:"Positive"});
    state.users.push({ ref:"CASE-1234",kind:"Sync",day,status:"Open",checks:[0],note:"<private>" });
    inbox(ctx);
    assert.match(view.innerHTML,/1 positive of 1 rated/);
    assert.doesNotMatch(view.innerHTML,/<unsafe>/);
    users(ctx);
    assert.match(view.innerHTML,/Open messages · 1/);
    assert.match(view.innerHTML,/1\/3 steps/);
    assert.doesNotMatch(view.innerHTML,/<private>/);
  } finally { globalThis.document = old; }
});
