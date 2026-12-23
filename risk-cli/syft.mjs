import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {temp,request,repository} from './source.mjs';
import yarnLock from '@yarnpkg/lockfile';
import {parse as parseToml} from 'smol-toml';

export function inventory(repo,npmLock) {
  const bundled=fileURLToPath(new URL('./.tools/syft.exe',import.meta.url));
  const bin=process.env.SYFT_BIN || (process.platform==='win32' && fs.existsSync(bundled)?bundled:'syft');
  const checkout=repo.checkout();
  if(npmLock) {
    const manifest=JSON.parse(repo.read('package.json'));
    const root=JSON.parse(fs.readFileSync(npmLock,'utf8')).packages?.[''];
    const sameGroup=key=>JSON.stringify(Object.entries(manifest[key] || {}).sort())===JSON.stringify(Object.entries(root?.[key] || {}).sort());
    if(repo.files.has('package-lock.json') || repo.files.has('npm-shrinkwrap.json') || !root || root.name!==manifest.name || root.version!==manifest.version ||
       !['dependencies','devDependencies','optionalDependencies','peerDependencies'].every(sameGroup)) throw Error('补充锁文件与固定提交的根声明不匹配，或仓库已有 npm 锁文件');
    fs.copyFileSync(npmLock,path.join(checkout,'package-lock.json'),fs.constants.COPYFILE_EXCL);
  }
  const out=fs.mkdtempSync(path.join(temp,'syft-output-'));
  try {
    execFileSync(bin,['scan','dir:'+checkout,'--source-name',repo.slug,'--source-version',repo.sha,'--exclude','./.git',
      '-o','syft-json=raw.json','-o','cyclonedx-json=bom.json'],{cwd:out,timeout:240000,encoding:'utf8',stdio:['ignore','pipe','pipe'],
      env:{...process.env,SYFT_CHECK_FOR_APP_UPDATE:'false',SYFT_PYTHON_GUESS_UNPINNED_REQUIREMENTS:'false'}});
  } catch(e) {throw Error('Syft 扫描失败：'+(e.stderr?.toString().trim() || e.code || e.signal));}
  const raw=JSON.parse(fs.readFileSync(path.join(out,'raw.json'),'utf8'));
  const bom=JSON.parse(fs.readFileSync(path.join(out,'bom.json'),'utf8'));
  const unmatchedDirect=[];
  return {raw,bom,version:raw.descriptor.version,components:componentRows(raw,repo,unmatchedDirect),unmatchedDirect};
}

