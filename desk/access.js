const login=document.querySelector("#login"), status=document.querySelector("#access");
const origin="https://getphonepact.com";
const url="https://us-central1-phonepact-001.cloudfunctions.net/phonePactDesk/";
async function setup(){
  if(window.top!==window.self||location.origin!==origin)throw Error();
  const [{initializeApp},A]=await Promise.all([
    import("https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js")
  ]);
  const app=initializeApp({
    apiKey: 'AIzaSyCKNp_0zuaTTvnltg2747n4YvHpZnQkFT4',
    authDomain: 'phonepact-001.firebaseapp.com',
    projectId: 'phonepact-001',
    appId: '1:169249513326:web:b21d40605c13ca71b6eb7f',
  },"phonepact-private-desk");
  const auth=A.initializeAuth(app,{persistence:A.inMemoryPersistence,popupRedirectResolver:A.browserPopupRedirectResolver});
  const provider=new A.GoogleAuthProvider();
  provider.setCustomParameters({prompt:"select_account"});
  let dispose;
  const lock=()=>{
    dispose?.();
    document.body.classList.add("locked");
    document.querySelector("#workspace")?.replaceChildren();
    document.querySelector("#metrics")?.replaceChildren();
    location.reload();
  };
  window.addEventListener("pagehide",()=>{document.body.classList.add("locked")});
  window.addEventListener("pageshow",e=>{if(e.persisted)lock()});
  async function request(route,opts={}){
    const user=auth.currentUser;
    if(!user)throw Error();
    let token;
    try{token=await user.getIdToken()}catch{lock();throw Error()}
    const res=await fetch(url+route,{...opts,cache:"no-store",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
      headers:{Authorization:"Bearer "+token,"X-Desk":"1","Content-Type":"application/json"},signal:AbortSignal.timeout(45000)});
    if((res.status===401||res.status===403)&&!document.body.classList.contains("locked")) lock();
    return res;
  }
  login.disabled=false;
  login.onclick=async()=>{
    login.disabled=true;
    status.textContent="Waiting for Google…";
    let forbidden=false;
    try{
      await A.signInWithPopup(auth,provider);
      status.textContent="Checking access…";
      const response=await request("state");
      forbidden=response.status===403;
      if(!response.ok)throw Error();
      const data=await response.json();
      const {openDesk,closeDesk}=await import("./desk.js");
      dispose=closeDesk;
      document.querySelector("#logout").onclick=()=>A.signOut(auth).finally(lock);
      document.body.classList.remove("locked");
      openDesk(data,request);
    }catch(e){
      if(!document.body.classList.contains("locked"))return lock();
      await A.signOut(auth).catch(()=>{});
      login.disabled=false;
      status.textContent=forbidden?"This account doesn’t have access. Choose another Google account.":e.code==="auth/popup-blocked"?"Allow the Google sign-in window and try again.":"Couldn’t open Desk. Check your connection and try again.";
    }
  };
}
setup().catch(()=>{status.textContent="Open Desk directly on getphonepact.com and allow Google sign-in. Reload to retry."});
