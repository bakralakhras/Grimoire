const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const os = require('os');
const root = path.resolve(__dirname, '..');
const { _electron } = require(root + '/node_modules/playwright');
const JSZip = require(root + '/node_modules/jszip');
const sharp = require(root + '/node_modules/sharp');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctum-design-smoke-'));
const profile = fs.mkdtempSync(path.join(dir, 'profile-'));
const out = path.join(dir, 'screens'); fs.mkdirSync(out, {recursive:true});
(async()=>{
const titles = ['The Last Orchard', 'A Sea of Quiet Stars', 'The Glass City', 'Letters from Winter', 'The Amber Road', 'A Map of Lost Things', 'The Night Garden', 'The River Remembers', 'Beneath the Silver Moon', 'An Unreasonably Long Title About the End of the World', 'The Hollow Crown', 'Northbound'];
const colors=['#224859','#983b36','#cda771','#4d4b70','#7b854f','#35635d'];
const books={}, manhwa={};
const wav=Buffer.alloc(44+22050*2*60); wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVE',8); wav.write('fmt ',12); wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(22050,24); wav.writeUInt32LE(44100,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(wav.length-44,40); fs.writeFileSync(path.join(profile,'sample.wav'),wav);
for(let i=0;i<titles.length;i++){
 const cover=path.join(profile,`cover-${i}.png`);
 const words=titles[i].split(' '), lines=[]; while(words.length) lines.push(words.splice(0,3).join(' '));
 await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="${colors[i%colors.length]}"/><rect x="20" y="20" width="360" height="560" rx="2" fill="none" stroke="#ddd3b4" stroke-width="2"/><circle cx="200" cy="330" r="105" fill="none" stroke="#ddd3b4" stroke-width="3"/><path d="M70 435 L200 250 L330 435 Z" fill="#ddd3b4" opacity=".4"/>${lines.map((s,j)=>`<text x="200" y="${85+j*39}" text-anchor="middle" fill="#fff3d9" font-size="29" font-family="Georgia">${s}</text>`).join('')}<text x="200" y="540" text-anchor="middle" fill="#fff3d9" font-size="18">MARA VALE</text></svg>`)).png().toFile(cover);
 const zip=new JSZip(); zip.file('mimetype','application/epub+zip'); zip.file('META-INF/container.xml','<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
 zip.file('book.opf',`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">audit-${i}</dc:identifier><dc:title>${titles[i]}</dc:title><dc:creator>Mara Vale</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-09-16T00:00:00Z</meta></metadata><manifest><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${[1,2,3,4].map(n=>`<item id="c${n}" href="c${n}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${[1,2,3,4].map(n=>`<itemref idref="c${n}"/>`).join('')}</spine></package>`);
 zip.file('nav.xhtml','<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>'+[1,2,3,4].map(n=>`<li><a href="c${n}.xhtml">Chapter ${n}: The Open Door</a></li>`).join('')+'</ol></nav></body></html>');
 for(let n=1;n<=4;n++)zip.file(`c${n}.xhtml`,`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>The Open Door</title></head><body><h1>Chapter ${n}: The Open Door</h1>${Array.from({length:25},()=>'<p>By the time the rain stopped, the village had forgotten the sound of the sea. Mara opened the old wooden door and stepped into the orchard. Each tree held a different memory, and each memory seemed to belong to someone she had once known. She followed the narrow path toward the house, carrying a letter that had arrived twenty years too late.</p>').join('')}</body></html>`);
 zip.file('cover.png',fs.readFileSync(cover));
 const epub=path.join(profile,`sample-${i}.epub`);fs.writeFileSync(epub,await zip.generateAsync({type:'nodebuffer'}));
 books[`book-${i}`]={id:`book-${i}`,title:titles[i],author:'Mara Vale',hasEpub:true,epubPath:epub,coverPath:cover,chapters:[],chapterCount:4,addedAt:new Date(2026,8,i+1).toISOString()};
 if(i<8)books[`audio-${i}`]={id:`audio-${i}`,title:titles[i],author:'Mara Vale',narrator:'Elena Reed',coverPath:cover,coverUrl:i===0?'https://example.invalid/wrong-book-cover.jpg':undefined,addedAt:new Date(2026,8,i+1).toISOString(),chapters:[0,1,2,3].map(n=>({id:n,title:`Chapter ${n+1}: The Open Door`,filename:'sample.wav',filepath:path.join(profile,'sample.wav'),duration:60}))};
 if(i<7)manhwa[`series-${i}`]={id:`series-${i}`,title:titles[i],author:'Mara Vale',source:'local',sourceLabel:'Sample library',coverPath:cover,chapters:Array.from({length:40},(_,n)=>({id:`ch-${n+1}`,number:n+1,title:`Chapter ${n+1}`,downloaded:false,publishAt:'2026-09-01'})),hasNewChapters:i===2,newChapterCount:i===2?3:0};
}
fs.writeFileSync(path.join(profile,'sanctum-data.json'),JSON.stringify({books,manhwa,playback:{'audio-0':{chapterIndex:1,position:24,speed:1.25}},bookmarks:{},cloudBooks:{},collections:{},screens:{},screenPlayback:{}}));

const env={...process.env,SANCTUM_TEST_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;
const app=await _electron.launch({args:[root],env});
const checks=[];const errors=[];
try {
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);
 await page.waitForLoadState('domcontentloaded');
 await page.waitForSelector('#design-nav');
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.setBounds({x:20,y:20,width:1280,height:820});});
 const check=(name,value)=>{assert.ok(value,name);checks.push(name)};
 const nav=kind=>page.locator(`#design-nav [data-nav="${kind}"]`).click();
 await nav('books'); await page.waitForSelector('#design-library-books .library-card');
 check('EPUB library shows twelve books',await page.locator('#design-library-books .library-card').count()===12);
 const query=page.locator('#design-toolbar-books [data-query]');
 await query.fill('orchard');check('Local search filters titles',await page.locator('#design-library-books .library-card').count()===1);
 await query.fill('');await page.locator('#design-toolbar-books [data-view]').selectOption('list');
 check('List view selected',await page.locator('#design-library-books').getAttribute('class').then(c=>c.includes('library-list')));
 await page.locator('#design-library-books [data-favorite]').first().click();
 await page.locator('#design-toolbar-books [data-filter]').selectOption('favorites');
 check('Favorite filter works',await page.locator('#design-library-books .library-card').count()===1);
 await page.locator('#design-library-books [data-detail]').first().click();
 await page.waitForTimeout(100);await page.keyboard.press('Shift+Tab');
 check('Dialog traps keyboard focus',await page.evaluate(()=>document.querySelector('#design-detail').contains(document.activeElement)));
 await page.keyboard.press('Escape');check('Escape closes dialog',await page.locator('#design-detail').isHidden());
 await page.locator('#design-toolbar-books [data-filter]').selectOption('all');
 await page.locator('#design-toolbar-books [data-view]').selectOption('covers');
 await page.locator('#design-toolbar-books [data-manage]').click();
 await page.locator('#design-collection-name').fill('Weekend reads');
 await page.locator('#design-collection-form button[type="submit"]').click();
 await page.locator('#collection-manage-list input[data-book-id="book-0"]').check();
 await page.locator('#collection-manage-save').click();
 check('Collection creation and filtering works',await page.locator('#design-library-books .library-card').count()===1);
 await page.locator('#design-toolbar-books [data-collection]').selectOption('');
 await page.locator('#design-toolbar-books [data-view]').selectOption('shelf');
 await page.locator('.archive-spine').first().click();
 check('Shelf view has an explicit Read action',await page.locator('#design-detail-open').isVisible());
 await page.keyboard.press('Escape');
 await page.locator('#design-toolbar-books [data-view]').selectOption('covers');
 await page.locator('#design-appearance').click();check('Ethereal theme applied',await page.locator('html').getAttribute('class').then(c=>c.includes('sanctum-theme-ethereal')));
 await page.locator('#archive-add-book').click();
 check('Light import panel has light background',await page.locator('.archive-import-dialog').first().evaluate(e=>getComputedStyle(e).backgroundColor==='rgb(251, 252, 254)'));
 await page.keyboard.press('Escape');
 await page.locator('#design-library-books [data-open]').first().click();
 await page.waitForSelector('#reading-view iframe');
 await page.locator('#reading-settings-toggle').click();
 await page.locator('#reading-width').selectOption('narrow');await page.locator('#reading-spread').selectOption('none');
 await page.locator('#reading-show-progress').uncheck();
 check('Progress visibility control works',await page.locator('#design-reading-progress').isHidden());
 await page.locator('#reading-show-progress').check();
 await page.locator('#reading-settings-close').click();
 await page.locator('#reading-focus-toggle').click();
 check('Focus mode hides reading percentage',await page.locator('#design-reading-progress').isHidden());
 check('Focus mode exposes its active state',await page.locator('#reading-focus-toggle').getAttribute('aria-pressed')==='true');
 await page.keyboard.press('Escape');
 check('Leaving focus mode restores reading percentage',await page.locator('#design-reading-progress').isVisible());
 check('Leaving focus mode clears its active state',await page.locator('#reading-focus-toggle').getAttribute('aria-pressed')==='false');
 await page.waitForTimeout(400);await page.evaluate(()=>SanctumDesign.navigate('books'));
 await page.locator('#design-library-books [data-open]').first().click();await page.waitForSelector('#reading-view iframe');
 check('Reader settings persist',await page.locator('#reading-width').inputValue()==='narrow'&&await page.locator('#reading-spread').inputValue()==='none');
 await page.evaluate(()=>SanctumDesign.navigate('audiobooks'));
 const audioView=page.locator('#design-toolbar-audiobooks [data-view]');
 await audioView.selectOption('gallery');
 const galleryAudioCover=await page.locator('[data-echo-book="audio-0"] .echo-volume-art').evaluate(element=>element.style.backgroundImage);
 await audioView.selectOption('list');
 const listAudioCover=await page.locator('#design-library-audiobooks [data-item="audio-0"] .library-cover img').getAttribute('src');
 check('Audio list uses the Echo gallery cover source',galleryAudioCover.includes('cover-0.png')&&listAudioCover.includes('cover-0.png')&&!listAudioCover.includes('wrong-book-cover'));
 await page.locator('#design-library-audiobooks [data-open]').first().click();
 await page.waitForTimeout(300);
 check('Audio opening does not maximize',!await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMaximized()));
 await page.evaluate(()=>SanctumDesign.navigate('books'));await page.waitForTimeout(100);
 check('Mini-player persists across libraries',await page.locator('#design-mini-player').isVisible());
 await page.keyboard.press('Control+k');check('Library keyboard search remains visible',await query.evaluate(e=>document.activeElement===e));
 await page.keyboard.press('Control+Shift+k');await page.locator('#design-global-query').fill('orchard');
 check('Global search spans all three libraries',await page.locator('#design-global-results [data-result]').count()===3);
 await page.keyboard.press('Escape');await nav('manhwa');
 await page.locator('#design-library-manhwa [data-detail]').first().click();
 check('Manhwa begins with oldest chapter',await page.locator('#manhwa-detail-ledger .row').first().getAttribute('data-chapter-id')==='ch-1');
 check('Manhwa exposes start action',await page.locator('#design-manhwa-resume').isVisible());
 await page.locator('#design-download-toggle').click();
 check('Download range is disclosed',await page.locator('#design-download-end').isVisible());
 await page.keyboard.press('Escape');await nav('books');
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setBounds({x:20,y:20,width:960,height:640});w.show();});
 await page.waitForTimeout(200);
 check('Compact layout has no horizontal overflow',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 check('Compact search remains visible',await query.isVisible());
 await page.screenshot({path:path.join(out,'compact-library.png')});
 await nav('home');check('Continue area reflects opened media',await page.locator('#design-continue').isVisible());
 check('Continue heading uses direct wording',await page.locator('#design-continue > span').textContent()==='Continue where you left off');
 check('Continue metadata avoids clock-style durations',!(/\d+:\d+:\d+/.test(await page.locator('#design-continue').innerText())));
 await page.locator('.realm-tab[data-media="manhwa"]').dispatchEvent('mouseenter');
 check('Panels state is active for home spacing checks',await page.locator('#realm-name').textContent()==='The Panels');
 await page.screenshot({path:path.join(out,'home.png')});
 const cdp = await page.context().newCDPSession(page);
 for (const theme of ['nocturne', 'ethereal']) {
   await page.evaluate(theme => document.getElementById('gateway-theme-toggle').click(), theme);
   const actualTheme = await page.locator('#sanctum-gateway').getAttribute('data-theme');
   if (actualTheme !== theme) await page.locator('#design-appearance').click();
   for (const [width,height] of [[960,640],[1280,820],[1748,1026],[1920,1080]]) {
     await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
     for (const count of [1,3]) {
       await page.evaluate(count=>{
         document.querySelectorAll('#design-continue [data-continue]').forEach((card,index)=>card.hidden=index>=count);
         document.getElementById('design-home-content').scrollTop=0;
       },count);
       const geometry = await page.evaluate(()=>{
         const box=selector=>document.querySelector(selector).getBoundingClientRect();
         const hero=box('.gateway-title-lockup'),history=box('#design-continue'),entry=box('.realm-display');
         const nav=box('#design-nav'),content=box('#design-home-content'),wordmark=box('.gateway-title-lockup h1');
        return {separated:hero.bottom+16<=history.top&&history.bottom+16<=entry.top,
          before:history.top-hero.bottom,after:entry.top-history.bottom,
          balanced:history.top-hero.bottom>=40&&history.top-hero.bottom<=90&&entry.top-history.bottom>=40&&entry.top-history.bottom<=90,
           compactHeader:nav.bottom<=76,wordmarkVisible:wordmark.top>=content.top&&wordmark.bottom<=content.bottom,
           width:innerWidth,height:innerHeight};
       });
       check(`Home spacing stays balanced: ${theme} ${width}×${height}, ${count} cards`,geometry.separated&&geometry.balanced&&geometry.compactHeader&&geometry.wordmarkVisible&&geometry.width===width&&geometry.height===height);
       await page.locator('#realm-enter').scrollIntoViewIfNeeded();
       check(`Home entry remains reachable: ${theme} ${width}×${height}, ${count} cards`,await page.locator('#realm-enter').evaluate(button=>{
         const rect=button.getBoundingClientRect();return button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
       }));
     }
     if(width===1748) await page.screenshot({path:path.join(out,`home-fixed-${theme}.png`)});
   }
 }
 await cdp.send('Emulation.clearDeviceMetricsOverride');

 const metadata=await require('../src/epub-metadata').previewEpub(path.join(profile,'sample-0.epub'),path.join(profile,'previews'));
 check('EPUB metadata contains embedded title and creator',metadata.title===titles[0]&&metadata.author==='Mara Vale'&&metadata.chapterCount===4);

 check('EPUB embedded cover is extracted',Boolean(metadata.coverPath)&&fs.existsSync(metadata.coverPath));
 await app.evaluate(()=>{delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY;});
 await page.evaluate(()=>SanctumDesign.navigate('books'));
 await page.locator('#archive-add-book').click();
 await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});},[path.join(profile,'sample-0.epub'),path.join(profile,'sample-1.epub')]);
 await page.locator('#archive-epub-picker').click();
 await page.waitForFunction(()=>document.getElementById('archive-epub-name').textContent==='2 EPUB books selected');
 check('Batch import previews selected books',await page.locator('#archive-epub-name').textContent()==='2 EPUB books selected');
 await page.locator('#archive-import-submit').click();await page.waitForSelector('#archive-import-modal.hidden',{state:'attached'});
 const imported=JSON.parse(fs.readFileSync(path.join(profile,'sanctum-data.json'),'utf8'));
 check('Batch import preserves both embedded authors',imported.books['book-0'].author==='Mara Vale'&&imported.books['book-1'].author==='Mara Vale');
 // Check the mobile reader in a browser with all network requests blocked.
 const ts=require('../mobile/node_modules/typescript');
 const compile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const runtime={};new Function('exports',compile(path.join(root,'mobile/src/reader/runtime.ts')))(runtime);
 const reader={};new Function('require','exports',compile(path.join(root,'mobile/src/reader/document.ts')))(()=>runtime,reader);
 await page.goto('about:blank');
 await page.route('https://**/*',route=>route.abort());
 await page.evaluate(()=>{window.readerEvents=[];window.ReactNativeWebView={postMessage:value=>window.readerEvents.push(JSON.parse(value))};});
 const html=reader.readerDocument({encoded:fs.readFileSync(path.join(profile,'sample-0.epub')).toString('base64'),cfi:null,paper:'#fbf8f0',ink:'#262623',saved:'{}'});
 await page.setContent(html);await page.waitForSelector('#viewer iframe');
 await page.waitForFunction(()=>!document.getElementById('status'));
 check('Bundled mobile EPUB opens without network',await page.locator('#viewer iframe').count()>0);
 await page.locator('#contents').click();check('Mobile contents has four chapters',await page.locator('#panel button').count()===5);
 await page.locator('#panel button').nth(2).click();
 await page.locator('#appearance').click();await page.locator('#panel select').first().selectOption('130');
 check('Mobile appearance emits persistent settings',await page.evaluate(()=>readerEvents.some(e=>e.type==='settings'&&JSON.parse(e.value).size===130)));
 await page.locator('#panel button').first().click();await page.locator('#markers').click();await page.getByRole('button',{name:'Bookmark this page',exact:true}).click();
 check('Mobile bookmarks retain a CFI',await page.evaluate(()=>readerEvents.some(e=>e.type==='settings'&&JSON.parse(e.value).bookmarks[0]?.cfi)));
 await page.locator('#panel button').first().click();
 check('Mobile reader reports progress',await page.evaluate(()=>readerEvents.some(e=>e.type==='progress'&&e.cfi)));
 check('No renderer errors',errors.length===0);
 console.log(JSON.stringify({checks,errors,screenshots:out},null,2));
} finally { await app.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
