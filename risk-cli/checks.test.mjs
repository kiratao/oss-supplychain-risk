import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {health} from './components.mjs';
import {inventory,mapPackage,componentRows} from './syft.mjs';
import {priorityComponents} from './priority.mjs';
import {geopolitical,screenSignals} from './geo.mjs';
import {temp,day,now,cleanup,request} from './source.mjs';
import {openDb,importSnapshot,latest,lookup} from './lists.mjs';
after(cleanup);
test('优先复核依据为已知分和版本支持信号，未知分项上限不触发',()=>{
  const rows=[
    {ref:'a',name:'unknown',healthKey:'a'},
    {ref:'b',name:'scored',healthKey:'b'},
    {ref:'c',name:'deprecated',mapping:{deprecated:'no longer supported'}},
    {ref:'d',name:'concentrated',healthKey:'d'}
  ];
  const health={
    a:{low:0,high:10,points:{activity:[0,2]}},
    b:{low:3,high:7,points:{activity:[1,2],response:1,concentration:1}},
    d:{low:2,high:10,points:{concentration:2}}
  };
  assert.deepEqual(priorityComponents({rows,health}).map(r=>[r.ref,r.reasons]),[
    ['c',['npm 已标记此版本弃用']],['b',['已知总分 3 分']],['d',['人员集中 2 分']]
  ]);
});
test('GitHub 主限流按 reset 重试，同一个接口恢复并取得数据',async t=>{
  const calls=[],reset=Math.floor(Date.now()/1000)+1;
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push({url,at:Date.now()});
    if(calls.length===1) return Response.json({message:'API rate limit exceeded'},{
      status:403,headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset':String(reset)}});
    return Response.json([{sha:'restored'}]);
  });
  const url='https://api.github.com/repos/example/project/commits';
  assert.deepEqual(await request(url),[{sha:'restored'}]);
  assert.deepEqual(calls.map(c=>c.url),[url,url]);
  assert.ok(calls[1].at>=reset*1000);
});
test('429 遵守 Retry-After，普通权限 403 仅请求一次',async t=>{
  let count=0;
  t.mock.method(globalThis,'fetch',async()=>{
    count++;
    if(count===1) return Response.json({message:'secondary rate limit'},{
      status:429,headers:{'retry-after':'0'}});
    if(count===2) return Response.json([]);
    return Response.json({message:'Resource not accessible'},{status:403});
  });
  const url='https://api.github.com/users/example/orgs';
  assert.deepEqual(await request(url),[]);
  await assert.rejects(request(url),/403.*未收到限流信号/);
  assert.equal(count,3);
});
function fixture(){
  const pkg={name:'sample',version:'1.0.0',dependencies:{a:'1.0.0'}};
  const packages={'':pkg,'node_modules/a':{version:'1.0.0',resolved:'https://registry.npmjs.org/a/-/a-1.0.0.tgz',dependencies:{b:'1.0.0'}},
    'node_modules/b':{version:'1.0.0',resolved:'https://registry.npmjs.org/b/-/b-1.0.0.tgz'}};
  const lock={name:'sample',version:pkg.version,lockfileVersion:3,packages};
  const files=new Map([['package.json',JSON.stringify(pkg)],['package-lock.json',JSON.stringify(lock)],['requirements.txt','Click==8.1.7']]);
  return {slug:'example/sample',sha:'0123',files,read:f=>files.get(f),checkout:()=>{
    const dir=fs.mkdtempSync(path.join(temp,'mixed-'));
    for(const [file,data] of files) fs.writeFileSync(path.join(dir,file),data);
    return dir;
  }};
}
test('真实 Syft 扫描混合项目并保留间接路径',()=>{
  const {components,bom,raw}=inventory(fixture());
  assert.equal(raw.descriptor.name,'syft');assert.equal(bom.bomFormat,'CycloneDX');
  assert.ok(components.some(c=>c.ecosystem==='pypi' && c.name==='click' && c.version==='8.1.7' && c.depth===null));
  assert.deepEqual(components.find(c=>c.name==='b').path,['sample@1.0.0','a@1.0.0','b@1.0.0']);
});
test('Yarn 只认同一来源的直接锁项，Python 只认根声明的固定版本',()=>{
  const files=new Map([
    ['package.json',JSON.stringify({name:'root',dependencies:{a:'^1',absent:'^1'}})],
    ['yarn.lock','# yarn lockfile v1\n\na@^1:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/a.tgz"\n'],
    ['pyproject.toml','[project]\nname="application"\ndependencies=["Click==8.1.7"]']
  ]);
  const npm=(id,name,url)=>({id,name,version:'1.0.0',purl:'pkg:npm/'+name,locations:[{path:'/yarn.lock'}],metadata:{resolved:url}});
  const artifacts=[npm('a','a','https://registry.yarnpkg.com/a.tgz'),npm('wrong','a','https://example.org/a.tgz'),npm('b','b','https://registry.yarnpkg.com/b.tgz'),
    {id:'click',name:'click',version:'8.1.7',purl:'pkg:pypi/click',locations:[{path:'/requirements.txt'}]}];
  const gaps=[],rows=componentRows({artifacts,artifactRelationships:[{type:'dependency-of',parent:'b',child:'a'}]}, {files,read:f=>files.get(f)},gaps);
  assert.deepEqual(rows.map(r=>r.depth),[1,null,2,1]);
  assert.deepEqual(gaps.map(d=>d.name),['absent']);
});
test('npm 和 PyPI 按版本映射；私有 npm、未知版本与冲突链接单列',async t=>{
  const info={name:'Test_Lib',version:'1.0',project_urls:{Source:'https://github.com/example/python'}};
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('pypi.org')?{info}:{name:'@scope/pkg',version:'1.0.0',repository:{url:'git+https://github.com/example/npm.git'}}));
  const py={name:'test-lib',version:'1.0',ecosystem:'pypi'};
  const npm={name:'@scope/pkg',version:'1.0.0',ecosystem:'npm',resolved:'https://registry.npmjs.org/tgz'};
  assert.equal((await mapPackage(npm)).slug,'example/npm');
  assert.equal((await mapPackage(py)).slug,'example/python');
  info.project_urls.Repository='https://github.com/example/other';
  await assert.rejects(mapPackage(py),/冲突/);
  await assert.rejects(mapPackage({...npm,resolved:'file:local'}),/来源/);
  await assert.rejects(mapPackage({...py,version:'>=1.0'}),/确切版本/);
});
function repo(){
  const date=new Date(now-2*day).toISOString();
  return {slug:'example/project',sha:'abc',files:new Set(),url:'https://github.com/example/project',recentBoundary:3,
    commits:[{id:'a',email:'a@example.org',committerEmail:'a@example.org',date,authorDate:date}]};
}
test('公开组织为空也计入成功，资料接口拒绝访问则保留缺口',async t=>{
  const sample=repo();
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('/commits?')) return Response.json([{sha:'a',author:{login:'sample'},commit:{author:{email:'a@example.org'}}}]);
    if(url.includes('/orgs?')) return Response.json([]);
    return Response.json({message:'Forbidden'},{status:403});
  });
  const db=openDb(':memory:');t.after(()=>db.close());
  const g=await geopolitical(sample,{enterpriseDomains:{},projectRules:[]},db,[]);
  assert.deepEqual(g.apiCoverage,{commitsRead:1,linkedAuthorCommits:1,profilesRead:0,orgListsRead:1});
  assert.equal(g.profileCount,1);
  assert.equal(g.collectionErrors.length,1);
  assert.deepEqual(g.people.find(p=>p.login==='sample').orgs,[]);
});
test('采集失败、窗口截断和缺少名单时保持未知',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:503}));
  const h=await health(repo());assert.deepEqual([h.low,h.high],[0,10]);
  const db=openDb(':memory:');t.after(()=>db.close());
  const g=await geopolitical(repo(),{enterpriseDomains:{},projectRules:[]},db,[]);
  assert.equal(g.score,null);
});
test('统一库保留来源、别名和旧快照，失败导入回滚',t=>{
  const db=openDb(':memory:');t.after(()=>db.close());
  const un={key:'UN-SC',url:'https://example.invalid/un'},us={key:'US-CSL',url:'https://example.invalid/us'};
  const xml='<CONSOLIDATED_LIST><ENTITIES><ENTITY><DATAID>1</DATAID><FIRST_NAME>ORG</FIRST_NAME><UN_LIST_TYPE>Test</UN_LIST_TYPE><ENTITY_ALIAS><ALIAS_NAME>Alias</ALIAS_NAME></ENTITY_ALIAS></ENTITY></ENTITIES></CONSOLIDATED_LIST>';
  const data=JSON.stringify({results:[{name:'Org',id:'1',alt_names:['Alias'],source:'Sample list'}]});
  importSnapshot(db,un,xml);importSnapshot(db,us,data);importSnapshot(db,us,data);
  const previous=latest(db,us).id;
  assert.equal(lookup(db,[{snapshot:previous},{snapshot:latest(db,un).id}],' ALIAS ').length,2);
  assert.throws(()=>importSnapshot(db,us,'{"results":[{"name":"bad"}]}'));
  assert.equal(latest(db,us).id,previous);
  importSnapshot(db,us,data.replace('Alias','Other'));
  assert.equal(db.prepare('SELECT count(*) AS n FROM snapshots').get().n,3);
  assert.equal(lookup(db,[{snapshot:latest(db,us).id}],'Alias').length,0);
  assert.equal(lookup(db,[{snapshot:previous}],'Alias').length,1);
});
test('成功读取的公司自述 Myself 保留原文，不能充当已筛查的机构',async t=>{
  const db=openDb(':memory:');t.after(()=>db.close());
  const signals={slug:'test/proj',sha:'abc',people:[{id:'sample',company:'Myself',orgs:[],domains:{},roles:[]}]};
  const rules={enterpriseDomains:{},projectRules:[]};
  const us={key:'US-CSL',url:'https://example.invalid/us'};
  importSnapshot(db,us,'{"results":[{"id":"1","name":"Test Org","source":"Test"}]}');
  const g=await screenSignals(signals,rules,db,[{snapshot:latest(db,us).id,records:1}]);
  assert.equal(g.people[0].company,'Myself');
  assert.equal(g.people[0].labelsChecked,0);
  assert.equal(g.score,null);
});
test('项目证据入库，名单候选与生效事件分别评分',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json([]));
  const db=openDb(':memory:');t.after(()=>db.close());
  const us={key:'US-CSL',url:'https://example.invalid/us'};
  importSnapshot(db,us,'{"results":[{"id":"1","name":"Acme","source":"Test"}]}');
  const sources=[{feed:us.key,snapshot:latest(db,us).id,records:1}];
  const rules={enterpriseDomains:{'example.org':'Acme'},projectRules:[]};
  assert.equal((await geopolitical(repo(),rules,db,sources)).score,2);
  rules.projectRules.push({id:'event',repository:'example/project',effectiveFrom:'2000-01-01',source:'https://example.invalid/event',kind:'confirmed-event',scope:'测试角色'});
  assert.equal((await geopolitical(repo(),rules,db,sources)).score,10);
  assert.equal(db.prepare('SELECT count(*) AS n FROM project_scans').get().n,2);
});

