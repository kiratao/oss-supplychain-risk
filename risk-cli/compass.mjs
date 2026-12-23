const endpoint='https://oss-compass.org/api/graphql';
export const compassModels=[
  {name:'活跃度',key:'activityScore',query:'metricActivity',metrics:['contributorCount','commitFrequency','updatedSince','orgCount','commentFrequency','codeReviewCount','updatedIssuesCount','recentReleasesCount']},
  {name:'社区服务与支撑',key:'communitySupportScore',query:'metricCommunity',metrics:['issueFirstReponseMid','issueOpenTimeMid','prOpenTimeMid','bugIssueOpenTimeMid','commentFrequency','updatedIssuesCount','closedPrsCount']},
  {name:'协作开发指数',key:'codeQualityGuarantee',query:'metricCodequality',metrics:['contributorCount','commitFrequency','codeMergeRatio','codeReviewRatio','gitPrLinkedRatio','prIssueLinkedRatio','isMaintained']},
  {name:'组织活跃度',key:'organizationsActivity',query:'metricGroupActivity',metrics:['orgCount','commitFrequency','contributionLast','contributorCount']}
];
async function graphql(query,variables) {
  const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(25000)});
  if(!response.ok) throw Error('OSS Compass HTTP '+response.status);
  const result=await response.json();
  if(result.errors?.length) throw Error(result.errors.map(e=>e.message).join('; '));
  return result.data;
}
export async function compassHealth(url) {
  const fields=compassModels.flatMap(model=>[model.key,model.key+'UpdatedAt']).join(' ');
  const data=await graphql('query($label:String!){latestMetrics(label:$label,level:"repo"){label level referenceUrl '+fields+'}}',{label:url});
  const latest=data.latestMetrics;
  const metrics=await Promise.all(compassModels.map(async model=>{
    const date=latest[model.key+'UpdatedAt'];
    const score=latest[model.key];
    const result={name:model.name,key:model.key,score:Number.isFinite(score)?score:null,date,indicators:null};
    if(!date || score==null) return result;
    try {
      const start=new Date(Date.parse(date)-86400000).toISOString();
      const end=new Date(Date.parse(date)+86400000).toISOString();
      const query='query($label:String!,$start:ISO8601DateTime!,$end:ISO8601DateTime!){'+model.query+'(label:$label,level:"repo",beginDate:$start,endDate:$end){grimoireCreationDate '+model.key+' '+model.metrics.join(' ')+'}}';
      const rows=(await graphql(query,{label:url,start,end}))[model.query];
      result.indicators=rows.find(row=>Date.parse(row.grimoireCreationDate)===Date.parse(date)) || null;
    } catch(error){result.error=error.message;}
    return result;
  }));
  return {provider:'OSS Compass',source:endpoint,url,scope:'repo',retrievedAt:new Date().toISOString(),metrics};
}
