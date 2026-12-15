// Natural row/shelf order for putting printed labels onto their actual shelves.
// Missing locations are deliberately last; ties use the part number.
const natural=new Intl.Collator("en",{numeric:true,sensitivity:"base"});
const clean=(value)=>String(value??"").replace(/\s+/g," ").trim();
const rowOf=(bin)=>clean(bin).match(/\brow[\s-]*([a-z0-9]+)\b/i)?.[1]??"";
const shelfOf=(bin)=>clean(bin).match(/\bshelf[\s-]*([a-z0-9]+)\b/i)?.[1]??"";
const shelfRank=(name)=>{
 const shelf=clean(name).toLowerCase();
 if(shelf==="top"||shelf==="upper")return 0;
 if(shelf==="middle"||shelf==="mid"||shelf==="center")return 1;
 if(shelf==="bottom"||shelf==="lower")return 2;
 return 3;
};
export function compareLabelPlacement(a,b){
 const aBin=clean(a.stock?.binLocation),bBin=clean(b.stock?.binLocation);
 if(!aBin||!bBin){
  if(!aBin&&bBin)return 1;
  if(aBin&&!bBin)return -1;
 }
 const aRow=rowOf(aBin),bRow=rowOf(bBin);
 if(aRow&&bRow){
  const rowDiff=natural.compare(aRow,bRow);
  if(rowDiff)return rowDiff;
  const aShelf=shelfOf(aBin),bShelf=shelfOf(bBin);
  if(aShelf&&bShelf){
   const rankDiff=shelfRank(aShelf)-shelfRank(bShelf);
   if(rankDiff)return rankDiff;
   const shelfDiff=natural.compare(aShelf,bShelf);
   if(shelfDiff)return shelfDiff;
  }
 } else if(aRow||bRow){
  return aRow?-1:1;
 }
 const binDiff=natural.compare(aBin,bBin);
 return binDiff||natural.compare(clean(a.part?.partNumber),clean(b.part?.partNumber));
}
export const MAX_PRINTED_LABELS=300;
// Copies count toward the maximum, so each batch stays within printer limits.
export function labelPrintBatch(totalParts,copies,batchIndex){
 const perBatch=Math.max(1,Math.floor(MAX_PRINTED_LABELS/Math.max(1,copies)));
 const count=Math.ceil(Math.max(0,totalParts)/perBatch);
 const index=Math.max(0,Math.min(Math.trunc(batchIndex)||0,count-1));
 const start=index*perBatch;
 return {perBatch,count,index,start,end:Math.min(totalParts,start+perBatch)};
}
