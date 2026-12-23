'use strict';
const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '未知').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link = (url,label) => /^https:\/\//i.test(url || '') ? '<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+escape(label)+'</a>' : escape(label);
const fmt = n => typeof n==='number'?n.toLocaleString('zh-CN'):'未知';
const days = n => typeof n==='number'?Math.round(n)+' 天':'未知';
const fraction = n => typeof n==='number'?(n*100).toFixed(1)+'%':'未知';
const score = n => Array.isArray(n)?(n[0]===n[1]?n[0]:n.join('–')):n??'未知';
let report, tab='health', selected, filter='', term='', activeId;

function assessed(){
  const c=report.components;
  return c.rows.filter(r=>r.healthKey && c.health[r.healthKey]).sort((a,b)=>c.health[b.healthKey].low-c.health[a.healthKey].low);
}
function applyReport(data){
  if(!data?.components?.slug || !Array.isArray(data.components.rows) || !data.components.health ||
     !(data.schema==='china-compass-v1'?Array.isArray(data.geopolitical?.organizations):Array.isArray(data.geopolitical?.people)) ||
     !Array.isArray(data.geopolitical.hits)) throw Error('请选择分析程序生成的 evidence.json。');
  report=data;tab='geo';selected=assessed()[0]?.ref;filter='';term='';render();
}
function header(){
  const c=report.components;
  $('#name').textContent=c.slug;
  const observed=tab==='geo'?(report.geoObserved || report.observed):report.observed;
  const stamp=new Date(observed).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const repo=c.url || 'https://github.com/'+c.slug;
  $('#meta').innerHTML='<span>'+escape(stamp)+' 北京时间</span>'+link(c.sha?repo+'/commit/'+c.sha:repo,c.sha?String(c.sha).slice(0,8):'仓库')+'<span>组件 '+fmt(c.rows.length)+' 个</span>';
  $('#mdDownload').hidden=tab==='inventory';
  $('#mdDownload').href=window.savedReportFiles?.[tab] || '/api/jobs/'+activeId+'/'+tab+'.md';
  $('#mdDownload').download=tab==='geo'?'地缘政治风险报告.md':'组件可持续性报告.md';
}
function evidenceRows(h){
  const r=h.release || {}, i=h.response || {}, p=h.points;
  const limited=h.errors?.some(error=>error.includes('限流'));
  const missingApi=limited?'采集受限（GitHub 限流）':'证据不足';
  const release=r.count12mo==null?missingApi:r.observed===0?'未见正式发布':'距上次 '+days(r.gapDays);
  const issues=i.sample==null?missingApi:'样本 '+fmt(i.sample)+' 个，尚无其他人工回复 '+fmt(i.unanswered)+' 个。';
  return [
    ['活动与发布','近 90 天人工提交 '+fmt(h.recent)+' 次，此前 365 天 '+fmt(h.previous)+' 次。日均活动比 '+(h.ratio==null?'证据不足':fraction(h.ratio))+'。正式发布 '+release+'。',score(p.activity)],
    ['Issue 响应',issues,p.response??(i.sample==null?missingApi:'证据不足')],
    ['人员集中',h.share==null?'证据不足。窗口内记录 '+fmt(h.yearCommits)+' 次人工提交。':'第一作者占近一年人工提交的 '+fraction(h.share)+'，窗口内记录 '+fmt(h.yearCommits)+' 次。',p.concentration??'证据不足'],
    ['维护困难',h.maintenance?.quote || '缺少已复核的维护者声明。',p.maintenance??'证据不足'],
    ['资金压力',h.funding?.quote || (h.fundingFiles?.length?'发现赞助入口，缺少已复核的资金证据。':'缺少已复核的资金证据。'),p.funding??'证据不足']
  ];
}
function healthView(){
  const c=report.components,items=assessed(),row=items.find(r=>r.ref===selected) || items[0];
  if(!row) return '<section class="geo"><h2>组件可持续性</h2><p>'+escape(c.error || '本次没有取得组件上游评分，可在组件清单查看各项采集状态。')+'</p></section>';
  const h=c.health[row.healthKey];
  const scope=c.assessmentScope==='direct'?'直接依赖 '+fmt(c.rows.filter(r=>r.depth===1).length)+' 个 · ':'';
  return '<div class="workspace"><aside class="side"><h2>上游评估</h2><p>'+scope+fmt(c.rows.filter(r=>r.mapping).length)+' 个组件已映射，'+fmt(items.length)+' 个取得评分</p>'+items.map(r=>'<button class="pkg" data-ref="'+escape(r.ref)+'" aria-pressed="'+(r.ref===row.ref)+'"><strong>'+escape(r.name)+'</strong><small>'+escape(r.ecosystem)+' / '+escape(r.version)+'</small></button>').join('')+'</aside><section class="detail"><div class="subhead"><div><small>上游仓库</small><h2>'+escape(h.slug)+'</h2></div><div class="score" title="可持续性风险分上下限">'+escape(score([h.low,h.high]))+' <small>/ 10</small></div></div>'+
    '<div class="trail">'+escape(row.files?.join('、') || '来源文件未知')+' → '+link(row.mapping?.source,row.name+'@'+row.version)+' → '+link(h.history,'仓库快照 ↗')+'</div>'+
    (row.mapping?.deprecated?'<p class="note">npm 弃用声明　'+escape(row.mapping.deprecated)+'</p>':row.mapping?.yanked?'<p class="note">PyPI 已撤回此版本。'+escape(row.mapping.yankReason || '')+'</p>':'')+
    '<table class="scores"><thead><tr><th>分项</th><th>公开证据</th><th>风险分</th></tr></thead><tbody>'+evidenceRows(h).map(([a,b,s])=>'<tr><td>'+escape(a)+'</td><td>'+escape(b)+'</td><td>'+escape(s)+'</td></tr>').join('')+'</tbody></table><p class="note">每项 0–2 分。区间下限来自已知信号，上限计入未知项的可能得分。</p></section></div>';
}
function priorityView(){
  const priority=report.components.priority;
  if(!priority) return '';
  const rows=priority.items.map(item=>{
    const name=escape(item.name)+' <small>'+escape(item.version)+'</small>';
    const label=item.score?'<button data-priority-ref="'+escape(item.ref)+'">'+name+'</button>':name;
    const repo=/^[\w.-]+\/[\w.-]+$/.test(item.slug || '')?'https://github.com/'+item.slug:null;
    return '<tr><td>'+label+'</td><td>'+link(repo,item.slug)+'</td><td>'+escape(score(item.score))+'</td><td>'+escape(item.reasons.join('、'))+'</td></tr>';
  }).join('');
  return '<section class="geo priority"><h2>优先复核组件 <small>'+fmt(priority.items.length)+' 项</small></h2><p class="note">'+escape(priority.criteria)+'</p>'+
    (rows?'<div class="table-wrap"><table class="catalog"><thead><tr><th>组件 / 版本</th><th>上游仓库</th><th>风险分 / 10</th><th>已观察到的信号</th></tr></thead><tbody>'+rows+'</tbody></table></div>':assessed().length?'<p>已评估的组件均未达到优先复核条件。</p>':'<p>本次未取得可用于判断的组件评分。</p>')+'</section>';
}
function geoView(){
  const g=report.geopolitical,a=g.apiCoverage || {};
  const comparable=g.people.reduce((s,p)=>s+(p.labelsChecked || 0),0);
  const hitIds=new Set(g.hits.filter(h=>h.entry).map(h=>h.id));
  const personRow=p=>{
    const missing=p.profileSource?'采集受限':p.login?'未抽查':'未关联账号';
    const checked=hitIds.has(p.id)?'关联候选，待复核':p.labelsChecked?'已筛查线索无命中':
      p.company!==undefined && Array.isArray(p.orgs)?'缺少可比对证据':!p.login?'未关联 GitHub 账号':p.profileSource?'公开资料采集不全':'未抽查公开资料';
    return '<tr><td>'+link(p.profileSource || p.example,p.login || p.id)+'</td><td>'+escape(p.roles?.[0]?.role || (p.commits?'提交作者':'提交者'))+'</td><td>'+escape(p.company || (p.company===null?'未填写':missing))+(p.companyNote?' <small>（'+escape(p.companyNote)+'）</small>':'')+'</td><td>'+escape(Array.isArray(p.orgs)?p.orgs.join('、') || '未见公开成员关系':missing)+'</td><td>'+escape(checked)+'</td></tr>';
  };
  const sampled=g.people.filter(p=>p.profileSource || p.labelsChecked || hitIds.has(p.id));
  const remaining=g.people.filter(p=>!sampled.includes(p));
  const table=people=>'<div class="table-wrap"><table><thead><tr><th>账号或 Git 标识</th><th>观察到的角色</th><th>公司自述</th><th>公开组织</th><th>筛查状态</th></tr></thead><tbody>'+people.map(personRow).join('')+'</tbody></table></div>';
  const candidates=new Map();
  for(const hit of g.hits.filter(h=>h.entry)) {
    const key=JSON.stringify([hit.id,hit.type,hit.label,hit.source]);
    if(!candidates.has(key)) candidates.set(key,{hit,lists:new Set()});
    candidates.get(key).lists.add(hit.entry.list.split(' (')[0]);
  }
  const candidateTable=candidates.size?'<h2>自动命中的机构线索</h2><p class="note">本表展示触发命中的公开证据。机构归属和规则适用范围待复核。</p><div class="table-wrap"><table><thead><tr><th>账号或 Git 标识</th><th>触发依据</th><th>机构候选</th><th>匹配名单</th></tr></thead><tbody>'+
    [...candidates.values()].map(({hit,lists})=>{
      const person=g.people.find(p=>p.id===hit.id);
      const domain=Object.entries(person?.domainSources || {}).find(([,source])=>source===hit.source)?.[0];
      const evidence=hit.type==='提交域名映射'&&domain?'提交邮箱域名 '+domain:hit.type;
      return '<tr><td>'+escape(person?.login || hit.id)+'</td><td>'+link(hit.source,evidence)+'</td><td>'+escape(hit.label)+(hit.mappingSource?' · '+link(hit.mappingSource,'映射依据'):'')+'</td><td>'+escape([...lists].join('、'))+'</td></tr>';
    }).join('')+'</tbody></table></div>':'';
  const state=g.score==null?'未知':g.score+' / 10';
  const limited=g.errors?.some(e=>e.includes('GitHub API 限流'));
  const reason=g.score==null?(limited?'GitHub 限流导致部分提交或人员资料未取得，证据不足。':comparable===0?'公开资料中没有可用于名单比对的机构线索。':'当前证据不足以确定分数。'):g.hits.length?'已找到需复核的项目或机构关联。':'已筛查的组织线索没有命中当前规则。';
  return '<section class="geo"><div class="geo-lead"><div class="geo-score"><span class="caption">协作限制风险</span><strong>'+escape(state)+'</strong></div><div><h2>机构关联证据</h2><p>'+escape(reason)+'</p><span class="caption">API 提交 '+fmt(a.commitsRead)+' 条 · 关联作者账号 '+fmt(a.linkedAuthorCommits)+' 条 · 资料读取 '+fmt(a.profilesRead)+'/'+fmt(g.profileCount)+' · 组织列表 '+fmt(a.orgListsRead)+'/'+fmt(g.profileCount)+'</span></div></div>'+
    (g.collectionMethod?'<p class="note">'+escape(g.collectionMethod)+'</p>':'')+
    candidateTable+
    (sampled.length?(candidateTable?'<details class="sources"><summary>查看人员公开资料 · '+fmt(sampled.length)+' 条</summary>'+table(sampled)+'</details>':table(sampled)):'<p>本次未取得可展示的账号抽查记录。</p>')+
    (remaining.length?'<details class="sources"><summary>查看其余 Git 记录 · '+fmt(remaining.length)+' 条</summary>'+table(remaining)+'</details>':'')+
    '<details class="sources"'+(g.hits.length?' open':'')+'><summary>名单比对 · '+fmt(comparable)+' 条机构线索 · '+fmt(g.hits.length)+' 条命中</summary>'+ (g.sources || []).map(s=>'<p class="summaryline">'+link(s.url,s.feed)+' · '+fmt(s.records)+' 条 · 快照 '+escape(s.snapshot)+' · '+escape(s.published || '日期未知')+'</p>').join('')+
    '<p class="summaryline">已比对组织线索 '+fmt(comparable)+' 条，规则命中 '+fmt(g.hits.length)+' 条。</p>'+g.hits.map(h=>'<p>'+escape(h.type)+' · '+escape(h.label)+(h.entry?' · '+link(h.entry.source,h.entry.list):'')+' · '+link(h.source,'原始证据')+(h.mappingSource?' · '+link(h.mappingSource,'域名依据'):'')+'</p>').join('')+'</details>'+
    (g.errors?.length?'<p class="note">'+g.errors.map(escape).join('<br>')+'</p>':'')+'</section>';
}
function filteredRows(){
  const q=term.trim().toLowerCase();
  return report.components.rows.filter(r=>(!filter || r.ecosystem===filter) && [r.name,r.version,r.mapping?.slug].some(v=>String(v||'').toLowerCase().includes(q)));
}
function updateList(){
  const rows=filteredRows();
  $('#count').textContent='显示 '+rows.length+' / '+report.components.rows.length+' 个组件';
  $('#catalogBody').innerHTML=rows.map(r=>'<tr><td>'+escape(r.name)+' <small class="muted">'+escape(r.version)+'</small></td><td>'+escape(r.ecosystem)+'</td><td>'+link(r.mapping?.source,r.mapping?.slug || '映射未知')+'</td><td>'+
    (r.path?'<details class="path"><summary>'+ (r.depth===1?'直接依赖':'间接依赖')+'</summary>'+escape(r.path.join(' → '))+'</details>':'未知')+'</td><td>'+
    (r.healthKey?'<button data-ref="'+escape(r.ref)+'">查看评分 ↗</button>':escape(r.error || '未评估'))+'</td></tr>').join('') || '<tr><td colspan="5">没有符合条件的组件。</td></tr>';
}
function inventoryView(){
  const groups=[...new Set(report.components.rows.map(r=>r.ecosystem))];
  return '<section class="inventory"><h2>组件清单</h2><div class="filters"><input type="search" id="find" aria-label="搜索组件或上游仓库" placeholder="搜索组件或上游仓库" value="'+escape(term)+'"><select id="ecosystem" aria-label="筛选包生态"><option value="">全部生态</option>'+groups.map(e=>'<option '+(e===filter?'selected':'')+' value="'+escape(e)+'">'+escape(e)+'</option>').join('')+'</select><span id="count" class="caption"></span></div><div class="table-wrap"><table class="catalog"><thead><tr><th>组件 / 版本</th><th>生态</th><th>上游仓库</th><th>依赖路径</th><th>评估状态</th></tr></thead><tbody id="catalogBody"></tbody></table></div></section>';
}
function chinaGeoView(){
  const g=report.geopolitical;
  return '<section class="geo"><h2>'+escape(g.conclusion)+'</h2><p>已核对 '+g.organizations.length+' 个机构 · 官方公告机构条目 '+g.count+' 条 · 匹配 '+g.hits.length+' 条</p><p class="note">'+escape(g.coverage)+'</p>'+
    '<h2>公开机构合作证据</h2><table><thead><tr><th>机构</th><th>公开关系</th><th>证据</th></tr></thead><tbody>'+
    g.organizations.map(o=>'<tr><td>'+escape(o.name)+'</td><td>'+escape(o.role)+'</td><td>'+link(o.source,'原始来源')+'</td></tr>').join('')+'</tbody></table>'+
    (g.hits.length?'<h2>公告关联</h2>'+g.hits.map(h=>'<p>'+escape(h.name)+' · '+link(h.source,h.list)+' · '+escape(h.status)+' · '+escape(h.measure)+'</p>').join(''):'')+
    '<h2>中国官方数据来源</h2>'+g.announcements.map(a=>'<p>'+link(a.url,a.list+' · '+a.id)+' · '+a.count+' 条 · '+escape(a.status)+'</p>').join('')+
    '<details class="sources"><summary>参考政策</summary>'+g.policies.map(p=>'<p>'+link(p.url,p.title)+'</p>').join('')+'</details>'+
    (g.error?'<p class="note">'+escape(g.error)+'</p>':'')+'</section>';
}
function compassView(){
  const c=report.components;
  return '<section class="geo"><h2>OSS Compass 官方模型评分</h2><p class="note">原始模型分数（0–1），分数越高表示相应维度越好。统计日期以服务返回为准。</p>'+
    Object.values(c.health).map(h=>'<section class="geo detail"><h2>'+link(h.url,h.url.replace(/^https:\/\//,''))+'</h2>'+
      '<table class="scores"><thead><tr><th>评价模型</th><th>官方分数</th><th>统计日期</th></tr></thead><tbody>'+
      (h.metrics || []).map(m=>'<tr><td>'+escape(m.name)+'</td><td>'+escape(m.score==null?'未取得':m.score.toFixed(4))+'</td><td>'+escape(m.date?.slice(0,10))+'</td></tr>').join('')+'</tbody></table>'+
      '<details class="sources"><summary>原始指标明细</summary>'+(h.metrics || []).map(m=>'<p>'+escape(m.name)+' · '+escape(m.indicators?Object.entries(m.indicators).filter(([key])=>key!==m.key&&key!=='grimoireCreationDate').map(([key,value])=>key+'='+String(value??'未取得')).join('，'):m.error || '未取得')+'</p>').join('')+'</details>'+
      (h.error?'<p class="note">'+escape(h.error)+'</p>':'')+'</section>').join('')+
    '<p class="note">Syft 组件 '+c.rows.length+' 个，已确认直接依赖 '+c.rows.filter(r=>r.depth===1).length+' 个。'+escape(c.error || (c.inventory&&!c.rows.length?'源码扫描未识别依赖组件。':''))+'</p>'+
    '<p>'+link('https://oss-compass.org/zh/docs/docs/metrics-models/','模型说明')+'</p></section>';
}
function render(){
  header();
  document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===tab));
  if(report.schema==='china-compass-v1'){
    $('#content').innerHTML=tab==='geo'?chinaGeoView():tab==='health'?compassView():inventoryView();
    if(tab==='inventory') updateList();
    return;
  }
  const history=report.geopolitical.historicalEvents || [];
  const context=report.geopolitical.policyContext;
  const timeline=history.length?'<section class="geo"><h2>已核实的历史事件</h2>'+history.map(e=>'<p><strong>'+escape(e.date)+'</strong>　'+escape(e.summary)+' '+link(e.source,'原始材料 ↗')+'</p>').join('')+'<p class="note">人工核对公开材料。下方分数来自本次筛查，历史事件单独记录。</p></section>':'';
  const policy=context?'<p class="note">'+escape(context.summary)+' '+link(context.source,'官方政策 ↗')+'</p>':'';
  $('#content').innerHTML=tab==='health'?priorityView()+healthView():tab==='geo'?geoView()+timeline+policy:inventoryView();
  if(tab==='health' && report.components.assessmentScope==='direct') {
    const c=report.components,rows=c.rows;
    const gaps=c.inventory?.unmatchedDirect || [];
    const coverage=document.createElement('p');coverage.className='note';
    coverage.textContent='SBOM 共 '+fmt(rows.length)+' 个组件，其中直接依赖 '+fmt(rows.filter(r=>r.depth===1).length)+' 个，间接依赖 '+fmt(rows.filter(r=>r.depth>1).length)+' 个，层级未知 '+fmt(rows.filter(r=>r.depth==null).length)+' 个。已评估 '+fmt(new Set(assessed().map(r=>r.healthKey)).size)+' 个不同上游仓库。'+(gaps.length?'另有 '+gaps.length+' 项直接声明未能与 SBOM 对齐。':'');
    $('#content').prepend(coverage);
    if(c.inventory?.inputNote){
      const note=document.createElement('p');note.className='note';note.textContent=c.inventory.inputNote;coverage.after(note);
    }
  }
  if(tab==='inventory') updateList();
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.tab){tab=b.dataset.tab;render();b.focus();}
  else if(b.hasAttribute('data-eco')){filter=b.dataset.eco;term='';tab='inventory';render();}
  else if(b.dataset.priorityRef){
    selected=b.dataset.priorityRef;render();
    const details=$('.detail');details?.setAttribute('tabindex','-1');details?.focus();
  }
  else if(b.dataset.ref){tab='health';selected=b.dataset.ref;render();document.querySelector('.pkg[aria-pressed="true"]')?.focus({preventScroll:true});}
});
document.addEventListener('input',e=>{if(e.target.id==='find'){term=e.target.value;updateList();}});
document.addEventListener('change',e=>{if(e.target.id==='ecosystem'){filter=e.target.value;updateList();}});
$('#jsonBtn').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='evidence.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};

