// node test_admin.js  仅模拟 DOM 与 fetch，不连接服务器。
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const html = fs.readFileSync(__dirname + '/admin.html', 'utf8');
function element() {
  return {children: [], append(...nodes) { this.children.push(...nodes); },
    set textContent(text) { this.children = []; this.text = text; },
    get textContent() { return this.text; }, scrollIntoView() {}};
}
const dom = Object.fromEntries([...html.matchAll(/ id="(\w+)"/g)].map(m => [m[1], element()]));
const document = {getElementById: id => dom[id], createElement: element, createDocumentFragment: element};
const session = randomUUID();
let finish;
async function fetch(path, options) {
  const reply = value => ({ok:true, status:200, json:async () => value});
  if (path === '/admin/api/login') return reply({token: session});
  if (path === '/api/announcement') return reply({text: '初稿'});
  assert.ok(options.headers.Authorization === 'Bearer ' + session);
  if(path==='/admin/api/log-groups')return reply({groups:[{board:'Board_A',model:'字典笔 & 文本',count:1}],total:1});
  if (path.startsWith('/admin/api/logs?')) return reply({logs:[{id:'1', model:'字典笔 & 文本',user_fps:60,probe_ratio:2.67,probe_effective:true}],total:1,has_more:false,next:''});
  if (path === '/admin/api/log/1') return new Promise(resolve => { finish = () => resolve(reply({data: {}})); });
  if (path === '/admin/api/announcement') return reply({announcement:JSON.parse(options.body)});
  if (path === '/admin/api/logout') return reply({ok: true});
  throw Error('unexpected route');
}
vm.runInNewContext(html.split('<script>')[1].split('</script>')[0], {document, fetch});
(async () => {
  dom.pwd.value = randomUUID();
  await dom.enter.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(!dom.pwd.value && !dom.panel.hidden);
  assert.equal(dom.ann.value, '初稿');
  dom.ann.value = '修订';
  await dom.publish.onclick();
  assert.equal(dom.notice.textContent, '发布成功');
  const group=dom.logs.children[0].children[0];
  assert.equal(group.children[0].children[1].textContent,'1 份日志');
  await group.onclick();
  assert.equal(dom.logNav.hidden,false);
  const item = dom.logs.children[0].children[0];
  assert.equal(item.children[0].children[0].textContent, '字典笔 & 文本');
  assert.equal(item.children[1].children[0].textContent,'设置 60 FPS');
  assert.equal(item.children[1].children[1].textContent,'实测倍率 2.67×');
  assert.equal(item.children[1].children[2].textContent,'生效');
  await dom.logBack.onclick();
  assert.equal(dom.logNav.hidden,true);
  assert.equal(dom.logBoard.textContent,'');assert.equal(dom.logCount.textContent,'');
  assert.equal(dom.loadMore.hidden,true);
  await dom.logs.children[0].children[0].onclick();
  assert.equal(dom.logBoard.textContent,'字典笔 & 文本');
  const pending = dom.logs.children[0].children[0].onclick();
  await dom.exit.onclick();
  finish();
  await pending;
  assert.ok(dom.panel.hidden && dom.detail.hidden && !dom.raw.textContent && !dom.logs.children.length);
  console.log('PASS login, announcement, cards, logout, late detail');
})();
