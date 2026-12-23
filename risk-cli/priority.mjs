const pointLabels={
  activity:'活动或发布', response:'Issue 响应', concentration:'人员集中',
  maintenance:'维护困难', funding:'资金压力'
};
export const priorityCriteria='所用版本有弃用或撤回记录，或上游任一分项已确认得 2 分，或已知总分至少 3 分。';

export function priorityComponents({rows,health}) {
  return rows.flatMap(row=>{
    const upstream=health[row.healthKey];
    const reasons=[];
    if(row.mapping?.deprecated) reasons.push('npm 已标记此版本弃用');
    if(row.mapping?.yanked) reasons.push('PyPI 已撤回此版本');
    const versionFlag=reasons.length>0;
    for(const [key,value] of Object.entries(upstream?.points || {})) {
      const lower=Array.isArray(value)?value[0]:value;
      if(lower===2 && pointLabels[key]) reasons.push(pointLabels[key]+' 2 分');
    }
    if(upstream?.low>=3) reasons.push('已知总分 '+upstream.low+' 分');
    if(!reasons.length) return [];
    return [{ref:row.ref,name:row.name,version:row.version,slug:row.mapping?.slug || upstream?.slug,
      score:upstream?[upstream.low,upstream.high]:null,versionFlag,reasons}];
  }).sort((a,b)=>Number(b.versionFlag)-Number(a.versionFlag)||(b.score?.[0]??-1)-(a.score?.[0]??-1)||a.name.localeCompare(b.name));
}
