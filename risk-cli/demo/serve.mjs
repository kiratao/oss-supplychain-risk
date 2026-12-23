import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const here=fileURLToPath(new URL('.',import.meta.url)),project=path.resolve(here,'../..');
const port=Number(process.env.DEMO_PORT || 4173), address='127.0.0.1:'+port,origin='http://'+address;
const assets=new Map([['/','index.html'],['/index.html','index.html'],['/app.js','app.js'],['/style.css','style.css']]);
const documents={geo:'地缘政治风险报告.md',health:'组件可持续性报告.md'};
let reportDir=null;
let job=null;
function reply(res,status,value) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}
async function begin(target,state){
  const dir=path.join(project,'risk-reports','demo',state.id);
  try{
    await fs.mkdir(dir,{recursive:true});
    const args=[path.join(here,'../analyze.mjs'),target,'--out',dir];
    const child=spawn(process.execPath,args,{cwd:project,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let log='';
    for(const stream of [child.stdout,child.stderr]){
      stream.setEncoding('utf8');stream.on('data',chunk=>{
        log=(log+chunk).slice(-2400);
        const line=log.trim().split(/\r?\n/).filter(s=>!s.startsWith('(node:') && !s.includes('--trace-warnings')).at(-1);
        if(line) state.message=line.slice(0,350);
      });
    }
    const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
    if(code!==0 && code!==2) throw Error(state.message || '分析程序失败');
    const [run]=(await fs.readdir(dir,{withFileTypes:true})).filter(e=>e.isDirectory());
    if(!run) throw Error('分析程序未输出报告目录');
    reportDir=path.join(dir,run.name);
    state.report=JSON.parse(await fs.readFile(path.join(reportDir,'evidence.json'),'utf8'));
    state.status='done';state.message=code===2?'组件清单未完整生成，请查看报告中的采集说明。':'两份报告已生成。';
  }catch(e){state.status='error';state.message=e.message;}
}
const server=http.createServer(async(req,res)=>{
  if(req.headers.host!==address){reply(res,403,{error:'仅允许本机访问'});return;}
  try{
    const pathname=req.url.split('?')[0];
    if(req.method==='GET' && assets.has(pathname)){
      const name=assets.get(pathname),data=await fs.readFile(path.join(here,name));
      const type=name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html';
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8','X-Content-Type-Options':'nosniff'});res.end(data);return;
    }
    if(req.method==='GET' && req.url==='/api/ready'){reply(res,200,{app:'oss-risk-workbench',running:job?.status==='running'?{id:job.id,target:job.target}:null});return;}
    if(req.method==='GET' && job?.status==='done' && reportDir){
      for(const [key,file] of Object.entries(documents)) if(req.url==='/api/jobs/'+job.id+'/'+key+'.md'){
        const body=await fs.readFile(path.join(reportDir,file));
        res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file)});res.end(body);return;
      }
    }
    if(req.method==='GET' && job && req.url==='/api/jobs/'+job.id){reply(res,200,job);return;}
    if(req.method==='POST' && req.url==='/api/scan'){
      if(req.headers.origin!==origin || req.headers['content-type']!=='application/json'){reply(res,403,{error:'仅允许演示页提交'});return;}
      if(job?.status==='running'){reply(res,409,{error:'当前已有分析任务'});return;}
      let body='';
      for await(const chunk of req){body+=chunk;if(body.length>2048){reply(res,413,{error:'请求过长'});return;}}
      let target;try{target=JSON.parse(body).url;}catch{}
      if(typeof target!=='string' || !/^https:\/\/(?:github|gitee)\.com\/[a-z\d][\w.-]*\/[a-z\d_-][\w.-]*\/?$/i.test(target)){
        reply(res,400,{error:'请输入 GitHub 或 Gitee 仓库首页地址'});return;
      }
      if(job?.status==='running'){reply(res,409,{error:'当前已有分析任务'});return;}
      reportDir=null;
      job={id:randomUUID(),target,status:'running',message:'正在读取项目快照…'};
      void begin(target,job);
      reply(res,202,{id:job.id});return;
    }
    reply(res,404,{error:'未找到请求的资源'});
  }catch(e){reply(res,500,{error:e.message});}
});
function openPage(){
  if(process.argv.includes('--open') && process.platform==='win32') spawn('explorer.exe',[origin],{detached:true,stdio:'ignore'}).unref();
}
server.on('error',async e=>{
  if(e.code==='EADDRINUSE'){
    try{const r=await fetch(origin+'/api/ready',{signal:AbortSignal.timeout(1500)});
      if((await r.json()).app==='oss-risk-workbench'){console.log('服务已启动 '+origin);openPage();return;}
    }catch{}
  }
  console.error(e.code==='EADDRINUSE'?'端口已被其他程序占用：'+origin:e.message);process.exitCode=1;
});
server.listen(port,'127.0.0.1',()=>{
  console.log('演示页 '+origin+'  ·  Ctrl+C 关闭');
  openPage();
});