const form=$('#runForm'), input=$('#url'), start=$('#start'), example=$('#example');
let running=false;
function status(kind,title,info=''){
  $('#status').hidden=false;
  $('#status').dataset.state=kind;
  $('#phase').textContent=title;
  $('#progress').textContent=info;
}
function lock(on){
  running=on;input.disabled=on;example.disabled=on;start.disabled=on;
  start.textContent=on?'分析中…':'开始分析';
}
function remember(id){
  try{if(id) sessionStorage.setItem('ossScan',id);else sessionStorage.removeItem('ossScan');}catch{}
}
async function checkJob(id,target){
  activeId=id;remember(id);lock(true);
  if(target)input.value=target;
  $('#results').hidden=true;
  status('busy','分析中','等待分析程序输出…');
  try{
    for(;;){
      const res=await fetch('/api/jobs/'+id,{cache:'no-store'});
      const job=await res.json();
      if(!res.ok){if(res.status===404)remember(null);throw Error(job.error || '读取任务失败');}
      input.value=job.target;
      if(job.status==='error'){remember(null);throw Error(job.message);}
      if(job.status==='done'){
        applyReport(job.report);$('#results').hidden=false;
        status('done','分析完成',job.message);remember(null);
        return;
      }
      status('busy','分析中',job.message);
      await new Promise(resolve=>setTimeout(resolve,1100));
    }
  }catch(e){status('error','分析未完成',e.message);}
  finally{lock(false);}
}
example.onclick=()=>{input.value='https://gitee.com/openkylin/peony';input.focus();};
form.onsubmit=async e=>{
  e.preventDefault();if(running)return;
  const url=input.value.trim();
  if(!/^https:\/\/(?:github|gitee)\.com\/[a-z\d][\w.-]*\/[a-z\d_-][\w.-]*\/?$/i.test(url)){
    status('error','地址格式有误','请输入 GitHub 或 Gitee 仓库首页地址');input.focus();return;
  }
  if(location.protocol==='file:'){location.href='http://127.0.0.1:4173/?repo='+encodeURIComponent(url);return;}
  lock(true);$('#results').hidden=true;
  status('busy','正在提交',url);
  try{
    const res=await fetch('/api/scan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url})});
    const reply=await res.json();if(!res.ok)throw Error(reply.error);
    await checkJob(reply.id,url);
  }catch(err){lock(false);status('error','提交失败',err.message);}
};
async function init(){
  const saved=document.getElementById('recording-data');
  if(saved) {
    const {data,documents}=JSON.parse(saved.textContent);
    window.savedReportFiles=Object.fromEntries(Object.entries(documents).map(([key,body])=>[key,URL.createObjectURL(new Blob([body],{type:'text/markdown;charset=utf-8'}))]));
    document.querySelector('.entry').hidden=true;
    document.querySelector('.top span').textContent=data.recordingTitle || '中期实测回放';
    applyReport(data);$('#results').hidden=false;
    return;
  }
  if(location.protocol==='file:'){
    $('#fileHelp').hidden=false;
    start.textContent='进入分析工作台';
    return;
  }
  const preset=new URLSearchParams(location.search).get('repo');if(preset)input.value=preset;
  start.disabled=true;
  try{
    const res=await fetch('/api/ready',{cache:'no-store'}),state=await res.json();
    if(state.app!=='oss-risk-workbench') throw Error('分析服务未就绪');
    let id;try{id=sessionStorage.getItem('ossScan');}catch{}
    if(state.running || id)await checkJob(state.running?.id || id,state.running?.target);
    else start.disabled=false;
  }catch{start.disabled=false;status('error','无法连接分析服务','请启动本地服务后再试。');}
}
init();
