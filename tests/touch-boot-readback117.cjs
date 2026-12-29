const fs=require('fs'),cp=require('child_process'),assert=require('assert'),os=require('os'),path=require('path');
const src=fs.readFileSync('view/touch-boot.sh','utf8');const a=src.indexOf(' ready=0'),b=src.indexOf(' [ "$ready" = 1 ]');assert(a>0&&b>a);const snippet=src.slice(a,b);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'touch-read-'));
for(const [text,expected] of [['123-456 1',1],['123-456 1\n',1],['123-455 1',0],['123-456 0',0]]){
 fs.writeFileSync(path.join(dir,'hold.status'),text);const out=cp.execFileSync('/bin/sh',['-c','stamp=123-456;'+snippet+'echo "$ready"'],{cwd:dir,encoding:'utf8'}).trim();assert.equal(out,String(expected));
}
console.log('PASS touch boot accepts matching FPS receipt with or without newline; rejects stale/unapplied receipt');
