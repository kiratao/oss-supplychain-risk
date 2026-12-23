import {api,request,hash,missing} from './source.mjs';

const norm = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const domain = email => email?.split('@').at(1)?.toLowerCase() || '未知';
const offset = value => value?.match(/[+-]\d\d:\d\d$/)?.[0] || '未知';
function count(hist,key) { hist[key] = (hist[key] || 0) + 1; }
function category(d,rules) {
  if (d.endsWith('noreply.github.com')) return 'GitHub 隐私地址';
  if (/^(gmail|hotmail|outlook|yahoo|icloud|qq|163|protonmail)\.com$/.test(d)) return '个人邮箱服务';
  if (/(^|\.)edu(\.[a-z]{2})?$|\.ac\.[a-z]{2}$/.test(d)) return '教育域名模式';
  return Object.hasOwn(rules.enterpriseDomains,d) ? '配置的企业域名' : '域名归属待核实';
}
import {lookup} from './lists.mjs';

export async function geopolitical(repo,rules,db,sources,commitSample) {
  const errors=[], people=new Map(), byEmail=new Map(), byCommit=new Map();
  const apiCoverage={commitsRead:null,linkedAuthorCommits:0,profilesRead:0,orgListsRead:0};
  const commitSource='https://api.github.com/repos/'+repo.slug+'/commits?sha='+repo.sha+'&per_page=100';
  try {
    const commits=commitSample ?? await request(commitSource);
    apiCoverage.commitsRead=commits.length;
    for(const c of commits) {
      byCommit.set(c.sha,c);
      if(c.author?.login) apiCoverage.linkedAuthorCommits++;
      for(const kind of ['author','committer']) {
        const email=c.commit[kind]?.email?.toLowerCase(),login=c[kind]?.login;
        if(email && login) {
          if(!byEmail.has(email)) byEmail.set(email,new Set());
          byEmail.get(email).add(login);
        }
      }
    }
  } catch(e) { errors.push(missing(e)); }
  function person(login,email) {
    const aliases=byEmail.get(email?.toLowerCase());
    login ||= aliases?.size===1 ? [...aliases][0] : null;
    const key=login?.toLowerCase() || 'git-'+hash(email || 'unknown').slice(0,12);
    if(!people.has(key)) people.set(key,{id:key,login,roles:[],domains:Object.create(null),
      domainSources:Object.create(null),authorOffsets:Object.create(null),committerOffsets:Object.create(null),commits:0,example:null});
    return people.get(key);
  }
  for(const c of repo.commits) {
    if(c.bot || c.merge) continue;
    const p=person(byCommit.get(c.id)?.author?.login,c.email);
    count(p.domains,domain(c.email)); count(p.authorOffsets,offset(c.authorDate)); p.commits++;
    p.example ||= repo.url+'/commit/'+c.id;
    p.domainSources[domain(c.email)] ||= repo.url+'/commit/'+c.id;
    const cm=person(byCommit.get(c.id)?.committer?.login,c.committerEmail);
    count(cm.committerOffsets,offset(c.date));
  }
  const annotations=[];
  const owners=['.github/CODEOWNERS','CODEOWNERS','docs/CODEOWNERS'].find(f=>repo.files.has(f));
  const maintainers=['MAINTAINERS','MAINTAINERS.md','MAINTAINERS.txt'].filter(f=>repo.files.has(f));
  for(const file of [owners,...maintainers].filter(Boolean)) {
    let lines;
    try {lines=repo.read(file).split(/\r?\n/);} catch(e){errors.push(missing(e));continue;}
    for(const [index,line] of lines.entries()) {
      if(!line.trim() || (file===owners && line.trim().startsWith('#'))) continue;
      const role=file===owners?'代码所有者':'维护文件提及（需确认职责）';
      const source=repo.blob(file)+'#L'+(index+1);
      const tokens=line.match(/(?<![\w.+-])@[a-z0-9][a-z0-9-]*(?:\/[a-z0-9_-]+)?/ig)||[];
      const emails=line.match(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/ig)||[];
      if(tokens.length || emails.length || (file!==owners && /^(M:|organization|company)/i.test(line.trim()))) {
        annotations.push({role,source,excerpt:line.trim().replace(/[\w.%+-]+@([\w.-]+\.[a-z]{2,})/ig,'…@$1').slice(0,250)});
        for(const t of tokens.filter(t=>!t.includes('/'))) person(t.slice(1)).roles.push({role,source});
        for(const email of emails) person(null,email).roles.push({role,source});
      }
    }
  }
  const profiles=[...people.values()].filter(p=>p.login && !/\[bot\]$/.test(p.login))
    .sort((a,b)=>Number(!!b.roles.length)-Number(!!a.roles.length)||b.commits-a.commits).slice(0,5);
  for(const p of profiles) {
    const route='/users/'+encodeURIComponent(p.login);
    p.profileSource='https://api.github.com'+route;
    p.orgSource=p.profileSource+'/orgs?per_page=100';
    try {p.company=(await api(route)).company;apiCoverage.profilesRead++;} catch(e){errors.push(missing(e));}
    try {const orgs=await request(p.orgSource); p.orgs=orgs.map(o=>o.login);
      apiCoverage.orgListsRead++;
      if(orgs.length===100) errors.push(p.login+' 公开组织仅取前 100 条');
    } catch(e){errors.push(missing(e));}
  }
  const signals={slug:repo.slug,sha:repo.sha,commitSource,historyCount:repo.commits.length,
    profileCount:profiles.length,apiCoverage,people:[...people.values()].filter(p=>p.commits || p.roles.length || Object.keys(p.committerOffsets).length),
    annotations,files:[owners,...maintainers].filter(Boolean),collectionErrors:errors};
  return screenSignals(signals,rules,db,sources);
}
export async function screenSignals(signals,rules,db,sources) {
  const {people,slug}=signals, errors=[...(signals.collectionErrors || [])];
  const entries=sources.reduce((sum,s)=>sum+s.records,0);
  for(const s of sources) if(s.error) errors.push(s.feed+' 同步失败：'+s.error+(s.snapshot?'，使用上次快照':'，此源未筛查'));
  const hits=[];
  for(const p of people.values()) {
    const labels=[];
    if(p.company) {
      const value=norm(p.company);
      if(['myself','self','self-employed','self employed','freelance','freelancer','none','n/a'].includes(value))
        p.companyNote='未提供具体机构名称，未纳入名单比对';
      else if(value) labels.push([p.company,'自填公司',p.profileSource]);
    }
    for(const o of p.orgs || []) labels.push([o,'公开组织账号',p.orgSource]);
    for(const d of Object.keys(p.domains)) if(Object.hasOwn(rules.enterpriseDomains,d))
      labels.push([rules.enterpriseDomains[d],'提交域名映射',p.domainSources[d],rules.enterpriseDomainSources?.[d]]);
    const found = new Set();
    for(const [label,type,source,mappingSource] of labels) for(const row of lookup(db,sources,label).filter(e=>!['individual','vessel','aircraft'].includes(norm(e.kind)))) {
      const key=[row.feed,row.list,row.id,row.name,type,label].join('|');
      if(found.has(key)) continue;
      found.add(key);
      hits.push({id:p.id,rule:row.feed+'-EXACT',label,type,source,mappingSource,entry:row,points:p.roles.length?4:2,
        confidence:'候选，实体和适用性待核实'});
    }
    p.domainClasses=Object.fromEntries(Object.keys(p.domains).map(d=>[d,category(d,rules)]));
    p.labelsChecked=entries?labels.length:0;
  }
  for(const rule of rules.projectRules) {
    if(norm(rule.repository)!==norm(slug) || !/^https:\/\//.test(rule.source) || !rule.scope || !rule.id ||
       !['applicable-policy','confirmed-event'].includes(rule.kind) || !rule.effectiveFrom ||
       !Number.isFinite(Date.parse(rule.effectiveFrom)) || Date.parse(rule.effectiveFrom)>Date.now() ||
       (rule.effectiveTo && !(Date.parse(rule.effectiveTo)>=Date.now()))) continue;
    hits.push({id:slug,rule:rule.id,source:rule.source,label:rule.scope,
      points:rule.kind==='confirmed-event'?10:6,confidence:'人工录入的项目范围证据',type:rule.kind});
  }
  const highest=Math.max(0,...hits.map(h=>h.points));
  const historicalEvents=(rules.projectHistory || []).filter(e=>e.repository.toLowerCase()===slug.toLowerCase());
  const result={...signals,historicalEvents,entries,sources,cslSource:rules.csl,platformPolicy:rules.platformPolicy,
    checkedAt:new Date().toISOString(),hits,score:hits.length || (sources.every(s=>s.snapshot && !s.error) && people.some(p=>p.labelsChecked)) ? highest : null,
    errors,projectRuleCount:rules.projectRules.filter(r=>norm(r.repository)===norm(slug)).length};
  db.prepare('INSERT INTO project_scans(repo,sha,checked,evidence) VALUES(?,?,?,?)').run(slug.toLowerCase(),signals.sha,result.checkedAt,JSON.stringify(result));
  return result;
}

