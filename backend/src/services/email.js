import { z } from "zod";
import brand from "../../../branding/brand.json" with {type:"json"};
import { cloudUrl, cloudJson } from "./cloudProtocol.js";
export function readRegistrationConfig(env=process.env) {
  const enabled=z.enum(["true","false"]).default("false").parse(env.SELF_REGISTRATION_ENABLED)==="true";
  const notifications=z.enum(["true","false"]).default("false").parse(env.EMAIL_NOTIFICATIONS_ENABLED)==="true";
  if(!enabled&&!notifications)return {SELF_REGISTRATION_ENABLED:false,EMAIL_NOTIFICATIONS_ENABLED:false};
  const url=new URL(env.EMAIL_ADAPTER_URL || env.CLOUD_BACKUP_MAIL_URL);
  const origin=cloudUrl(url.origin);
  if(!/^\/[A-Za-z0-9/_-]+$/.test(url.pathname)||url.pathname.startsWith("//")||url.search||url.hash||url.username||url.password)throw Error("Invalid email adapter URL.");
  return {SELF_REGISTRATION_ENABLED:enabled,EMAIL_NOTIFICATIONS_ENABLED:notifications||enabled,EMAIL_ADAPTER_URL:origin+url.pathname,EMAIL_ADAPTER_TOKEN:z.string().min(32).parse(env.EMAIL_ADAPTER_TOKEN||env.CLOUD_BACKUP_MAIL_TOKEN),REGISTRATION_OTP_SECRET:z.string().min(32).parse(env.REGISTRATION_OTP_SECRET),...(enabled?{SELF_REGISTRATION_PACKAGE_ID:z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/).parse(env.SELF_REGISTRATION_PACKAGE_ID)}:{})};
}
export async function sendEmail(config,message,{send=cloudJson}={}) {
  const url=new URL(config.EMAIL_ADAPTER_URL);
  return send(url.origin,url.pathname,{...message,fromName:brand.companyName},{authorization:`Bearer ${config.EMAIL_ADAPTER_TOKEN}`});
}
const escape=value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function brandedEmail(subject,paragraphs,link) {
  const footer=`Powered by ${brand.companyName}`;
  return {subject:`${brand.productName}: ${subject}`,text:[brand.productName,...paragraphs,...(link?[link.label+": "+link.url]:[]),footer,brand.contactUrl].join("\n\n"),html:`<!doctype html><html><body style="margin:0;background:#f4f6fa;color:${brand.navy};font-family:Arial,sans-serif"><main style="max-width:580px;margin:30px auto;background:white;border-radius:12px;overflow:hidden"><header style="padding:24px;background:${brand.navy};color:${brand.gold}"><h1 style="margin:0">&#127891; ${escape(brand.productName)}</h1><p>${escape(brand.companyName)}</p></header><section style="padding:25px"><h2>${escape(subject)}</h2>${paragraphs.map(p=>`<p style="line-height:1.7">${escape(p)}</p>`).join("")}${link?`<p><a href="${escape(link.url)}">${escape(link.label)}</a></p>`:""}<hr><p><a href="${escape(brand.contactUrl)}">${escape(footer)}</a></p></section></main></body></html>`};
}
