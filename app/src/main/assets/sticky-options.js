/* Sticky options bar: when Stickies are selected (and nothing is being edited),
   show their style options in the shared top dock, where the inline text
   formatting toolbar appears while editing. */
window.installStickyOptions=function(app){
 'use strict';
 const dock=()=>document.querySelector('#sharedFormatting'),root=document.querySelector('#modalRoot');
 const bar=document.createElement('div');bar.className='richToolbar stickyOptionsBar';bar.setAttribute('role','toolbar');bar.setAttribute('aria-label','Sticky options');
 let frame=0,shownFor='',shownBoard=null;
 const valid=c=>/^#[0-9a-f]{6}$/i.test(c||'');
 function targets(){
  const b=app.board();if(!b||!document.querySelector('#canvas:not([hidden])'))return [];
  let ids=app.ids?.()||[];
  if(!ids.length)ids=[...document.querySelectorAll('#cardLayer [data-card][aria-selected="true"],#cardLayer [data-card].selected')].map(el=>el.dataset.card);
  const set=new Set(ids);
  return b.cards.filter(c=>set.has(c.id)&&!(c.kind==='image'&&c.imageMode==='raw'));
 }
 function swatch(color,label,current){return '<button type="button" class="swatch'+(current?' current':'')+'" data-sticky-color="'+color+'" style="background:'+color+'" title="'+label+'" aria-label="'+label+' '+color+'" aria-pressed="'+current+'"></button>'}
 function paint(cards){
  const colors=new Set(cards.map(c=>(c.color||'#ffffff').toLowerCase())),current=colors.size===1?[...colors][0]:'';
  const favorites=(app.favorites?.()||[]).filter(valid).filter(c=>!app.colors.includes(c));
  const key=cards.map(c=>c.id).join(',')+'|'+current+'|'+favorites.join(',');if(key===shownFor&&bar.isConnected)return;shownFor=key;
  bar.innerHTML='<span class="stickyOptionsLabel">'+(cards.length===1?'Sticky':cards.length+' Stickies')+'</span>'
   +'<span class="stickyOptionsGroup" aria-label="Sticky color">'+app.colors.map(c=>swatch(c,'Color',c.toLowerCase()===current)).join('')+'</span>'
   +(favorites.length?'<span class="stickyOptionsGroup" aria-label="Favorite colors">'+favorites.map(c=>swatch(c,'Favorite color',c.toLowerCase()===current)).join('')+'</span>':'')
   +'<label class="stickyOptionsWheel" title="Custom color">🎨<input type="color" data-sticky-custom aria-label="Custom Sticky color" value="'+(valid(current)?current:'#ffffff')+'"></label>'
   +(cards.length===1?'<button type="button" class="outline" data-sticky-settings>More options…</button>':'');
 }
 function apply(color){if(!valid(color))return;const cards=targets();if(!cards.length)return;const b=app.board();app.mutate(()=>{for(const c of cards)c.color=color;b.updated=Date.now()},{canvasOnly:true});shownFor='';schedule()}
 bar.addEventListener('pointerdown',e=>{if(!e.target.closest('input,select'))e.preventDefault()});
 bar.addEventListener('click',e=>{const sw=e.target.closest('[data-sticky-color]');if(sw){apply(sw.dataset.stickyColor);return}if(e.target.closest('[data-sticky-settings]')){const c=targets()[0];if(c)app.settings(c.id)}});
 // The color wheel previews live and records one undo step when the person settles on a color.
 bar.addEventListener('input',e=>{if(!e.target.matches('[data-sticky-custom]'))return;for(const c of targets()){const el=document.querySelector('#cardLayer [data-card="'+CSS.escape(c.id)+'"]');if(el)el.style.backgroundColor=e.target.value}});
 bar.addEventListener('change',e=>{if(e.target.matches('[data-sticky-custom]'))apply(e.target.value)});
 bar.addEventListener('focusout',e=>{if(e.target.matches('[data-sticky-custom]'))app.redraw?.()});
 function refresh(){
  frame=0;const d=dock();if(!d)return;
  const cards=root?.firstChild?[]:targets();
  const stable=app.stable||(fn=>fn());
  if(!cards.length){if(bar.isConnected){const hide=()=>{bar.remove();shownFor='';if(!d.childElementCount)d.hidden=true};/* After switching Boards there is no on-screen content to hold still: the new Board keeps its own saved view. */app.board()?.id===shownBoard?stable(hide):hide()}return}
  paint(cards);
  if(!bar.isConnected){for(const child of [...d.children])if(child!==bar)return;stable(()=>{d.append(bar);d.hidden=false});shownBoard=app.board()?.id??null}
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(refresh)}
 new MutationObserver(schedule).observe(document.body,{subtree:true,childList:false,attributes:true,attributeFilter:['aria-selected']});
 if(root)new MutationObserver(schedule).observe(root,{childList:true});
 const layer=()=>document.querySelector('#main')||document.body;new MutationObserver(m=>{if(m.some(r=>r.target.id==='cardLayer'||r.target.id==='canvas'||r.target.id==='main'))schedule()}).observe(layer(),{childList:true,subtree:true});
 const css=document.createElement('style');css.textContent='#sharedFormatting .stickyOptionsBar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.stickyOptionsLabel{font-size:12px;font-weight:600;color:#4f4366;margin-right:4px}.stickyOptionsGroup{display:flex;gap:4px;align-items:center;padding-right:8px;border-right:1px solid #d8d0e4}.stickyOptionsBar .swatch{width:24px;height:24px;min-width:24px;padding:0;border-radius:50%;border:1px solid #0003;cursor:pointer}.stickyOptionsBar .swatch.current{outline:2px solid #796b96;outline-offset:2px}.stickyOptionsWheel{display:flex;align-items:center;gap:4px;cursor:pointer;font-size:16px}.stickyOptionsWheel input{width:28px;height:24px;padding:0;border:0;background:none;cursor:pointer}.stickyOptionsBar [data-sticky-settings]{font-size:12px;padding:4px 10px}';document.head.append(css);
 schedule();
 return {refresh:schedule};
};
