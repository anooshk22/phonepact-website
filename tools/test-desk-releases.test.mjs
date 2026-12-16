import { test } from "node:test";
import assert from "node:assert/strict";
import { runMatrix, selectCards } from "../desk/releases.js";

const cards = [
  { id: "R-11", title: "Refresh after wake", detail: "Check the dial", version: "Next release", priority: "P1",
    progress: {iOS: "Done", Android: "Verify"} },
  { id: "R-12", title: "Settings", version: "Backlog", priority: "P2", progress: {Web: "Done"} }
];

test("completion requires every applicable platform unless one is selected", () => {
  assert.deepEqual(selectCards(cards, "", "Done"), {shown: [cards[1]], finished: 1});
  assert.deepEqual(selectCards(cards, "iOS", "Done"), {shown: [cards[0]], finished: 1});
  assert.deepEqual(selectCards(cards, "Android", "Open"), {shown: [cards[0]], finished: 0});
  assert.deepEqual(selectCards(cards, "Backend"), {shown: [], finished: 0});
});

test("card search accepts a displayed ID and words across title and detail", () => {
  assert.deepEqual(selectCards(cards, "", "All cards", " #r-11 ").shown, [cards[0]]);
  assert.deepEqual(selectCards(cards, "", "Open", "DIAL wake").shown, [cards[0]]);
  assert.deepEqual(selectCards(cards, "Web", "Done", "R-11").shown, []);
});

const runs = [
  {id:"new", platform:"Android", suite:"Native", date:"2026-10-05", ref:"b", notes:"partial pass", pass:3,fail:0,skip:1},
  {id:"old", platform:"iOS", suite:"Native", date:"2026-10-02", ref:"a", notes:"", pass:2,fail:1,skip:0},
  {id:"other", platform:"iOS", suite:"JS", date:"2026-10-04", ref:"z", notes:"", pass:4,fail:0,skip:0},
  {id:"same", platform:"Android", suite:"Native", date:"2026-10-05", ref:"c", notes:"", pass:0,fail:1,skip:0}
];

test("history keeps earlier failures and skips, including multiple runs in one day", () => {
  const {selected, groups} = runMatrix(runs);
  assert.deepEqual(selected.map(r => r.id), ["new","same","other","old"]);
  assert.deepEqual(groups.get("Native"), [runs[0], runs[3], runs[1]]);
  assert.equal(groups.get("Native")[0].skip, 1);
  assert.equal(groups.get("Native")[2].fail, 1);
  assert.deepEqual(runs.map(r => r.id), ["new","old","other","same"]);
});

test("history filters combine platform, date, notes and reference without inventing results", () => {
  assert.deepEqual(runMatrix(runs, "Android", "PARTIAL 10-05").selected, [runs[0]]);
  assert.deepEqual(runMatrix(runs, "iOS", "z").selected, [runs[2]]);
  assert.deepEqual(runMatrix(runs, "Backend").selected, []);
  assert.equal(runMatrix([]).groups.size, 0);
});
