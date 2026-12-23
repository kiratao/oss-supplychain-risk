import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {repository,snapshot,cleanup,missing,observed} from './source.mjs';
import {geopolitical} from './geo.mjs';
import {health} from './components.mjs';
import {inventory,mapPackage} from './syft.mjs';
import {openDb,prepareLists,defaultDb} from './lists.mjs';
import {geoReport,componentReport} from './reports.mjs';
import {priorityComponents,priorityCriteria} from './priority.mjs';

async function main() {
  const args=process.argv.slice(2);
  if(!args.length || args.includes('--help')) {
    console.log('node analyze.mjs https://github.com/OWNER/REPO [--out 目录] [--rules 规则.json] [--limit 上游仓库数] [--db 名单库路径] [--npm-lock 补充锁文件]');
    return;
  }
  const slug=repository(args.shift());
  const opts={out:'risk-reports',rules:fileURLToPath(new URL('./rules.json',import.meta.url)),limit:'all',db:process.env.OSS_RISK_DB || defaultDb,'npm-lock':null};
  while(args.length) {
    const key=args.shift().replace(/^--/,'');
    if(!Object.hasOwn(opts,key) || !args[0]) throw Error('参数错误，请查看 --help');
    opts[key]=args.shift();
  }
  const limit=opts.limit==='all'?Infinity:Number(opts.limit);
  if(opts.limit!=='all' && (!Number.isSafeInteger(limit) || limit<1)) throw Error('--limit 应为正整数或 all');
  const rules=JSON.parse(fs.readFileSync(opts.rules,'utf8').replace(/^\uFEFF/,''));
  const base=path.resolve(opts.out);
  fs.mkdirSync(base,{recursive:true});
  console.log('读取项目快照：'+slug);
  const root=snapshot(slug);
  const dir=fs.mkdtempSync(path.join(base,slug.replace('/','--')+'-'+root.sha.slice(0,8)+'-'));
  const save=(name,content)=>fs.writeFileSync(path.join(dir,name),content);
  const json=value=>JSON.stringify(value,null,2)+'\n';
  console.log('生成 SBOM 与地缘政治报告…');
  const report={slug,sha:root.sha,rootHealth:slug,assessmentScope:'direct',inventory:null,rows:[],health:{},error:null};
  let scan;
  try {
    scan=inventory(root,opts['npm-lock']);
    save('sbom.cdx.json',json(scan.bom));
    save('sbom.syft.json',json(scan.raw));
    report.inventory={scanner:'Syft',version:scan.version,source:root.url+'/tree/'+root.sha,unmatchedDirect:scan.unmatchedDirect};
    if(opts['npm-lock']) {
      save('package-lock.resolved.json',fs.readFileSync(opts['npm-lock']));
      report.inventory.inputNote='根仓库未提交 npm 锁文件。依据固定提交的 package.json，在扫描时另行解析并保存 package-lock.resolved.json。依赖版本反映本次解析。';
    }
    report.rows=scan.components.sort((a,b)=>(a.depth??Infinity)-(b.depth??Infinity)||a.name.localeCompare(b.name));
  } catch(e){report.error=missing(e);}
  const db=openDb(opts.db);
  let geo;
  try {geo=await geopolitical(root,rules,db,await prepareLists(db,rules));} finally {db.close();}
  save('地缘政治风险报告.md',geoReport(geo));
  console.log('采集目标和组件上游仓库的公开指标…');
  report.health[slug.toLowerCase()]=await health(root,rules.assessments?.[slug.toLowerCase()]);
  const upstream=new Set(),failed=new Map();
  const npm=[],py=[];
  for(const c of report.rows) {
    if(c.depth!==1) {
      c.error=c.depth>1?'间接依赖，本期仅列入清单':'层级未知，未纳入直接依赖评估';
      continue;
    }
    if(c.ecosystem==='npm') npm.push(c);
    else if(c.ecosystem==='pypi') py.push(c);
    else c.error='尚未接入此生态';
  }
  const ordered=[];
  for(let i=0;i<Math.max(npm.length,py.length);i++) ordered.push(...[npm[i],py[i]].filter(Boolean));
  for(const c of ordered) {
    try {
      c.mapping=await mapPackage(c);
      const key=c.mapping.slug.toLowerCase();
      if(failed.has(key)) throw Error(failed.get(key));
      if(!report.health[key]) {
        if(upstream.size>=limit) throw Error('达到上游仓库数上限');
        upstream.add(key);
        console.log('  '+c.name+'@'+c.version+' → '+c.mapping.slug);
        try {report.health[key]=await health(snapshot(c.mapping.slug),rules.assessments?.[key]);}
        catch(e){failed.set(key,missing(e));throw e;}
      }
      c.healthKey=key;
    } catch(e){c.error=missing(e);}
  }
  report.priority={criteria:priorityCriteria,items:priorityComponents(report)};
  save('组件可持续性报告.md',componentReport(report));
  save('evidence.json',json({observed,geopolitical:geo,components:report}));
  console.log('报告目录：'+dir);
  if(report.error) {console.error('组件清单未生成：'+report.error);process.exitCode=2;}
}
try {
  const args=process.argv.slice(2);
  if(args[0]==='--legacy') {process.argv.splice(2,1);await main();}
  else await (await import('./china-analysis.mjs')).chinaAnalyze(args);
} catch(e) {console.error(missing(e));process.exitCode=1;} finally {cleanup();}

