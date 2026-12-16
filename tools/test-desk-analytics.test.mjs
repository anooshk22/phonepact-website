import { test } from "node:test";
import assert from "node:assert/strict";
import { dailyAxis, dayDetails, exportCSV, importPlan, report } from "../desk/analytics.js";

const today = "2026-12-16";
const empty = { days: [], ratings: [] };
const day = (n, platform = "iOS", downloads = 1, country = "") => ({
  date: "2026-12-" + String(n).padStart(2,"0"), platform, downloads, country,
});
const fortnight = Array.from({ length: 14 }, (_,i) => day(i+2));
const plan = (rows, existing = []) => importPlan("days", "date,platform,downloads,country\n"+rows, existing,today);
const view = (days, platform = "iOS", range = 30) => report({ ...empty,days }, platform, range,today);

test("no data stays empty", () => {
  assert.equal(dailyAxis([]).peak, null);
  assert.equal(view([]).points.length, 0);
  assert.equal(view([]).recent, null);
  assert.equal(view([]).mean, null);
  for (const range of [7,30,0]) {
    const data = report(empty, "", 90, today, range);
    assert.equal(data.countryStart, "");
    assert.equal(data.countryTotal, 0);
    assert.deepEqual(data.countries, []);
  }
});

test("chart distinguishes a missing day from a reported zero and a partial total", () => {
  const data = view([day(14,"iOS",0), day(16,"Android",9)], "", 30);
  const axis = dailyAxis(data.points);
  assert.equal(axis.complete,0);
  assert.equal(axis.peak.date,"2026-12-16");
  assert.equal(axis.peak.sum,9);
  assert.match(dayDetails(data.points.at(-3),data.stores),/0 reported · iOS 0 · Android missing/);
  assert.match(dayDetails(data.points.at(-2),data.stores),/iOS missing · Android missing/);
  assert.doesNotMatch(dayDetails(data.points.at(-2),data.stores),/0 reported/);
  assert.match(dayDetails(data.points.at(-1),data.stores),/9 reported · iOS missing · Android 9/);
  assert.deepEqual([...data.through],[["iOS","2026-12-14"],["Android","2026-12-16"]]);
  assert.equal(dailyAxis(view([day(15,"iOS",0)]).points).peak.date,"2026-12-15");
});

test("daily scale starts at zero, fits every value and never invents fractional counts", () => {
  for (const n of [0,1,2,3,4,5,10,19,27,53,98,100,1234,99000]) {
    const axis = dailyAxis(view([day(12,"iOS",n)]).points);
    assert.ok(axis.max >= n && axis.max > 0);
    assert.equal(axis.ticks.at(-1),0);
    assert.equal(axis.ticks[0],axis.max);
    assert.ok(axis.ticks.every(Number.isInteger));
    assert.ok(axis.ticks.length <= 5);
  }
});

test("all reported totals and rating coverage remain independent of the chart window", () => {
  const days = [day(15,"iOS",1),{...day(1,"iOS",80),date:"2026-02-01"}];
  const ratings = [{ platform:"iOS",country:"US",count:9,rating:4.5,date:today }];
  const short = report({days,ratings},"",30,today);
  assert.equal(short.sum,1);
  assert.equal(short.total,81);
  assert.equal(short.through.get("Android"),"");
  assert.equal(short.mean,"4.50");
  assert.deepEqual(short.ratingSources,["iOS · US"]);
  assert.equal(report({days,ratings},"",0,today).sum,short.total);
});

test("country dates vary independently of graph range and rating snapshots", () => {
  const state = {
    days: [
      {...day(1,"iOS",7,"CA"), date:"2026-09-01"}, day(9,"iOS",12,"JP"),
      day(10,"iOS",2), day(11,"iOS",3,"US"), day(16,"iOS",4,"US"),
    ],
    ratings: [{date:"2026-09-01",platform:"iOS",country:"US",rating:4,count:5}],
  };
  const seven = report(state,"iOS",0,today,7);
  const thirty = report(state,"iOS",0,today);
  const all = report(state,"iOS",30,today,0);
  assert.equal(seven.countryStart,"2026-12-10");
  assert.equal(seven.countryTotal,9);
  assert.equal(seven.aggregate,2);
  assert.equal(seven.countries[0].downloads,7);
  assert.equal(seven.countries[0].mean,"4.00");
  assert.equal(thirty.countryTotal,21);
  assert.deepEqual(seven.points,thirty.points);
  assert.equal(all.countryStart,"2026-09-01");
  assert.equal(all.countryTotal,28);
  assert.equal(all.total,28);
  assert.equal(all.sum,21);
});

