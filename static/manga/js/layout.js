export function place(el,r){['left','top','width','height'].forEach((k,i)=>el.style[k]=`${r[i]*100}%`);return el;}
export function mini(layout){const el=document.createElement('div');el.className='mini';for(const r of layout.panels){const p=document.createElement('div');p.className='panel';if(layout.border===false)p.style.borderWidth='0';el.append(place(p,r));}return el;}
