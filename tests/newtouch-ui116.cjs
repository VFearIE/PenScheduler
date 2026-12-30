const fs = require('fs');
const vm = require('vm');
const assert = require('assert/strict');
const {parse, compileTemplate, compileStyle} = require('@vue/compiler-sfc');
const template = fs.readFileSync('view/template.html', 'utf8');
const styles = fs.readFileSync('src/pages/index/index.less', 'utf8');
const page = fs.readFileSync('view/page.js', 'utf8');
const parsed = parse(template, {filename:'index.vue'});
assert.deepEqual(parsed.errors, []);
const compiled = compileTemplate({source:parsed.descriptor.template.content, filename:'index.vue', id:'touch-ui116'});
assert.deepEqual(compiled.errors, [], 'Vue template and binding expressions compile');
const css = compileStyle({source:styles, filename:'index.less', id:'touch-ui116', scoped:true});
assert.deepEqual(css.errors, [], 'flat native styles compile');

const root = compiled.ast;
const elements = [];
function walk(node, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 1) elements.push({node, ancestors});
  for (const child of node.children || []) walk(child, node.type === 1 ? [...ancestors,node] : ancestors);
  // Transformed v-if nodes hold children inside branches.
  for (const branch of node.branches || []) walk(branch, ancestors);
}
walk(root);
function prop(node, name) {return node.props.find(p => p.type === 6 && p.name === name)?.value?.content;}
function binding(node, arg) {return node.props.find(p => p.type === 7 && p.arg?.content === arg)?.exp?.content?.replace(/_ctx\./g,'');}
function classes(node) {return (prop(node,'class') || '').split(/\s+/);}
const slider = elements.find(({node}) => node.tag === 'seekbar');
assert(slider, 'native seekbar exists');
assert.equal(prop(slider.node,'min'),'1');assert.equal(prop(slider.node,'max'),'100');assert.equal(prop(slider.node,'step'),'1');
assert.equal(binding(slider.node,'value'),'touchGainDraftTenths');
assert.equal(binding(slider.node,'changing'),'onTouchGainSlider');assert.equal(binding(slider.node,'change'),'onTouchGainSlider');
assert(slider.ancestors.some(n => n.tag === 'scroller' && classes(n).includes('body')), 'settings scroll inside existing modal body');
const capsuleStart = template.indexOf('<div class="statusIconGroup">');
const capsuleEnd = template.indexOf('<div class="headerFps"',capsuleStart);
const capsule = template.slice(capsuleStart,capsuleEnd);
assert(capsule.includes('{{ touchGainFactorText }}'));
assert(!capsule.includes('statusTouchTextOn'));assert(/\.statusTouchText\s*\{[^}]*color:#244776/.test(styles));
assert(!/statusTouchText[^\n]*background-color/.test(styles), 'ratio has no separate frame');
for (const action of ['openTouchGainSettings','openTouchGainFactorIME','setTouchGainRecommended','applyTouchGainSettings']) assert(template.includes('@click="'+action+'"'));
for (const text of ['0.1～10.0 倍 · 步进0.1 · 推荐2.9倍','只调整松手后的惯性距离，不改变点击位置或帧率。','暂不支持多机型适配','保存应用']) assert(template.includes(text));
assert(template.includes('{{ (touchGainDraftTenths/10).toFixed(1) }}x'));
assert(template.includes('v-if="touchGainFactorError"'));
assert(template.includes('v-if="!touchGainAvailable" class="touchGainCapability"'));
assert(!template.includes('旧日志'));assert(!template.includes("askConfirm('clean')"));assert(!template.includes('cleanBtn'));assert(!template.includes('探索'));
assert(template.includes('@click="openSupplementIME"'));
assert(template.includes('suppText.length }} / 200'));
assert(template.includes("resetLeft ? '我已知晓确认还原（'+resetLeft+'s）'"));
assert(!styles.includes('backdrop-filter'));

const source = (page.slice(page.indexOf('export default')).split('    methods:{')[0]+'    methods:{}\n}').replace(/^export default/m,'this.root=');
const env = {px:n=>Math.round(n)+'px',ProbeDriver:{},APP_VERSION:'1.1.6',RELEASE:'test',LEVELS:[60,50,40,30,20,10],MODES:[],HINT:'',readings:()=>({b:{}}),modelClass:p=>p.modelMode === 'auto' ? p.autoClass : p.modelMode};
for(const n of ['aboutIcon','speakerOpen','speakerMuted','sleepSunOn','sleepSunOff','enhancementChevron','penTipOn','penTipOff','statusSpeakerOff','statusSpeakerOn','statusSleepOff','statusSleepOn','statusTipOff','statusTipOn']) env[n+'Img']='';
vm.runInNewContext(source,env);
for (const [w,h] of [[480,480],[540,1168],[1000,300],[412,915],[1366,1024],[1920,1080],[240,240]]) {
  const p = Object.assign(env.root.data(), {sw:w,sh:h,isPortraitV:h>w,modal:'touchGainSettings'});
  for(const [key,get] of Object.entries(env.root.computed)) Object.defineProperty(p,key,{get});
  assert.equal(p.touchGainDraftTenths,29,'recommended initial draft is 2.9x');
  const width = parseInt(p.sheetStyle.width);
  assert.equal(width,Math.min(500,w-18),'settings uses standard 500px information width');
  const bodyExpression = template.match(/<scroller class="body" :style="([^"]+)"/)[1];
  const body = parseInt(vm.runInNewContext('('+bodyExpression+')',{popup:{...p.popup,modal:p.modal},modal:p.modal,sh:h,bodyStyle:p.bodyStyle,Math}).height);
  assert(body>0 && body+125<=h,'scroll body and fixed footer fit '+w+'x'+h);
  p.modal='sleepInfo';assert.equal(parseInt(p.sheetStyle.width),width);
  for (const model of ['A','B','C','D','未知']) {p.modelMode=model;assert.equal(p.enhancementFeatureCount,4);}
}
console.log('PASS touch UI: native integer seekbar, shared capsule, editable fallback, six display sizes, note/reset preserved, template/styles compile');
