import test from 'node:test';
import assert from 'node:assert/strict';
import {screenOrganizations} from './china-policy.mjs';
import {compassHealth} from './compass.mjs';

test('中国公告采用机构名称精确匹配并保留政策状态',()=>{
  const report=screenOrganizations([
    {name:'Shield AI,Inc.',role:'测试机构',source:'https://example.invalid'},
    {name:'Shield',role:'测试机构',source:'https://example.invalid'}
  ],':memory:');
  assert.equal(report.count,46);
  assert.equal(report.hits.length,1);
  assert.equal(report.hits[0].announcement,'MOFCOM-UE-2025-8');
  assert.equal(report.hits[0].status,'待核对后续公告');
});

test('直接保留 Compass 返回分数和统计日期，缺失评分仍缺失',async t=>{
  const date='2026-11-09T00:00:00Z';
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    const {query}=JSON.parse(options.body);
    if(query.includes('latestMetrics')) return Response.json({data:{latestMetrics:{activityScore:0.4860901637096552,activityScoreUpdatedAt:date}}});
    return Response.json({data:{metricActivity:[{grimoireCreationDate:date,activityScore:0.4860901637096552,contributorCount:25}]}});
  });
  const result=await compassHealth('https://gitee.com/openkylin/peony');
  assert.equal(result.metrics[0].score,0.4860901637096552);
  assert.equal(result.metrics[0].indicators.contributorCount,25);
  assert.equal(result.metrics[1].score,null);
});