export function componentRows(raw,repo,unmatchedDirect=[]) {
  const rows=new Map(),roots=[],manifestCache=new Map(),privateRequirements=new Map();
  for(const a of raw.artifacts) {
    const files=(a.locations || []).map(l=>l.path.replace(/\\/g,'/').replace(/^\/+/,''));
    const eco=a.purl?.match(/^pkg:([^/]+)\//)?.[1] || a.type;
    const row={ref:a.id,ecosystem:eco,name:a.name,version:a.version || null,purl:a.purl,files,
      foundBy:a.foundBy,resolved:a.metadata?.resolved || null,integrity:a.metadata?.integrity || null,
      constraint:a.metadata?.versionConstraint || null,path:null,depth:null};
    for(const f of files.filter(f=>eco==='pypi' && /\.txt$/i.test(f) && repo.files.has(f))) {
      if(!privateRequirements.has(f)) {
        const text=repo.read(f);
        const indexes=[...text.matchAll(/^\s*(?:-i|--(?:extra-)?index-url)[= \t]+(\S+)/gm)];
        const otherIndex=indexes.some(m=>!/^https:\/\/pypi\.org\/simple\/?$/i.test(m[1]));
        privateRequirements.set(f,otherIndex || /^\s*(?:--no-index|--find-links|-f\s)/m.test(text));
      }
      if(privateRequirements.get(f)) row.originIssue='依赖文件指定了其他包源或本地文件';
    }
    rows.set(a.id,row);
    if(eco!=='npm' || row.resolved) continue;
    for(const file of files.filter(f=>/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|package\.json)$/.test(f))) {
      const manifest=path.posix.join(path.posix.dirname(file),'package.json');
      if(manifest.split('/').includes('node_modules') || !repo.files.has(manifest) || (repo.files.has('package.json') && manifest!=='package.json')) continue;
      if(!manifestCache.has(manifest)) {
        try {manifestCache.set(manifest,JSON.parse(repo.read(manifest)));} catch {manifestCache.set(manifest,null);}
      }
      const pkg=manifestCache.get(manifest);
      if(pkg?.name===a.name && pkg.version===a.version) {roots.push(a.id);break;}
    }
  }
  const children=new Map();
  for(const edge of raw.artifactRelationships || []) if(edge.type==='dependency-of' && rows.has(edge.parent) && rows.has(edge.child)) {
    if(!children.has(edge.child)) children.set(edge.child,[]);
    children.get(edge.child).push(edge.parent);
  }
  const queue=[...roots];
  for(const id of roots) {
    const row=rows.get(id);
    row.path=[row.name+'@'+row.version];row.depth=0;
  }
  // A Yarn v1 lock has no project node. Join exact manifest selectors to their locked artifacts.
  if(repo.files.has('yarn.lock') && repo.files.has('package.json')) {
    const lockText=repo.read('yarn.lock');
    if(lockText.includes('# yarn lockfile v1')) {
      const parsed=yarnLock.parse(lockText), pkg=JSON.parse(repo.read('package.json'));
      if(parsed.type==='success') {
        for(const group of ['dependencies','optionalDependencies','devDependencies']) {
          for(const [name,spec] of Object.entries(pkg[group] || {})) {
            const locked=parsed.object[name+'@'+spec];
            let matched=false;
            for(const row of rows.values()) {
              if(!locked?.resolved || row.name!==name || row.ecosystem!=='npm' || row.version!==locked.version || row.resolved!==locked.resolved || !row.files.includes('yarn.lock')) continue;
              matched=true;
              if(row.depth!=null) continue;
              row.path=[pkg.name || repo.slug,name+'@'+row.version];row.depth=1;
              row.declaration={file:'package.json',group,spec,lock:'yarn.lock'};
              queue.push(row.ref);
            }
            if(!matched) unmatchedDirect.push({name,spec,group,file:'package.json',lock:'yarn.lock'});
          }
        }
      }
    }
  }
  for(let i=0;i<queue.length;i++) for(const id of children.get(queue[i]) || []) {
    const row=rows.get(id);
    if(row.path) continue;
    const parent=rows.get(queue[i]);
    row.path=[...parent.path,row.name+'@'+row.version];row.depth=parent.depth+1;queue.push(id);
  }
  if(repo.files.has('pyproject.toml')) {
    let project;
    try {project=parseToml(repo.read('pyproject.toml')).project;} catch {}
    for(const spec of project?.dependencies || []) {
      const match=/^([\w.-]+)(?:\[[\w., -]+\])?\s*==\s*([a-z0-9][a-z0-9.!+_-]*)$/i.exec(spec.trim());
      if(!match) continue;
      for(const row of rows.values()) {
        if(row.ecosystem!=='pypi' || pyname(row.name)!==pyname(match[1]) || row.version!==match[2] ||
           !row.files.some(f=>['pyproject.toml','poetry.lock','uv.lock','requirements.txt'].includes(f))) continue;
        row.depth=1;row.path=[project.name || repo.slug,row.name+'@'+row.version];
        row.declaration={file:'pyproject.toml',group:'project.dependencies',spec};
      }
    }
  }
  return [...rows.values()].filter(r=>r.depth!==0);
}
function gitHub(raw) {
  if(typeof raw!=='string') return null;
  const cleaned=raw.trim().replace(/^git\+/,'').replace(/^git:\/\/github\.com\//i,'https://github.com/')
    .replace(/^(?:ssh:\/\/)?git@github\.com[:/]/i,'https://github.com/').replace(/^github:/,'https://github.com/').replace(/#.*$/,'');
  try {return repository(cleaned);} catch {return null;}
}
const pyname=n=>n.toLowerCase().replace(/[-_.]+/g,'-');
export async function mapPackage(c) {
  if(!['pypi','npm'].includes(c.ecosystem)) throw Error('尚未接入此生态');
  if(c.originIssue) throw Error(c.originIssue);
  if(c.ecosystem==='pypi' && c.constraint && !/^={2,3}[^*,\s]+$/.test(c.constraint))
    throw Error('声明只有版本范围，无法确认具体版本');
  if(!c.version || !/^[a-z\d][a-z\d.+!_-]*$/i.test(c.version) || ['unknown','latest'].includes(c.version))
    throw Error('缺少确切版本');
  const name=encodeURIComponent(c.name),version=encodeURIComponent(c.version);
  if(c.ecosystem==='npm') {
    const gitCommit=/^git\+(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)#([a-f0-9]{40})$/i.exec(c.resolved || '');
    if(gitCommit) {
      const slug=repository(gitCommit[1]);
      return {slug,source:'https://github.com/'+slug+'/commit/'+gitCommit[2],raw:c.resolved,confidence:'锁文件固定 Git 仓库和提交'};
    }
    const yarnMirror=c.resolved?.startsWith('https://registry.yarnpkg.com/');
    if(c.resolved && !c.resolved.startsWith('https://registry.npmjs.org/') && !yarnMirror) throw Error('来源不是公共 npm 注册表');
    const source='https://registry.npmjs.org/'+name+'/'+version;
    const data=await request(source);
    if(data.name!==c.name || data.version!==c.version) throw Error('注册表名称或版本不一致');
    if(c.integrity && data.dist?.integrity && c.integrity!==data.dist.integrity) throw Error('完整性摘要不一致');
    if(yarnMirror && !(c.integrity && c.integrity===data.dist?.integrity) && !(data.dist?.shasum && c.resolved.endsWith('#'+data.dist.shasum))) throw Error('Yarn 镜像包缺少一致的注册表摘要');
    const raw=data.repository?.url || data.repository;
    const tree=typeof raw==='string' && /^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)\/tree\/[^?#\s]+$/.exec(raw);
    const slug=gitHub(tree?tree[1]:raw);
    if(!slug) throw Error('注册表未给出可确认的 GitHub 仓库：'+source);
    return {slug,source,raw,directory:data.repository?.directory || null,deprecated:data.deprecated || null,
      confidence:c.resolved?'公共 npm 来源与版本一致':'同名同版本注册表候选，来源待核实'};
  }
  const source='https://pypi.org/pypi/'+name+'/'+version+'/json';
  const data=await request(source), info=data.info;
  if(!info || pyname(info.name)!==pyname(c.name) || info.version.toLowerCase()!==c.version.toLowerCase())
    throw Error('PyPI 名称或版本不一致');
  const links=Object.entries(info.project_urls || {});
  const explicit=links.filter(([k])=>/^(source(code)?|repository|repo|code|github|sourcerepository)$/i.test(k.replace(/[\s_-]/g,'')));
  const candidates=explicit.length?explicit:[...links.filter(([k])=>/^home[ -]?page$/i.test(k)),['home_page',info.home_page]];
  const repos=new Map();
  for(const [field,raw] of candidates) {
    const slug=gitHub(raw);
    if(slug) repos.set(slug.toLowerCase(),{slug,source,field,raw,confidence:'PyPI 发布者声明，包来源待核实'});
  }
  if(repos.size!==1 || (explicit.length && explicit.some(([,url])=>!gitHub(url))))
    throw Error('PyPI 源码链接缺失、冲突或不属于 GitHub：'+source);
  return {...repos.values().next().value,yanked:info.yanked===true,yankReason:info.yanked_reason || null};
}
