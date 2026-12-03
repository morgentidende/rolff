// Synthetic UI check: Rolff has no in-app camera control. The paperclip opens the
// file picker after a tap (on the web, no permission dialog is required).
const {test}=require('node:test'),assert=require('node:assert/strict'),{JSDOM,VirtualConsole}=require('jsdom'),esbuild=require('esbuild'),path=require('node:path');
const delay=ms=>new Promise(r=>setTimeout(r,ms));let bundle;
async function env({lang='da'}={}){
 bundle??=(await esbuild.build({entryPoints:[path.join(__dirname,'entry.tsx')],bundle:true,write:false,format:'iife',jsx:'automatic',logLevel:'silent'})).outputFiles[0].text;
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));
 const dom=new JSDOM('<div id="root"></div>',{url:'https://synthetic.invalid/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
  w.fetch=()=>{throw Error('Network blocked')};
  Object.defineProperty(w.navigator,'permissions',{value:{query:async()=>({state:'prompt'})}});
 }});
 dom.window.eval(`window.__lang=${JSON.stringify(lang)}`);dom.window.eval(bundle);
 const w=dom.window,d=w.document;await delay(30);
 return {w,d,async close(){w.QA.unmount();await delay(5);dom.window.close();assert.deepEqual(errors,[]);}};
}
const btn=(d,text)=>{const b=[...d.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text);assert.ok(b,text);return b};
const click=async b=>{b.click();await delay(20)};
const clicks=e=>[...e.w.QA.clicks];
const openDialog=d=>[...d.querySelectorAll('dialog')].find(x=>x.open);
test('Composer has no Take photo button and no capture file input',async()=>{const e=await env();try{
 assert.equal([...e.d.querySelectorAll('button')].some(b=>/Tag billede|Take photo/.test(b.textContent+b.getAttribute('aria-label'))),false);
 assert.equal(e.d.querySelector('input[capture], input[capture="environment"]'),null);
 assert.ok(![...e.d.querySelectorAll('input[type=file]')].some(i=>i.hasAttribute('capture')));
}finally{await e.close()}});
test('Paperclip on the web opens the picker straight away (no permission needed)',async()=>{const e=await env();try{await click(btn(e.d,'Vedhæft fil'));assert.deepEqual(clicks(e),['file']);assert.ok(!openDialog(e.d));}finally{await e.close()}});
test('English paperclip label and still no camera control',async()=>{const e=await env({lang:'en'});try{
 assert.equal([...e.d.querySelectorAll('button')].some(b=>/Take photo|Tag billede/.test(b.textContent+b.getAttribute('aria-label'))),false);
 await click(btn(e.d,'Attach file'));assert.deepEqual(clicks(e),['file']);
}finally{await e.close()}});
