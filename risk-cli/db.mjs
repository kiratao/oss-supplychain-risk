import fs from 'node:fs';
import {openDb,defaultDb,defaultRules,prepareLists,feeds,latest,lookup,importSnapshot} from './lists.mjs';
const [action,query,file]=process.argv.slice(2);
const rules=JSON.parse(fs.readFileSync(defaultRules,'utf8'));
const db=openDb(process.env.OSS_RISK_DB || defaultDb);
try {
  const snapshots=feeds(rules).map(f=>({feed:f.key,snapshot:latest(db,f)?.id}));
  if(action==='sync') {
    const state=await prepareLists(db,rules,true);
    console.table(state.map(({feed,published,records,error})=>({feed,published,records,error})));
    if(state.some(s=>s.error)) process.exitCode=2;
  } else if(action==='import' && query && file) {
    const feed=feeds(rules).find(f=>f.key===query);
    if(!feed) throw Error('未知来源：'+query);
    importSnapshot(db,feed,fs.readFileSync(file,'utf8'));
    console.log(latest(db,feed));
  } else if(action==='status') {
    console.table(db.prepare('SELECT s.feed,s.published,e.list,count(*) AS records FROM entries e JOIN snapshots s ON s.id=e.snapshot WHERE s.id IN (SELECT value FROM json_each(?)) GROUP BY s.id,e.list').all(JSON.stringify(snapshots.map(s=>s.snapshot))));
  } else if(action==='find' && query) {
    if(snapshots.some(s=>!s.snapshot)) console.error('部分名单尚未同步，使用 sync 更新');
    console.log(JSON.stringify(lookup(db,snapshots,query),null,2));
  } else if(action==='history' && query) {
    console.table(db.prepare('SELECT id,repo,sha,checked,json_extract(evidence,\'$.score\') AS score FROM project_scans WHERE repo=? ORDER BY id DESC').all(query.toLowerCase()));
  } else { console.log('node db.mjs sync | status | find "机构名称或别名" | history owner/repo | import US-CSL/UN-SC 文件'); }
} finally {db.close();}
