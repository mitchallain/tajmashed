// Headless Chrome on a running build (WEB: its port, CDP: Chrome's debugging port, Q: quality preset)
import {writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
export const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const PORT=+(process.env.CDP||9453), WEB=+(process.env.WEB||5193);
export const base=`http://localhost:${WEB}/?debug&quality=${process.env.Q||'high'}&hud=hidden&season=${process.env.SEASON||'winter'}&`;
export async function open(){
 const prof=mkdtempSync(join(tmpdir(),'tj-chrome-'));
 const chrome=spawn('google-chrome',['--headless=new','--no-sandbox','--disable-gpu-sandbox','--enable-webgl','--ignore-gpu-blocklist','--use-gl=angle','--use-angle=gl-egl','--window-size=1440,900','--hide-scrollbars','--remote-debugging-port='+PORT,'--user-data-dir='+prof,'about:blank'],{stdio:'ignore'});
 let target;
 for(let i=0;i<60&&!target;i++){try{target=(await(await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(x=>x.type==='page')}catch{} if(!target)await sleep(200)}
 const sock=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>sock.onopen=r);
 let id=0;const pending=new Map();
 sock.onmessage=({data})=>{const m=JSON.parse(data);if(m.id){pending.get(m.id)(m);pending.delete(m.id)}else if(m.method==='Runtime.exceptionThrown'||m.method==='Runtime.consoleAPICalled'&&['error','warning'].includes(m.params.type)||m.method==='Log.entryAdded'&&m.params.entry.level==='error')console.error('PAGE',data.slice(0,700))};
 const send=(method,params={})=>new Promise(r=>{pending.set(++id,r);sock.send(JSON.stringify({id,method,params}))});
 const ev=async(expression)=>{const m=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(m.result?.exceptionDetails||m.error)throw Error(JSON.stringify(m).slice(0,900));return m.result.result.value};
 for(const d of ['Runtime','Page','Log'])await send(d+'.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 const go=async(q)=>{await send('Page.navigate',{url:'about:blank'});await sleep(150);await send('Page.navigate',{url:base+q});for(let i=0;i<250;i++){if(await ev(`!!window.__tj && !!document.querySelector('#app:not(.booting)')`))return;await sleep(180)}throw Error('boot')};
 const shot=async(name)=>{const m=await send('Page.captureScreenshot',{format:'png'});writeFileSync(name,Buffer.from(m.result.data,'base64'))};
 const cam=(p,t,fov)=>ev(`(()=>{const c=__tj.camera;c.position.set(${p});__tj.controls.target.set(${t});${fov?`c.fov=${fov};c.updateProjectionMatrix();`:''}__tj.controls.update()})()`);
 return {ev,send,go,shot,cam,close(){sock.close();chrome.kill()}};
}
