// Synthetic answers for the spec-sheet side panel in the offline UI preview (bulkGrid). No server, no live data.
import type {MenuApi} from '../apps/standard-menu/menuApi';
import {MENU_ALLERGENS} from '../shared/menu-allergens';

const allergens=Object.fromEntries(MENU_ALLERGENS.map(a=>[a,{contains:['Cereals containing gluten','Soya'].includes(a)?'yes':['Celery','Lupin'].includes(a)?'':'no',mayContain:a==='Sesame'?'yes':''}]));
const file=(id:string,fileName:string,specificationDate:string,uploadedAt:string,note='')=>({id,productId:'qa-grid-0',supplierId:'qa-s',fileName,mime:'application/pdf',bytes:2446,specificationDate,note,uploadedAt,uploadedByName:'Preview owner',status:'unreviewed',checksum:'synthetic'});
const specs=[file('v3','sample-spec-rev3.pdf','2026-03-12','2026-12-05T10:00:00.000Z','Revision 3 from supplier'),file('v2','sample-spec-rev2.pdf','2025-02-01','2025-02-03T10:00:00.000Z')];
let pdf='';
async function samplePdf(){
 if(pdf)return pdf;
 const bytes=new Uint8Array(await (await fetch('/tests/fixtures/synthetic-spec-sheet.pdf')).arrayBuffer());
 let text='';bytes.forEach(b=>{text+=String.fromCharCode(b);});return pdf=btoa(text);
}
export const specPreviewApi:MenuApi=async body=>{
 await new Promise(resolve=>setTimeout(resolve,150));
 switch(body.action){
  case 'menu-bootstrap':return {account:{id:'qa-owner',displayName:'Preview owner',permissions:['view_menu_recipes','manage_product_specs','approve_menu_allergens']},suppliers:[],cursor:null};
  case 'menu-spec-status':return {complete:true,products:body.supplierId!=='qa-s'?{}:{
   'qa-grid-0':{count:2,latestId:'v3',latestFileName:'sample-spec-rev3.pdf',latestDate:'2026-03-12',latestUploadedAt:'2026-12-05T10:00:00.000Z',reviewedAt:'',reviewedLatest:false},
   'qa-grid-1':{count:1,latestId:'g1',latestFileName:'grid-2.pdf',latestDate:'2026-01-20',latestUploadedAt:'2026-01-21T10:00:00.000Z',reviewedAt:'2026-01-22T10:00:00.000Z',reviewedLatest:true},
   'qa-grid-3':{count:1,latestId:'g3',latestFileName:'grid-4.pdf',latestDate:'',latestUploadedAt:'2025-11-02T10:00:00.000Z',reviewedAt:'2025-11-03T10:00:00.000Z',reviewedLatest:true}}};
  case 'menu-spec-list':return {specifications:body.productId==='qa-grid-0'?specs:[],cursor:null,archived:false,productActive:true};
  case 'menu-spec-download':return {fileName:specs.find(s=>s.id===body.id)?.fileName||'sample.pdf',mime:'application/pdf',base64:await samplePdf()};
  case 'menu-spec-upload':throw new Error('Preview only: uploads are not saved.');
  case 'menu-review-get':return {review:null};
  case 'menu-review-draft':return {draft:{allergens,cerealTypes:'Wheat',nutTypes:'',vegetarian:'yes',vegan:'',model:'preview',
   evidence:'"Cereals containing gluten: Yes (wheat)" "Soya: Yes" "Sesame: No / Yes (may contain)"',
   facts:{productName:'Sample product 1',documentDate:'12 March 2026, revision 3',shelfLife:'18 months unopened; 3 days once opened, chilled',storage:'Store in a cool dry place below 25C',
    ingredients:'Rice (68%), water, rice vinegar, sugar, salt, SOYA sauce (water, SOYBEANS, WHEAT, salt)'}}};
  default:throw new Error('Not available in the preview.');
 }
};
