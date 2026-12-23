import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

export const day = 86400000;
export const now = Date.now();
export const observed = new Date(now).toISOString();
export const age = date => (now - Date.parse(date)) / day;
export const hash = body => createHash('sha256').update(body).digest('hex');
export const missing = error => String(error?.message || error).slice(0, 350);
export function repository(input) {
  const match = /^https:\/\/github\.com\/([a-z\d][\w.-]*)\/([a-z\d_.-]+)\/?$/i.exec(input);
  const name = match?.[2].replace(/\.git$/i, '');
  if (!name || /^\.+$/.test(name)) throw Error('请输入公开 GitHub 仓库首页地址，例如 https://github.com/markdown-it/linkify-it');
  return match[1] + '/' + name;
}
let githubResumeAt=0;
function rateLimitDeadline(response,message,attempt) {
  const retryAfter=response.headers.get('retry-after');
  const exhausted=response.headers.get('x-ratelimit-remaining')==='0';
  if(response.status!==429 && !exhausted && retryAfter===null && !/secondary rate limit|API rate limit exceeded/i.test(message))
    return null;
  const now=Date.now(), deadlines=[];
  if(exhausted) {
    const reset=Number(response.headers.get('x-ratelimit-reset'));
    if(Number.isFinite(reset) && reset>0) deadlines.push(reset*1000+1000);
  }
  if(retryAfter!==null) {
    const date=/^\d+$/.test(retryAfter)?now+Number(retryAfter)*1000:Date.parse(retryAfter);
    if(Number.isFinite(date)) deadlines.push(date);
  }
  return deadlines.length?Math.max(now+1000,...deadlines):now+60000*2**attempt;
}
export async function request(url, timeout = 18000) {
  const headers = { 'User-Agent': 'course-oss-risk-prototype' };
  const endpoint=new URL(url);
  const github=endpoint.origin==='https://api.github.com';
  const gitee=endpoint.origin==='https://gitee.com' && endpoint.pathname.startsWith('/api/v5/');
  const token=process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if(github && token) headers.Authorization='Bearer '+token;
  const giteeToken=process.env.GITEE_ACCESS_TOKEN || process.env.GITEE_TOKEN;
  if(gitee && giteeToken) endpoint.searchParams.set('access_token',giteeToken);
  for(let attempt=0;;attempt++) {
    while(github && githubResumeAt>Date.now()) {
      if(process.env.OSS_GITHUB_RATE_LIMIT_MODE==='report') throw Error('GitHub API 限流，最早恢复时间 '+new Date(githubResumeAt).toISOString()+'；该项未采集');
      await sleep(githubResumeAt-Date.now());
    }
    let response;
    try { response = await fetch(gitee && giteeToken?endpoint.href:url, {
      headers, signal: AbortSignal.timeout(timeout),...(gitee && giteeToken?{redirect:'error'}:{})
    }); }
    catch (e) { throw Error((e.cause?.code || e.name) + ' ' + url); }
    if(response.ok) return response.json();
    if(github && [403,429].includes(response.status)) {
      const body=await response.json().catch(()=>({}));
      const deadline=rateLimitDeadline(response,body?.message || '',attempt);
      if(deadline!==null) {
        githubResumeAt=Math.max(githubResumeAt,deadline);
        const until=new Date(githubResumeAt).toISOString();
        if(attempt>=2) throw Error('GitHub 限流重试已达上限，可于 '+until+' 再试：'+url);
        console.error('GitHub API 限流，最早恢复时间 '+until);
        continue;
      }
      throw Error('GitHub HTTP '+response.status+'，未收到限流信号：'+url);
    }
    await response.body?.cancel();
    throw Error('HTTP '+response.status+' '+url);
  }
}
export const api = route => request('https://api.github.com' + route);
export const temp = fs.mkdtempSync(path.join(tmpdir(), 'oss-course-'));
export const cleanup = () => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
function git(args) {
  const settings = process.platform === 'win32' ? ['-c','http.sslBackend=openssl'] : [];
  try {
    return execFileSync('git', [...settings, ...args], {encoding:'utf8', timeout:120000,
      maxBuffer:32*1024*1024, stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_LFS_SKIP_SMUDGE:'1'}});
  } catch (e) { throw Error('Git 读取失败：' + (e.stderr?.toString().trim() || e.code || e.signal)); }
}
const snapshots = new Map();
export function snapshot(slug,host='github.com') {
  if(!['github.com','gitee.com'].includes(host)) throw Error('不支持的仓库平台');
  const key = host+'/'+slug.toLowerCase();
  if (snapshots.has(key)) return snapshots.get(key);
  const dir = path.join(temp, 'repo-' + snapshots.size);
  git(['clone','--bare','--single-branch','--depth=600','--filter=blob:none','--no-tags','https://'+host+'/'+slug+'.git',dir]);
  const run = args => git(['-C',dir,...args]);
  const sha = run(['rev-parse','HEAD']).trim();
  const files = new Set(run(['ls-tree','-rz','--name-only','HEAD']).split('\0'));
  const log = run(['log','--format=%H%x1f%ae%x1f%ce%x1f%aI%x1f%cI%x1f%P%x1f%an','HEAD']).trimEnd();
  const commits = log.split('\n').map(line => {
    const [id,email,committerEmail,authorDate,date,parents,name] = line.replace(/\r$/,'').split('\x1f');
    return {id,email,committerEmail,authorDate,date,parents,name,
      bot:/\[bot\]|github-actions@|dependabot@/i.test(name+' '+email), merge:parents?.includes(' ')};
  });
  const shallowIds = new Set();
  if (run(['rev-parse','--is-shallow-repository']).trim()==='true')
    for(const id of fs.readFileSync(path.join(dir,'shallow'),'utf8').trim().split(/\s+/)) shallowIds.add(id);
  const recentBoundary = Math.min(...commits.filter(c=>shallowIds.has(c.id)).map(c=>age(c.date)));
  const item = {slug,sha,files,commits,recentBoundary, url:'https://'+host+'/'+slug,
    checkout:()=>{
      const dest=fs.mkdtempSync(path.join(temp,'scan-'));
      run(['-c','core.symlinks=false','-c','core.hooksPath='+path.join(temp,'no-hooks'),'worktree','add','--detach',dest,sha]);
      return dest;
    },
    read:file=>run(['show','HEAD:'+file]),blob:file=>'https://'+host+'/'+slug+'/blob/'+sha+'/'+file};
  snapshots.set(key,item);
  return item;
}
export const textCell = value => String(value ?? '未知').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/([\\|\[\]*_])/g,'\\$1').replace(/[\r\n]+/g,' ');
export function median(numbers) {
  if (!numbers.length) return null;
  const a = [...numbers].sort((x,y)=>x-y);
  return (a[(a.length-1)>>1] + a[a.length>>1])/2;
}

