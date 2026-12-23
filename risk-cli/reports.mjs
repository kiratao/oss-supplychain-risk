import {textCell as t,observed} from './source.mjs';
const show=x=>x==null?'未知':Number(x).toFixed(1);
const pct=x=>x==null?'未知':(100*x).toFixed(1)+'%';
const histogram=x=>Object.entries(x).map(([k,v])=>k+' × '+v).join('，') || '无样本';
const range=h=>h.low===h.high?String(h.low):h.low+'–'+h.high;
export function geoReport(g,collected=observed) {
  const lines=['# 项目地缘政治风险报告','',g.slug+' · '+g.sha,'','项目采集时间 '+collected+' · 名单核查时间 '+(g.checkedAt || collected),'',
    ...(g.collectionMethod?[g.collectionMethod,'']:[]),
    ...(g.historicalEvents?.length?['## 已核实的历史事件','','人工核对公开来源，按日期列出。历史记录不计入本次自动筛查分。','',...g.historicalEvents.map(e=>'- '+e.date+' · '+e.summary+' [原始材料]('+e.source+')'),'', '## 本次筛查','']:[]),
    ...(g.policyContext?[g.policyContext.summary+' [官方政策]('+g.policyContext.source+')','']:[]),
    '**已观测的协作限制信号分：'+(g.score===null?'未知':g.score+' / 10')+'**。按最强证据取值。'+
    (g.hits.length?'共 '+g.hits.length+' 条命中，见下表。':'现有样本没有产生规则命中。'),
    '','扫描 '+g.historyCount+' 次提交，选取 '+g.profileCount+' 个账号查询公开资料。统一名单库载入 '+g.entries+' 条原始记录。项目专属规则 '+g.projectRuleCount+' 条。',
    ...(g.apiCoverage?['','GitHub API 返回提交 '+(g.apiCoverage.commitsRead??'未知')+' 条，其中关联作者账号 '+g.apiCoverage.linkedAuthorCommits+' 条。成功读取公开资料 '+g.apiCoverage.profilesRead+'/'+g.profileCount+' 个账号，成功读取公开组织列表 '+g.apiCoverage.orgListsRead+'/'+g.profileCount+' 个账号。']:[]),
    '','## 规则结果','',
    '| 账号或项目 | 规则 | 匹配依据 | 分值 | 证据 |','|---|---|---|---:|---|'];
  for(const h of g.hits) lines.push('| '+[h.id,h.rule,h.type+' · '+h.label,h.points,[h.source,h.mappingSource,h.entry?.name,h.entry?.list,h.entry?.source].filter(Boolean).join(' · ')].map(t).join(' | ')+' |');
  if(!g.hits.length) lines.push('| — | — | 未检出可报告的命中 | — | — |');
  lines.push('','0 表示已筛查范围无命中，2 表示贡献者关联名称与名单精确匹配，4 表示维护文件提及的账号出现同类匹配。6 需要人工录入且仍有效的项目适用规则，10 需要人工核实已发生的项目限制事件。名单候选需要核对实体身份、角色、适用服务和例外。',
    '',...(g.sources || []).map(s=>s.feed+' · '+s.records+' 条 · 快照 '+(s.snapshot??'未知')+' · 数据时间 '+(s.published||'未知')+' · '+s.url),'','平台适用范围与例外：'+g.platformPolicy,
    '','## 人员公开信号','',
    '| 账号或 Git 标识 | 角色依据 | 作者提交数 | 邮箱域名及依据 | 作者原始时区 | 提交者原始时区 | 公司自述 | 公开组织 | 证据 |',
    '|---|---|---:|---|---|---|---|---|---|');
  for(const p of g.people.sort((a,b)=>b.commits-a.commits)) {
    const roles=p.roles.map(r=>r.role).filter((v,i,a)=>a.indexOf(v)===i).join('、') || (p.commits?'提交作者':'提交者');
    const missing=p.profileSource?'采集受限':p.login?'未抽查':'未关联账号';
    lines.push('| '+[p.login || p.id,roles,p.commits,Object.entries(p.domains).map(([d,n])=>d+' × '+n+' ('+p.domainClasses[d]+')').join('，'),
      histogram(p.authorOffsets),histogram(p.committerOffsets),p.companyNote?p.company+'（'+p.companyNote+'）':p.company || (p.company===null?'未填写':missing),
      Array.isArray(p.orgs)?p.orgs.join(', ') || '未见公开成员关系':missing,[p.example,p.roles[0]?.source,p.profileSource,p.orgSource].filter(Boolean).join(' · ')].map(t).join(' | ')+' |');
  }
  lines.push('','提交时区仅作分布描述。个人邮箱、时区及账号所在地均不计分。Git 标识按提交邮箱区分，未关联账号时同一人可能出现多次。',
    '','## 维护文件与覆盖缺口','',g.files.length?'已读取 '+g.files.join('、'):'在约定位置未发现 CODEOWNERS 或 MAINTAINERS 文件。');
  for(const a of g.annotations) lines.push('- '+t(a.excerpt)+' · '+a.source);
  lines.push('','GitHub 账号映射来源：'+g.commitSource,'',
    (g.collectionMethod?'':'采集至多 600 层 Git 历史，')+'账号映射来自最新至多 100 条 API 提交。最多核查 5 个账号的公开资料，优先维护文件账号。一般成员关系、雇佣关系、团队内部成员、有效授权和域名所有权仍可能未知。平台政策仅供复核，项目治理规则需单独录入。');
  if(g.score===null) lines.push('','没有可完成比对的关联组织证据或名单不可用，本次无法评分。');
  for(const e of g.errors) lines.push('- 采集缺口：'+t(e));
  return lines.join('\n')+'\n';
}
export function componentReport(report,collected=observed) {
  const {slug,sha,inventory,rows,health,rootHealth,error}=report;
  const lines=['# 依赖组件可持续性报告','',slug+' · '+sha,'','采集时间 '+collected,''];
  if(report.assessmentScope==='direct') lines.push('本期只评估层级已确认的直接依赖。多个包指向同一上游仓库时复用一次采集结果。间接依赖和层级未知的组件保留在 SBOM。','');
  if(error) lines.push('**SBOM 未完成：'+t(error)+'**','');
  if(inventory?.inputNote) lines.push(t(inventory.inputNote),'');
  if(inventory) lines.push('Syft '+inventory.version+' · 源码目录扫描 · '+inventory.source,'',
    'SBOM 共 '+rows.length+' 个组件，其中直接依赖 '+rows.filter(r=>r.depth===1).length+' 个，间接依赖 '+rows.filter(r=>r.depth>1).length+
    ' 个，层级未知 '+rows.filter(r=>r.depth==null).length+' 个。成功映射 '+rows.filter(r=>r.mapping).length+' 个，取得上游指标 '+rows.filter(r=>r.healthKey).length+' 个。','');
  if(inventory?.unmatchedDirect?.length) lines.push('根清单另有 '+inventory.unmatchedDirect.length+' 项直接声明未能和 Syft 条目的版本及来源同时对齐，未评分：'+inventory.unmatchedDirect.map(d=>d.name).join('、')+'。','');
  if(report.priority) {
    const {criteria,items}=report.priority;
    lines.push('## 优先复核组件（'+items.length+' 项）','',criteria,'');
    if(items.length) {
      lines.push('| 组件 / 版本 | 上游仓库 | 风险分 / 10 | 已观察到的信号 |','|---|---|---:|---|');
      for(const item of items) lines.push('| '+[item.name+'@'+(item.version||'未知'),item.slug,
        item.score?range({low:item.score[0],high:item.score[1]}):'未知',item.reasons.join('、')].map(t).join(' | ')+' |');
    } else lines.push('本次没有组件达到优先复核条件。');
    lines.push('');
  }
  lines.push('## 组件与依赖路径','','| 生态 / 组件 | 依赖路径（最短一条） | 上游仓库 | 可持续性风险 / 10 | 该版本的支持信息 |','|---|---|---|---|---|');
  for(const c of rows) lines.push('| '+[c.ecosystem+' / '+c.name+'@'+(c.version||'未知'),c.path?.join(' → ') || '未知',
    c.mapping ? c.mapping.slug+' ('+c.mapping.confidence+')' : '映射未知',c.healthKey?range(health[c.healthKey]):'未知：'+(c.error || '未采集'),
    c.mapping?.deprecated?'npm 弃用声明：'+c.mapping.deprecated:c.mapping?.yanked?'PyPI 已撤回该版本':'未知'].map(t).join(' | ')+' |');
  if(inventory && !rows.length) lines.push('','Syft 未识别到可列出的依赖组件。');
  lines.push('','## 上游指标与复核依据','',
    '评分由活动与发布、Issue 响应、人员集中、维护困难、资金压力五项组成，每项 0–2 分。区间下限为已观察到的风险分，上限包含未知项的最高可能分。');
  for(const h of Object.values(health).sort((a,b)=>b.low-a.low)) {
    const unavailable=h.errors?.some(error=>error.includes('限流'))?'采集受限（GitHub 限流）':'证据不足';
    const release=h.release.count12mo==null?unavailable:'近一年正式 Release 样本 '+h.release.count12mo+'，距上次 '+show(h.release.gapDays)+' 天，历史间隔中位数 '+show(h.release.typicalDays)+' 天';
    const issues=h.response.sample==null?unavailable:'样本 '+h.response.sample+'，尚无其他人工回复 '+h.response.unanswered+'，比例 '+pct(h.response.ratio)+'，已回复样本首响中位数 '+show(h.response.medianDays)+' 天';
    lines.push('','### '+h.slug+(h.slug===rootHealth?'（目标项目）':''),'',
      '**'+range(h)+' / 10** · 默认分支快照 '+h.sha,'',
      '| 分项 | 实测指标 | 得分 |','|---|---|---:|',
      '| 活动与发布 | 距末次提交 '+show(h.latestDays)+' 天。近 90 天 / 此前 365 天人工提交 '+h.recent+' / '+h.previous+'（历史截断时为样本数）。日均活动比 '+(h.ratio==null?'证据不足':h.ratio.toFixed(3))+'。正式发布 '+release+' | '+h.points.activity.join('–')+' |',
      '| Issue 响应 | '+issues+' | '+(h.points.response??(h.response.sample==null?unavailable:'证据不足'))+' |',
      '| 人员集中 | 近一年第一作者提交占比 '+(h.share==null?'证据不足':pct(h.share))+'，窗口内观察到 '+h.yearCommits+' 次人工提交，按 Git 邮箱统计 | '+(h.points.concentration??'证据不足')+' |',
      '| 维护困难 | '+t(h.maintenance.quote||'缺少已复核的维护者声明')+' | '+(h.points.maintenance??'证据不足')+' |',
      '| 资金压力 | '+t(h.funding.quote || (h.fundingFiles.length?'发现赞助入口，缺少已复核的资金证据':'缺少已复核的资金证据'))+' | '+(h.points.funding??'证据不足')+' |',
      '','证据：'+[h.history,h.release.source,h.response.evidence?.[0]?.url,...h.fundingFiles,h.maintenance.source,h.funding.source].filter(Boolean).join(' · '));
    for(const c of h.candidates || []) lines.push('- 待核实的'+(c.category==='funding'?'资金':'维护')+'声明：“'+t(c.excerpt)+'” · '+c.source);
    for(const e of h.errors) lines.push('- 采集缺口：'+t(e));
  }
  lines.push('','## 下游复核','',
    '先查看有明确弃用声明的版本，再按已知风险下限与依赖路径复核组件。上游仓库的活跃度描述整个项目，所用版本的维护承诺需另行核查。各组件独立评分。',
    '','完整的 Issue 样本、包版本元数据来源、评分和缺失原因见同目录 evidence.json。');
  if(report.assessmentScope==='direct') lines.push('','## 后续改进','','优先核查随产品交付、被多条直接依赖路径共同引用或已有弃用信号的间接依赖。用小项目的全量结果对照优先队列，统计漏掉的高风险仓库、API 请求数和耗时。');
  return lines.join('\n')+'\n';
}

