import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
export default function Register() {
  const [enabled,setEnabled]=useState(null),[pending,setPending]=useState(null),[code,setCode]=useState(""),[done,setDone]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{api.get("/registration").then(r=>setEnabled(r.data.enabled)).catch(e=>setError(errorMessage(e)));},[]);
  async function submit(event) {
    event.preventDefault();setError("");setBusy(true);
    try {
      if(pending) {
        const body={...pending,code};let response;
        try {response=await api.post("/registration/verify",body);}catch(e){if(e.response?.status===403)response=await api.post("/registration/complete",body);else throw e;}
        setDone(response.data);
      } else {
        const data=new FormData(event.currentTarget);
        const response=await api.post("/registration",{account:{name:data.get("adminName"),email:data.get("email"),password:data.get("password")},school:{name:data.get("schoolName"),city:data.get("city"),country:data.get("country"),schoolType:data.get("schoolType")}});
        setPending(response.data);
      }
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  return <main className="login-page"><section className="login-card"><h1>Register your school</h1><p>Verify your email to start a free seven-day trial. Contact the platform owner for renewal.</p>
    {error&&<p role="alert" className="alert error">{error}</p>}
    {done?<><p>Your email is verified. Your trial ends {new Date(done.expiresAt).toLocaleString()}.</p><Link to={`/school-login?school=${done.schoolId}`}>Sign in to your school</Link></>:enabled?<form onSubmit={submit}>
      {pending?<label>Email verification code<input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label>:<>
        {[["adminName","Administrator name","text"],["email","Email","email"],["password","Password (at least 12 characters)","password"],["schoolName","School name","text"],["city","City","text"],["country","Country","text"]].map(([name,label,type])=><label key={name}>{label}<input name={name} type={type} required minLength={name==="password"?12:2} maxLength={name==="password"?72: name==="email"?254:160}/></label>)}
        <label>School type<select name="schoolType">{["Nursery","Primary","Nursery and Primary","Secondary","Other"].map(v=><option key={v}>{v}</option>)}</select></label>
      </>}
      <button className="btn primary" disabled={busy}>{busy?"Please wait…":pending?"Verify and start trial":"Send verification code"}</button>
    </form>:<p>{enabled===null?"Checking availability…":"Self-registration is currently unavailable."}</p>}
    <p><Link to="/school-login">School sign in</Link></p>
  </section></main>;
}