test("compare only complete weeks, excluding today and accepting explicit zeroes", () => {
  const input = [...fortnight,day(16,"iOS",99)];
  input[12] = { ...input[12], downloads: 0 };
  const result = view(input);
  assert.equal(result.recent, 6);
  assert.equal(result.previous, 7);
  assert.equal(result.sum, 112);
  assert.equal(result.cutoff, "2026-12-15");
  assert.equal(view(input.slice(1)).previous, null);
  assert.equal(view(input.filter((_,i) => i !== 12)).recent, null);
  assert.equal(view(input,"").recent, null);
});

test("store, day and country totals stay distinct", () => {
  const input = [...fortnight,...fortnight.map(r => ({...r,platform:"Android",country:"US"})),day(15,"Android",7,"JP")];
  const both = view(input,"",0);
  assert.equal(both.recent,21);
  assert.equal(both.previous,14);
  assert.equal(both.aggregate,14);
  assert.equal(both.sum,35);
  assert.deepEqual(both.countries.map(c => c.downloads), [14,7]);
  assert.equal(view(input,"Android").sum,21);
  assert.equal(both.points.length,14);
  assert.equal(view(input,"Android",90).points.length,90);
  assert.equal(view(input,"Android").points[0].complete,false);
});

test("latest ratings are scoped to store and country and weighted by count", () => {
  const rates = [
    { ...day(1,"iOS",0,"US"), rating:1, count:1000 },
    { ...day(2,"iOS",0,"US"), rating:5, count:9 },
    { ...day(1,"iOS",0,"JP"), rating:1, count:1 },
    { ...day(4,"Android"), rating:3, count:10 },
  ];
  const calculate = (store,ratings = rates) => report({...empty,ratings},store,30,today);
  assert.equal(calculate("").mean,"3.80");
  assert.equal(calculate("iOS").mean,"4.60");
  assert.equal(calculate("iOS").count,10);
  assert.equal(calculate("iOS",[...rates,{ ...day(5),rating:2,count:1 }]).mean,"2.00");
});

test("restored totals cannot double count countries or duplicate days", () => {
  const result = view([day(1,"iOS",4,"US"), day(1,"iOS",8), day(1,"iOS",10), day(2)]);
  assert.equal(result.total,11);
  assert.equal(result.sum,11);
  assert.equal(result.skipped,2);
  assert.equal(result.countries.length,0);
});

test("reimport replaces the whole platform-day, preserving the other store", () => {
  const records = [day(1,"Android"),day(1,"iOS",6,"US"),day(1,"iOS",3,"JP")];
  const result = plan("2026-12-01,iOS,10,",records);
  assert.equal(result.replaced,2);
  assert.deepEqual(result.next,[day(1,"Android"),day(1,"iOS",10)]);
  assert.deepEqual(plan("2026-12-01,iOS,10,",result.next).next,result.next);
});

test("reject totals mixed with countries, duplicate keys, malformed dates, counts and quotes", () => {
  const one = "2026-12-01,iOS,10,";
  for(const bad of [one+"\n"+one+"US",one+"\n"+one,"2026-02-30,iOS,1,", "2026-12-17,iOS,0,", "2026-12-01,iOS,-1,", "2026-12-01,Other,1,",one+'"US',one+"USA"]) {
    assert.throws(() => plan(bad));
  }
  assert.throws(() => importPlan("ratings","date,platform,country,rating,count\n2026-12-01,iOS,US,6,1",[],today));
});

test("review CSV round-trips multiline content, protects formulas, and replaces stable IDs", () => {
  const row = {id:"item",date:today,platform:"iOS",country:"JP",rating:5,title:"=1+2",body:'Text, "quoted"\nsecond line',reply:"Draft reply",status:"Draft"};
  const csv = exportCSV("reviews",[row]);
  assert.ok(csv.includes("'=1+2"));
  const result = importPlan("reviews","\uFEFF"+csv,[{...row,status:"Published"}],today);
  assert.deepEqual(result.next,[row]);
  assert.equal(result.replaced,1);
  assert.throws(() => importPlan("reviews",csv.replace('"Draft"','"Unanswered"'),[],today));
});
