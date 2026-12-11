import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sameJobDescriptionComparisons,selectedPairComparisons} from '../lib/technician-matched-job-comparisons.js';

const job=(id,technicianId,technician,title,hours,categoryKey='repair-type:1',comparable=true)=>({
  repairId:id,technicianId,technician,title,hours,comparable,
  category:{key:categoryKey,name:'ENGINE',scope:'Repair type',comparable:true},
});

test('exact saved repair descriptions compare only the same category and same task wording',()=>{
  const rows=[
    job(100,1,'Alice','Replace Starter',2),
    job(101,1,'Alice','REPLACE STARTER!',3),
    job(102,2,'Bob','replace starter',4),
    job(103,3,'Carlos','Replace Starter',5),
    job(104,3,'Carlos','Replace Alternator',10),
    job(105,2,'Bob','Replace Starter',8,'repair-type:2'),
    job(106,2,'Bob','Replace Starter',100,'repair-type:1',false),
    job(107,3,'Carlos','Shop Cleanup',50,'repair-type:1',false),
  ];
  const result=sameJobDescriptionComparisons(rows);
  assert.equal(result.length,3);
  const alice=result.find(x=>x.technician==='Alice');
  assert.equal(alice.jobCount,2);
  assert.equal(alice.totalHours,5);
  assert.equal(alice.averageHours,2.5);
  assert.equal(alice.peerAverageHours,4.5);
  assert.equal(alice.timeVsPeersPercent,-44.4);
  assert.deepEqual(alice.workOrderIds,[100,101]);
  assert.ok(result.every(x=>x.jobType.toLowerCase().includes('starter')));
  assert.ok(result.every(x=>x.scope==='ENGINE'));
});

test('head-to-head compares ONLY the selected two technicians',()=>{
  const rows=sameJobDescriptionComparisons([
    job(100,1,'Alice','Change Belt',2),
    job(101,1,'Alice','Change Belt',4),
    job(102,2,'Bob','Change Belt',6),
    job(103,3,'Carlos','Change Belt',12),
    job(104,3,'Carlos','Replace Alternator',1),
  ]);
  const pair=selectedPairComparisons(rows,'1','2');
  assert.equal(pair.length,2);
  const alice=pair.find(x=>x.technicianId===1);
  const bob=pair.find(x=>x.technicianId===2);
  assert.equal(alice.peerAverageHours,6);
  assert.equal(alice.peerJobs,1);
  assert.equal(alice.timeVsPeersPercent,-50);
  assert.equal(bob.peerAverageHours,3);
  assert.equal(bob.timeVsPeersPercent,100);
  assert.equal(pair.some(x=>x.technicianId===3),false);
  assert.equal(selectedPairComparisons(rows,'1','3').length,2);
  assert.deepEqual(selectedPairComparisons(rows,'1',''),rows);
});

test('two selected technicians must share the SAME job rather than showing unrelated rows',()=>{
  const rows=sameJobDescriptionComparisons([
    job(100,1,'Alice','Change Belt',2),
    job(101,2,'Bob','Change Belt',3),
    job(102,2,'Bob','Replace Starter',6),
    job(103,3,'Carlos','Replace Starter',8),
  ]);
  const pair=selectedPairComparisons(rows,'1','3');
  assert.equal(pair.length,0);
});

test('productivity report links each mechanic to job comparisons and supports both grouping views',()=>{
  const prod=readFileSync(new URL('../app/reports/technician-productivity/page.tsx',import.meta.url),'utf8');
  const comparisons=readFileSync(new URL('../app/reports/technician-productivity/comparisons/page.tsx',import.meta.url),'utf8');
  assert.match(prod,/Compare job times/);
  assert.match(prod,/comparisons\?techA=/);
  assert.match(comparisons,/Same Job Types/);
  assert.match(comparisons,/Same Repair Description/);
  assert.match(comparisons,/selectedPairComparisons/);
  assert.match(comparisons,/sameJobDescriptionComparisons/);
  assert.match(comparisons,/Head-to-head comparison/);
  assert.match(comparisons,/workOrderIds\.join/);
});
