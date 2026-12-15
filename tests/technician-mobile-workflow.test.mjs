import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

async function read(path){return readFile(new URL(`../${path}`,import.meta.url),'utf8');}

test('working users get one-tap phone navigation without losing Repair Board access',async()=>{
  const[dock,layout,css]=await Promise.all([
    read('app/technician-mobile-dock.tsx'),
    read('app/layout.tsx'),
    read('app/technician-mobile-dock.css'),
  ]);
  assert.match(layout,/TechnicianMobileDock/);
  assert.match(layout,/technician-mobile-dock\.css/);
  assert.match(dock,/import Link from "next\/link"/);
  assert.match(dock,/<Link href="\/repair-board"/);
  assert.match(dock,/<Link href="\/shop"/);
  assert.match(dock,/<Link href="\/unit"/);
  assert.doesNotMatch(dock,/<a href="\/repair-board"/);
  assert.match(dock,/technicianId/);
  assert.match(dock,/WORKING NOW/);
  assert.match(dock,/tech-active-work-ribbon/);
  assert.match(dock,/activeTimer/);
  assert.match(css,/body\.technician-mobile-enabled \.app-sidebar\{display:none!important\}/);
  assert.match(css,/body\.technician-mobile-enabled \.app-shell-content\{margin-left:0!important/);
  assert.match(css,/grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
});

test('mobile Repair Board navigation stays inside the app shell instead of reloading the desktop shell',async()=>{
  const dock=await read('app/technician-mobile-dock.tsx');
  assert.match(dock,/import Link from "next\/link"/);
  assert.match(dock,/<Link href="\/repair-board"/);
  assert.match(dock,/moreLinks\.map\(\(\[label,href\]\)=><Link/);
  assert.match(dock,/<Link className="tech-active-work-ribbon" href="\/shop"/);
});

test('mobile More menu keeps sign out available when the desktop sidebar is hidden',async()=>{
  const[dock,css]=await Promise.all([
    read('app/technician-mobile-dock.tsx'),
    read('app/technician-mobile-dock.css'),
  ]);
  assert.match(dock,/async function signOut/);
  assert.match(dock,/fetch\("\/api\/auth\/logout",\{method:"POST"\}\)/);
  assert.match(dock,/window\.location\.assign\("\/login"\)/);
  assert.match(dock,/tech-mobile-more-signout/);
  assert.match(dock,/>Sign out</);
  assert.match(css,/\.tech-mobile-more-user\{/);
  assert.match(css,/\.tech-mobile-more-signout\{/);
});

test('PM and annual inspection stays on existing workflow but gains guided phone and tablet controls',async()=>{
  const[panel,question,shopLayout,css]=await Promise.all([
    read('app/shop/maintenance-checklist-panel-v2.tsx'),
    read('app/shop/inspection-question.tsx'),
    read('app/shop/layout.tsx'),
    read('app/shop/tech-workflow.css'),
  ]);
  assert.match(shopLayout,/tech-shop-shell/);
  assert.match(shopLayout,/tech-workflow\.css/);
  assert.match(panel,/TECHNICIAN INSPECTION/);
  assert.match(panel,/tech-maintenance-tabs/);
  assert.match(panel,/tech-section-strip/);
  assert.match(panel,/>Inspection /);
  assert.match(panel,/>Repairs /);
  assert.match(panel,/>Future /);
  assert.match(panel,/>Finish /);
  assert.match(panel,/InspectionRepairSummary/);
  assert.match(panel,/MaintenanceFinalActions/);
  assert.match(panel,/InspectionFinal/);
  assert.match(panel,/\/api\/maintenance-checklist/);
  assert.match(panel,/\/api\/maintenance-subrepairs/);
  assert.match(panel,/PM\/Annual labor keeps running/);
  assert.match(question,/PASS/);
  assert.match(question,/FAIL/);
  assert.match(question,/N\/A/);
  assert.match(question,/capture="environment"/);
  assert.match(css,/\.tech-shop-shell \.easy-result-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)!important/);
  assert.match(css,/\.tech-shop-shell \.easy-check-nav\{position:sticky;bottom:82px/);
});

test('mobile first paint never flashes the sidebar before the working manager role resolves',async()=>{
  const[dock,css,layout]=await Promise.all([
    read('app/technician-mobile-dock.tsx'),
    read('app/technician-mobile-dock.css'),
    read('app/layout.tsx'),
  ]);
  assert.match(layout,/import "\.\/technician-mobile-dock\.css"/);
  assert.match(css,/@media\(max-width:900px\)\{[\s\S]*?body:not\(:has\(\[data-mobile-sidebar-ready\]\)\) \.app-sidebar\{display:none!important\}/);
  assert.match(css,/body:not\(:has\(\[data-mobile-sidebar-ready\]\)\) \.app-shell-content\{margin-left:0!important;transition:none!important\}/);
  assert.match(dock,/const\[navigationResolved,setNavigationResolved\]=useState\(false\)/);
  assert.match(dock,/finally\{\s*if\(!cancelled\)setNavigationResolved\(true\)/);
  assert.match(dock,/if\(!enabled\)return navigationResolved\?<span hidden data-mobile-sidebar-ready="true"\/>:null/);
  assert.match(dock,/user\.role==="mechanic"\|\|user\.technicianId/);
  assert.match(dock,/catch\{\s*\/\/ Keep the last known navigation role[^\n]*\n\s*if\(!cancelled\)setTimer\(null\)/);
});
