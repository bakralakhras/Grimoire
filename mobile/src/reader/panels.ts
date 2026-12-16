import { zipRuntime } from './runtime';

export function panelDocument(encoded: string, fraction: number, paper: string) {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  html,body{margin:0;background:${paper};color:#aaa}img{display:block;width:100%;height:auto}#status{text-align:center;padding:40px;font:15px sans-serif}
  </style></head><body><div id="status">Opening chapter...</div><main id="pages"></main><script>${zipRuntime}</script><script>
  (()=>{const send=value=>window.ReactNativeWebView?.postMessage(JSON.stringify(value));
  let ready=false,timer;
  window.savePanelPosition=()=>{if(ready)send({type:'progress',fraction:Math.min(1,Math.max(0,scrollY/Math.max(1,document.documentElement.scrollHeight-innerHeight)))})};
  addEventListener('scroll',()=>{clearTimeout(timer);timer=setTimeout(window.savePanelPosition,350)},{passive:true});
  (async()=>{try{
    const zip=await JSZip.loadAsync(${JSON.stringify(encoded)} ,{base64:true});
    const files=Object.values(zip.files).filter(file=>!file.dir&&/\\.(png|jpe?g|webp|gif)$/i.test(file.name)).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
    if(!files.length)throw Error('This chapter has no readable pages.');
    for(const file of files){
      const blob=await file.async('blob');const img=document.createElement('img');img.alt='Page '+(document.querySelectorAll('img').length+1);
      const loaded=new Promise(resolve=>{img.onload=resolve;img.onerror=resolve});img.src=URL.createObjectURL(blob);document.getElementById('pages').append(img);await loaded;
    }
    document.getElementById('status').remove();requestAnimationFrame(()=>{scrollTo(0,${Math.max(0, Math.min(1, fraction))}*Math.max(0,document.documentElement.scrollHeight-innerHeight));ready=true;send({type:'ready',pages:files.length})});
  }catch(error){document.getElementById('status').textContent=error.message;send({type:'error',message:error.message})}})();
  })();</script></body></html>`;
}
