import {env} from 'cloudflare:workers';
import {getSessionUser} from '@/lib/auth';
export async function GET(request:Request){
 const user=await getSessionUser(env.DB,request);
 if(!user||(user.role!=='manager'&&user.role!=='admin'))return Response.json({error:'Manager or administrator access required.'},{status:403});
 const result=await env.DB.prepare("SELECT h.*,e.unit AS matched_unit FROM tuneup_import_history h LEFT JOIN equipment e ON e.id=h.equipment_id ORDER BY h.source_row,h.item_name").all();
 return Response.json({rows:result.results},{headers:{'cache-control':'no-store'}});
}
