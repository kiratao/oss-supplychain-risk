import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {snapshot,request,observed,missing,textCell,temp,hash} from './source.mjs';
import {inventory,mapPackage} from './syft.mjs';
import {compassHealth} from './compass.mjs';
import {screenOrganizations} from './china-policy.mjs';

function parseTarget(input) {
  const url=new URL(input);
  const slug=url.pathname.replace(/^\//,'').replace(/\/$/,'').replace(/\.git$/i,'');
  if(url.protocol!=='https:' || !['github.com','gitee.com'].includes(url.hostname) || url.port || url.username || url.password ||
     url.search || url.hash || !/^[\w.-]+\/[\w.-]+$/.test(slug) || slug.split('/').some(p=>/^\.+$/.test(p)))
    throw Error('请输入 GitHub 或 Gitee 公开仓库首页地址');
  return {url:'https://'+url.hostname+'/'+slug,host:url.hostname,slug};
}
async function organizations(target) {
  const result=[];
  let error;
  const endpoint=target.host==='gitee.com'?'https://gitee.com/api/v5/repos/':'https://api.github.com/repos/';
  try {
    const repo=await request(endpoint+target.slug);
    if(repo.namespace?.parent?.type==='enterprise') result.push({name:repo.namespace.parent.name,role:'平台登记的上级组织',source:endpoint+target.slug});
    if(repo.owner?.type==='Organization') {
      const org=await request('https://api.github.com/orgs/'+repo.owner.login);
      if(org.name) result.push({name:org.name,role:'仓库托管组织公开名称',source:org.html_url});
    }
  } catch(e){error=missing(e);}
  if(target.host==='gitee.com' && target.slug.toLowerCase().startsWith('openkylin/')) {
    if(!result.some(o=>o.name==='开放原子开源基金会')) result.push({name:'开放原子开源基金会',role:'已核对官方材料：项目所属社区的孵化运营机构',source:'https://www.openkylin.top/join/partnerlist-cn.html'});
  }
  if(target.host==='gitee.com' && target.slug.toLowerCase()==='openkylin/community') {
    const source='https://www.openkylin.top/news/3356-cn.html';
    for(const [name,role] of [['Intel','社区公开报道中的 SIG 组建方'],['京东','社区公开报道中的 SBOM SIG 组建方']])
      result.push({name,role:'已核对官方材料：'+role,source});
  }
  return {result,error};
}
async function giteeArchive(target){
  const known={'openkylin/community':'master','openkylin/peony':'upstream'};
  const branch=known[target.slug.toLowerCase()];
  if(!branch) throw Error('缺少已核实的 Gitee 默认分支');
  const source=target.url+'/repository/archive/'+branch+'.zip';
  const response=await fetch(source,{signal:AbortSignal.timeout(60000)});
  if(!response.ok) throw Error('Gitee 源码归档 HTTP '+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(bytes.length<4 || !bytes.subarray(0,2).equals(Buffer.from('PK')) || bytes.length>150*1024*1024)
    throw Error('Gitee 源码归档格式或大小不符合要求');
  const dir=fs.mkdtempSync(path.join(temp,'archive-')),zip=path.join(dir,'source.zip'),extracted=path.join(dir,'files');
  fs.writeFileSync(zip,bytes);
  execFileSync('powershell.exe',['-NoProfile','-Command','Expand-Archive -LiteralPath $env:OSS_ZIP_INPUT -DestinationPath $env:OSS_ZIP_OUTPUT'],{
    env:{...process.env,OSS_ZIP_INPUT:zip,OSS_ZIP_OUTPUT:extracted},timeout:120000,stdio:'pipe'});
  const [entry,...rest]=fs.readdirSync(extracted,{withFileTypes:true});
  const root=entry?.isDirectory()&&!rest.length?path.join(extracted,entry.name):extracted;
  const files=new Set(fs.readdirSync(root,{recursive:true,withFileTypes:true}).filter(item=>item.isFile()).map(item=>path.relative(root,path.join(item.parentPath,item.name)).replace(/\\/g,'/')));
  return {slug:target.slug,url:target.url,sha:null,archiveSource:source,archiveDigest:hash(bytes),archiveFile:zip,files,
    checkout:()=>root,read:file=>fs.readFileSync(path.join(root,file),'utf8')};
}
const display=value=>value==null?'未取得':value.toFixed(4);
function renderGeo(target,geo){
  return ['# 国产开源项目地缘政治与合作风险报告','',target.url,'',geo.conclusion,'',geo.coverage,'',
    '核对机构数 '+geo.organizations.length+'，数据库公告机构条目 '+geo.count+'，匹配 '+geo.hits.length+'。','',
    '## 公开组织合作证据','',...geo.organizations.map(o=>'- '+textCell(o.name)+' · '+o.role+' · '+o.source),
    ...(geo.error?['','采集说明 '+geo.error]:[]),'','## 官方名单命中','',
    ...geo.hits.map(h=>'- '+h.name+' · '+h.list+' · '+h.status+' · '+h.measure+' · '+h.source),
    '','## 数据来源','',...geo.announcements.map(a=>'- '+a.id+' '+a.list+' · '+a.count+' 条 · '+a.status+' · '+a.url),
    '','## 参考政策','',...geo.policies.map(p=>'- '+p.title+' · '+p.url),''].join('\n');
}
function renderHealth(target,report){
  const lines=['# OSS Compass 可持续性评价报告','',target.url,'','直接采用 OSS Compass 查询接口返回的原始模型分数（0–1），每项显示统计日期。','',
    '识别组件 '+report.rows.length+'，确认直接依赖 '+report.rows.filter(r=>r.depth===1).length+'。','','## 上游与目标仓库评分',''];
  for(const h of Object.values(report.health)){
    lines.push('### '+h.url,'','| 模型 | 原始分数 | 统计日期 |','|---|---:|---|');
    for(const m of h.metrics || []) lines.push('| '+[m.name,display(m.score),m.date || '未取得'].join(' | ')+' |');
    for(const m of h.metrics || []){
      if(m.indicators) lines.push('','- '+m.name+'原始指标 '+Object.entries(m.indicators).filter(([key])=>key!==m.key&&key!=='grimoireCreationDate').map(([key,value])=>key+'='+String(value??'未取得')).join('，'));
      else if(m.error) lines.push('','- '+m.name+'指标明细采集说明 '+m.error);
    }
    if(h.error) lines.push('','采集说明 '+h.error);
    lines.push('');
  }
  if(report.error) lines.push('SBOM 说明 '+report.error,'');
  if(report.inventory){
    lines.push('扫描来源 '+report.inventory.source,'');
    if(report.inventory.archiveDigest) lines.push('源码归档 SHA-256 '+report.inventory.archiveDigest,'');
    if(!report.rows.length) lines.push('Syft 在所扫描源码中未识别依赖组件。','');
  }
  lines.push('## 组件清单','','| 组件 | 版本 | 层级 | 映射及评估状态 |','|---|---|---|---|');
  for(const r of report.rows) lines.push('| '+[r.name,r.version,r.depth??'未知',r.mapping?.slug || r.error || '未评估'].map(textCell).join(' | ')+' |');
  return lines.join('\n')+'\n';
}
export async function chinaAnalyze(args){
  if(!args.length || args.includes('--help')){
    console.log('node analyze.mjs https://gitee.com/openkylin/peony [--out 目录] [--limit 上游仓库数] [--npm-lock 补充锁文件]');
    return;
  }
  const target=parseTarget(args.shift());
  const opts={out:'risk-reports',limit:'all','npm-lock':null};
  while(args.length){
    const key=args.shift().replace(/^--/,'');
    if(!Object.hasOwn(opts,key)||!args.length) throw Error('参数错误，请查看 --help');
    opts[key]=args.shift();
  }
  const limit=opts.limit==='all'?Infinity:Number(opts.limit);
  if(limit!==Infinity && (!Number.isSafeInteger(limit)||limit<1)) throw Error('上游仓库数应为正整数或 all');
  const base=path.resolve(opts.out);fs.mkdirSync(base,{recursive:true});
  const dir=fs.mkdtempSync(path.join(base,target.slug.replace('/','--')+'-'));
  const save=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
  const json=value=>JSON.stringify(value,null,2)+'\n';
  const report={slug:target.slug,url:target.url,sha:null,assessmentScope:'direct',inventory:null,rows:[],health:{},error:null};
  console.log('获取中国政策库及 OSS Compass 官方分数…');
  const org=await organizations(target);
  const geo=screenOrganizations(org.result);
  geo.error=org.error;
  const evaluate=async url=>{
    try{return await compassHealth(url);}catch(error){return {url,metrics:[],error:missing(error)};}
  };
  report.health[target.url]=await evaluate(target.url);
  let root;
  try{
    console.log('读取项目并生成 Syft SBOM…');
    if(target.host==='gitee.com' && ['openkylin/community','openkylin/peony'].includes(target.slug.toLowerCase())){
      try {root=await giteeArchive(target);}
      catch(error){
        console.log('Gitee 源码归档读取失败，尝试 Git 拉取…');
        root=snapshot(target.slug,target.host);
      }
    } else root=snapshot(target.slug,target.host);
    report.sha=root.sha;
    const scan=inventory(root,opts['npm-lock']);
    save('sbom.cdx.json',json(scan.bom));save('sbom.syft.json',json(scan.raw));
    if(root.archiveFile) fs.copyFileSync(root.archiveFile,path.join(dir,'source.zip'));
    report.inventory={scanner:'Syft',version:scan.version,source:root.archiveSource || root.url+'/tree/'+root.sha,archiveDigest:root.archiveDigest,unmatchedDirect:scan.unmatchedDirect};
    report.rows=scan.components;
  }catch(error){report.error=missing(error);}
  const evaluated=new Set();
  for(const row of report.rows){
    if(row.depth!==1){row.error=row.depth>1?'间接依赖仅列入清单':'层级证据不足';continue;}
    try{
      row.mapping=await mapPackage(row);
      const url='https://github.com/'+row.mapping.slug;
      if(!report.health[url]){
        if(evaluated.size>=limit) throw Error('达到上游评估上限');
        evaluated.add(url);report.health[url]=await evaluate(url);
      }
      if(report.health[url].metrics.some(m=>m.score!=null)) row.healthKey=url;
      else row.error=report.health[url].error || 'OSS Compass 尚无可用评分';
    }catch(error){row.error=missing(error);}
  }
  save('地缘政治风险报告.md',renderGeo(target,geo));
  save('组件可持续性报告.md',renderHealth(target,report));
  save('evidence.json',json({schema:'china-compass-v1',observed,geopolitical:geo,components:report}));
  console.log('报告目录：'+dir);
  if(report.error) process.exitCode=2;
}
