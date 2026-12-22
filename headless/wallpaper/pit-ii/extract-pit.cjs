// Original-only adapter: reuse the committed P9/P10 decoders; never write fixtures.
const fs=require('fs'), path=require('path'), crypto=require('crypto'), assert=require('assert/strict');
const [repo, fixtures, out, tsPath]=process.argv.slice(2);
const ts=require(path.resolve(tsPath));
for(const ext of ['.ts','.tsx']) require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {buildMK2PitUpperLayersP9}=require(path.resolve(repo,'src/core/assets/mk2PitUpperLayersP9.ts'));
const {buildMK2PitBridgeActorsP10}=require(path.resolve(repo,'src/core/assets/mk2PitBridgeActorsP10.ts'));
const files=new Map(['mk2.exe','pit.gra'].map(n=>[n,new Uint8Array(fs.readFileSync(path.join(fixtures,n)))]));
function source(m=files){return {async listRecursive(){return [...m].map(([name,b])=>({name,path:name,size:b.length}));},async readSlice(n,s,c){return m.get(n).slice(s,s+c);}};}
(async()=>{
 fs.mkdirSync(out,{recursive:true});
 const evidence={checks:[],inputs:Object.fromEntries([...files].map(([n,b])=>[n,crypto.createHash('sha256').update(b).digest('hex')]))};
 for(const [name,build,count] of [['layers',buildMK2PitUpperLayersP9,6],['actors',buildMK2PitBridgeActorsP10,14]]){
  const result=await build(source()); assert.equal(result.status.status,'VERIFIED',JSON.stringify(result.status)); assert.equal(result.assets.length,count);
  fs.writeFileSync(path.join(out,name+'.zip'),result.packages[0].bytes);
  evidence.checks.push(name+': canonical hashes, source structures and '+count+' assets verified');
  for(const input of files.keys()){
   const bad=new Map(files), b=bad.get(input).slice();b[100]^=1;bad.set(input,b);
   const rejected=await build(source(bad));assert.equal(rejected.status.status,'UNAVAILABLE');assert.equal(rejected.assets.length,0);
   evidence.checks.push(name+': mutated '+input+' rejected');
  }
 }
 fs.writeFileSync(path.join(out,'extraction-checks.json'),JSON.stringify(evidence,null,2));
 console.log(JSON.stringify(evidence,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
