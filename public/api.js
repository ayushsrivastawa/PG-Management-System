const Auth = {
  getToken(){ return localStorage.getItem('pg_token'); },
  getRole(){ return localStorage.getItem('pg_role'); },
  getName(){ return localStorage.getItem('pg_name'); },
  setSession(token, role, name){
    localStorage.setItem('pg_token', token);
    localStorage.setItem('pg_role', role);
    localStorage.setItem('pg_name', name || '');
  },
  logout(){
    localStorage.removeItem('pg_token');
    localStorage.removeItem('pg_role');
    localStorage.removeItem('pg_name');
    window.location.href = '/login.html';
  },
  requireRole(role){
    const token = Auth.getToken();
    const r = Auth.getRole();
    if(!token || r !== role){ window.location.href = '/login.html'; }
  }
};

async function api(path, options){
  options = options || {};
  const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
  const token = Auth.getToken();
  if(token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch('/api' + path, Object.assign({}, options, { headers }));
  let data = null;
  try{ data = await res.json(); }catch(e){ /* empty body, e.g. file download */ }
  if(res.status === 401){ Auth.logout(); throw new Error('Session expired'); }
  if(!res.ok){ throw new Error((data && data.error) || 'Something went wrong'); }
  return data;
}

function showToast(msg, isError){
  const t = document.createElement('div');
  t.className = 'toast' + (isError ? ' error' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(()=>t.remove(), 2600);
}
