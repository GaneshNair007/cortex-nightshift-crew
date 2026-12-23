import {pathToFileURL} from 'node:url'

const DEFAULT_PROJECT='GaneshNair007_cortex-nightshift-crew'
export async function review(request=fetch, options={}) {
  const project = options.project || process.env.SONAR_PROJECT_KEY || DEFAULT_PROJECT
  const seen=new Set()
  const counts={review:0,held:0}
  let total
  for(let page=1;page<=50;page++){
    const url=new URL('https://sonarcloud.io/api/issues/search')
    url.search=new URLSearchParams({componentKeys:project,resolved:'false',ps:'100',p:String(page)})
    const response=await request(url,{signal:AbortSignal.timeout(15000),redirect:'error'})
    if(!response.ok)throw Error('Sonar unavailable: '+response.status)
    const data=await response.json()
    const n=data.paging?.total ?? data.total
    if(!Number.isSafeInteger(n)||n<0||!Array.isArray(data.issues)|| (total!==undefined&&n!==total))throw Error('Unstable issue snapshot')
    total=n
    for(const issue of data.issues){
      if(!issue.key||seen.has(issue.key)||issue.project!==project)throw Error('Wrong project or repeated finding')
      seen.add(issue.key)
      const safe=['BUG','CODE_SMELL'].includes(issue.type) && Array.isArray(issue.impacts) &&
        issue.impacts.length>0 && issue.impacts.every(i=>['RELIABILITY','MAINTAINABILITY'].includes(i.softwareQuality))
      if(safe)counts.review++
      else counts.held++
    }
    if(seen.size===total)return {at:new Date().toISOString(),project,total,...counts,policy:'READ_ONLY',action:counts.held?'Owner review required':'No restricted findings in this issue list'}
    if(!data.issues.length||seen.size>total)break
  }
  throw Error('Incomplete issue listing')
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  console.log(JSON.stringify(await review()))
}
