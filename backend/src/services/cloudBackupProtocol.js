import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { cloudUrl, cloudJson, peerInput } from "./cloudProtocol.js";
import { fail } from "./schoolConfiguration.js";
export const CHUNK_BYTES=256*1024, MAX_CLOUD_ARCHIVE=64*1024*1024;
export const schoolCodeInput=peerInput.shape.schoolCode;
export const recoveryKeyInput=z.string().regex(/^SCRK1\.[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/);
export const hash=(value)=>createHash("sha256").update(value).digest("hex");
export const equal=(a,b)=>typeof a === "string" && typeof b === "string" && a.length===b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function newRecoveryKey() {return `SCRK1.${randomUUID()}.${randomBytes(32).toString("base64url")}`;}
export function recoveryProof(schoolCode,key) { recoveryKeyInput.parse(key); schoolCodeInput.parse(schoolCode); return {keyId:z.uuid().parse(key.split(".")[1]),proof:hash(`school-cloud-recovery-auth-v1\n${schoolCode}\n${key}`)}; }
export function readCloudBackupConfig(env=process.env) {
  const mode=z.enum(["off","source","vault"]).parse(env.CLOUD_BACKUP_MODE || "off");
  if(mode==="off")return {CLOUD_BACKUP_MODE:mode};
  const peers=z.array(peerInput).max(100).parse(JSON.parse(env.CLOUD_BACKUP_PEERS || "[]"));
  if(new Set(peers.map(p=>p.schoolId)).size!==peers.length || new Set(peers.map(p=>p.schoolCode)).size!==peers.length || new Set(peers.map(p=>p.key)).size!==peers.length)throw new Error("Cloud backup peers must have distinct schools and keys.");
  if(mode==="source")return {CLOUD_BACKUP_MODE:mode,CLOUD_BACKUP_PEERS:peers,CLOUD_BACKUP_URL:cloudUrl(env.CLOUD_BACKUP_URL)};
  if(!peers.length)throw new Error("A cloud backup vault requires paired school sources.");
  const mail=new URL(env.CLOUD_BACKUP_MAIL_URL);
  const origin=cloudUrl(mail.origin);
  if(!/^\/[A-Za-z0-9/_-]+$/.test(mail.pathname)||mail.search||mail.hash||mail.username||mail.password)throw new Error("Invalid cloud backup email adapter URL.");
  return {CLOUD_BACKUP_MODE:mode,CLOUD_BACKUP_PEERS:peers,CLOUD_BACKUP_DIRECTORY:env.CLOUD_BACKUP_DIRECTORY,CLOUD_BACKUP_MAIL_URL:origin+mail.pathname,CLOUD_BACKUP_MAIL_TOKEN:z.string().min(32).parse(env.CLOUD_BACKUP_MAIL_TOKEN)};
}
const machineInput=z.object({kind:z.literal("machine"),schoolId:peerInput.shape.schoolId,schoolCode:schoolCodeInput,sourceId:z.uuid(),requestId:z.uuid(),issuedAt:z.iso.datetime(),operation:z.enum(["status","email.request","email.confirm","key.add","key.check","key.revoke","upload.begin","upload.chunk","upload.finish"]),payload:z.record(z.string(),z.unknown()),signature:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const signingData=p=>JSON.stringify(["school-cloud-backup-v1",p.schoolId,p.schoolCode,p.sourceId,p.requestId,p.issuedAt,p.operation,p.payload]);
export function signBackupRequest(peer,operation,payload,now=new Date()) {
  const input={kind:"machine",schoolId:peer.schoolId,schoolCode:peer.schoolCode,sourceId:peer.sourceId,requestId:randomUUID(),issuedAt:now.toISOString(),operation,payload};
  return {...input,signature:createHmac("sha256",Buffer.from(peer.key,"base64")).update(signingData(input)).digest("hex")};
}
export function verifyBackupRequest(config,input,now=new Date()) {
  const packet=machineInput.parse(input),peer=config.CLOUD_BACKUP_PEERS?.find(p=>p.schoolId===packet.schoolId&&p.schoolCode===packet.schoolCode&&p.sourceId===packet.sourceId);
  if(!peer || !equal(packet.signature,createHmac("sha256",Buffer.from(peer.key,"base64")).update(signingData(packet)).digest("hex")) || +now-new Date(packet.issuedAt)>120000 || +now-new Date(packet.issuedAt)<-30000)fail(403,"Cloud backup authorization failed.");
  return packet;
}
export async function backupRpc(origin,input) {return cloudJson(origin,"/api/cloud-backups/rpc",input,{maxResponse:500*1024});}
export async function sendBackupMail(config,{to,code,challengeId,purpose,schoolCode}) {
  const url=new URL(config.CLOUD_BACKUP_MAIL_URL);
  await cloudJson(url.origin,url.pathname,{requestId:challengeId,to,subject:"School cloud backup verification",text:`Your ${purpose} verification code for ${schoolCode} is ${code}. It expires in 10 minutes. Never share this code or your recovery key.`},{authorization:`Bearer ${config.CLOUD_BACKUP_MAIL_TOKEN}`});
}
