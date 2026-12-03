import { Router } from "express";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { School } from "../models/School.js";
import { User } from "../models/User.js";
import { newAccountInput } from "../validation/account.js";
import { EmailVerification } from "../services/emailVerification.js";
import { brandedEmail } from "../services/email.js";
import { fail } from "../services/schoolConfiguration.js";

const input = z.object({
  account: newAccountInput,
  school: z.object({name:z.string().trim().min(2).max(160),city:z.string().trim().min(2).max(80),country:z.string().trim().min(2).max(80),schoolType:z.enum(["Nursery","Primary","Nursery and Primary","Secondary","Other"])}).strict(),
}).strict();
export function registrationRoutes(config, licenses, outbox) {
  const router=Router();
  const enabled=config.SELF_REGISTRATION_ENABLED===true && config.LICENSE_MODE==="issuer";
  router.get("/", (_req,res)=>res.json({enabled}));
  router.use((_req,_res,next)=>{if(!enabled)fail(403,"Self-registration is unavailable.");next();});
  router.use(rateLimit({windowMs:600000,limit:10,standardHeaders:"draft-8",legacyHeaders:false}));
  const collection=name=>mongoose.connection.db.collection("_registration"+name);
  const verification=new EmailVerification({collection,secret:config.REGISTRATION_OTP_SECRET,send:async message=>{
    await collection("Pending").updateOne({_id:message.schoolCode},{$set:{lastChallengeId:message.challengeId}});
    await outbox.enqueue(`otp:${message.challengeId}`,{to:message.to,...brandedEmail("Verify your email",[`Your verification code is ${message.code}. It expires in ten minutes.`])},{kind:"otp",registrationId:message.schoolCode,challengeId:message.challengeId,expiresAt:new Date(Date.now()+600000)});
  }});
  let indexes;
  router.use(async (_req,_res,next)=>{
    indexes ||= Promise.all(["Pending","Challenges","Limits"].map(name=>collection(name).createIndex({expiresAt:1},{expireAfterSeconds:0}))).catch(error=>{indexes=null;throw error;});
    await indexes;next();
  });
  router.post("/",async(req,res)=>{
    const value=input.parse(req.body);
    await verification.throttle(`email:${verification.proof(value.account.email)}`);
    if(await User.exists({email:value.account.email}))fail(409,"An account already uses this email. Sign in instead.");
    const registrationId=randomUUID();
    const pending={_id:registrationId,school:value.school,account:{name:value.account.name,email:value.account.email,passwordHash:await bcrypt.hash(value.account.password,12)},expiresAt:new Date(Date.now()+600000)};
    await collection("Pending").insertOne(pending);
    // The outbox only sends the latest challenge associated with this pending registration.
    const challenge=await verification.challenge(registrationId,value.account.email,"registration");
    await collection("Pending").updateOne({_id:registrationId},{$set:{lastChallengeId:challenge.challengeId}});
    res.status(202).json({registrationId,...challenge});
  });
  router.post("/verify",async(req,res)=>{
    const {registrationId,challengeId,code}=z.object({registrationId:z.uuid(),challengeId:z.uuid(),code:z.string().regex(/^\d{6}$/)}).strict().parse(req.body);
    await verification.consume({challengeId,code},registrationId,"registration");
    // Retain verified state if provisioning is temporarily unavailable, allowing safe retries.
    await collection("Pending").updateOne({_id:registrationId,lastChallengeId:challengeId,expiresAt:{$gt:new Date()}},{$set:{verifiedAt:new Date()}});
    res.json(await completeRegistration(registrationId));
  });
  async function completeRegistration(id) {
    const session=await mongoose.startSession();let result;
    try {await session.withTransaction(async()=>{
      const pending=await collection("Pending").findOne({_id:id,verifiedAt:{$exists:true},expiresAt:{$gt:new Date()}},{session});
      if(!pending)fail(403,"Registration is invalid or expired.");
      if(pending.completed){result=pending.result;return;}
      const userId=new mongoose.Types.ObjectId();
      const [school]=await School.create([{...pending.school,createdBy:userId,backupOwnerId:userId,email:pending.account.email}],{session});
      await User.create([{_id:userId,...pending.account,role:"school_admin",schoolId:school._id}],{session});
      const trial=await licenses.provisionSelfServiceTrial(school,session);
      result={schoolId:String(school._id),expiresAt:trial.payload.expiresAt};
      await collection("Pending").updateOne({_id:id},{$set:{completed:true,result},$unset:{account:""}},{session});
      await outbox.enqueue(`welcome:${id}`,{to:school.email,...brandedEmail("Your school is ready",["Your email is verified and your seven-day trial has started."],{label:"Sign in",url:`${config.FRONTEND_ORIGIN}/school-login?school=${school._id}`})},{kind:"welcome",schoolCode:school.schoolCode,userId:String(userId)},session);
    });}finally{await session.endSession();}
    return result;
  }
  // A verified registration can retry provisioning without consuming its code twice.
  router.post("/complete",async(req,res)=>{
    const {registrationId,challengeId,code}=z.object({registrationId:z.uuid(),challengeId:z.uuid(),code:z.string().regex(/^\d{6}$/)}).strict().parse(req.body);
    const challenge=await collection("Challenges").findOne({_id:challengeId,schoolCode:registrationId,purpose:"registration",used:true});
    if(!challenge || challenge.codeHash!==verification.proof(challengeId+code))fail(403,"Verification is required.");
    res.json(await completeRegistration(registrationId));
  });
  return router;
}
