import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {normalize} from './lists.mjs';

const dataPath=fileURLToPath(new URL('./data/china-policy.json',import.meta.url));
const dbPath=fileURLToPath(new URL('./data/china-policy.sqlite',import.meta.url));
export function screenOrganizations(organizations,file=dbPath) {
  const config=JSON.parse(fs.readFileSync(dataPath,'utf8'));
  const db=new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=10000');
    db.exec('CREATE TABLE IF NOT EXISTS policy_entities(announcement TEXT, list TEXT, name TEXT, alias TEXT, issued TEXT, effective TEXT, measure TEXT, status TEXT, source TEXT, PRIMARY KEY(announcement,name))');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM policy_entities');
      const put=db.prepare('INSERT INTO policy_entities VALUES(?,?,?,?,?,?,?,?,?)');
      for(const announcement of config.announcements) for(const [name,alias] of announcement.entities)
        put.run(announcement.id,announcement.list,name,normalize(alias),announcement.issued,announcement.effective,announcement.measure,announcement.status,announcement.url);
      db.exec('COMMIT');
    } catch(error){db.exec('ROLLBACK');throw error;}
    const find=db.prepare('SELECT * FROM policy_entities WHERE name=? OR alias=?');
    const hits=organizations.flatMap(org=>find.all(org.name,normalize(org.name)).map(row=>({organization:org,...row})));
    const count=db.prepare('SELECT count(*) AS n FROM policy_entities').get().n;
    return {scope:'项目公开机构合作证据',coverage:config.coverage,policies:config.policies,
      announcements:config.announcements.map(({entities,...item})=>({...item,count:entities.length})),organizations,hits,count,
      conclusion:!organizations.length?'缺少项目机构证据':hits.length?'发现公告关联，需核对措施状态及业务适用范围':'已核对的机构名称在本批公告中未命中'};
  } finally {db.close();}
}
