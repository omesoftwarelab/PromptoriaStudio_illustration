export async function api(path,method='GET',data){
 const r=await fetch('/api/muse/manga'+path,{method,cache:'no-store',...(data===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});
 const d=await r.json();if(!r.ok)throw Error(d.error||r.status);return d;
}
