
import test from "node:test";
import assert from "node:assert/strict";
import {compareLabelPlacement,labelPrintBatch,MAX_PRINTED_LABELS} from "../lib/part-label-print-order.js";

const row=(partNumber,binLocation)=>({part:{partNumber},stock:{binLocation}});

test("natural shelf walk order sorts rows 2 before 10 and groups top to bottom",()=>{
 const values=[
  row("P-4","Row 10 / Shelf TOP"),
  row("P-3",""),
  row("P-8","Row 2 / Shelf BOTTOM"),
  row("P-2","Row 2 / Shelf TOP"),
  row("P-7","Row 2 / Shelf MIDDLE"),
  row("P-1","Row 1 / Shelf TOP"),
  row("P-5","Row 2 / Shelf TOP"),
 ];
 assert.deepEqual(values.sort(compareLabelPlacement).map(x=>x.part.partNumber),
  ["P-1","P-2","P-5","P-7","P-8","P-4","P-3"]);
});

test("natural part order breaks ties within same bin",()=>{
 assert.deepEqual([row("A-11","RACK 2"),row("A-2","RACK 2")].sort(compareLabelPlacement).map(x=>x.part.partNumber),
  ["A-2","A-11"]);
});

test("warehouse printing includes all stock labels in bounded, ordered batches",()=>{
 assert.equal(MAX_PRINTED_LABELS,300);
 assert.deepEqual(labelPrintBatch(730,1,0),{perBatch:300,count:3,index:0,start:0,end:300});
 assert.deepEqual(labelPrintBatch(730,1,1),{perBatch:300,count:3,index:1,start:300,end:600});
 assert.deepEqual(labelPrintBatch(730,1,2),{perBatch:300,count:3,index:2,start:600,end:730});
 assert.deepEqual(labelPrintBatch(730,3,4),{perBatch:100,count:8,index:4,start:400,end:500});
 assert.deepEqual(labelPrintBatch(730,1,99),labelPrintBatch(730,1,2));
});
