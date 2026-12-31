import { NextResponse } from "next/server";
import { FieldValue, FieldPath } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError, staff, requireRole, requireWrites } from "../../../lib/admin";
import { membershipExpiry, normalizeReference } from "../../../lib/domain.mjs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const grant = z.object({ action:z.literal("grant"), uid:id, plan:z.enum(["plus","premium"]), days:z.number().int().min(1).max(366), channel:z.enum(["bank","easypaisa","complimentary"]), amount:z.number().finite().nonnegative().max(10000000), reference:z.string().trim().max(100), reason:z.string().trim().min(10).max(500) }).strict();
const revoke = z.object({action:z.literal("revoke"),uid:id,reason:z.string().trim().min(10).max(500)}).strict();
const ticket = z.object({action:z.literal("ticket"),id, status:z.enum(["open","in_review","resolved"]),reason:z.string().trim().min(10).max(500)}).strict();
const schema = z.discriminatedUnion("action",[grant,revoke,ticket]);
function result(value: unknown, status=200) { return NextResponse.json(value,{status,headers:{"Cache-Control":"no-store"}}); }
function error(e: unknown) { if(e instanceof ApiError) return result({error:e.message},e.status); console.error("Admin operation failed",e instanceof Error?e.name:"unknown");return result({error:"Operation failed. Check the server configuration and permissions."},500); }
const str=(v: unknown)=>typeof v==="string"?v.slice(0,2000):"";
const ms=(v: unknown)=>typeof v==="number"?v: v && typeof (v as {toMillis?:unknown}).toMillis==="function"?(v as {toMillis:()=>number}).toMillis():null;
export async function GET(req: Request) {
  try {
    const {db,uid,roles,auth}=await staff(req); const url=new URL(req.url); const section=url.searchParams.get("section")??"overview";
    if (section==="overview") {
      const counts:Record<string,number>={};
      const queries:[string,string,string][]=[["users","userDirectory","users"],["memberships","adminMemberships","billing"],["pendingKyc","userVerifications","kyc"],["tickets","supportTickets","support"]];
      for(const [name,collection,role] of queries) if(roles.includes(role)) counts[name]=(await (name==="pendingKyc"?db.collection(collection).where("status","==","pending"):db.collection(collection)).count().get()).data().count;
      return result({uid,roles,counts,writesEnabled:process.env.ADMIN_WRITES_ENABLED==="true",project:process.env.FIREBASE_PROJECT_ID});
    }
    if(section==="lookup"){
      requireRole(roles,"billing");const parsed=id.safeParse(url.searchParams.get("uid"));if(!parsed.success)throw new ApiError(400,"Enter a valid user UID.");
      const user=await auth.getUser(parsed.data).catch(()=>{throw new ApiError(404,"User not found.");});
      return result({uid:user.uid,name:user.displayName??"",disabled:user.disabled});
    }
    const maps: Record<string,{collection:string,role:string}>={users:{collection:"userDirectory",role:"users"},memberships:{collection:"adminMemberships",role:"billing"},payments:{collection:"adminPaymentRecords",role:"billing"},kyc:{collection:"userVerifications",role:"kyc"},support:{collection:"supportTickets",role:"support"},audit:{collection:"adminAudit",role:"audit"}};
    const map=maps[section];if(!map)throw new ApiError(404,"Unknown section.");requireRole(roles,map.role);
    let query=db.collection(map.collection).orderBy(FieldPath.documentId()).limit(51);
    const cursor=url.searchParams.get("cursor");if(cursor){if(!id.safeParse(cursor).success)throw new ApiError(400,"Invalid page cursor.");query=query.startAfter(cursor);}
    const snapshot=await query.get();const docs=snapshot.docs.slice(0,50);
    const rows=docs.map(doc=>{const d=doc.data();switch(section){
      case "users":return {id:doc.id,name:str(d.name),username:str(d.username),verified:d.verified===true,status:d.verified===true?"verified":"unverified"};
      case "memberships":return {id:doc.id,plan:str(d.plan),status:d.status==="active"&&Number(d.expiresAtMs)<=Date.now()?"expired":str(d.status),expiresAtMs:ms(d.expiresAtMs),channel:str(d.channel)};
      case "payments":return {id:doc.id,uid:str(d.uid),plan:str(d.plan),channel:str(d.channel),amount:d.amount,currency:"PKR",status:"recorded",createdAt:ms(d.createdAt)};
      case "kyc":return {id:doc.id,status:str(d.status),createdAt:ms(d.createdAt??d.submittedAt)};
      case "support":return {id:doc.id,uid:str(d.author),subject:str(d.subject),category:str(d.category),message:str(d.message),status:str(d.adminStatus)||"open",createdAt:ms(d.createdAt)};
      default:return {id:doc.id,actor:str(d.actor),action:str(d.action),target:str(d.target),reason:str(d.reason),createdAt:ms(d.createdAt)};
    }});
    return result({rows,next:snapshot.size>50?docs.at(-1)?.id:null});
  }catch(e){return error(e);}
}
export async function POST(req:Request){
 try {
  const {db,uid,roles,auth}=await staff(req);requireWrites();
  if(!req.headers.get("content-type")?.includes("application/json"))throw new ApiError(415,"JSON required.");
  const raw=await req.text();if(raw.length>10000)throw new ApiError(413,"Request too large.");let body;try{body=JSON.parse(raw);}catch{throw new ApiError(400,"Invalid JSON.");}
  const parse=schema.safeParse(body);if(!parse.success)throw new ApiError(400,"Check all fields and provide a reason of at least 10 characters.");
  const p=parse.data;const audit=db.collection("adminAudit").doc();
  if(p.action==="grant"){
    requireRole(roles,"billing");
    if(p.channel==="complimentary"?(p.amount!==0||p.reference!==""):(p.amount<=0||normalizeReference(p.reference).length<5))throw new ApiError(400,"A paid record requires a positive amount and verified external transaction reference. Complimentary access requires zero amount and no reference.");
    const user=await auth.getUser(p.uid).catch(()=>{throw new ApiError(404,"User not found.");});if(user.disabled)throw new ApiError(409,"Account is disabled.");
    const ref=db.collection("adminMemberships").doc(p.uid);
    const paymentId=p.channel==="complimentary"?audit.id:createHash("sha256").update(p.channel+":"+normalizeReference(p.reference)).digest("hex");
    const payment=db.collection("adminPaymentRecords").doc(paymentId);
    await db.runTransaction(async tx=>{
      const [current,duplicate]=await Promise.all([tx.get(ref),tx.get(payment)]);
      if(duplicate.exists)throw new ApiError(409,"This payment reference has already been recorded.");
      let expiry:number;try{expiry=membershipExpiry(current.data(),p.plan,p.days,Date.now());}catch(e){throw new ApiError(409,(e as Error).message);}
      tx.set(ref,{uid:p.uid,plan:p.plan,status:"active",expiresAtMs:expiry,channel:p.channel,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
      tx.create(payment,{uid:p.uid,plan:p.plan,channel:p.channel,amount:p.amount,currency:"PKR",createdAt:FieldValue.serverTimestamp(),recordedBy:uid});
      tx.create(audit,{actor:uid,action:"grant_manual_membership",target:p.uid,reason:p.reason,createdAt:FieldValue.serverTimestamp()});
    });
  } else if(p.action==="revoke"){
    requireRole(roles,"billing");const ref=db.collection("adminMemberships").doc(p.uid);
    await db.runTransaction(async tx=>{const current=await tx.get(ref);if(!current.exists)throw new ApiError(404,"Manual membership not found.");tx.update(ref,{status:"revoked",updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});tx.create(audit,{actor:uid,action:"revoke_manual_membership",target:p.uid,reason:p.reason,createdAt:FieldValue.serverTimestamp()});});
  }else{
    requireRole(roles,"support");const ref=db.collection("supportTickets").doc(p.id);
    await db.runTransaction(async tx=>{const current=await tx.get(ref);if(!current.exists)throw new ApiError(404,"Ticket not found.");tx.update(ref,{adminStatus:p.status,adminUpdatedAt:FieldValue.serverTimestamp()});tx.create(audit,{actor:uid,action:"update_support_ticket",target:p.id,reason:p.reason,createdAt:FieldValue.serverTimestamp()});});
  }
  return result({ok:true});
 }catch(e){return error(e);}
}
