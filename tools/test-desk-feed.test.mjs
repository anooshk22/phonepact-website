import {test} from "node:test";
import assert from "node:assert/strict";
import {feed,proceeds} from "../desk/feed.js";
import {report} from "../desk/analytics.js";
const date="2026-01-01";
const row={date,platform:"iOS",country:"",downloads:20};
const state={days:[row],ratings:[]};
test("verified data replaces manual totals without changing the editable document",()=>{
 const result=feed(state,{stores:{appleReports:{[date]:{rows:[{...row,country:"US",downloads:2}]}},playDays:[{...row,platform:"Android",downloads:3}]}});
 assert.equal(report(result,"iOS",0,date).total,2);
 assert.equal(report(result,"Android",0,date).total,3);
 assert.equal(state.days[0].downloads,20);
 assert.equal(result.days.length,2);
});
test("missing and zero reports stay distinct and currencies stay separate",()=>{
 assert.match(proceeds(null),/unavailable/);
 const data={appleReports:{[date]:{proceeds:{}}}};
 assert.match(proceeds(data),/0 across 1/);
 data.appleReports[date].proceeds={USD:410,EUR:-10};
 assert.match(proceeds(data),/USD 4.10 · EUR -0.10/);
});
