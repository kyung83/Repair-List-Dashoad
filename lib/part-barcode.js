// Stable, printable Code 39 labels keyed by existing catalog part IDs.
// Never use a changing vendor number as the canonical inventory identity.
// Values: NL-P-123. Original manufacturer's codes are resolved separately from
// the part-number and cross-reference information already in Inventory.
const patterns=Object.freeze({
  '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn',
  '4':'nnnwwnnnw','5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw',
  '8':'wnnwnnwnn','9':'nnwwnnwnn',
  'N':'nnnnwnnww','L':'nnwnnnnww','P':'nnwnwnnwn',
  '-':'nwnnnnwnw','*':'nwnnwnwnn',
});

const normal=value=>String(value??'').toUpperCase().replace(/[^A-Z0-9]/g,'');
export function partBarcodeValue(partId){
  const id=Number(partId);
  if(!Number.isSafeInteger(id)||id<=0)throw new Error('A valid inventory part ID is required.');
  return `NL-P-${id}`;
}
export function decodePartBarcode(value){
  const code=String(value??'').trim().toUpperCase().replace(/^\*|\*$/g,'');
  const match=/^NL-P-([1-9]\d{0,12})$/.exec(code);
  if(!match)return null;
  const id=Number(match[1]);
  return Number.isSafeInteger(id)?id:null;
}
export function code39Bars(value) {
  const code=String(value??'').toUpperCase();
  if(!code||[...code].some(ch=>!patterns[ch]||ch==='*'))
    throw new Error('Code 39 label contains unsupported characters.');
  const encoded=`*${code}*`;
  let x=12;
  const bars=[];
  for(let index=0;index<encoded.length;index++){
    const pattern=patterns[encoded[index]];
    for(let pos=0;pos<9;pos++){
      const w=pattern[pos]==='w'?2.5:1;
      if(pos%2===0)bars.push({x,width:w});
      x+=w;
    }
    if(index!==encoded.length-1)x+=1;
  }
  return {width:x+12,bars};
}
export function resolvePartBarcode(parts,value){
  const raw=String(value??'').trim();
  if(!raw)return {error:'Scan a barcode or enter a part number.'};
  const internal=decodePartBarcode(raw);
  const matches=internal!==null
    ?parts.filter(part=>part.id===internal)
    :parts.filter(part=>[part.partNumber,...(part.crossReferences??[])].some(ref=>normal(ref)===normal(raw)));
  if(matches.length===0)return {error:`No active inventory part matches "${raw}". Check the part number or add it as a cross-reference in Inventory.`};
  if(matches.length>1)return {error:`More than one inventory part matches "${raw}". Ask Parts Desk to resolve the duplicate before applying stock.`};
  return {part:matches[0]};
}
