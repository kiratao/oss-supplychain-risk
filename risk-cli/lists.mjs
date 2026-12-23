import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { createHash } from 'node:crypto';

export const defaultDb=fileURLToPath(new URL('./data/geopolitics.sqlite',import.meta.url));
export const defaultRules=fileURLToPath(new URL('./rules.json',import.meta.url));
export const normalize=s=>String(s || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
export function openDb(file=defaultDb) {
  if(file!==':memory:') fs.mkdirSync(path.dirname(path.resolve(file)),{recursive:true});
  const db=new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON;'+
    'CREATE TABLE IF NOT EXISTS snapshots(id INTEGER PRIMARY KEY, feed TEXT NOT NULL, url TEXT NOT NULL, published TEXT, fetched TEXT NOT NULL, digest TEXT NOT NULL, records INTEGER NOT NULL, UNIQUE(feed,url,digest));'+
    'CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, snapshot INTEGER NOT NULL REFERENCES snapshots(id), original_id TEXT, list TEXT, name TEXT, kind TEXT, source TEXT);'+
    'CREATE TABLE IF NOT EXISTS names(label TEXT NOT NULL, entry INTEGER NOT NULL REFERENCES entries(id), PRIMARY KEY(label,entry)) WITHOUT ROWID;'+
    'CREATE TABLE IF NOT EXISTS project_scans(id INTEGER PRIMARY KEY, repo TEXT NOT NULL, sha TEXT, checked TEXT, evidence TEXT NOT NULL);');
  return db;
}
export function feeds(rules) {
  return [{key:'US-CSL',url:rules.csl},{key:'UN-SC',url:rules.un}].filter(f=>f.url);
}
const array=x=>x==null?[]:Array.isArray(x)?x:[x];
export function parseFeed(feed,text) {
  if(feed.key==='US-CSL') {
    const j=JSON.parse(text);
    if(!j.results?.length || (j.total!=null && Number(j.total)!==j.results.length)) throw Error('CSL 数据为空或不完整');
    return {published:j.search_performed_at,rows:j.results.map(r=>({id:r.id,list:r.source,name:r.name,kind:r.type || '未注明',
      aliases:array(r.alt_names),source:r.source_information_url || r.source_list_url || feed.url}))};
  }
  if(/<!DOCTYPE/i.test(text) || XMLValidator.validate(text)!==true) throw Error('联合国 XML 无效');
  const root=new XMLParser({ignoreAttributes:false,parseTagValue:false}).parse(text).CONSOLIDATED_LIST;
  const rows=array(root?.ENTITIES?.ENTITY).map(r=>({id:r.REFERENCE_NUMBER || r.DATAID,list:'UN '+r.UN_LIST_TYPE,
    name:r.FIRST_NAME,kind:'Entity',aliases:array(r.ENTITY_ALIAS).map(a=>a.ALIAS_NAME).concat(array(r.NAME_ORIGINAL_SCRIPT)),
    source:feed.url}));
  if(!rows.length) throw Error('联合国组织名单为空');
  return {published:root['@_dateGenerated'],rows};
}
export function importSnapshot(db,feed,text) {
  const {published,rows}=parseFeed(feed,text);
  const digest=createHash('sha256').update(text).digest('hex');
  const fetched=new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing=db.prepare('SELECT id FROM snapshots WHERE feed=? AND url=? AND digest=?').get(feed.key,feed.url,digest);
    if(existing) db.prepare('UPDATE snapshots SET fetched=? WHERE id=?').run(fetched,existing.id);
    else {
      const snap=db.prepare('INSERT INTO snapshots(feed,url,published,fetched,digest,records) VALUES(?,?,?,?,?,?)')
        .run(feed.key,feed.url,published || null,fetched,digest,rows.length).lastInsertRowid;
      const put=db.prepare('INSERT INTO entries(snapshot,original_id,list,name,kind,source) VALUES(?,?,?,?,?,?)');
      const alias=db.prepare('INSERT OR IGNORE INTO names VALUES(?,?)');
      for(const r of rows) {
        if(!r.name || !r.list) throw Error('名单记录缺少名称或清单');
        const entry=put.run(snap,String(r.id || ''),r.list,r.name,r.kind,r.source).lastInsertRowid;
        for(const label of [r.name,...r.aliases]) if(typeof label==='string' && normalize(label)) alias.run(normalize(label),entry);
      }
    }
    db.exec('COMMIT');
  } catch(e) {db.exec('ROLLBACK');throw e;}
}
export function latest(db,feed) {
  return db.prepare('SELECT * FROM snapshots WHERE feed=? AND url=? ORDER BY COALESCE(published,fetched) DESC,id DESC LIMIT 1').get(feed.key,feed.url);
}
export async function prepareLists(db,rules,force=false) {
  return Promise.all(feeds(rules).map(async feed=>{
    let snap=latest(db,feed),error=null;
    if(force || !snap || Date.now()-Date.parse(snap.fetched)>86400000) {
      try {
        const r=await fetch(feed.url,{signal:AbortSignal.timeout(120000)});
        if(!r.ok) throw Error('HTTP '+r.status);
        importSnapshot(db,feed,await r.text());
        snap=latest(db,feed);
      } catch(e){error=e.cause?.code || e.message;}
    }
    return {feed:feed.key,url:feed.url,snapshot:snap?.id || null,published:snap?.published || null,
      fetched:snap?.fetched || null,records:snap?.records || 0,digest:snap?.digest || null,error};
  }));
}
export function lookup(db,snapshots,query) {
  const statement=db.prepare('SELECT e.original_id AS id,e.list,e.name,e.kind,e.source,s.feed,s.id AS snapshot FROM names n JOIN entries e ON e.id=n.entry JOIN snapshots s ON s.id=e.snapshot WHERE n.label=? AND e.snapshot=?');
  return snapshots.flatMap(s=>s.snapshot?statement.all(normalize(query),s.snapshot):[]);
}
