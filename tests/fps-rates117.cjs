const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const text=f=>fs.readFileSync(f,'utf8');
const source=['core','journal','assist','internal-debug','startup','speaker','awake','pen-tip','touch-gain','reset','desktop','page','actions','network','lifecycle'].map(n=>text('view/'+n+'.js')).join('\n').replace(/^import .+$/gm,'').replace(/^export \{[^\n]+\}\s*$/gm,'').replace(/^export default/m,'this.root=');
const env={console,setTimeout,clearTimeout};for(const [,n] of text('view/core.js').matchAll(/^import (\w+) from .*\.png'/gm))env[n]='';vm.runInNewContext(source+'\nthis.levels=LEVELS;this.supported=SUPPORTED_LEVELS',env);
assert.deepEqual(Array.from(env.levels),[60,50,40,30,20,10]);assert(env.supported.includes(45)&&env.supported.includes(48));
const p=Object.assign(env.root.data(),env.root.methods);for(const [k,f] of Object.entries(env.root.computed))Object.defineProperty(p,k,{get:f});
for(const [rate,lit] of [[10,2],[20,4],[30,6],[40,8],[50,10],[60,12]]){p.fps=rate;p.selectedFps=0;assert.equal(p.fpsTickCount,lit);for(let i=1;i<=12;i++)assert.equal(i<=p.fpsTickCount,i<=lit)}
p.fps=30;p.selectedFps=50;assert.equal(p.fpsTickCount,10);p.selectedFps=0;assert.equal(p.fpsTickCount,6);
const html=text('view/template.html');assert(html.includes('v-for="n in 12"'));assert(html.includes("n <= fpsTickCount ? 'lit' : ''"));assert(!html.includes('n * 5 <='));
console.log('PASS six new options, exact 2/4/6/8/10/12 map, pending pick animation, 12 original bars retained, legacy 45/48 read compatibility');
