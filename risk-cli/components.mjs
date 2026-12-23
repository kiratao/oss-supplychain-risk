import {api,request,day,age,median,missing} from './source.mjs';

function declarationCandidates(text,source) {
  const patterns={
    maintenance:/looking for (?:a |new |additional )*maintainers?|no longer (?:have time to maintain|maintained)|seeking (?:a |new )*maintainers?|寻找(?:新的?)?维护者|无暇维护/i,
    funding:/funding (?:has (?:ended|stopped)|was (?:cut|withdrawn))|lost (?:our |my )?funding|funding shortfall|资金中断|经费不足/i
  };
  const found=[];
  for(const [category,pattern] of Object.entries(patterns)) {
    const match=pattern.exec(text);
    if(match) found.push({category,source,excerpt:text.slice(Math.max(0,match.index-60),match.index+match[0].length+100).trim()});
  }
  return found;
}
async function issues(repo,candidates) {
  const base='/repos/'+repo.slug+'/issues';
  const route=base+'?state=all&sort=created&direction=desc&per_page=100';
  let cohort=[];
  for(let page=1;page<=2;page++) {
    const rows=await api(route+'&page='+page);
    for(const i of rows.filter(i=>!i.pull_request && ['OWNER','MEMBER','COLLABORATOR'].includes(i.author_association)))
      candidates.push(...declarationCandidates(i.title+'\n'+(i.body||''),i.html_url));
    cohort.push(...rows.filter(i=>!i.pull_request && age(i.created_at)>=30 && age(i.created_at)<=365 && i.user?.type!=='Bot'));
    if(cohort.length>=10 || rows.length<100 || age(rows.at(-1).created_at)>365) break;
  }
  cohort=cohort.slice(0,10);
  let unanswered=0,unknown=0;
  const waits=[],evidence=[];
  for(const i of cohort) {
    let first;
    try {
      if(i.comments) {
        const replies=await request(i.comments_url+'?per_page=100');
        first=replies.find(r=>r.user && r.user.id!==i.user?.id && r.user.type!=='Bot' && !/\[bot\]$/.test(r.user.login));
        if(!first && i.comments>replies.length) throw Error('评论截断');
      }
      if(first) waits.push((Date.parse(first.created_at)-Date.parse(i.created_at))/day);
      else unanswered++;
      evidence.push({url:i.html_url,opened:i.created_at,firstReply:first?.html_url || null});
    } catch(e){unknown++;evidence.push({url:i.html_url,error:missing(e)});}
  }
  const u=cohort.length && !unknown ? unanswered/cohort.length : null;
  return {sample:cohort.length,unanswered,unknown,medianDays:median(waits),ratio:u,evidence,
    points:cohort.length>=10 && u!==null ? (u>=.5?2:u>=.2?1:0) : null};
}
export async function health(repo,manual={}) {
  const errors=[], human=repo.commits.filter(c=>!c.bot && !c.merge && age(c.date)>=0);
  const recent=human.filter(c=>age(c.date)<90).length;
  const previous=human.filter(c=>age(c.date)>=90 && age(c.date)<455).length;
  const ratio=repo.recentBoundary>=455 && previous>=20 ? (recent/90)/(previous/365) : null;
  const authors=new Map();
  for(const c of human.filter(c=>age(c.date)<365)) {
    const key=c.email.toLowerCase();
    authors.set(key,1+(authors.get(key)||0));
  }
  const n=[...authors.values()].reduce((a,b)=>a+b,0);
  const share=n && repo.recentBoundary>=365 ? Math.max(...authors.values())/n : null;
  let release={points:null};
  try {
    const source='https://api.github.com/repos/'+repo.slug+'/releases?per_page=100';
    const rows=(await request(source)).filter(r=>!r.draft && !r.prerelease && r.published_at)
      .sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at));
    const intervals=rows.slice(1,13).map((r,i)=>age(r.published_at)-age(rows[i].published_at));
    const typical=median(intervals),gap=rows.length?age(rows[0].published_at):null;
    release={source,count12mo:rows.filter(r=>age(r.published_at)<=365).length,observed:rows.length,
      typicalDays:typical,gapDays:gap,latest:rows[0]?.html_url,
      points:intervals.length>=3 && typical>0 ? (gap>=3*typical?2:gap>=2*typical?1:0) : null};
  } catch(e){errors.push(missing(e));}
  let response={points:null};
  const candidates=[];
  const readme=[...repo.files].find(f=>/^readme(?:\.md|\.rst|\.txt)?$/i.test(f));
  if(readme) {
    try {candidates.push(...declarationCandidates(repo.read(readme),repo.blob(readme)));}
    catch(e){errors.push(missing(e));}
  }
  try {response=await issues(repo,candidates);} catch(e){errors.push(missing(e));}
  const manualField=key=>{
    const entry=manual[key];
    return entry && [0,1,2].includes(entry.points) && /^https:\/\//.test(entry.source) && entry.quote?.trim()
      ? entry : {points:null};
  };
  const maintenance=manualField('maintenance'),funding=manualField('funding');
  const fundingFiles=['.github/FUNDING.yml','FUNDING.yml'].filter(p=>repo.files.has(p)).map(p=>repo.blob(p));
  const activity=ratio===null?null:ratio<.4?2:ratio<.7?1:0;
  // Either signal can establish a floor; only full coverage or a maximum proves the category score.
  const knownActivity=[activity,release.points].filter(v=>v!==null);
  const floor=Math.max(0,...knownActivity);
  const upper=knownActivity.length===2?floor:2;
  const points={activity:[floor,upper],response:response.points,concentration:share===null?null:share>.8?2:share>.5?1:0,
    maintenance:maintenance.points,funding:funding.points};
  const others=[points.response,points.concentration,points.maintenance,points.funding];
  return {slug:repo.slug,sha:repo.sha,history:repo.url+'/commits/'+repo.sha,latestDays:age(repo.commits[0].date),
    recent,previous,ratio,share,yearCommits:n,historyBoundaryDays:Number.isFinite(repo.recentBoundary)?repo.recentBoundary:null,
    release,response,fundingFiles,maintenance,funding,candidates,points,
    low:floor+others.reduce((s,v)=>s+(v??0),0),high:upper+others.reduce((s,v)=>s+(v??2),0),errors};
}

