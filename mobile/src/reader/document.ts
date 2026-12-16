import { epubRuntime, zipRuntime } from './runtime';

export function readerDocument(options: { encoded?: string; publicationUri?: string; cfi: string | null; paper: string; ink: string; saved: string }) {
  const safe = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
  const script = (value: string) => value.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  *{box-sizing:border-box}html,body{margin:0;height:100%;background:${options.paper};color:${options.ink};font:15px system-ui}button,select,input{font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:6px;min-height:44px;padding:6px 12px}button:focus-visible,input:focus-visible{outline:3px solid #b8474f}button:disabled{opacity:.35}#tools{height:56px;display:flex;gap:7px;align-items:center;padding:5px 8px;border-bottom:1px solid #8885}body.focus-reading #tools,body.focus-reading #reader-footer,body.focus-reading #panel{display:none}body.focus-reading #viewer{height:100%}#tools button{flex:1;padding:4px;font-size:13px}#viewer{height:calc(100% - 108px)}#reader-footer{height:52px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:3px 12px;border-top:1px solid #8885}#text-zoom{display:flex;align-items:center;gap:8px}#text-zoom button{width:44px;padding:4px;font:20px Georgia}#zoom-level{min-width:42px;text-align:center;font-size:12px}#progress{font-size:12px}#panel{position:absolute;top:56px;bottom:52px;inset-inline:0;background:${options.paper};padding:18px;overflow:auto;z-index:9}#panel[hidden]{display:none}#panel button{display:block;width:100%;margin-bottom:10px;text-align:start}#panel h2{font:24px Georgia}#status{position:absolute;top:40%;width:100%;text-align:center;padding:24px}label{display:flex;justify-content:space-between;align-items:center;margin:20px 0;gap:16px}.size-control{display:flex;flex-direction:column;align-items:stretch;gap:8px}.size-control output{font-weight:600}.size-control input{width:100%;accent-color:#b8474f}.reader-hint{font-size:13px;line-height:1.6;opacity:.75}</style></head><body>
  <nav id="tools" aria-label="Reader controls"><button id="contents">Contents</button><button id="appearance">Aa</button><button id="markers">Bookmarks</button><button id="focus" aria-label="Enter distraction-free reading">Focus</button></nav><div id="status" role="status">Opening your book…</div><div id="viewer"></div><footer id="reader-footer"><div id="text-zoom" role="group" aria-label="Text size"><button id="zoom-out" aria-label="Decrease text size">A−</button><output id="zoom-level" aria-label="Current text size">112%</output><button id="zoom-in" aria-label="Increase text size">A+</button></div><span id="progress" aria-label="Reading progress">0% read</span></footer><section id="panel" hidden role="dialog" aria-modal="true" aria-label="Reader options"></section>
  <script>${script(zipRuntime)}</script><script>${script(epubRuntime)}</script><script>
  (async()=>{const send=(type,data={})=>window.ReactNativeWebView.postMessage(JSON.stringify({type,...data}));
  const panel=document.getElementById('panel'); let saved;try{saved=JSON.parse(${safe(options.saved)})}catch{};saved={size:112,spacing:1.72,bookmarks:[],...saved,theme:'auto'};saved.size=Math.max(75,Math.min(400,Number(saved.size)||112));if(!Array.isArray(saved.bookmarks))saved.bookmarks=[];let cfi=${safe(options.cfi)},fraction=0;
  const save=()=>send('settings',{value:JSON.stringify(saved)});
  const palettes={auto:[${safe(options.paper)},${safe(options.ink)}],paper:['#fbf8f0','#262623'],night:['#121313','#f0eade'],sepia:['#e9dcc2','#332b21']};
  try{let source=${safe(options.publicationUri || null)};if(!source){const raw=atob(${safe(options.encoded || '')}),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);source=bytes.buffer}
  const publication=typeof source==='string'?ePub(source,{openAs:'epub'}):ePub(source);const rendition=publication.renderTo('viewer',{width:'100%',height:'100%',flow:'scrolled-doc',manager:'continuous',allowScriptedContent:false});
  let apply;
  const sizeUi=()=>{document.getElementById('zoom-level').textContent=saved.size+'%';document.getElementById('zoom-out').disabled=saved.size<=75;document.getElementById('zoom-in').disabled=saved.size>=400;const input=document.getElementById('text-size');if(input)input.value=String(saved.size);const output=document.getElementById('text-size-value');if(output)output.textContent=saved.size+'%'};
  const setSize=(value,persist=true)=>{const size=Math.max(75,Math.min(400,Math.round(value)));if(size!==saved.size){saved.size=size;apply();sizeUi()}if(persist)save()};
  document.getElementById('zoom-in').onclick=()=>setSize(saved.size+10);document.getElementById('zoom-out').onclick=()=>setSize(saved.size-10);sizeUi();
  let focused=false,lastTouchToggle=0;
  const setFocus=value=>{focused=Boolean(value);panel.hidden=true;document.body.classList.toggle('focus-reading',focused);send('focus',{focused});requestAnimationFrame(()=>rendition.resize());};
  window.sanctumSetFocus=setFocus;
  const toggleFocus=()=>setFocus(!focused);
  document.getElementById('focus').onclick=()=>setFocus(true);
  // EPUB text lives in separate iframe documents, including chapters loaded later.
  rendition.hooks.content.register(content=>{
    const doc=content.document;let first=null,down=null,pinch=null,zoomFrame=null;
    doc.documentElement.style.touchAction='pan-y';
    doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&focused){event.preventDefault();setFocus(false)}});
    const toggle=()=>{doc.getSelection()?.removeAllRanges();toggleFocus()};
    doc.addEventListener('dblclick',event=>{if(Date.now()-lastTouchToggle<700||event.target.closest('a,button,input,select,textarea'))return;event.preventDefault();toggle()});
    doc.addEventListener('pointerdown',event=>{if(event.isPrimary!==false)down={x:event.clientX,y:event.clientY,time:Date.now()};else{down=null;first=null}});
    doc.addEventListener('pointercancel',()=>{down=null;first=null});
    doc.addEventListener('pointerup',event=>{
      if(event.pointerType!=='touch'||!down)return;
      const now=Date.now(),start=down;down=null;
      if(event.target.closest('a,button,input,select,textarea')||now-start.time>300||Math.hypot(event.clientX-start.x,event.clientY-start.y)>12){first=null;return}
      if(first&&now-first.time<350&&Math.hypot(event.clientX-first.x,event.clientY-first.y)<28){event.preventDefault();first=null;lastTouchToggle=now;toggle()}
      else first={x:event.clientX,y:event.clientY,time:now};
    });
    const distance=touches=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY);
    doc.addEventListener('touchstart',event=>{if(event.touches.length===2){event.preventDefault();down=null;first=null;pinch={distance:Math.max(1,distance(event.touches)),size:saved.size}}},{passive:false});
    doc.addEventListener('touchmove',event=>{if(!pinch||event.touches.length!==2)return;event.preventDefault();const value=pinch.size*distance(event.touches)/pinch.distance;pinch.value=value;if(zoomFrame)cancelAnimationFrame(zoomFrame);zoomFrame=requestAnimationFrame(()=>{zoomFrame=null;setSize(value,false)})},{passive:false});
    const endPinch=event=>{if(pinch&&event.touches.length<2){const value=pinch.value??saved.size;pinch=null;down=null;first=null;lastTouchToggle=Date.now();if(zoomFrame){cancelAnimationFrame(zoomFrame);zoomFrame=null}setSize(value)}};
    doc.addEventListener('touchend',endPinch);doc.addEventListener('touchcancel',endPinch);
  });
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&focused)setFocus(false)});
  apply=()=>{const [paper,ink]=palettes[saved.theme]||palettes.auto;document.body.style.background=paper;document.body.style.color=ink;panel.style.background=paper;rendition.themes.default({body:{color:ink,'background-color':paper,'line-height':String(saved.spacing),'overflow-wrap':'anywhere',padding:'0 6vw!important'},img:{'max-width':'100%!important'}});rendition.themes.override('font-size',saved.size+'%',true);};
  apply();await publication.ready;
  const update=location=>{cfi=location?.start?.cfi||cfi;fraction=publication.locations.length()?publication.locations.percentageFromCfi(cfi):location?.start?.percentage||0;fraction=Math.max(0,Math.min(1,Number(fraction)||0));document.getElementById('progress').textContent=Math.round(fraction*100)+'% read';send('progress',{cfi,fraction});};
  rendition.on('relocated',update);await rendition.display(cfi||undefined);document.getElementById('status').remove();
  // Long novels can contain thousands of chapters. Their reading position
  // remains usable while locations are generated, and failures are handled.
  publication.locations.generate(1200).then(()=>update(rendition.currentLocation())).catch(()=>{});
  let returnFocus;const close=()=>{panel.hidden=true;returnFocus?.focus()};const button=(text,handler)=>{const b=document.createElement('button');b.textContent=text;b.onclick=handler;panel.append(b);return b};
  const open=title=>{returnFocus=document.activeElement;panel.replaceChildren();panel.hidden=false;button('Close',close);const h=document.createElement('h2');h.textContent=title;panel.append(h);panel.querySelector('button').focus()};
  document.getElementById('contents').onclick=async()=>{open('Contents');const nav=await publication.loaded.navigation;const add=(items,depth=0)=>items.forEach(item=>{const b=button(item.label.trim(),()=>{rendition.display(item.href);close()});b.style.paddingLeft=(12+depth*16)+'px';if(item.subitems)add(item.subitems,depth+1)});add(nav.toc);if(!nav.toc.length){const p=document.createElement('p');p.textContent='This book has no table of contents.';panel.append(p)}};
  document.getElementById('appearance').onclick=()=>{open('Reading appearance');const field=(name,values,current,change)=>{const label=document.createElement('label');label.textContent=name;const select=document.createElement('select');values.forEach(([value,text])=>{const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option)});select.value=String(current);select.onchange=()=>{change(select.value);apply();save()};label.append(select);panel.append(label)};
  const sizeLabel=document.createElement('label');sizeLabel.className='size-control';sizeLabel.htmlFor='text-size';sizeLabel.append('Text size ');const output=document.createElement('output');output.id='text-size-value';output.textContent=saved.size+'%';sizeLabel.append(output);const slider=document.createElement('input');slider.id='text-size';slider.type='range';slider.min='75';slider.max='400';slider.step='1';slider.value=String(saved.size);slider.setAttribute('aria-label','Text size');slider.oninput=()=>setSize(Number(slider.value));sizeLabel.append(slider);panel.append(sizeLabel);const hint=document.createElement('p');hint.className='reader-hint';hint.textContent='Pinch the text to resize it, or use A− and A+ while reading. Your text size is saved for this book.';panel.append(hint);button('Reset text size',()=>setSize(112));field('Line spacing',[[1.4,'Compact'],[1.72,'Comfortable'],[2,'Spacious']],saved.spacing,value=>saved.spacing=Number(value));};
  const markers=()=>{open('Bookmarks');button('Bookmark this page',()=>{if(cfi&&!saved.bookmarks.some(b=>b.cfi===cfi)){saved.bookmarks.push({cfi,label:Math.round(fraction*100)+'% · '+new Date().toLocaleDateString()});save()}markers()});saved.bookmarks.forEach((marker,index)=>{button(marker.label,()=>{rendition.display(marker.cfi);close()});const remove=button('Remove bookmark',()=>{saved.bookmarks.splice(index,1);save();markers()});remove.style.fontSize='12px'})};document.getElementById('markers').onclick=markers;
  document.addEventListener('keydown',event=>{if(panel.hidden)return;if(event.key==='Escape')close();if(event.key==='Tab'){const list=[...panel.querySelectorAll('button,select,input')];if(event.shiftKey&&document.activeElement===list[0]){event.preventDefault();list.at(-1).focus()}else if(!event.shiftKey&&document.activeElement===list.at(-1)){event.preventDefault();list[0].focus()}}});
  }catch(error){const status=document.getElementById('status');if(status)status.textContent='Could not open this book. '+error.message;send('error',{message:error.message})}})();</script></body></html>`;
}
